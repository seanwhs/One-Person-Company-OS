# Contributing

*The One-Person Company OS* (Draft Edition) is a kit with four deliverables that have to agree with each
other. This file is about keeping them agreeing: how to add a chapter, a tutorial part, a lab or a figure;
what the prose must sound like; which commands to run before you push; and the four synchronisation rules
that make the ecosystem one artefact instead of four that drift.

Start by reading [`docs/ECOSYSTEM-SPEC.md`](./docs/ECOSYSTEM-SPEC.md). It is the single source of truth
for titles, names, paths, schemas, identifiers, numbers, colours and cross-links. **If your change disagrees
with that file, the spec wins.**

---

## 1. Ground rules

| Rule | What it means in practice |
|---|---|
| The spec is the authority | never invent an alternate spelling of a table, env var, endpoint, id prefix or colour; if a name must change, change `docs/ECOSYSTEM-SPEC.md` in the same pull request |
| `lumen` vs **Lumen** | lowercase = the unit of reviewable work; capital-L = the product. Never mix them in one sentence |
| No placeholders | no `TODO`, no `…` standing in for content, no "rest of the code is unchanged", no "insert your own". Every listing complete and runnable |
| No unowned data claims | any table, listing or figure whose values are invented says so in prose: *"The values in Listing 9-2 are sample data generated for this kit."* |
| Never mention drafts | no "new in this edition", "updated for 2026", "as before", "we previously covered"; no changelog voice in the books |
| Define inline | every term is explained in plain English in the sentence where it first appears. The reader is smart and is not a mind-reader |
| Verified commands only | if you quote a command's output, you ran it. If you cannot run it (a step needs Docker, or a verb Part 11 has not landed), say which |

---

## 2. What lives where, and who may change it

| Area | Contents | Notes |
|---|---|---|
| `books/src/main-book/` | Book 1 chapters `00-front-matter.md` … `17-appendices.md` | one file per chapter; numbered prefix is load-bearing for the builder and the portal |
| `books/src/workbook/` | Book 2 phases `00-front-matter.md` … `06-answer-keys.md` | Lab 0–15 live here, one `# Lab N — Title` H1 per lab |
| `books/*.docx` | built output | never hand-edit; rebuild with `node tools/build-books.mjs` (pending in this checkout) |
| `tutorials/` | `part-00…part-11` plus `README.md` | the build series; listings must match `app/` byte for byte |
| `app/` | the reference implementation | spec §4.1/§5/§13 are its contract; `tests/` prove it |
| `website/` | the portal; `src/features/sim/` + `src/lib/sim/` are the simulator | two owners, one boundary: the sim imports shared UI only from `@/components/ui/*` (spec §13.7) |
| `data/`, `gates/`, `assets/` | sample data, gate files, artwork | artwork paths are fixed by spec §9's registry; an image outside that table is rejected by the linter |
| `docs/`, root files, `.github/` | the reference documents, README, LICENSE, CONTRIBUTING, CI | these are the files this repository calls "the reference layer" |

---

## 3. Adding content

### 3.1 A Book 1 chapter

1. Create `books/src/main-book/NN-slug.md` (zero-padded, kebab-case slug).
2. Structure, exactly (spec §8 rule 1): a 120–220 word vignette using the §2 cast →
   `## The Four Questions` containing `### What it is`, `### Why it matters`,
   `### When to use it — and when not to`, `### How it works in practice` → the teaching body →
   `## Deep Dive & Reference` → `## Do This Before the Next Chapter` with five numbered actions → a final
   `::: callout title="Key Concept" type=key` block with exactly five tight bullets.
3. Minimums per chapter (rule 2): one §9 figure with the correct relative path
   (`![Caption.](../assets/figures/fig-06-gate-pipeline.png){figure}`), one table, two `::: listing` blocks,
   one callout that is not the Key Concept, one `> Anchor sentence.` pull quote.
4. Length: 1,600–2,400 words of prose plus listings. Verbose on hard concepts, tight on simple ones.
5. Captions number sequentially per chapter (`Listing 5-1`, `Figure 5-1`) and must be referenced in prose.
6. Authoring syntax is CommonMark plus only the §8 extensions — no raw HTML outside listings, no fences, no
   LaTeX, no footnotes, no images outside the registry.
7. Run the linter (§5.1) before committing.

### 3.2 A workbook lab

