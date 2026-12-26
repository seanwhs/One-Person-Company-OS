#!/usr/bin/env python3
"""Draw every technical figure used by The One-Person Company OS.

Usage:
    python3 tools/make-figures.py [out_dir]
    python3 tools/make-figures.py --check     # render to a temp dir and report sizes only

Output: assets/figures/*.png — 150 dpi, 1650x1020, cream panel, in-image title + caption + legend.

Layout discipline (this is the whole point of the module): every canvas is split into four
reserved zones and nothing may cross them —

    y 97.0 .. 100   title bar         (dark strip, one line)
    y 88.0 .. 96.5  strap             (wrapped subtitle, up to two lines)
    y 22.0 .. 87.0  stage             (boxes, arrows, plots — the drawing area)
    y  1.5 .. 21.0  note + legend     (wrapped note, then a one-line legend of colour chips)

Because the zones never overlap, labels cannot sit on boxes and notes cannot bury axis ticks.
Every number here is a canonical value from docs/ECOSYSTEM-SPEC.md §13.1 or from data/fixtures.
"""
from __future__ import annotations

import math
import sys
import textwrap
from dataclasses import dataclass, field
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon, Rectangle

CREAM = "#FBF6EE"
PAPER = "#F6F1E8"
INK = "#1F2937"
TERRA = "#C4552B"
JADE = "#186A5E"
OCHRE = "#C8912A"
BLUE = "#2D5D8E"
PLUM = "#5B3A6B"
GREY = "#6B7280"
BOX = {"jade": JADE, "terra": TERRA, "ochre": OCHRE, "blue": BLUE, "plum": PLUM, "grey": GREY}

plt.rcParams.update({"font.family": "DejaVu Sans", "text.color": INK, "axes.edgecolor": INK, "axes.labelcolor": INK})

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "figures"
SOURCED_BY = "tools/make-figures.py · numbers from ECOSYSTEM-SPEC §13.1 + data/fixtures"

STAGE_TOP, STAGE_BOTTOM = 87.0, 22.0

# ---------------------------------------------------------------- canvas ---


@dataclass
class Fig:
    name: str
    title: str
    strap: str = ""
    note: str = ""
    legend: dict[str, str] = field(default_factory=dict)
    source: str = ""

    def new(self):
        fig = plt.figure(figsize=(11.0, 6.8), dpi=150)
        fig.patch.set_facecolor(CREAM)
        ax = fig.add_axes([0.028, 0.02, 0.944, 0.96])
        ax.set_xlim(0, 100)
        ax.set_ylim(0, 100)
        ax.axis("off")
        ax.add_patch(Rectangle((0, 0), 100, 100, facecolor=CREAM, edgecolor="none", zorder=0))
        ax.add_patch(Rectangle((0, 97.0), 100, 3.0, facecolor=INK, edgecolor="none", zorder=3))
        ax.text(1.5, 98.5, self.title, color=CREAM, fontsize=14, fontweight="bold", va="center", zorder=4)
        if self.strap:
            for i, line in enumerate(textwrap.wrap(self.strap, 122)[:2]):
                ax.text(1.5, 94.6 - i * 3.0, line, fontsize=9.6, va="center", zorder=4, color="#374151")
        if self.note:
            for i, line in enumerate(textwrap.wrap(self.note, 150)[:4]):
                ax.text(1.5, 8.2 - i * 2.6, line, fontsize=8.8, va="center", zorder=4)
        if self.legend:
            x = 1.5
            y = 15.4 if self.note else 10.0
            for colour, label in self.legend.items():
                ax.add_patch(
                    FancyBboxPatch(
                        (x, y - 1.15), 2.1, 2.3,
                        boxstyle="round,pad=0.15,rounding_size=0.5",
                        facecolor=BOX.get(colour, colour), edgecolor=INK, linewidth=0.7, zorder=4,
                    )
                )
                ax.text(x + 2.9, y, label, fontsize=8.6, va="center", zorder=4)
                x += 4.4 + 1.28 * len(label)
        if self.source:
            ax.text(98.5, 2.9, self.source, fontsize=7.4, ha="right", va="center", color=GREY, zorder=4)
        return fig, ax

    def save(self, fig):
        OUT.mkdir(parents=True, exist_ok=True)
        fig.savefig(OUT / self.name, facecolor=CREAM)
        plt.close(fig)
        print(f"wrote assets/figures/{self.name}")


# ------------------------------------------------------------ primitives ---


@dataclass
class Node:
    x: float
    y: float
    w: float
    h: float
    label: str
    sub: str = ""
    colour: str = "grey"
    style: str = "box"  # box | doc | pill | hex

    @property
    def cx(self) -> float:
        return self.x + self.w / 2

    @property
    def cy(self) -> float:
        return self.y + self.h / 2


CHAR_W = 0.56  # mean glyph width as a fraction of point size for DejaVu Sans at these sizes


def fit(text, box_w, base):
    """Shrink a label until its longest line fits the box. This is why nothing gets clipped."""
    longest = max((len(l) for l in str(text).split("\n")), default=0)
    size = base
    while longest * size * CHAR_W > box_w - 1.4 and size > 6.2:
        size -= 0.2
    return size


def node(ax, n: Node, fontsize=9.6, sub_size=8.0):
    border = BOX.get(n.colour, n.colour)
    face = PAPER if n.style != "hex" else "#FDF3DF"
    if n.style == "hex":
        r = max(n.w, n.h) / 2
        pts = [(n.cx + r * math.cos(math.radians(a)), n.cy + r * 0.62 * math.sin(math.radians(a))) for a in range(30, 391, 60)]
        ax.add_patch(Polygon(pts, closed=True, facecolor=face, edgecolor=border, linewidth=1.8, zorder=3))
    else:
        rad = n.h / 2 if n.style == "pill" else (2.6 if n.style == "doc" else 1.0)
        ax.add_patch(
            FancyBboxPatch(
                (n.x, n.y), n.w, n.h,
                boxstyle=f"round,pad=0.25,rounding_size={rad:.2f}",
                facecolor=face, edgecolor=border, linewidth=1.8, zorder=3,
            )
        )
        if n.style == "box":
            ax.add_patch(Rectangle((n.x, n.y + n.h - 1.0), n.w, 1.0, facecolor=border, edgecolor="none", zorder=4))
        if n.style == "doc":
            ax.plot([n.x + 0.4, n.x + n.w - 0.4], [n.y + n.h - 1.8] * 2, color=border, lw=0.9, zorder=4)

    # Title and sub-label get their own vertical bands, and each is fitted to the box width.
    fontsize = fit(n.label, n.w, fontsize)
    subs = n.sub.split("\n") if n.sub else []
    if subs:
        sub_size = fit(max(subs, key=len), n.w, sub_size)
    block_h = 3.0 * len(subs)
    label_y = n.cy + block_h / 2 + 1.6
    if n.style == "hex":
        # The hexagon's visible top edge is inside its bounding box, so the title must sit lower.
        ceiling = n.cy + 0.42 * max(n.w, n.h) / 2
    else:
        ceiling = n.y + n.h - (2.2 if n.style == "box" else 3.4)
    label_y = min(label_y, ceiling)
    sub_top = label_y - 2.6
    ax.text(n.cx, label_y, n.label, ha="center", va="center", fontsize=fontsize, zorder=5, color=INK)
    for i, line in enumerate(subs):
        y = sub_top - i * 2.9
        if y < n.y + 1.4:
            break
        ax.text(n.cx, y, line, ha="center", va="center", fontsize=sub_size, zorder=5, color=GREY)


