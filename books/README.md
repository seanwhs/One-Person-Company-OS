# The two books

Both manuscripts are **Draft Edition** documents built from plain markdown by
[`../tools/build-books.mjs`](../tools/build-books.mjs) (docx-js). The markdown in `src/` is the
source of truth: the portal's readers and the Library cards render the same files, so the pages you
read in Word and the pages you read online cannot disagree.

| File | What it is | Built from |
|---|---|---|
| `main-book.docx` | Book 1 — *The One-Person Company OS: Architect, Automate and Operate an AI-Native Team of One*. 18 sources, 33 chapters and appendices, 43 figures/cartoons, 83 code listings, 61 tables, ~44k words of prose | `src/main-book/00…17` |
| `companion-workbook.docx` | Book 2 — *Companion Workbook: Labs, Worksheets, Debugging Drills and Complete Answer Keys*. 16 labs in five phases, every rubric to 20 points, worked answers for all sixteen | `src/workbook/00…06` |
| `figures-index.md` | Generated figure / table / listing index with the caption each carries | the builder, same run |

## Rebuild

```bash
cd ../tools && npm install      # one-time: the builder keeps its dependency here
node build-books.mjs            # both books
node build-books.mjs main       # Book 1 only
node build-books.mjs --check    # parse and count, write nothing
```

Before building, lint the sources — the builder only accepts the directive set:

```bash
cd .. && python3 tools/check-book-markup.py books/src
```

## What the renderer does

- **Page & furniture**: US Letter, 1″/0.9″ margins, running header (*title — Draft Edition*), footer
  with author, edition label and a live `PAGE` field, a cover page, a copyright page and a Word
  `TOC` field (right-click → Update Field to fill page numbers).
- **Type**: Georgia body at 12 pt with 1.3 line spacing, Cambria headings in the book's terracotta
  and jade, Consolas inside code panels.
- **Directives** (`docs/ECOSYSTEM-SPEC.md` §8): `::: callout` (tip / warning / danger / key / anchor)
  as tinted, left-ruled boxes; `::: panel` as a dashed worksheet box with `☐` lines to fill in;
  `::: listing file=… lang=… caption=…` as a numbered, file-labelled, line-numbered shaded block.
  Images become auto-numbered `Figure C-N.` captions; GFM tables get a shaded header row, zebra
  body and a `Table C-N.` label; `>` becomes the anchor pull-quote.
- **Auto-index**: every figure, table and listing is collected into `figures-index.md` and an index
  section at the back of each book, so numbering cannot drift from the text.

## Editorial rules the sources obey

No raw HTML or LaTeX (HTML appears only *inside* a listing, as a code sample). No placeholders —
every listing is a real file from this repository and every figure is generated from the fixtures by
`tools/make-figures.py`. Sample data is labelled as sample data. Artwork provenance, including the
plates reused from the earlier books in this universe, is recorded in
[`../assets/README.md`](../assets/README.md); Book 1's appendices reproduce a selected set with
credit lines, and the portal's About page lists the whole archive.