Labs 0–15 belong to the five phase files (`01-phase-foundation.md` = Labs 0–3, `02-phase-contracts.md` =
Labs 4–6, `03-phase-runtime.md` = Labs 7–9, `04-phase-economics.md` = Labs 10–12, `05-phase-growth.md` =
Labs 13–15) and every lab gets a complete worked answer in `06-answer-keys.md` plus a rubric score. Open a
lab with `# Lab N — Title` (the catalogue and the portal both parse that heading). Use `::: panel title="…"`
for worksheets — blank lines are allowed inside a panel, which is the point.

### 3.3 A tutorial part

1. File name from spec §10: `tutorials/part-NN-slug.md`.
2. Header, exact shape:

   ```markdown
   # Part N — Title

   Status: Completed [Part N-1] | Active: [Part N] | Next: [Part N+1]

   **Book anchor:** Part N of *The One-Person Company OS* builds §X of Book 1 and Lab N of Book 2.
   **Time budget:** ~N minutes. **Prerequisites:** Parts …
   **Previous:** [Part N-1](./part-NN-slug.md) · **Next:** [Part N+1](./part-NN-slug.md)
   ```

3. 4–7 steps, each `## Step N.M — Verb phrase` with exactly four subsections: `### The Target`,
   `### The Concept`, `### The Implementation`, `### The Verification`. Concept is plain English before
   jargon, with an analogy or a mini ASCII diagram. Implementation gives full file content introduced by
   `**File:** \`app/src/gate/engine.ts\`` then one fence — never fragment a file across fences.
   Verification gives copy-pasteable commands, an **expected output** block, and `**If it fails:**` with at
   least three concrete troubleshooting items.
4. Close with `## Deep Dive & Reference` (trade-offs plus a table of API/CLI/config/env used) and
   `## Where This Lands In The Website` (one paragraph naming the sim challenge or portal page).
5. **Code written in a tutorial must be byte-identical to the file it creates in `app/`.** When the two
   disagree, reconcile them in one pull request; the spec's `tools/check-code-sync.mjs` is the intended
   guard and does not exist yet, so `diff` is the current method.

### 3.4 A lab, a figure or a cartoon

Figures are drawn by `tools/make-figures.py` (matplotlib, 150 dpi, 1650×1020, in-image title, caption and
legend) — never hand-authored in another tool, because regeneration must be reproducible. Cartoons are
flat-vector, 4:3 landscape (3:4 for covers), and **contain no text**: captions live in the Word styles.
Both kinds must be added to the spec §9 registry table in the same pull request that adds the file, and the
style constants are fixed (cream `#FBF6EE`, ink `#1F2937`, terracotta `#C4552B`, jade `#186A5E`,
ochre `#C8912A`, mid-blue `#2D5D8E`, plum `#5B3A6B`).

---

## 4. The four-synchronisation rule

Change one fact and you change it in four places. This is the rule that keeps the kit from becoming four
artefacts that merely resemble each other.

| # | Surface | File to touch | Example |
|---|---|---|---|
| 1 | **The authority** | `docs/ECOSYSTEM-SPEC.md` | a new canonical number, a new table column, a new `LUMEN_*` variable |
| 2 | **The code** | `app/src/**`, `app/drizzle/**`, `app/db/seed.sql`, `data/**` | the schema, the gate checks, the fixtures, the seed |
| 3 | **The prose** | `books/src/**`, `tutorials/**`, `docs/{ARCHITECTURE,SECURITY,RUNBOOK,DATA,GLOSSARY,DECISIONS}.md` | the chapter that teaches it, the part that builds it, the reference that documents it |
| 4 | **The portal** | `website/**` (including `src/lib/crossmap.ts`, `src/lib/tutorials.ts`), `docs/CONTENT-CATALOG.json`, then `npm run content` | the reader, the hub chips, the catalogue the Library seeds from |

Two mechanical consequences:

- **Cross-map integrity (spec §7).** A new chapter, part, lab or challenge needs its row in the §7 table,
  in `website/src/lib/crossmap.ts`, and in `docs/CONTENT-CATALOG.json`. The map must hold "on both sides":
  a chapter that cites a lab that does not exist is a broken promise to the reader.