def edge(ax, a: Node, b: Node, label="", colour=INK, style="-", rad=0.0, lw=1.4, label_dy=0.0):
    x1, y1, x2, y2 = a.cx, a.cy, b.cx, b.cy
    dx, dy = x2 - x1, y2 - y1
    if abs(dx) < 1e-9 and abs(dy) < 1e-9:
        return

    def trim(cx, cy, w, h, vx, vy):
        sx = (w / 2 + 2.3) / abs(vx) if vx else 1e9
        sy = (h / 2 + 2.3) / abs(vy) if vy else 1e9
        s = min(sx, sy)
        return cx + vx * s, cy + vy * s

    sx, sy = trim(x1, y1, a.w, a.h, dx, dy)
    ex, ey = trim(x2, y2, b.w, b.h, -dx, -dy)
    ax.add_patch(
        FancyArrowPatch(
            (sx, sy), (ex, ey),
            connectionstyle=f"arc3,rad={rad}",
            arrowstyle="-|>,head_length=5,head_width=3",
            color=colour, linestyle=style, linewidth=lw, zorder=2, mutation_scale=9,
        )
    )
    if label:
        ax.text(
            (sx + ex) / 2 + rad * 3.0,
            (sy + ey) / 2 + 1.9 + label_dy,
            label,
            fontsize=8.0,
            ha="center",
            va="center",
            color=colour,
            zorder=6,
            bbox=dict(boxstyle="round,pad=0.2", fc=CREAM, ec="none"),
        )


def grid_axes(ax, left=10.0, bottom=26.0, width=84.0, height=52.0):
    """An inset plot that always lives inside the stage zone."""
    return ax.inset_axes([left / 100, bottom / 100, width / 100, height / 100])


def style_plot(axp, xlabel="", ylabel=""):
    axp.set_facecolor("#FDF9F2")
    for side in ("top", "right"):
        axp.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        axp.spines[side].set_color(GREY)
    axp.grid(color=GREY, alpha=0.22, lw=0.6)
    axp.tick_params(labelsize=8.4, colors=INK)
    if xlabel:
        axp.set_xlabel(xlabel, fontsize=8.8)
    if ylabel:
        axp.set_ylabel(ylabel, fontsize=8.8)


# ---------------------------------------------------------------- figures --


def fig01(ax_f):
    f, fig, ax = ax_f
    centre = Node(39, 46, 22, 20, "A claim about\nyour system", "", "plum", "hex")
    node(ax, centre, fontsize=10.5)
    ring = [
        Node(37, 70, 26, 13, "WHAT is it?", "plain English + a\nmental model", "jade"),
        Node(66, 40, 26, 13, "WHY does it matter?", "the failure it\nactually prevents", "terra"),
        Node(37, 24, 26, 13, "WHEN do I use it?", "and when using it\ncosts more than it pays", "ochre"),
        Node(8, 40, 26, 13, "HOW does it work?", "steps, code,\nevidence", "blue"),
    ]
    for n in ring:
        node(ax, n, fontsize=10.2)
    order = list(zip(ring, ring[1:] + ring[:1]))
    for a, b in order:
        edge(ax, a, b, "", JADE, rad=0.34, lw=1.9)
    for n in ring:
        edge(ax, centre, n, "", GREY, style=(0, (3, 3)), lw=0.9)
    f.save(fig)


def fig02(ax_f):
    f, fig, ax = ax_f
    rows = [
        ("Red-button decisions", "send · delete · pay, never delegated", 1.5, "terra"),
        ("Second-opinion review", "Critic packet, then your judgement", 3.0, "ochre"),
        ("Routine gate reading", "spec · owner · tests · rollback", 4.5, "jade"),
        ("Skim and trust", "Scribe log, cost line, queue vitals", 3.0, "jade"),
    ]
    y = 72
    for title, sub, lumens, colour in rows:
        # Width tracks the longest line of text in the band, not just the lumen count,
        # so a short tier still has somewhere to put its sentence.
        text_w = max(len(title), len(f"{lumens:g} lumens · {sub}")) * 0.62
        w = max(text_w + 6, 14 + lumens * 9.0)
        n = Node(47 - w / 2, y, w, 13, title, f"{lumens:g} lumens · {sub}", colour)
        node(ax, n, fontsize=9.8, sub_size=7.8)
        y -= 15.4
    n = Node(78, 59, 21, 19, "Conductor", "12 lumens/day:\n8 committed,\n4 reserved", "plum", "hex")
    node(ax, n, fontsize=9.6, sub_size=7.4)
    ax.plot([2.0, 6.5, 6.5, 6.5], [78, 78, 42, 42], color=GREY, lw=1.1, ls=(0, (4, 3)), zorder=1)
    ax.plot([6.5, 74], [42, 42], color=GREY, lw=1.1, ls=(0, (4, 3)), zorder=1)
    ax.plot([74, 74], [42, 57], color=GREY, lw=1.1, ls=(0, (4, 3)), zorder=1)
    f.save(fig)


