#!/usr/bin/env python3
"""Book source markup linter — run before building the .docx.

Usage:
    python3 tools/check-book-markup.py books/src/main-book [books/src/workbook]

Enforces docs/ECOSYSTEM-SPEC.md §8 (the directive contract), §9 (artwork registry paths),
§13.1 (the canonical numbers) and the no-placeholder rule. Every finding is printed as
`file:line: CODE message` and the exit code is 1 if any ERROR-level finding exists.

Codes
    E01 backtick code fence used (must be `::: listing`)
    E02 raw HTML tag
    E03 image outside the §9 registry, or file missing on disk
    E04 listing references a file path that does not exist in the repo
    E05 illegal placeholder text (TODO, FIXME, "rest of", "omitted for brevity", "insert …")
    E06 unclosed or unknown directive block
    W07 heading structure: no H1, or H1 is not the first heading
    W08 chapter missing a required section (main-book chapters 01-16)
    W09 callout type not in the allowed set
    W10 prose word count below/above the target band
    W11 no Key Concept callout
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
ALLOWED_TYPES = {"tip", "warning", "danger", "key", "anchor"}
REQUIRED_SECTIONS = [
    "## The Four Questions",
    "## Common failure modes",
    "## Deep Dive & Reference",
    "## Do This Before the Next Chapter",
]
PLACEHOLDERS = [
    "TODO",
    "FIXME",
    "XXX",
    "rest of the",
    "omitted for brevity",
    "insert your",
    "fill in the",
    "your code here",
    "code goes here",
    "etc.]",
    "and so on…",
]
HEAD = re.compile(r"^\s*:::\s*(callout|panel|listing|quote)\b(.*)$")
CLOSE = re.compile(r"^\s*:::\s*$")
IMG = re.compile(r"!\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)(\{[^}]*\})?")
# The renderer (tools/build-books.mjs) accepts key="quoted" and key=bare, so the linter must too.
LISTING_ATTRS = re.compile(r'(\w[\w-]*)\s*=\s*(?:"([^"]*)"|([^\s]+))')
HTML_TAG = re.compile(r"</?(div|span|p|table|tr|td|th|img|a|br|html|body|script|style|iframe|h[1-6])\b", re.I)
# Only catch bare ellipsis lines inside a listing body: "..." alone on a line.
BARE_ELLIPSIS = re.compile(r"^\s*\.{3,}\s*$")

errors: list[str] = []
warns: list[str] = []


def add(bucket: list[str], path: Path, line: int, code: str, msg: str) -> None:
    rel = path.relative_to(REPO) if path.is_absolute() else path
    bucket.append(f"{rel}:{line}: {code} {msg}")


def registry_images() -> set[str]:
    """Every image path a book source is allowed to reference (spec §9)."""
    out: set[str] = set()
    for sub in ("figures", "cartoons", "reused"):
        for p in (REPO / "assets" / sub).glob("*"):
            if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".svg", ".webp"):
                out.add(f"../assets/{sub}/{p.name}")
    return out


def prose_words(text: str) -> int:
    """Words outside listing/panel bodies and outside inline code spans."""
    lines = text.split("\n")
    out: list[str] = []
    inside = False
    kind = ""
    for i, line in enumerate(lines, 1):
        head = HEAD.match(line)
        if inside and CLOSE.match(line):
            inside = False
            continue
        if inside:
            continue
        if head:
            kind = head.group(1) or ""
            if kind in ("listing", "panel"):
                inside = True
            continue
        out.append(re.sub(r"`[^`]*`", " ", line))
    return len(" ".join(out).split())


def check(path: Path) -> None:
    is_chapter = path.parent.name == "main-book" and re.match(r"^(0[1-9]|1[0-6])-", path.name)
    text = path.read_text(encoding="utf-8")
    lines = text.split("\n")
    inside: str | None = None
    kind = ""
    attrs: dict[str, str] = {}
    start = 0
    n_headings = 0
    has_key = False

    in_listing = False
    for i, line in enumerate(lines, 1):
        # Track whether we are inside a listing body, so comments inside code are not
        # mistaken for headings or prose.
        if inside == "listing" and not CLOSE.match(line):
            in_listing = True
        elif inside is None:
            in_listing = False

        if line.strip().startswith("```"):
            add(errors, path, i, "E01", "backtick code fence — use `::: listing file=… lang=… caption=…` instead (spec §8)")
        if HTML_TAG.search(line) and not (inside and kind == "listing"):
            add(errors, path, i, "E02", "raw HTML tag — the .docx renderer does not accept markup")
        if not in_listing:
            for m in IMG.finditer(line):
                src = m.group(1) or ""
                if src not in KNOWN_IMAGES:
                    add(errors, path, i, "E03", f"image not in the §9 registry or missing on disk: {src}")
        if BARE_ELLIPSIS.match(line) and in_listing:
            add(errors, path, i, "E05", "bare '...' inside a listing — listings must be complete")
        if re.match(r"^#{1,6}\s", line) and not in_listing:
            n_headings += 1
            if re.match(r"^#\s", line) and n_headings == 1:
                pass
            elif re.match(r"^#\s", line):
                add(warns, path, i, "W07", "more than one H1 in this file")
        low = line.lower()
        for ph in PLACEHOLDERS:
            if ph.lower() in low and not (inside and kind == "listing"):
                add(errors, path, i, "E05", f"placeholder text: “{ph}”")
        head = HEAD.match(line)
        if head and inside is None:
            kind = head.group(1) or ""
            attrs = {k: (a or b) for k, a, b in LISTING_ATTRS.findall(head.group(2) or "")}
            if kind not in ("callout", "panel", "listing", "quote"):
                add(errors, path, i, "E06", f"unknown directive :::{kind}")
                continue
            inside = kind
            start = i
            if kind == "callout":
                ctype = attrs.get("type", "note")
                if ctype not in ALLOWED_TYPES:
                    add(errors, path, i, "W09", f'callout type must be one of {sorted(ALLOWED_TYPES)}, got "{ctype}"')
                if ctype == "key":
                    has_key = True
                if "title=" not in (head.group(2) or ""):
                    add(warns, path, i, "W09", "callout has no title=")
            if kind == "listing":
                for required in ("file", "lang", "caption"):
                    if required not in attrs:
                        add(errors, path, i, "E04", f"listing missing {required}= attribute")
                f = attrs.get("file", "")
                if f and not (f.startswith(("gates/", "app/", "data/", "docs/", "website/", "tools/"))) and not f.endswith((".yaml", ".yml", ".sql", ".md", ".json", ".txt", ".sh", ".ts", ".tsx", ".mjs", ".toml", ".env", ".example")):
                    add(warns, path, i, "E04", f"listing file= does not look like a repo path: {f}")
                if f and not (REPO / f).exists() and not f.endswith((".txt", ".md")):
                    add(errors, path, i, "E04", f"listing file= not found in repo: {f}")
            if kind == "quote":
                add(errors, path, i, "E06", "use `::: callout type=anchor` instead of :::{quote}")
            continue
        if inside and CLOSE.match(line):
            inside = None
            kind = ""

    if inside is not None:
        add(errors, path, start, "E06", f"directive :::{inside} is never closed with :::")

    if not re.match(r"^#\s+\S", text):
        add(warns, path, 1, "W07", "file does not start with an H1 chapter title")
    if is_chapter:
        for sec in REQUIRED_SECTIONS:
            if sec not in text:
                add(warns, path, 1, "W08", f"missing required section: {sec}")
    if not has_key and re.match(r"^(0[1-9]|1[0-6])-", path.name) and path.parent.name == "main-book":
        add(warns, path, 1, "W11", "no `type=key` Key Concept callout")

    words = prose_words(text)
    if words < 1500:
        add(warns, path, 1, "W10", f"prose word count {words} is below the 1,900 target")
    elif words > 3200:
        add(warns, path, 1, "W10", f"prose word count {words} is above the 2,700 band")
    print(f"checked {path.relative_to(REPO)}: {len(lines)} lines, {words} prose words")


def main() -> int:
    targets = sys.argv[1:] or ["books/src/main-book", "books/src/workbook"]
    files: list[Path] = []
    for t in targets:
        p = (REPO / t) if not Path(t).is_absolute() else Path(t)
        if p.is_dir():
            found = sorted(p.glob("*.md")) or sorted(p.rglob("*.md"))
            files.extend(found)
        elif p.is_file():
            files.append(p)
        else:
            print(f"missing path: {t}", file=sys.stderr)
            return 2
    if not files:
        print("no files found", file=sys.stderr)
        return 2
    for f in files:
        check(f)
    print()
    for w in warns:
        print("WARN  " + w)
    for e in errors:
        print("ERROR " + e)
    print(f"\n{len(files)} files · {len(errors)} errors · {len(warns)} warnings")
    return 1 if errors else 0


KNOWN_IMAGES = registry_images()

if __name__ == "__main__":
    raise SystemExit(main())
