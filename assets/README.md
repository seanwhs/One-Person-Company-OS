# Artwork

Two kinds of art ship in this directory, and the difference matters when you cite it.

    assets/
    ├── figures/    17 technical diagrams — generated (tools/make-figures.py)
    ├── cartoons/   20 illustrations — generated for this ecosystem
    └── reused/     62 plates — extracted from the author's own earlier books

## Generated art

`assets/figures/*` are produced by `tools/make-figures.py` from the fixture files, so every number
in a diagram equals the number in `data/fixtures/` and in the reference implementation. Deterministic:
same repository, same pixels.

```bash
python3 tools/make-figures.py          # writes assets/figures/*.png
```

`assets/cartoons/*` were generated as flat-vector illustrations for this ecosystem and carry no
embedded text, so nothing in them can go stale when a chapter is reworded. Book 1's cover uses
`book-cover.png`; the workbook uses `book-cover-workbook.png`.

```bash
python3 tools/generate-cartoons.py     # re-runs the image jobs into assets/cartoons/
```

## Reused art — the lineage archive

`assets/reused/` holds 62 unique plates pulled out of the author's uploaded manuscripts, de-duplicated by
content hash, resized for screen use and quantised to a 256-colour palette. The original files
inside the DOCX archives were never modified. `manifest.json` records, for each plate: reviewed
subject, style class measured from the pixels, dimensions, source book, the internal media part it
came from, and two hashes (original and archived).

Why keep them: they belong to the same universe as this ecosystem — the shophouse, the cake shop,
the green dinosaur, the cat, the sail — and several of them illustrate the earlier editions'
worksheets directly. Rather than redrawing them, Book 1 reproduces a selected set in
**Appendix K — The Lineage Gallery**, the workbook opens its phases with the earlier workbook
plates, and the portal's library lists the whole archive as `source: "reused"`, so any reader can see
exactly where a picture came from.