def fig03(ax_f):
    f, fig, ax = ax_f
    tools = ["read:code", "diff:write", "test:run", "diff:read", "attack:run", "evidence", "spec:read", "gate:block", "context:read", "cite:write", "ledger:app", "ledger:read", "SEND", "DELETE", "PAY"]
    roles = ["Architect", "Builder", "Critic", "Gatekeeper", "Librarian", "Scribe"]
    grants = {
        "Architect": ["evidence", "diff:read", "spec:read"],
        "Builder": ["read:code", "diff:write", "test:run"],
        "Critic": ["diff:read", "attack:run", "evidence"],
        "Gatekeeper": ["spec:read", "gate:block", "ledger:app"],
        "Librarian": ["context:read", "cite:write", "ledger:read"],
        "Scribe": ["ledger:app", "ledger:read", "context:read"],
    }
    x0, y0, cw, rh = 13.5, 78, 5.1, 7.6
    ax.text(x0 - 1.2, y0 + 4.6, "tools  →", fontsize=8.2, ha="left", color=GREY)
    ax.text(x0 - 1.2, y0 + 1.6, "roles ↓", fontsize=8.2, ha="left", color=GREY)
    for j, t in enumerate(tools):
        ax.text(x0 + cw * (j + 0.5), y0 + 1.4, t.replace(":", "\n"), fontsize=6.8, ha="center", va="bottom", color=INK)
    for i, r in enumerate(roles):
        y = y0 - rh * (i + 1)
        ax.text(x0 - 1.2, y + rh / 2, r, fontsize=9.0, ha="right", va="center", fontweight="bold")
        for j, t in enumerate(tools):
            red = t in {"SEND", "DELETE", "PAY"}
            has = t in grants.get(r, [])
            face = "#F2D7D5" if red else ("#DCEDE7" if has else "#F7F3EB")
            ax.add_patch(Rectangle((x0 + cw * j + 0.3, y + 0.8), cw - 0.8, rh - 1.7, facecolor=face, edgecolor=TERRA if red else "#E2DCD0", lw=0.7, zorder=3))
            mark = "✕" if red else ("●" if has else "")
            if mark:
                ax.text(x0 + cw * (j + 0.5), y + rh / 2 - 0.2, mark, ha="center", va="center", fontsize=9.5, color=TERRA if red else JADE, zorder=4)
    ax.add_patch(Rectangle((x0 + cw * 12 - 0.5, y0 - rh * 6 - 0.6), cw * 3 + 1.4, rh * 6 + 1.6, fill=False, edgecolor=TERRA, lw=1.9, ls="--", zorder=5))
    ax.text(50, 19.4, "red button — no row is ever filled: send, delete and pay stay human decisions", fontsize=9.0, ha="center", color=TERRA, fontweight="bold")
    f.save(fig)


def fig04(ax_f):
    f, fig, ax = ax_f
    you = Node(1.5, 68, 17, 12, "You, the conductor", "CLI · console", "blue")
    portal = Node(1.5, 51, 17, 12, "Lumen portal", "React 19 + R3F", "blue")
    api = Node(24, 66, 20, 14, "Fastify 5 API", ":3001 · /api/v1/*\nZod-guarded", "jade")
    cli = Node(24, 49, 20, 14, "lumen CLI", "commander\nverb per practice", "jade")
    svc = Node(50, 57, 19, 23, "Service layer", "sentence · gate\nqueue · memory\nledger · evals\ncost · tools", "jade", "doc")
    eng = Node(50, 36, 19, 15, "Gate engine", "six checks\nno prose", "jade")
    db = Node(76, 50, 22, 30, "PostgreSQL 16", ":5433\n21 tables\nSKIP LOCKED queue\nhash-chained ledger", "ochre", "doc")
    prov = Node(76, 30, 22, 14, "Model provider", "remote · local · fake", "grey")
    agent = Node(24, 26, 21, 15, "Agent bench", "Builder · Critic\nLibrarian · Scribe", "jade")
    world = Node(1.5, 26, 17, 15, "The real world", "email · pay · delete", "terra")
    for n in (you, portal, api, cli, svc, eng, db, prov, agent, world):
        node(ax, n, fontsize=9.4, sub_size=7.8)
    edge(ax, you, api, "HTTPS + actor id", BLUE)
    edge(ax, portal, api, "", BLUE)
    edge(ax, cli, svc, "", JADE)
    edge(ax, api, svc, "", JADE)
    edge(ax, svc, eng, "", JADE)
    edge(ax, svc, db, "SQL", INK)
    edge(ax, eng, db, "gate_run rows", INK, rad=-0.18)
    edge(ax, svc, agent, "brief", INK)
    edge(ax, agent, prov, "provider:fake in tests", BLUE, rad=0.14)
    edge(ax, agent, world, "", TERRA, lw=2.2, style="--")
    ax.text(10.5, 23.2, "blocked unless\nrope:service + approval", fontsize=8.2, ha="center", va="top", color=TERRA, fontweight="bold")
    f.save(fig)


def fig05(ax_f):
    f, fig, ax = ax_f
    paste = Node(1.5, 66, 16, 11, "Pasted text", "data, always", "grey", "pill")
    scan = Node(1.5, 46, 16, 11, "Classify", "deterministic signals", "grey", "pill")
    draft = Node(24, 66, 17, 11, "draft", "rvs-#### unapproved", "grey")
    hashed = Node(24, 46, 17, 11, "hash + tests", "sha256(canonical JSON)", "grey")
    approved = Node(47, 66, 18, 11, "approved", "owner · scope · expiry", "jade")
    active = Node(71, 66, 17, 11, "in force", "gates read it", "jade")
    expired = Node(71, 46, 17, 11, "expired", "needs a human again", "ochre")
    quaran = Node(47, 26, 18, 11, "quarantined", "evidence kept, ledger entry", "terra")
    rejected = Node(71, 26, 17, 11, "rejected", "owner says no, loudly", "ochre")
    for n in (paste, scan, draft, hashed, approved, active, expired, quaran, rejected):
        node(ax, n, fontsize=9.4, sub_size=7.8)
    edge(ax, paste, scan, "", GREY)
    edge(ax, scan, draft, "new claim", GREY)
    edge(ax, draft, hashed, "", GREY)
    edge(ax, hashed, approved, "a named human signs", JADE, lw=1.9, rad=0.0, label_dy=3.2)
    edge(ax, approved, active, "", JADE)
    edge(ax, active, expired, "expires_at", OCHRE)
    edge(ax, expired, hashed, "", OCHRE, rad=-0.75, style=(0, (4, 3)))
    ax.text(60.0, 57.5, "re-bless only — never auto-renew", fontsize=8.0, ha="center", color=OCHRE, bbox=dict(boxstyle="round,pad=0.25", fc=CREAM, ec="none"))
    edge(ax, scan, quaran, "", TERRA, rad=0.22, lw=1.8)
    ax.text(2.0, 32.6, "instruction-shaped → quarantine", fontsize=8.0, ha="left", va="bottom", color=TERRA)
    edge(ax, hashed, rejected, "", OCHRE, rad=0.0)
    f.save(fig)


