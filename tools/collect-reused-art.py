#!/usr/bin/env python3
"""Archive the author's own existing artwork from the uploaded manuscripts into assets/reused/.

Why this exists: the ecosystem should not throw away good art that already ships inside the
author's books. Every image embedded in the uploaded DOCX files is extracted, de-duplicated by
content hash, resized for web use, and recorded in `assets/reused/manifest.json` with its
provenance (book + internal media part + size + sha256).

Honesty rule: a subject line is recorded only where the image was actually identified (see
KNOWN below). Everything else is labelled `subject: null` with a `note` saying it is uncatalogued,
so no caption in the books or on the portal ever claims something nobody checked.

Usage:
    python3 tools/collect-reused-art.py --list
    python3 tools/collect-reused-art.py [--max-edge 1600]
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
UPLOADS = Path("/workspace/c5efa82c-c1cf-44d9-ba46-6c6e18fd88c0/work/uploads")
OUT_DIR = REPO / "assets" / "reused"

BOOKS = {
    "The-One-Person-Company": ("novel", "The One Person Company (the novel that teaches)"),
    "The-One-Person-Company-AI-Native-Team": ("antd", "The One Person Company: The AI-Native Team"),
    "The-One-Person-Company-Building-AI-Native-Teams": ("bantd", "Building AI-Native Teams"),
    "The-One-Person-Company-Companion-Workbook": ("wb", "The One Person Company Companion Workbook"),
    "The-One-Person-Company-Devotional-Prayer-Book": ("dev", "The One Person Company Devotional"),
}

# Identified by visual review of the novel's interior plates, in document order.
KNOWN = {
    "novel": {
        "image1.png": "Front cover plate: the shophouse above the cake shop",
        "image2.png": "Diagram of the four seals (sentence, gate, ticket, cage)",
        "image3.png": "Diagram of the company arc across the book's four parts",
        "image4.png": "Flowchart: how an Owned Sentence Contract is promoted",
        "image5.png": "Diagram of the practitioner's loop (spec, gate, ledger, teach)",
        "image6.png": "Chart: review capacity versus number of agents",
        "image7.png": "Org chart of the digital team: six roles and their limits",
        "image8.png": "Flowchart: the queue seal (ticket, shutter, breaker, dead-letter)",
        "image9.png": "Flowchart: the memory cage (ingest, hash, retrieve, cite, refuse)",
        "image10.png": "Quote plate: the sail that will come",
        "image11.png": "Timeline of a 02:00 incident, hour by hour",
        "image12.png": "Diagram of the graduation arc (teach one person)",
    },
}


def part_of(name: str) -> str:
    """Rough visual class from measured properties only — never a guess about content."""
    return {"wide": "wide plate", "tall": "tall plate", "square": "square plate"}[name]


def measure(data: bytes) -> dict:
    from PIL import Image  # local import so --list works without PIL when possible

    im = Image.open(io.BytesIO(data))
    im.load()
    rgb = im.convert("RGB")
    colors = len(rgb.getcolors(maxcolors=2_000_000) or [])
    # Flat-vector art has few distinct colours; photographs have thousands.
    if colors < 60:
        style = "flat vector or line art"
    elif colors < 900:
        style = "limited-palette illustration"
    else:
        style = "full-colour illustration or photograph"
    return {"width": im.width, "height": im.height, "colors": colors, "style": style, "mode": im.mode}


def aspect_class(w: int, h: int) -> str:
    r = w / h
    return "wide" if r > 1.45 else ("tall" if r < 0.72 else "square")


def extract(max_edge: int, do_write: bool, quantize: bool = True) -> list[dict]:
    seen: dict[str, dict] = {}
    for docx in sorted(UPLOADS.glob("*.docx")):
        code, title = BOOKS.get(docx.stem, (docx.stem[:4].lower(), docx.stem))
        try:
            zf = zipfile.ZipFile(docx)
        except zipfile.BadZipFile:
            print(f"skip unreadable {docx.name}")
            continue
        media = [n for n in zf.namelist() if "/media/" in n and n.lower().endswith((".png", ".jpg", ".jpeg"))]
        for part in media:
            data = zf.read(part)
            digest = hashlib.sha256(data).hexdigest()
            base = part.rsplit("/", 1)[-1]
            known = KNOWN.get(code, {}).get(base)
            rec = seen.get(digest)
            if rec:
                if title not in rec["also_in"]:
                    rec["also_in"].append(title)
                if known and not rec["subject"]:
                    rec["subject"] = known
                continue
            try:
                m = measure(data)
            except Exception:  # noqa: BLE001 - not an image we can use
                continue
            if min(m["width"], m["height"]) < 320 or m["width"] * m["height"] < 380_000:
                continue  # bullets, rules, small icons
            seen[digest] = {
                "sha256": digest,
                "code": code,
                "source_book": title,
                "source_part": part,
                "original_name": base,
                "subject": known,
                "bytes": len(data),
                "width": m["width"],
                "height": m["height"],
                "aspect": aspect_class(m["width"], m["height"]),
                "style": m["style"],
                "colors": m["colors"],
                "ext": Path(base).suffix.lower(),
                "also_in": [],
            }

    ordered = sorted(seen.values(), key=lambda r: (r["code"], r["original_name"], len(r["also_in"])))
    out: list[dict] = []
    counters: dict[str, int] = {}
    for r in ordered:
        counters[r["code"]] = counters.get(r["code"], 0) + 1
        n = counters[r["code"]]
        stem = f"{r['code']}-{n:02d}"
        ext = ".png" if r["ext"] == ".png" else ".jpg"
        entry = {
            "file": f"assets/reused/{stem}{ext}",
            "id": stem,
            "subject": r["subject"],
            "note": r["subject"] is None and "Identified only by measurement; content not reviewed." or "Reviewed plate.",
            "kind": part_of(r["aspect"]),
            "style": r["style"],
            "width": r["width"],
            "height": r["height"],
            "colors": r["colors"],
            "source_book": r["source_book"],
            "source_part": r["source_part"],
            "also_in": r["also_in"],
            "original_sha256": r["sha256"],
            "original_bytes": r["bytes"],
        }
        if do_write:
            OUT_DIR.mkdir(parents=True, exist_ok=True)
            data = read_original(r)
            if data is None:
                print(f"  ! could not re-read {r['source_part']} from {r['source_book']}")
                continue
            dest = OUT_DIR / f"{stem}{ext}"
            written = resize_write(data, ext, max_edge, dest, quantize)
            entry["bytes"] = dest.stat().st_size
            entry["sha256"] = hashlib.sha256(dest.read_bytes()).hexdigest()
            if written:
                entry["resized_to"] = [written[0], written[1]]
        out.append(entry)
    return out


def read_original(rec: dict) -> bytes | None:
    for docx in UPLOADS.glob("*.docx"):
        code, title = BOOKS.get(docx.stem, (None, None))
        if title != rec["source_book"]:
            continue
        with zipfile.ZipFile(docx) as zf:
            return zf.read(rec["source_part"])
    return None


def resize_write(data: bytes, ext: str, max_edge: int, dest: Path, quantize: bool = True) -> tuple[int, int] | None:
    """Resize for screen use, then shrink the palette for PNG plates.

    Illustration PNGs straight out of a Word file are typically 24-bit and wasteful. A 256-colour
    adaptive palette keeps flat art pixel-identical to the eye and cuts the file by most of its
    size, which matters because these plates ship inside the repository and the portal bundle.
    """
    from PIL import Image

    im = Image.open(io.BytesIO(data))
    im.load()
    if max(im.size) > max_edge:
        scale = max_edge / max(im.size)
        im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    if ext == ".jpg":
        if im.mode not in ("RGB", "L"):
            im = im.convert("RGB")
        im.save(dest, quality=88, optimize=True, progressive=True)
        return im.width, im.height
    if im.mode not in ("RGB", "RGBA", "L", "LA", "P"):
        im = im.convert("RGBA")
    if quantize:
        base = im.convert("RGBA") if "A" in im.mode or im.mode == "P" else im.convert("RGB")
        has_alpha = base.mode == "RGBA" and (base.resize((32, 32)).split()[-1].getextrema()[0] < 250)
        palette_mode = "RGBA" if has_alpha else "RGB"
        im = base.convert(palette_mode).quantize(colors=256, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
    im.save(dest, optimize=True)
    return im.width, im.height


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--max-edge", type=int, default=1280)
    ap.add_argument("--no-quantize", action="store_true", help="keep 24-bit PNGs")
    args = ap.parse_args()
    if not UPLOADS.is_dir():
        print(f"no uploads directory: {UPLOADS}")
        return 1
    entries = extract(args.max_edge, do_write=not args.list, quantize=not args.no_quantize)
    identified = sum(1 for e in entries if e["subject"])
    if args.list:
        print(f"{len(entries)} reusable plates ({identified} with reviewed subjects)")
        for e in entries:
            print(f"  {e['file']:34} {e['kind']:11} {e['style']:34} {e['width']}x{e['height']:>5}  <- {e['source_book']}")
        return 0
    manifest = {
        "schema": "lumen-reused-art@1",
        "author": "Sean Wong",
        "collected_by": "tools/collect-reused-art.py",
        "from_uploads": str(UPLOADS),
        "count": len(entries),
        "reviewed_subjects": identified,
        "policy": (
            "These plates already ship inside the author's own manuscripts, so they are archived here "
            "with provenance instead of being redrawn. New ecosystem art lives in assets/figures and "
            "assets/cartoons. The lineage appendix of Book 1 shows selected reviewed plates, and the "
            "portal library lists the whole archive so nothing is wasted or mislabelled."
        ),
        "licence": "CC BY-NC-SA 4.0 (author's own earlier work)",
        "items": entries,
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    total = sum(e.get("bytes", 0) for e in entries)
    print(f"wrote {len(entries)} plates ({identified} reviewed, {total / 1_048_576:.1f} MiB) + manifest.json -> {OUT_DIR.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