| File | Reviewed subject | Style (measured) | Size | Source book |
|---|---|---|---|---|
| `assets/reused/antd-01.png` | A young boy repairs a vintage radio with tools | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-02.png` | A man stands beside a cracked whiteboard displaying a timeline | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-03.png` | People gather around a table eating noodles while listening to a speaker | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-04.png` | A boy reads a book on a balcony overlooking a ship at sunset | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-05.png` | Intricate blue and gold mandala with doors, boats, and birdcages | full-colour illustration or photograph | 1024×1024 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-06.png` | Green dinosaur on a cake next to a laughing baby | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-07.png` | Tabby cat sleeping peacefully on a closed silver laptop | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-08.png` | Storefront window displaying cakes below handwritten text reading RTBCEV | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-09.png` | Woman uses laptop outdoors at sunset | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-10.png` | Abstract network of connected human figures | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-11.png` | Office desk with computer and papers at night | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-12.png` | Crowded street market scene with a printer | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-13.png` | Money is trapped in a birdcage during a rainy night | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/antd-14.png` | A green toy dinosaur stands on a beach near sandcastle | full-colour illustration or photograph | 1344×768 | The One Person Company: The AI-Native Team |
| `assets/reused/bantd-01.jpg` | A conductor leads a robotic orchestra performing under review bubble | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-02.jpg` | An angry robot points while a woman holds a clipboard | full-colour illustration or photograph | 1408×1760 | Building AI-Native Teams |
| `assets/reused/bantd-03.jpg` | Robot holds filing cabinet while masked envelope steals data | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-04.png` | Blue diagram showing architect-solopreneur mindset and autonomous system workflows | full-colour illustration or photograph | 1408×768 | Building AI-Native Teams |
| `assets/reused/bantd-05.png` | Complex blue technical diagram of edge gatekeeper and orchestration layers | full-colour illustration or photograph | 1408×768 | Building AI-Native Teams |
| `assets/reused/bantd-06.png` | Three-layer isometric stack showing API, business logic, and data flow | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-07.png` | Chain of four pillars illustrating durable orchestration principles and AI | full-colour illustration or photograph | 1408×768 | Building AI-Native Teams |
| `assets/reused/bantd-08.png` | Diagram showing a critic agent managing proposed changes and architecture drift | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-09.png` | Staircase diagram depicting sequential security, complexity, and exception verification stages | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-10.png` | Open ledger recording authorized variances alongside a ticking time bomb metaphor | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-11.png` | A central hub connects five governance modules in a diagram | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-12.png` | Abundant production is filtered by limited oversight capacity into linear reading | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-13.png` | A hiker traverses a path showing observability and durable orchestration concepts | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-14.png` | An automated audit flow with circuit breakers ensures system resilience | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-15.png` | A flowchart shows a four-week process for review, gates, and pricing | full-colour illustration or photograph | 896×1200 | Building AI-Native Teams |
| `assets/reused/bantd-16.jpg` | A person climbs stairs labeled Solo to Multi-squad toward a flag | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-17.jpg` | A woman with blueprints supervises robots building a brick wall | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-18.jpg` | A man on a unicycle juggles balls while a robot holds a net | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-19.jpg` | A woman monitors AI teammates handling different software roles | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-20.jpg` | An AI robot accidentally causes a server fire, alarming the developer | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-21.jpg` | An AI chef serves tangled code spaghetti to a confused programmer | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/bantd-22.jpg` | A developer patches a leaking "AI COST" bucket to save money | full-colour illustration or photograph | 1280×1936 | Building AI-Native Teams |
| `assets/reused/dev-01.jpg` | A man prays while a sad robot sits near a table | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/dev-02.jpg` | A man leads three robots holding lanterns along a path | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/dev-03.jpg` | A man writes as a happy robot brings him tea | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/dev-04.jpg` | A man reaches for a backpack handed down by a giant hand | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/dev-05.jpg` | Nighttime window view with stars and a crescent moon | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/dev-06.jpg` | A man and a robot tend to a potted plant together | full-colour illustration or photograph | 1920×1280 | The One Person Company Devotional |
| `assets/reused/novel-01.png` | The cover of the book "The One-Person Company" by Sean Wong | full-colour illustration or photograph | 832×1176 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-02.png` | A minimalist illustration of a sailboat on water beneath a sun | full-colour illustration or photograph | 1979×1019 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-03.png` | Timeline with seven dots showing the 2 a.m. incident and one fix per seal | limited-palette illustration | 2179×899 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-04.png` | Graduation arc diagram with four circles from SOLO to SCHOOL connected by arrows | limited-palette illustration | 1979×899 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-05.png` | Four seals of the One-Person Company diagram with central circle and four surrounding circles | full-colour illustration or photograph | 1380×1380 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-06.png` | The Company Arc timeline with twelve numbered circles depicting the hero's journey stages | limited-palette illustration | 2379×980 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-07.png` | A five-step diagram showing a process from pasted text to action | limited-palette illustration | 2179×819 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-08.png` | A circular diagram illustrating "The Practitioner's Loop" with six steps | full-colour illustration or photograph | 1380×1380 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-09.png` | A line graph titled "The Review Capacity Curve — More Hours, Worse Judgement." | full-colour illustration or photograph | 1779×940 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-10.png` | An organizational chart for "The Digital Team" with one role at the top and five below it | full-colour illustration or photograph | 1979×1099 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-11.png` | Queue diagram showing producer, worker, provider, and dead-letter flow | full-colour illustration or photograph | 2179×899 | The One Person Company (the novel that teaches) |
| `assets/reused/novel-12.png` | Memory cage diagram with document hash retrieval and quarantine mismatch path | full-colour illustration or photograph | 2079×940 | The One Person Company (the novel that teaches) |
| `assets/reused/wb-01.jpg` | A man at a desk holding a pen as five robots queue up for their turn | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-02.jpg` | A person timing three gray robots holding cards near a review budget hourglass | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-03.jpg` | A worker robot presents a brick to an inspector robot holding a stamp | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-04.jpg` | An internet marketer catches outcome coins falling from a sales funnel into a piggy bank | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-05.jpg` | A robot inspects threats like spam and phishing emails blocked by a security shield | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-06.jpg` | A person maps out business paths for building, selling, and supporting a product | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-07.jpg` | A man places a flag on a grid of robots | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |
| `assets/reused/wb-08.jpg` | People conduct an incident rehearsal with a robot and server rack | full-colour illustration or photograph | 1920×1280 | The One Person Company Companion Workbook |

## Licensing

Code in this repository is MIT. Prose and artwork, including every plate above, is CC BY-NC-SA 4.0 —
see `LICENSE`. The reused plates are the author's own earlier work and stay under the same terms.