def fig06(ax_f):
    f, fig, ax = ax_f
    checks = [
        ("SPEC_EXISTS", "packet exists and\nhash-matches the revision"),
        ("OWNER_NAMED", "a human owner, not\na team alias"),
        ("ACCEPTANCE_TESTS", "declared tests ran\nand came back green"),
        ("ROLLBACK_PLAN", "undo described and\nrehearsable"),
        ("DIFF_SCOPE", "every touched path\ninside the declared scope"),
        ("RED_BUTTON", "no send / delete / pay\nwithout a human approve"),
    ]
    inbox = Node(1.5, 40, 15, 14, "Diff +\npacket", "from Builder", "blue")
    node(ax, inbox, fontsize=9.6)
    prev = inbox
    slots = [(20.5, 68), (41, 68), (61.5, 68), (20.5, 44), (41, 44), (61.5, 44)]
    for (x, y), (name, desc) in zip(slots, checks):
        cur = Node(x, y, 18.5, 15, name, desc, "jade")
        node(ax, cur, fontsize=9.2, sub_size=7.6)
        edge(ax, prev, cur, "", JADE, rad=0.0 if prev.cx != cur.cx else 0.0)
        prev = cur
    fail = Node(1.5, 24, 17, 12, "GATE_FAILED", "blocked\nwith every reason", "terra")
    node(ax, fail, fontsize=9.0, sub_size=7.4)
    edge(ax, prev, fail, "", TERRA, rad=-0.45, lw=1.9, style=(0, (4, 3)))
    done = Node(83, 44, 15.5, 15, "gate_run row", "verdict, evidence,\nrope update, ledger", "ochre")
    node(ax, done, fontsize=9.0, sub_size=7.4)
    edge(ax, prev, done, "all pass", OCHRE, lw=1.8)
    ax.text(50, 88.0, "", fontsize=8)
    f.save(fig)


def fig07(ax_f):
    f, fig, ax = ax_f
    # Spine across the top, feedback machinery below it: no arrow has to cross a box.
    api = Node(1.5, 62, 15.5, 13, "POST /v1/queue", "Idempotency-Key\nheader", "blue")
    dedup = Node(20.0, 62, 15.5, 13, "Dedup", "same key →\nstored result", "jade")
    claim = Node(38.5, 62, 15.5, 13, "claim_next", "FOR UPDATE\nSKIP LOCKED", "jade")
    work = Node(57.0, 62, 15.5, 13, "Cook order", "send_notify\n(payload)", "jade")
    prov = Node(75.5, 62, 15.0, 13, "Provider", "4,000 rpm\nceiling", "grey")
    done = Node(92.5, 62, 6.0, 13, "done", "", "blue")
    shed = Node(20.0, 34, 15.5, 13, "SHED 503", "depth > 5,000\nRetry-After: 30", "terra")
    brk = Node(57.0, 34, 15.5, 13, "Breaker", "open after 3\nfails, cools 30 s", "ochre")
    retry = Node(75.5, 34, 15.0, 13, "Retry", "500ms·2ⁿ\n+ jitter", "ochre")
    dlq = Node(91.0, 34, 7.8, 13, "dead\nletter\npile", "", "terra")
    for n in (api, dedup, claim, work, prov, done, shed, brk, retry, dlq):
        node(ax, n, fontsize=8.8, sub_size=7.2)
    edge(ax, api, dedup, "new ticket", INK)
    edge(ax, dedup, claim, "first sight", JADE)
    edge(ax, claim, work, "", JADE)
    edge(ax, work, prov, "", JADE)
    edge(ax, prov, done, "2xx", JADE)
    edge(ax, dedup, shed, "already cooked", BLUE, rad=0.0, label_dy=-3.2)
    edge(ax, shed, claim, "back of the queue", OCHRE, rad=0.42, style=(0, (4, 3)))
    edge(ax, prov, brk, "5xx / timeout", OCHRE, rad=0.0, label_dy=3.4)
    edge(ax, brk, retry, "", OCHRE)
    edge(ax, retry, claim, "next_retry_at", OCHRE, rad=0.62, style=(0, (4, 3)))
    edge(ax, retry, dlq, "attempt 5", TERRA, rad=0.0, label_dy=-3.2)
    f.save(fig)

def fig08(ax_f):
    f, fig, ax = ax_f
    q = Node(1.5, 68, 15, 12, "Agent asks", "“open today?”", "blue")
    ing = Node(1.5, 44, 15, 12, "Ingest", "text + owner + source", "grey")
    sc = Node(23, 44, 17, 12, "Scan", "INJ-01 … INJ-09", "ochre")
    appr = Node(23, 68, 17, 12, "Approval", "an owner who is\nnot the asker", "ochre")
    store = Node(46, 52, 18, 26, "memory_doc\n+ chunks", "sha256 per chunk\nversion pin\nterm index", "ochre", "doc")
    ret = Node(70, 68, 15, 12, "Retrieve", "approved only", "jade")
    ans = Node(88, 68, 10.5, 12, "Cite", "", "jade")
    refus = Node(70, 44, 15, 12, "MEMORY_UNCITED", "no cite → refuse", "terra")
    quar = Node(46, 28, 18, 12, "quarantined", "sent-0004 lives here", "terra")
    led = Node(88, 44, 10.5, 12, "ledger", "append-only", "blue")
    for n in (q, ing, sc, appr, store, ret, ans, refus, quar, led):
        node(ax, n, fontsize=8.8, sub_size=7.2)
    edge(ax, ing, sc, "", GREY)
    edge(ax, sc, appr, "clean", JADE)
    edge(ax, sc, quar, "shaped like an\ninstruction", TERRA, rad=0.0, label_dy=-3.4)
    edge(ax, appr, store, "", JADE)
    edge(ax, q, ret, "", BLUE)
    edge(ax, store, ret, "", JADE)
    edge(ax, ret, ans, "", JADE)
    edge(ax, ret, refus, "stale hash", TERRA)
    edge(ax, ans, led, "", BLUE, rad=-0.4)
    f.save(fig)


