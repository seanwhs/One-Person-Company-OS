#!/usr/bin/env python3
"""Generate the ecosystem's cartoon set into assets/cartoons/.

Everything in assets/cartoons/ was made with one image model, one style sentence and one prompt
per file, through the qwenwork-router CLI. This tool is the record of that recipe, so the art can
be reproduced or extended instead of being guessed at later:

    python3 tools/generate-cartoons.py --list        show the plan, change nothing
    python3 tools/generate-cartoons.py               generate only what is missing
    python3 tools/generate-cartoons.py --force NAME  regenerate one plate
    python3 tools/generate-cartoons.py --verify      check every registry file exists and is PNG

Rules the art obeys, and why:
  * flat-vector, thick outlines, warm shophouse palette (terracotta / jade / ochre / cream);
  * absolutely no embedded text — a caption lives in the .docx style and the portal DOM, so chapter
    wording can change without ever leaving a stale label inside a picture;
  * 4:3 for interior plates, 3:4 for the two covers;
  * one image per concept, named after the concept, so `gate-dino.png` in a book source cannot
    silently point at the wrong idea (tools/check-book-markup.py validates the paths).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEST = REPO / "assets" / "cartoons"
API = "qwenwork/banana-image-2-lite/generation"
RESOLUTION = "1K"

STYLE = (
    "Cute flat-vector cartoon illustration, thick clean outlines, warm Singapore shophouse palette "
    "terracotta jade-green ochre cream, soft shadows, simple geometric shapes, expressive tiny "
    "characters, absolutely no text no letters no words no numbers no watermark, plain background."
)

# name -> (aspect, subject). Covers are portrait; everything else is 4:3.
PLATES: dict[str, tuple[str, str]] = {
    "book-cover": ("3:4", "a two-storey Singapore shophouse above a cake shop at night, six glowing windows each with a tiny robot silhouette inside, one person at the top window holding a lamp, a green plastic dinosaur on the windowsill, string lights, crescent moon, hawker smoke rising"),
    "book-cover-workbook": ("3:4", "a sunlit two-storey shophouse workshop open to the street, a long table with a laptop, worksheets, pencils and a cake below, tool pegboard, string lights, a green plastic dinosaur on a stack of answer sheets"),
    "workbench-day": ("4:3", "a sunlit shophouse workbench with hand tools, a laptop, a hard hat and helmet, a cake on a plate below, blueprint rolls, a small robot sweeping"),
    "conductor": ("4:3", "a tiny human conductor with a baton on a wooden stool directing six boxy friendly robots with different coloured hats in a small shophouse, paper aeroplanes flying between them"),
    "lumen-receipt": ("4:3", "a small coffee-shop paper receipt folded on a desk next to a tiny glowing glass lightbulb acting as a lantern, a round cat sleeping beside it"),
    "review-overload": ("4:3", "an overworked round cat sitting at a tiny desk buried under wobbly stacks of plates and floating code windows, one plate falling"),
    "sentence-door-key": ("4:3", "a friendly paper envelope character with tiny arms handing a brass key to a small person at a green wooden shophouse door"),
    "gate-checkpoint": ("4:3", "a jade-green Chinese-style gate with a small robot turnstile and a magnifying glass over a line of passing code cards, one red card being stopped"),
    "gate-dino": ("4:3", "a small round green plastic dinosaur wearing reading glasses standing at a tiny wooden gate holding a clipboard, inspecting a floating paper sentence with a padlock on it"),
    "hawker-queue": ("4:3", "a hawker stall with a queue of cute characters holding numbered paper tickets, a wok steaming, a ladle, string lights"),
    "idempotency-stamp": ("4:3", "a jade rubber stamp pressing a fingerprint onto a pair of duplicate order slips so one of them fades away, one bowl of noodles beside"),
    "memory-cage": ("4:3", "a cute brass birdcage containing a glowing open book with tiny sparkles, a small lock on the cage, a curious round cat peeking at it"),
    "hash-ledger": ("4:3", "a stack of ledger books chained together with glowing jade links like a paper chain, a small green dinosaur counting the links"),
    "golden-evals": ("4:3", "a balance scale weighing a golden lantern against a stack of glowing question-mark shaped dumplings"),
    "prompt-injection-wolf": ("4:3", "a sneaky but cute grey wolf wearing a white sheep costume sitting at a laptop pretending to be an email, a small red shield blocking it"),
    "cost-meter": ("4:3", "a glass jar of coins next to a rice measuring cup and a tiny hourglass on a wooden counter, a small robot pouring coins carefully with a spoon, a warm ledger book nearby"),
    "micro-team": ("4:3", "two humans and five little robots squeezed around one long wooden shophouse table with one laptop and cake plates, cheerful teamwork"),
    "release-the-boy": ("4:3", "a small boy releasing a paper boat with a green plastic dinosaur riding it into a calm jade sea under string lights, gentle sunset"),
    "teach-one-person": ("4:3", "one person handing a lit paper lantern to a younger person on a shophouse stair at night, warm glow"),
    "incident-drill": ("4:3", "a cute robot firefighter calmly checking coloured valves on pipes while a round cat holds a stopwatch"),
}


def submit(name: str) -> str | None:
    aspect, subject = PLATES[name]
    r = subprocess.run(
        ["qwenwork-router", "run", API, "--prompt", f"{STYLE} {subject}", "--resolution", RESOLUTION, "--aspect-ratio", aspect, "--no-wait"],
        capture_output=True, text=True, timeout=240,
    )
    out = r.stdout
    i = out.find("{")
    if i < 0:
        print(f"  {name}: submit failed — {out[:120]}{r.stderr[:120]}")
        return None
    return json.loads(out[i:])["task_id"]


def collect(name: str, task_id: str) -> bool:
    for _ in range(5):
        r = subprocess.run(["qwenwork-router", "wait", API, task_id, "--max-wait", "150"], capture_output=True, text=True, timeout=300)
        out = r.stdout
        i = out.find("{")
        if i < 0:
            continue
        d = json.loads(out[i:])
        results = d.get("results") or []
        if results:
            DEST.mkdir(parents=True, exist_ok=True)
            urllib.request.urlretrieve(results[0], DEST / f"{name}.png")
            return (DEST / f"{name}.png").stat().st_size > 0
        if d.get("status") in {"failed", "cancelled"}:
            print(f"  {name}: task {d.get('status')}")
            return False
    print(f"  {name}: timed out; keep task_id {task_id} and re-run with --wait-only")
    return False


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--force", metavar="NAME")
    ap.add_argument("--only", metavar="NAME")
    args = ap.parse_args()

    if args.verify:
        missing = [n for n in PLATES if not (DEST / f"{n}.png").exists()]
        try:
            from PIL import Image  # noqa: PLC0415

            bad = []
            for p in DEST.glob("*.png"):
                im = Image.open(p)
                if im.format != "PNG":
                    bad.append(p.name)
        except ImportError:
            bad = []
        print(f"registry: {len(PLATES)} plates · missing: {missing or 'none'} · non-PNG: {bad or 'none'}")
        return 1 if missing or bad else 0

    todo = [n for n in PLATES if args.force == n or (args.only == n) or (not args.only and (args.force or not (DEST / f"{n}.png").exists()))]
    if args.list:
        print(f"{len(PLATES)} plates, {len(todo)} to generate")
        for n, (aspect, subject) in PLATES.items():
            have = "have" if (DEST / f"{n}.png").exists() else "MISS"
            print(f"  [{have}] {n:24} {aspect}  {subject[:74]}…")
        return 0

    print(f"submitting {len(todo)} job(s)")
    handles = {n: submit(n) for n in todo}
    ok = sum(1 for n, t in handles.items() if t and collect(n, t))
    print(f"done: {ok}/{len(todo)} plates written to {DEST.relative_to(REPO)}")
    return 0 if ok == len(todo) else 1


if __name__ == "__main__":
    sys.exit(main())