- **Regeneration.** After any prose change, re-run the content sync (`cd website && npm run content`); a
  rebuilt portal reads from `content/`, not from your working tree. `docs/CONTENT-CATALOG.json` is generated
  by scanning the repository, so new files must appear in it (or, for built artefacts that are not present
  yet, be listed as `pending build`) before the pull request is ready.

---

## 5. Commands to run before you push

All four are runnable in a clean checkout of this tree. Quoted outputs are real captures from
2026-12-24 (Node v22.24.0, Python 3.13.18, linux-x64).

### 5.1 Book markup lint

```bash
python3 tools/check-book-markup.py books/src/main-book books/src/workbook
```

```text
25 files · 0 errors · 58 warnings
```

(The counts move while the books are being written; the assertion that matters is **0 errors** and exit 0.)
`ERROR` findings exit 1 and block; `WARN` findings (heading shape, word band) are advisory and are what the
counts above are. The linter enforces spec §8 (directive contract), §9 (artwork registry paths and files on
disk), §13.1 (canonical numbers) and the no-placeholder rule.

### 5.2 Typecheck the app

```bash
cd app && npx tsc --noEmit -p tsconfig.json
```

```text
(no output, exit 0)
```

Strict mode, `"type": "module"`, `moduleResolution: "NodeNext"`. No `any`, no `@ts-ignore` in `website/`
either — that portal rule is in spec §11.

### 5.3 Test the app

```bash
cd app && npx vitest run
```

```text
 Test Files  13 passed (13)
      Tests  245 passed (245)
```

Verified on 2026-12-25. Two rules attach to this step. The security suite must not be made green by
deleting or re-baselining a case — `.github/workflows/ci.yml` records ten such assertions that drifted
during the draft and how each was decided, and it carries the quarantine recipe (`continue-on-error` on a
named file, with a reason and an expiry) for the next time one drifts. And `docs/SECURITY.md` §6 stays in
sync with whatever you change: the document describes the tests, not the other way round.

### 5.4 Build the portal

```bash
cd website && npm ci && npm run build      # static dist/ for GitHub Pages
cd website && npm run typecheck            # tsc --noEmit -p tsconfig.json
```

If you touched content, `npm run content` (or the `predev`/`prebuild` hooks that call it) must run first;
`public/content/` is generated, so never hand-edit it.

### 5.5 Other checks worth running

| Change | Check |
|---|---|
| Figures | `python3 tools/make-figures.py /tmp/figcheck` and compare against `assets/figures/` — output must be byte-stable |
| Fixtures or seed | `cd app && npx vitest run tests/seed.test.ts tests/schema.test.ts` (no database needed; the seed re-derives its own ledger hashes) |
| Security rules | `cd app && npx vitest run tests/security.test.ts`, and re-scan a sample: the nine rules are documented in [`docs/SECURITY.md`](./docs/SECURITY.md) §3 |
| CLI behaviour quoted in a doc part | run it: `cd app && npx tsx src/cli.ts <verb>`; docs quoting output must have produced it |

---

## 6. Style rules for the reference layer (`docs/`, README, CONTRIBUTING)

| Habit | Why |
|---|---|
| Tables over prose walls | an operator scanning a runbook at 23:40 reads a table |
| Define every term on first use, in the sentence | the kit's reader is not a mind-reader, and neither is the next contributor |
| Cite the file for every behaviour claim | "`tools/grant.ts` refuses grants longer than 30 days" is checkable; "permissions expire" is not |
| No emoji, no badge spam, no marketing voice | this is a manual; the numbers are the pitch |
| State uncertainty as uncertainty | "not executed here because Docker was unavailable" beats a confident command nobody has run |
| British spelling to match the books (*colour*, *organisation*, *behaviour*) | one voice across four deliverables; note that code identifiers keep the spec's spelling (`failure_behavior`, `fired_condition`) |

---

## 7. Pull requests

1. One deliverable's worth of intent per PR, even when it touches four places (that is the point of §4).
2. Include the commands you ran and their output, or say plainly what you could not run and why.
3. If you changed a canonical name, number, table, endpoint or artefact path, attach the diff of
   `docs/ECOSYSTEM-SPEC.md` in the same PR.
4. Screenshots for portal or figure changes; the portal is a visual artefact and a description is not proof.
5. Keep the two licences intact: code stays MIT, prose and art stay CC BY-NC-SA 4.0 (see
   [`LICENSE`](./LICENSE)); do not move content between those categories without saying so.