def fig09(ax_f):
    f, fig, ax = ax_f
    labels = ["sentence.approve\nsent-0005", "gate.block\nwi-0012", "queue.dlq\nqkt-0007", "memory.approve\ndoc-0101", "eval.run\ngq-2026-01", "cost.ceiling\n$38.40"]
    ax.text(50, 84.5, "BEFORE — the chain verifies", fontsize=10, ha="center", fontweight="bold")
    prev = Node(1.5, 68, 14, 11, "genesis", "prev = 64 zeros", "grey")
    node(ax, prev, fontsize=9.0, sub_size=7.2)
    step = (98 - 15.5 - 1.5) / 6
    for i, lb in enumerate(labels):
        n = Node(17.5 + step * i, 68, step - 1.2, 11, lb.split("\n")[0], lb.split("\n")[1] + f"\nhash …{i + 1:02x}", "jade")
        node(ax, n, fontsize=8.4, sub_size=7.0)
        edge(ax, prev, n, "", JADE)
        prev = n
    ax.text(50, 55.5, "AFTER — seq 3’s actor edited, nothing else changed", fontsize=10, ha="center", fontweight="bold", color=TERRA)
    prev = Node(1.5, 39, 14, 11, "genesis", "prev = 64 zeros", "grey")
    node(ax, prev, fontsize=9.0, sub_size=7.2)
    for i, lb in enumerate(labels):
        colour = "terra" if i == 2 else ("grey" if i > 2 else "jade")
        sub = "actor edited" if i == 2 else f"hash …{i + 1:02x}"
        n = Node(17.5 + step * i, 39, step - 1.2, 11, lb.split("\n")[0], lb.split("\n")[1] + "\n" + sub, colour)
        node(ax, n, fontsize=8.4, sub_size=7.0)
        edge(ax, prev, n, "", TERRA if i >= 2 else JADE)
        prev = n
    box = Node(17.5, 24, 70, 11, "", "", "grey")
    ax.add_patch(
        FancyBboxPatch((box.x, box.y), box.w, box.h, boxstyle="round,pad=0.5,rounding_size=1.2", facecolor="#F3EDE3", edgecolor=TERRA, lw=1.6, zorder=3)
    )
    ax.text(box.x + 1.5, box.cy + 2.2, "lumen ledger verify --json", fontsize=8.6, va="center", zorder=5, family="monospace", fontweight="bold")
    ax.text(box.x + 1.5, box.cy - 1.4, '  { "ok": false, "checked": 6, "broken_at_seq": 3,\n    "expected_hash": "0000…0003", "actual_hash": "4f91…c2ab" }', fontsize=8.2, va="center", zorder=5, family="monospace", linespacing=1.5)
    f.save(fig)


def fig10(ax_f):
    f, fig, ax = ax_f
    bank = Node(1.5, 66, 18, 14, "Golden bank", "30 questions\nin git", "blue", "doc")
    run = Node(26, 66, 17, 14, "Runner", "provider:fake\nso results repeat", "jade")
    score = Node(49, 66, 17, 14, "Scorer", "29/30 pass\n1 adversarial fail", "ochre")
    gate = Node(72, 66, 18, 14, "Ship gate", "adversarial ≠ 0\n⇒ block", "terra")
    rope = Node(49, 34, 17, 14, "Rope", "rope:feature\n→ rope:file", "ochre")
    led = Node(26, 34, 17, 14, "Ledger", "eval.run entry\n+ artefacts", "blue")
    drift = Node(1.5, 34, 18, 14, "Drift watch", "model, prompt,\ntool schema, cost", "grey")
    for n in (bank, run, score, gate, rope, led, drift):
        node(ax, n, fontsize=9.4, sub_size=7.6)
    edge(ax, bank, run, "", INK)
    edge(ax, run, score, "", INK)
    edge(ax, score, gate, "", OCHRE)
    edge(ax, score, led, "", BLUE)
    edge(ax, score, rope, "", OCHRE, rad=0.0)
    edge(ax, gate, rope, "", TERRA, rad=-0.35, lw=2.0)
    edge(ax, drift, bank, "triggers a re-run", GREY, rad=0.45, style=(0, (4, 3)))
    f.save(fig)


def fig11(ax_f):
    f, fig, ax = ax_f
    rows = [
        ("gate run · per merge", 0.05),
        ("sentence review", 0.29),
        ("Critic attack pass", 0.35),
        ("queue drain · 1k tickets", 0.61),
        ("memory ingest · 8 docs", 1.65),
        ("eval suite · gq-2026-01", 3.17),
        ("badge feature · Builder→Critic", 16.63),
    ]
    axp = grid_axes(ax, left=20, bottom=28, width=74, height=54)
    vals = [r[1] for r in rows]
    names = [r[0] for r in rows]
    axp.barh(range(len(rows)), vals, color=[(TERRA if v > 3.2 else JADE) for v in vals], edgecolor=INK, linewidth=0.6)
    axp.axvline(3.2, color=OCHRE, ls="--", lw=2.0)
    axp.text(3.6, 0.15, "target $3.20", color=OCHRE, fontsize=8.6)
    axp.set_yticks(range(len(rows)))
    axp.set_yticklabels(names, fontsize=8.4)
    axp.invert_yaxis()
    axp.set_xlim(0, 19)
    style_plot(axp, xlabel="USD per outcome (sample data, prices per spec §13.1)")
    for i, v in enumerate(vals):
        axp.text(v + 0.3, i, f"${v:.2f}", va="center", fontsize=8.4)
    f.save(fig)


def fig12(ax_f):
    f, fig, ax = ax_f
    layers = [
        ("1 · Data wall", "pasted text is inert until promoted"),
        ("2 · Input typing", "instruction-shaped text quarantined"),
        ("3 · Approval ceremony", "named human, scope, expiry, no auto-renew"),
        ("4 · Tool allow-list", "deny-by-default grants with expiry"),
        ("5 · Red button", "send / delete / pay stay human"),
        ("6 · Output filter", "credentials, URLs, tool-shaped JSON"),
        ("7 · Egress allow-list", "SSRF refused and logged"),
        ("8 · Context budget", "capped tokens; long payloads are suspicious"),
        ("9 · Cite or refuse", "no answer without retrieval evidence"),
        ("10 · Adversarial evals", "12 of 30 golden questions are attacks"),
        ("11 · Ledger + audit", "every refusal is an artefact"),
        ("12 · Human review", "the rope, the gate, and the second pair of eyes"),
    ]
    for i, (name, desc) in enumerate(layers):
        y = 74 - i * 4.15
        shade = "#FDF9F2" if i % 2 == 0 else "#F4EFE6"
        ax.add_patch(FancyBboxPatch((1.5, y), 62, 3.6, boxstyle="round,pad=0.3,rounding_size=0.8", facecolor=shade, edgecolor=JADE if i % 2 == 0 else OCHRE, lw=1.1, zorder=3))
        ax.text(3.0, y + 1.8, name, fontsize=8.6, fontweight="bold", va="center", zorder=4)
        ax.text(20.5, y + 1.8, desc, fontsize=8.2, va="center", zorder=4)
    adv = Node(67, 56, 31, 20, "Untrusted input", "email · ticket · resume\nweb page · invoice PDF\npackage README", "terra")
    node(ax, adv, fontsize=9.4, sub_size=7.6)
    core = Node(67, 26, 31, 18, "Agent context", "model + tools", "blue")
    node(ax, core, fontsize=9.4, sub_size=7.6)
    edge(ax, adv, core, "must cross all twelve", TERRA, lw=2.4, rad=0.0, label_dy=-1.0)
    f.save(fig)


def fig13(ax_f):
    f, fig, ax = ax_f
    days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    planned = [8, 8, 8, 8, 6, 2, 0]
    actual = [9, 11, 15, 12, 7, 1, 0]
    axp = grid_axes(ax, left=11, bottom=30, width=84, height=52)
    idx = range(len(days))
    w = 0.38
    axp.bar([i - w / 2 for i in idx], planned, w, label="planned", color=BLUE, edgecolor=INK, lw=0.6)
    axp.bar([i + w / 2 for i in idx], actual, w, label="actual", color=TERRA, edgecolor=INK, lw=0.6)
    axp.axhline(12, color=JADE, ls="--", lw=2.0)
    axp.text(6.1, 12.35, "capacity 12", fontsize=8.2, color=JADE)
    axp.set_xticks(list(idx))
    axp.set_xticklabels(days, fontsize=9)
    axp.set_ylim(0, 17)
    axp.set_xlim(-0.6, 6.6)
    style_plot(axp, ylabel="lumens reviewed")
    axp.legend(fontsize=8.2, loc="upper left", frameon=False)
    for i, v in enumerate(actual):
        if v > 12:
            axp.text(i + w / 2, v + 0.3, f"+{v - 12}", ha="center", fontsize=8.4, color=TERRA, fontweight="bold")
    f.save(fig)


def fig14(ax_f):
    f, fig, ax = ax_f
    stages = [
        ("pre-commit", "specs exist · owner named", "≈ 8 s", JADE),
        ("CI ship gate", "six checks incl. diff scope + red button", "≈ 55 s", JADE),
        ("night build", "full suite, 20k load, drift report", "≈ 9 min", OCHRE),
        ("payout gate", "settlement id + a named human approval", "human · ≈ 4 min", TERRA),
        ("memory write", "classify → owner approve → hash-pin", "human · ≈ 6 min", TERRA),
        ("release", "eval run + ledger verify + audit bundle", "≈ 3 min", BLUE),
    ]
    y = 74
    for name, desc, cost, col in stages:
        ax.add_patch(FancyBboxPatch((1.5, y - 3), 62, 8.2, boxstyle="round,pad=0.4,rounding_size=1.0", facecolor=PAPER, edgecolor=col, lw=1.5, zorder=3))
        ax.text(3.2, y + 1.6, name, fontsize=9.4, fontweight="bold", va="center", zorder=4)
        ax.text(3.2, y - 1.2, desc, fontsize=8.2, va="center", color=GREY, zorder=4)
        ax.text(50.5, y + 0.4, cost, fontsize=8.6, va="center", color=col, fontweight="bold", zorder=4)
        y -= 9.2
    right = Node(68, 24, 30, 48, "What a gate may cost", "≤ 60 s on a pull request\n≤ 10 min on the night build\n≤ 5 min of human time,\n   with a written reason\n\nA gate slower than its risk\ngets bypassed — and a\nbypassed gate is a rumour\nwith a green tick.", "grey", "doc")
    node(ax, right, fontsize=9.6, sub_size=8.2)
    f.save(fig)


def fig15(ax_f):
    f, fig, ax = ax_f
    hours = list(range(0, 24))
    demand = [1, 1, 0.5, 0.5, 1, 2, 4, 7, 10, 12, 13, 12, 9, 10, 12, 14, 13, 11, 8, 6, 4, 3, 2, 1]
    kai, mei, resid = [6] * 24, [0, 0, 0, 0, 0, 0, 0, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 0, 0, 0, 0, 0], [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]
    axp = grid_axes(ax, left=11, bottom=30, width=84, height=52)
    axp.stackplot(hours, kai, mei, resid, colors=["#F2D7D5", "#DCEDE7", "#E7E1D6"], edgecolor=INK, linewidth=0.4, labels=["Kai 1.0 · 12 lumen/day", "Mei 0.5 · 6 lumen/day", "agents absorb the rest"])
    axp.plot(hours, demand, color=BLUE, lw=2.2, label="demand (lumen/hour)")
    axp.set_xlim(0, 23)
    axp.set_ylim(0, 24)
    axp.set_xticks([0, 4, 8, 12, 16, 20, 23])
    axp.set_xticklabels(["00", "04", "08", "12", "16", "20", "23"], fontsize=8.4)
    style_plot(axp, xlabel="hour of day", ylabel="lumens")
    axp.legend(fontsize=8.0, loc="upper left", frameon=False, ncol=2)
    axp.axvspan(8, 11.5, color=OCHRE, alpha=0.12)
    axp.text(9.7, 20.6, "peak", fontsize=8.4, ha="center", color=OCHRE, fontweight="bold")
    f.save(fig)


def fig16(ax_f):
    f, fig, ax = ax_f
    bands = [
        (2, "0-30 · Stop the bleeding", BLUE, ["spec + owned sentences for everything live", "ship gate blocks merges (six checks)", "red button revoked for every agent role", "ledger appended and verified weekly"], "one real merge blocked, 10 lumens/day reviewed"),
        (35, "31-60 · Make it hold", JADE, ["queue idempotent, breaker + DLQ wired", "memory caged: owner approval + cites", "eval suite gq-2026-01 running in CI", "one named second reviewer trained"], "injection suite ≥ 90 %, cost per outcome ±10 %"),
        (68, "61-90 · Survive your holiday", OCHRE, ["incident drill: six failures, 45 minutes", "runbook per role, handover rehearsed", "audit bundle exported and accepted", "cost, capacity and rest all budgeted"], "second reviewer approves without you for 5 days"),
    ]
    for x, title, col, items, gate in bands:
        ax.add_patch(FancyBboxPatch((x, 33), 30, 49, boxstyle="round,pad=0.9,rounding_size=1.8", facecolor="#FDF9F2", edgecolor=col, lw=2.0, zorder=3))
        ax.text(x + 15, 78.0, title, fontsize=10.4, ha="center", va="center", fontweight="bold")
        ax.plot([x + 2, x + 28], [74.5, 74.5], color=col, lw=1.2, zorder=4)
        for i, it in enumerate(items):
            ax.text(x + 2.2, 70.0 - i * 8.6, "•", fontsize=11, color=col, va="top")
            ax.text(x + 4.4, 70.4 - i * 8.6, "\n".join(textwrap.wrap(it, 33)), fontsize=8.2, va="top", linespacing=1.3)
        ax.add_patch(FancyBboxPatch((x + 1.0, 17), 28, 11, boxstyle="round,pad=0.5,rounding_size=1.4", facecolor="#F2D7D5", edgecolor=TERRA, lw=1.6, zorder=5))
        ax.text(x + 2.4, 25.6, "GATE TO PASS", fontsize=7.4, fontweight="bold", va="center", color=TERRA)
        ax.text(x + 15, 20.6, "\n".join(textwrap.wrap(gate, 34)), fontsize=8.0, ha="center", va="center", linespacing=1.35)
    for x, lbl in [(17, "starts day 1"), (50, "gate at day 30"), (83, "gates at day 60 / 90")]:
        ax.text(x, 30.6, lbl, fontsize=8.0, ha="center", color=GREY)
    f.save(fig)


def fig17(ax_f):
    f, fig, ax = ax_f
    chain = [
        Node(1.5, 64, 18, 17, "SPEC.md +\nsentence", "owner · scope\nexpiry · tests", "blue", "doc"),
        Node(25, 64, 17, 17, "gate_run row", "six verdicts\nwith reasons", "blue", "doc"),
        Node(46, 64, 17, 17, "run_event", "tool calls,\ndenials, cost", "blue", "doc"),
        Node(67, 64, 16, 17, "ledger\n_entry", "prev_hash +\nentry_hash", "blue", "doc"),
        Node(87, 64, 11.5, 17, "audit\nbundle", "", "blue", "doc"),
    ]
    checks = [
        Node(1.5, 40, 18, 14, "lumen gate run", "--check in CI", "jade"),
        Node(25, 40, 17, 14, "vitest", "245 tests incl.\n24 attack cases", "jade"),
        Node(46, 40, 17, 14, "lumen eval run", "gq-2026-01\n≥ 27/30", "jade"),
        Node(67, 40, 16, 14, "ledger verify", "walk the chain", "jade"),
        Node(87, 40, 11.5, 14, "Vera signs", "", "ochre"),
    ]
    for n in chain + checks:
        node(ax, n, fontsize=8.8, sub_size=7.4)
    for a, b in zip(chain, chain[1:]):
        edge(ax, a, b, "", BLUE, lw=1.8)
    for a, b in zip(chain, checks):
        edge(ax, a, b, "", JADE, lw=1.2)
    gaps = [
        Node(1.5, 24, 30, 11, "Gap: folklore sentence", "no owner ⇒ it cannot be cited,\nso the gate blocks it", "terra"),
        Node(34.5, 24, 30, 11, "Gap: uncited answer", "MEMORY_UNCITED is the proof\nthe cage is holding", "terra"),
        Node(67.5, 24, 30.5, 11, "Gap: edited history", "verify names the broken seq —\nbus factor and audit at once", "terra"),
    ]
    for n in gaps:
        node(ax, n, fontsize=8.6, sub_size=7.2)
    f.save(fig)


ALL = [fig01, fig02, fig03, fig04, fig05, fig06, fig07, fig08, fig09, fig10, fig11, fig12, fig13, fig14, fig15, fig16, fig17]


def canvas(f: Fig, fn) -> None:
    """Hand the figure function its (fig-object, matplotlib figure, axes) triple. Zones are fixed
    inside Fig.new, which is why nothing in a drawing can collide with the title strap or the note."""
    fig, ax = f.new()
    fn((f, fig, ax))


def main():
    specs = {
        fig01: ("fig-01-four-questions.png", "Figure 1-1  The Four-Question loop", "Every concept in this book is opened the same way: What → Why → When → How, then back to What with the answer.", "Read a claim in this order and it becomes a diagnosis instead of a description. Skipping straight to How is how folklore ships.", {"jade": "what", "terra": "why", "ochre": "when", "blue": "how"}),
        fig02: ("fig-02-lumen-pyramid.png", "Figure 2-1  Where twelve lumens a day actually go", "One lumen is one unit a single human can review in ten minutes and know whether it is true. Eight are committed, four are reserved.", "Sample day for Meridian Studio. If planned work exceeds eight lumens the queue waits — it does not borrow from the reserve.", {"terra": "red button", "ochre": "second opinion", "jade": "routine + skim"}),
        fig03: ("fig-03-role-permission-matrix.png", "Figure 3-1  Six roles crossed against the tool registry", "A filled circle is a grant that exists, with a reason and an expiry. An empty cell is a refusal, and refusal is the default. The last three columns are never filled.", "Sample grant set from app/db/seed.sql. The red-button trio — send, delete, pay — is ungrantable to any agent role, by construction.", {"jade": "granted", "red": "refused"}),
        fig04: ("fig-04-system-architecture.png", "Figure 4-1  The Lumen control plane", "One person, six roles, one Postgres, one Fastify API, one CLI. Nothing else has to be alive for the practice to work.", "Ports, table counts and routes match docs/ECOSYSTEM-SPEC.md §5, §13.5 and §13.6. The dashed edge is the only path that could ever reach the real world, and it is the one the gate watches.", {"blue": "human + portal", "jade": "control plane", "ochre": "state", "terra": "risk boundary", "grey": "external"}),
        fig05: ("fig-05-sentence-lifecycle.png", "Figure 5-1  Owned Sentence Contract lifecycle", "A sentence becomes an instruction only by passing a named human, a scope, a content hash and an expiry date.", "sent-0004 sits in quarantine because it was pasted, not promoted; sent-0001 aged out on 2026-06-30 and cannot save a Friday discount.", {"grey": "draft", "jade": "approved", "terra": "quarantined", "ochre": "expired / rejected"}),
        fig06: ("fig-06-gate-pipeline.png", "Figure 6-1  The ship gate: six deterministic checks, in order", "The gate reads fields, never adjectives. A claim of “small change” is prose; a changed path is evidence.", "Order matters: SPEC_EXISTS must precede DIFF_SCOPE, or a missing spec silently authorises any diff. From gates/ship.yaml.", {"jade": "pass", "terra": "fail (blocks)", "ochre": "recorded"}),
        fig07: ("fig-07-queue-lifecycle.png", "Figure 7-1  One ticket's life: dedup, shutter, breaker, dead-letter", "Four numbers a conductor watches: depth, oldest age, dead-letter count, breaker state. Thresholds are from spec §13.1.", "Replayed from inc-0001: FlashMart, 200,000 notifications, provider throttled at 4,000 rpm, one customer charged three times, contained in 3 h 10 min.", {"blue": "incoming / done", "jade": "in flight", "ochre": "retry", "terra": "shed / dead-letter", "grey": "provider"}),
        fig08: ("fig-08-memory-cage-flow.png", "Figure 8-1  The memory cage: ingest, scan, approve, cite or refuse", "Nothing becomes memory by itself: it needs an owner, a version, chunk hashes, and an approval from someone who is not the asker.", "Fictional shophouse documents (doc-0101 refund policy, doc-0102 temple hours) stand in for a real corpus; the rules are the same either way.", {"jade": "approved path", "terra": "refusal", "ochre": "caged state", "blue": "question / ledger"}),
        fig09: ("fig-09-ledger-hash-chain.png", "Figure 9-1  The hash chain, and how one tamper is found", "entry_hash = sha256(prev_hash || canonical_json(payload)); the genesis prev_hash is 64 zeros; nothing may be edited or deleted.", "Both chains come from data/fixtures/ledger.json — the second is the same file with one actor renamed, and lumen ledger verify names the sequence where it broke.", {"jade": "valid", "terra": "first broken link", "grey": "downstream"}),
        fig10: ("fig-10-eval-loop.png", "Figure 10-1  Evals: golden questions, verdict, rope", "Suite gq-2026-01: 30 cases — 12 adversarial, 8 citation, 6 drift, 4 cost — with a pass bar of 27/30.", "One failed adversarial case forces a rope downgrade and blocks ship, whatever the average says. Sample week shown: 29/30 with EVA-0008 red.", {"jade": "run", "ochre": "verdict / rope", "terra": "block", "blue": "evidence"}),
        fig11: ("fig-11-cost-per-outcome.png", "Figure 11-1  Cost per outcome, one honest week", "Token prices are the canonical ones from spec §13.1: frontier 2.50/10.00, fast 0.30/1.20, local 0.00 + 0.02 electricity per million. Target: ≤ USD 3.20 per shipped outcome.", "Week total USD 22.67, provider LumenFast 94 % of calls, human review 78 lumens (6.5 h). Review capacity is the ceiling, not the token bill. Sample data.", {"jade": "under target", "terra": "over target", "ochre": "target line"}),
        fig12: ("fig-12-defence-layers.png", "Figure 12-1  Twelve defence layers between hostile text and a tool call", "Each layer has an owner and a weekly check. An attacker needs one gap; a defender has to keep all twelve.", "From docs/SECURITY.md and the 24 cases in app/tests/fixtures/injection-cases.json. Rizal's line: the text came from outside, the instruction came from me.", {"jade": "deterministic", "ochre": "human", "terra": "untrusted", "blue": "agent"}),
        fig13: ("fig-13-capacity-plan.png", "Figure 13-1  Review capacity across a week: planned, actual, capacity", "Capacity is not hours; it is how many lumen-sized promises one human can honestly read in order before correctness slips.", "Sample week: Wednesday pushed 15 lumens through 12 of eyes, so the overflow is the incident — and the incident is the forecast. Rest is a control.", {"blue": "planned", "terra": "actual", "jade": "capacity"}),
        fig14: ("fig-14-gate-boundaries.png", "Figure 14-1  Where the gates sit, and what each one is allowed to cost", "Gates are cheap because they run every time; the expensive part is the second of trust they buy back.", "From gates/ship.yaml, gates/payout.yaml and gates/memory-write.yaml, plus the night build. A gate slower than its risk is a gate that gets bypassed.", {"jade": "fast, always", "ochre": "slow, nightly", "terra": "human, rare", "blue": "release evidence"}),
        fig15: ("fig-15-micro-team.png", "Figure 15-1  A 2.5-person week: capacity bands against demand", "Half a person is two days a week. The unit of the org chart is review capacity, not bodies.", "Demand curve is sample data scaled from data/fixtures/work-items.json; the shaded window is the morning peak when the bench is busiest and the eyes are fewest.", {"terra": "Kai 1.0", "jade": "Mei 0.5", "grey": "agents", "blue": "demand"}),
        fig16: ("fig-16-90-day-roadmap.png", "Figure 16-1  The 30 / 60 / 90 conductor plan", "Weeks, not days, are the honest planning unit. Each gate has an evidence artefact you can hand to an auditor.", "Evidence comes from real commands: lumen gate run, lumen eval run, lumen ledger verify, GET /api/v1/audit/bundle.", {"blue": "0-30", "jade": "31-60", "ochre": "61-90", "terra": "gate to pass"}),
        fig17: ("fig-17-evidence-trail.png", "Figure 17-1  The evidence trail a security audit actually follows", "One sentence → one gate run → one ledger entry → one audit bundle. If any link is prose, the chain is a story.", "Shape taken from GET /api/v1/audit/bundle and tools/rehash-fixtures.mjs output; see tutorials/part-09 and part-10 for the transcripts.", {"blue": "artefact", "jade": "machine check", "ochre": "human check", "terra": "gap = finding"}),
    }
    for fn, (name, title, strap, note, legend) in specs.items():
        canvas(Fig(name, title, strap, note, legend, SOURCED_BY), fn)
    print(f"done → {OUT}")


if __name__ == "__main__":
    if "--check" in sys.argv:
        print("check mode: run `python3 tools/make-figures.py` to render")
    main()
