# Architecture decision records — ADR-001 … ADR-012

*Part of* **The One-Person Company OS** *(Draft Edition) by Sean Wong. An ADR records a decision that
costs something to change: the situation that forced it, the choice, the alternatives that were real
options, and the consequences a reader has to live with. Twelve records below, in the order the
ecosystem meets them. Each links to the code or file that proves the decision is actually in force, and
each states what would make it worth reversing.*

**Format.** `Status` is one of *Accepted* (implemented and load-bearing), *Accepted with cost* (implemented
and knowingly painful), or *Accepted, provisional* (implemented, revisit on a named trigger). All twelve are
implemented in the reference repo unless the record says otherwise.

---

## ADR-001 — PostgreSQL is the queue (no Redis, no Kafka)

**Status:** Accepted.

**Context.** Practice 3 needs durable promises: a ticket survives a crash, is claimed exactly once, retries
with backoff, and parks on a dead-letter shelf a human reads. The industry reflex is to add a broker. In a
company of one, every extra stateful service is a second backup story, a second set of credentials, a second
thing that pages you, and a second place where two versions of the truth can grow. `docker-compose.yml` in
this repo starts exactly one stateful container on purpose.

**Decision.** The queue is a table. `queue_ticket` holds state (`pending`, `in_flight`, `done`, `dead`,
`shed`), attempts, `next_retry_at`, an `idempotency_key` and a `breaker_state`; a worker claims due tickets
with one statement that reads, marks and reserves a row:

```sql
WITH picked AS (
  SELECT id FROM queue_ticket
  WHERE state = 'pending' AND next_retry_at <= $1
  ORDER BY next_retry_at LIMIT $2
  FOR UPDATE SKIP LOCKED
)
UPDATE queue_ticket AS t SET state = 'in_flight', updated_at = now()
  FROM picked WHERE t.id = picked.id RETURNING t.*
```

(`buildClaimSql()` in `app/src/queue/claim.ts`; the claim index is
`queue_ticket (state, next_retry_at)` from `app/drizzle/0005_indexes.sql`.) Batch default 25, hard maximum 100.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Redis + a list/streams | a second store to back up, and the durability you actually need (a promise kept once, a result reused for 24 h) needs an at-least-once + idempotent model anyway, which you build yourself either way |
| Kafka | partitioning, consumer groups and schema registry are solutions to *team* scale; a one-person company buys operational surface and a learning curve with no second engineer to share it |
| A worker-in-process queue (memory only) | lost on restart; the demo engine (`--engine memory`) is allowed to be lossy precisely because the Postgres engine exists to be not |

**Consequences.** Good: one stateful service; one `pg_dump`; the queue is queryable by the same human who
reads the ledger; SKIP LOCKED gives correct concurrent claiming without a second coordinator; the memory
engine keeps tests and zero-dollar laptops honest. Cost: throughput is bounded by Postgres (fine at
one-person volumes, not a flash-sale platform); long `payload` rows bloat the table, so `max_attempts = 5`
and the dead-letter shelf are load-bearing; and you must remember that a worker tick is a *poll*, so tail
latency is the poll interval, not the network. Revisit when: sustained depth sits near the 5,000 shutter
threshold for days rather than minutes.

---

## ADR-002 — Gates are deterministic code over typed evidence, never a model's judgement

**Status:** Accepted.

**Context.** Practice 2 exists because AI-native work arrives fast and confident. If the merge decision is
"ask the model whether this looks right", the gate inherits the exact failure it is supposed to catch: a
verdict you cannot replay, cannot explain to a customer, and cannot show an auditor. It also gets negotiated
the first time there is a deadline.

**Decision.** A gate is a YAML file listing ordered checks; each check is a pure function of typed evidence.
The six names are fixed (`SPEC_EXISTS`, `OWNER_NAMED`, `ACCEPTANCE_TESTS`, `ROLLBACK_PLAN`, `DIFF_SCOPE`,
`RED_BUTTON`) and `checkTypeSchema` refuses a seventh. The engine's one design rule is that **a check reads
evidence, never a claim about evidence**: `changed_files` comes from the artifact, not from what the author
typed; `minTests` counts results whose *names* match the contract's `tests[]`; a check that throws is recorded
as a fail ("could not be evaluated"). Three gate specifications ship: `gates/ship.yaml` (six blocking checks,
`maxFiles: 8`, banned paths for lockfiles, migrations and secrets), `gates/payout.yaml` (settlement id required,
`minTests: 3`, `on_fail: block-and-page`), `gates/memory-write.yaml` (hash-backed source required, code paths
banned).

**Alternatives considered.**

| Option | Why not |
|---|---|
| An LLM code reviewer as the gate | non-reproducible; two runs of the same diff can differ, so the verdict is not evidence |
| A checklist a human ticks in a form | ticks are prose claims; nothing stops them being ticked at 23:40 without reading |
| CI-only checks (lint, test, coverage) | they answer "does it build", not "who owns this behaviour and does the diff stay inside it" |
| A configurable rules engine with an expression language | a language you cannot recite is folklore with a GUI, and it is a dependency to poison |

**Consequences.** Good: identical inputs give identical verdicts; every failure prints a reason and an
evidence pointer; the `spec_hash` in each `gate_run` shows *which* gate decided; a bypass attempt is a visible
event instead of a mood. Cost: gates need typed evidence, so the harness must produce it (the work item must
carry `claimed_files` and `changed_files`, tests must be named to match the contract) and a change that cannot
produce evidence is blocked rather than judged; and the six-check vocabulary will occasionally be too coarse,
which is what `params` are for rather than a new check name. Revisit when: a gate blocks work it should pass
often enough that you are tempted to write prose around it — that is a parameter or a new sentence, not a bypass.

---

## ADR-003 — The simulator's randomness is seeded RNG, pinned per challenge

**Status:** Accepted.

**Context.** **Lumen Grid** (portal route `/sim`) teaches the same rules as the books by letting you break
things safely. If its events are unseeded, two learners see different systems, a screenshot of a score proves
nothing, a bug report cannot be reproduced, and the "run it for a week" challenge measures luck rather than
conduct. The spec §12 also demands an eight-kind event deck; a deck is a data list, not a dice bag.

**Decision.** The sim is a pure deterministic engine: `mulberry32(seed)` is the only source of randomness,
`createInitialState(seed)` builds the world, `stepSim(state)` advances exactly one tick (`STEP_MS = 500`), and
`applyAction` folds the learner's choices in. Every guide challenge ships with its own `seed` and a par
(ticks, score), so a challenge is *replayable* and a failure is attributable to a decision rather than to chance.
No external 3D assets, no network at runtime, and the reduced-motion path renders the same state as a table.

**Alternatives considered.**

| Option | Why not |
|---|---|
| `Math.random()` | irreproducible; makes every debrief argument unfalsifiable |
| Pre-recorded scripted runs | deterministic but not a system: the learner cannot act, only watch |
| A server-side simulation | would need a backend, an account and a network, breaking the offline-portal rule |

**Consequences.** Good: a challenge failure is a reviewable artefact; tests can assert on a seed; a teacher can
hand out one seed and get comparable answers from a class. Cost: a fixed deck eventually becomes memorised, so
the sim ships "free play" and a `SET_EVENT_DECK` action; and determinism tempts people to treat the score as a
truth about their real company, which is why the sim is a trainer and every production number in this repo comes
from spec §13.1, not from the game. Revisit when: someone starts optimising for score rather than for the
practice being taught — the answer is a debrief, not a scoring change.

---

## ADR-004 — Retrieval is embedding-free (lexical scoring over hashed chunks)

**Status:** Accepted.

**Context.** Practice 4 needs answers that cite approved text. The reflex is a vector store plus an embedding
model. But an embedding is only as auditable as its provenance: a vector produced by an unnamed model version
cannot be re-derived, cannot be diffed after a provider change, and turns "the answer is backed by evidence"
into "the answer is near some evidence". It also adds a dependency to a company whose whole thesis is that the
review capacity is twelve lumen a day.

**Decision.** `app/src/memory/` retrieves with plain lexical scoring: `tokenizeText()` strips stopwords,
`scoreChunk()` counts matched terms and token length, `searchChunks()` filters to approved documents only by
default (`approvedOnly`). The seam for a future vector lane exists and imports nothing: `EmbedClient` in
`memory/provider-seam.ts` declares the two-method minimum (`modelId`, `embed()`) so that "later, maybe" costs
nothing and lies about nothing. What remains load-bearing instead of an embedding: chunk hashing
(`chunkHash`, `documentHash`), owner-only approval, a citation format that carries the hash prefix
(`doc-0106@1#c0001:ad38dd67`) and `requireCitation()` refusing uncited assertions with `MEMORY_UNCITED`, plus
`memory verify` re-deriving every hash to catch drift.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Embeddings via the same provider | silently makes retrieval depend on a moving vendor; `model_drift` would corrupt answers *before* the eval suite sees a question |
| A dedicated vector DB | second stateful service; contradicts ADR-001's one-backup-story reasoning |
| Full-text search in Postgres (`tsvector`) | attractive and not wrong; deferred because chunk hashes, approval and citations are the rules being taught, and a portable TypeScript implementation keeps the tutorial runnable without database-specific SQL |

**Consequences.** Good: retrieval is explainable line by line ("five matched terms"), testable offline, and the
same on every machine; the cage's real teeth are hashes, ownership and refusal, none of which an embedding
improves. Cost: recall is lexical, so heavy paraphrase or a non-English corpus needs synonyms or a re-typed
document; and the seam being open means a future contributor must be told, in comments, that the deterministic
lane must stay runnable with no model at all. Revisit when: measured "I do not know" rates on real questions
are dominated by vocabulary mismatch rather than by missing documents — then `EmbedClient` gets an adapter, and
the citation gate stays exactly as it is.

---

## ADR-005 — Local-first models; a hosted endpoint is a choice, not a default

**Status:** Accepted.

**Context.** The kit is written for a practitioner who may have zero dollars (Weni Arifin, Jakarta, is a case
character precisely for this) as much as for one with a budget. It also has an operational reason: every test,
tutorial verification and demo must run without an account, a key or a network. And there is a security reason —
data leaving the laptop is the thing actor `A1` exploits, and it is the thing an auditor asks about first.

**Decision.** `LUMEN_PROVIDER_BASE_URL` defaults to local Ollama (`http://localhost:11434/v1`, model `qwen3:8b`,
labelled `lumen-local`), an empty `LUMEN_PROVIDER_API_KEY` is legal *only* on the local path, and the default
engine for tests is the scripted `FakeProvider`. `createProvider(env, options)` chooses `fake` | `local` |
`remote` from the URL and nothing else; the local lane has its own explicit SSRF grant; every client — including
a local one — is wrapped by `withUsageAccounting` and priced at 0.00 in / 0.00 out plus an electricity estimate
of 0.02 USD per 1M tokens (spec §13.1, quoted exactly).

**Alternatives considered.**

| Option | Why not |
|---|---|
| Hosted-first (OpenAI/Anthropic default) | a key becomes a prerequisite to reading the book; CI gains a secret; the whole suite becomes non-reproducible offline |
| Bundling a model in the repo | tens of gigabytes in a teaching artefact, and it would still need a runner |
| No local lane at all, only the fake | honest for tests but dishonest about capability: the point of the cost chapter is that a real local model is a real option |

**Consequences.** Good: `npx vitest run` works on a plane; a zero-dollar operator can complete Parts 01–11; the
egress policy has a small surface; and the frontier/local split makes ADR-012's cost levers teachable (route draft
passes to `lumen-fast`, keep `lumen-frontier` for the final gate). Cost: an 8B local model is a weaker engineer,
so the books say plainly what it may not be trusted with (unowned sentences, red buttons, anything uncited); the
local path needs Docker or an Ollama install and 120 s timeouts; and one more provider shape is maintained.
Revisit when: a provider outage or a pricing change makes the local lane a liability rather than a floor for your
actual clients — the seam is one environment variable.

---

## ADR-006 — Tools are deny-by-default rows; three are ungrantable forever

**Status:** Accepted.

**Context.** "Give the agent tools" is how a one-person company loses a mailbox, a database or a card. A
capability that lives only in code has no owner, no expiry, no grant, no audit and nothing for a gate to point
at. And some actions cannot be undone: an e-mail cannot be un-sent, deleted rows cannot be un-deleted, a charge
cannot be un-charged.

**Decision.** Every side effect is a row in `tool_registry` with `key`, `risk`, `adapter`, `timeoutMs`,
`audited`, `humanOnly` (16 in `DEFAULT_TOOLS`). A role may call a tool only with a live `tool_grant`
(≥ 12-character reason, a person as granter, default 7 days, ceiling 30 days, **1 day for high risk**), checked
by `assertGranted()` which throws `TOOL_NOT_GRANTED`. `send`, `delete` and `pay`
(`tool:email:send`, `tool:db:delete`, `tool:stripe:charge`) are **never** grantable —
`assertGrantableTo()` refuses for an agent *and* for a human, since a human needs no stored permission and a
stored permission is a door. `assertToolRisk()` refuses a red-button key registered with a softer risk and
refuses a fourth red button entirely. The only agent path is a single-use, bounded, 30-minute
`RedButtonTicket` decided by a named human (`RED_BUTTON_TICKET_TTL_MINUTES = 30`), and a request cannot be
decided by its requester (`APPROVAL_SELF_REVIEW`).

**Alternatives considered.**

| Option | Why not |
|---|---|
| "Ask for confirmation in the prompt" | a prompt is Advice, not a control; it is bypassable through the input, which is chapter 12's whole subject |
| Roles with broad scopes (`writes: true`) | scopes cannot be audited per call and cannot carry an expiry |
| Red buttons that an admin may grant "for emergencies" | that grants the standing door and hands actor `A3` (the tired operator) a lever with their name on it |
| A secrets manager instead of a registry | the registry governs *actions*, which is where the blast radius lives, not where the password lives |

**Consequences.** Good: the dangerous list is small, visible and cited to `sent-0007`; grants expire on their
own, so a one-off fetch cannot quietly become an account; `audited: true` means irreversibility is recorded at the
adapter level rather than remembered; and the nightly "zero agent-held red buttons" check is a one-line query.
Cost: ordinary work needs a grant step, which is friction the runbook schedules (Friday renewals); the fixture
catalogue and `DEFAULT_TOOLS` are two lists of different size, so adapters must be registered rather than assumed;
and a genuinely urgent path costs a human a phone call, which is the point and the price. Revisit when: none
planned — if the pressure to relax this becomes chronic, the object to change is the deadline, not the lock.

---

## ADR-007 — Autonomy is a rope, granted by evidence and revoked automatically

**Status:** Accepted.

**Context.** If permissions only ever grow, the system is drifting toward its worst day. Lumen needs a rule that
is mechanical enough to run at 3 a.m. without judgement and legible enough that a seat can ask *why is my rope
this length* and get a pointer.

**Decision.** Three rungs — `rope:file` (one file, one test, a human reads every run, `maxFiles: 2`),
`rope:feature` (full suite, daily review, 8 files), `rope:service` (cross-service, weekly review, sampled audits,
20 files) — each mapped in `ROPE_RIGHTS`. Up is earned and signed: 3 consecutive *evidenced* passes plus 1
human-sampled review opens a `rope:feature` proposal, 8 plus 2 opens `rope:service`, zero open incidents is
required, and a human decision (`decideRopeChange`) is what actually moves the level. Down is automatic:
a blocking gate failure resets the streak, zeroes sampled reviews and drops a rung, and clears pending proposals;
a warn resets the streak; a pass with *no evidence pointer earns nothing*; while an incident is open, upgrades
propose nothing, and a Sev-1 writes `rope.revoked` for every agent seat.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Flat permissions per role | cannot express "you have earned more reach", so it is either too tight forever or too loose after a fortnight |
| Human-vibes promotion reviews | exactly what gets bent under deadline (actor `A3`), and leaves no citable reason |
| Automatic *upgrade* on evidence with no signature | removes the human from the only decision that widens blast radius; the evidence bar opens a request instead |
| Revocation by ticket with a debate | a slow control during an incident is not a control |

**Consequences.** Good: blast radius tracks demonstrated care; the reason for every level is in `rope.history[]`
with evidence pointers (`gtr://…`, `threshold://…`); a seat knows the fastest route to more rope is evidence,
not volume; and the ledger can answer "who could do what on 2026-11-06". Cost: agents on `rope:file` need a human
every run, which is a real load on the 12-lumen day and is why the rope and the review budget are the same
conversation; frequent gate failures can thrash a seat between rungs; and the thresholds are numbers someone chose
(3/1 and 8/2), defensible but arguable — they live in `ROPE_THRESHOLDS` precisely so they can be argued with.
Revisit when: measured review latency shows the short rope is the bottleneck rather than the guard.

---

## ADR-008 — An append-only hash-chain ledger, and re-verification in every check

**Status:** Accepted.

**Context.** Everything else in the system is a claim. The company's defensible memory has to answer one
auditor's question — *prove who knew what, when* — and it must not be editable by the person it embarrasses,
which in a company of one is always you.

**Decision.** `ledger_entry` is append-only with `seq`, `at`, `actor`, `action`, `subject_type`, `subject_id`,
`payload` and two hash columns. The rule:
`entry_hash = sha256(prev_hash + canonicalJson({ head, body }))`, where `head` carries the seven identity
columns and `body` is the payload, and the genesis `prev_hash` is 64 zeros. Hashing the head as well as the body
means editing *only a timestamp* still breaks the chain. `canonicalJson` sorts keys and refuses exotic values so
two different payloads cannot collide. `lumen ledger verify` re-walks the chain — printing
`chain clean: N entries, seq 1..N, anchored at 64 zeros`, or the first broken `seq` with expected versus actual
digests and exit 1 — and is part of every check run and of `GET /api/v1/audit/bundle`. There is no update path in
the append module, by construction.

**Alternatives considered.**

| Option | Why not |
|---|---|
| A normal audit table with an `updated_by` column | rows can be edited or deleted; a table you can tidy is a table you cannot cite |
| Application-level guard ("we never issue UPDATE") | folklore again: a rule that lives in discipline is a rule that dies at a deadline |
| A blockchain | consensus and tokens are not the problem; immutability of one's own record is, and it fits in 131 lines |
| Signing each entry with an asymmetric key | proves authorship, which is a different claim; a seal over the bundle (`attestation.bundle_sha256`) proves invariance and is what an audit asks for first |

**Consequences.** Good: tampering is detectable rather than trustable; the timeline of an incident is written
*during* the incident; a bundle handed to a stranger is re-verifiable offline; quarantine envelopes, dead letters,
approvals and rope moves all point at a `seq`. Cost: a wrong entry must be corrected by adding another entry, so a
clean history is a longer history; retention growth must be managed (there is no compaction, only a new archive);
the strictness of `canonicalJson` means a payload containing `NaN` or a cycle throws loudly rather than being logged
loosely; and `seq` ordering needs a transaction, which the append module owns so callers cannot get it wrong.
Revisit when: the ledger is large enough that a full walk is slow — then verify a fingerprinted window and keep the
chain, do not weaken the rule.

---

## ADR-009 — One human's review capacity is the hard unit (12 lumens a day, 4 reserved)

**Status:** Accepted with cost.

**Context.** Practice 5 (Release the Boy) is the one that companies skip: throughput is celebrated and the
reviewer is the bottleneck nobody budgets. In a single-operator system, the constraint is not compute, tokens or
licence seats — it is roughly one person's focused attention, and the temptation is to treat that as elastic.

**Decision.** The unit of work is the **lumen**: what one human can review in about ten minutes and certify true.
Daily capacity is fixed at **12** — 8 committed to work, **4 held for incidents** — recorded in code
(`REVIEW_CAPACITY_LUMENS_PER_DAY = 12`, `REVIEW_RESERVED_FOR_INCIDENTS = 4` in `routes/services.ts`; the same pair
on the sim HUD as `reviewUsed`/`reviewCap`). Work items carry `size_lumens`; rope cadence is expressed in review
frequency (`every-run` / `daily` / `sampled`); rehearsal, drills and the Friday audit spend the reserve deliberately
rather than borrowing from committed hours; and the Day-30 gate includes "10 lumens/day actually reviewed" so the
number is checked against reality rather than recited.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Story points / engineer capacity | they measure a team's promise, not one person's ability to certify truth |
| Token or cost throughput | a system can be perfectly affordable and still be shipping work nobody read |
| "Review when there is time" | the only honest version of folklore: the reserve gets spent on everything except the incident |
| Two reviewers by default | doubles the constraint's cost without needing it; the *second reviewer* is a Day-90 goal, named and rehearsed, not a Day-1 assumption |

**Consequences.** Good: queues get sized against what a human can read, so the shutter and the DLQ thresholds in
ADR-001 have a meaning; the "you-absent" drill tests a capacity limit instead of a feeling; and burnout stops being
a personality issue and becomes a number you can see spilling. Cost: it is genuinely painful to leave 4 lumens a
day idle in a quiet week, and the temptation to "just use the reserve" is exactly actor `A3`; lumens are estimates,
so a mis-sized item distorts the day; and one person remains the constraint by design — the mitigation is
graduation (Practice 6), not pretend headroom. Revisit when: a second human is actually reviewing, at which point
the cap becomes per-seat rather than per-company.

---

## ADR-010 — The portal is a static build on GitHub Pages, content copied at build time

**Status:** Accepted.

**Context.** The learning artefact has to work on a train, in a country with a bad connection, and for a learner
with none of the account setup that a server would require. Any server-side rendering would also put a runtime
dependency between a book's readability and someone's uptime (and credentials).

**Decision.** `website/` is React 19 + Vite 6 + Tailwind, built to `website/dist` and deployed as static files by
`.github/workflows/pages.yml`. Routing is a **HashRouter** (`/#/sim`, `/#/tutorials/part-02`) because Pages cannot
rewrite paths. `scripts/sync-content.mjs` runs on `predev`/`prebuild` and *copies* content into
`website/public/content/` — tutorial parts, book markdown, the seven reference docs plus root `README.md` /
`CONTRIBUTING.md`, `docs/CONTENT-CATALOG.json`, the `.docx` files into `public/library/`, and `assets/**` into
`public/assets/` — then writes a `manifest.json`. The reader then only ever fetches from `content/…`. Reader
progress lives in `localStorage`, the Library's uploaded blobs in IndexedDB, and the manifest can be exported and
re-imported as JSON precisely because there is no database to lose. No CDN is required at runtime except fonts, and
the whole thing degrades to a static isometric plus table view under `prefers-reduced-motion`.

**Alternatives considered.**

| Option | Why not |
|---|---|
| A hosted app with a database | an account wall between a learner and chapter 4; a server to patch; a privacy surface for reading habits |
| Next.js SSR for SEO | this is a course, not a marketing site, and every SEO gain costs a runtime to defend |
| A desktop app | a heavier install, and no easier path for the workshop-with-projector case |
| SPA + BrowserRouter on Pages | deep links 404 without server rewrites, which Pages does not offer |

**Consequences.** Good: works offline once loaded, cheap and boring to host (which is a security feature — see
[./SECURITY.md](./SECURITY.md)), content is plain markdown the books also use, and uploads never touch a server.
Cost: no cross-device sync (export/import is the answer, and it is manual); search is built at load from the copied
files rather than being an index service; and content changes need a rebuild, so the catalogue and manifest have to
be regenerated by CI rather than at request time. Revisit when: a real cohort needs shared progress, which is a
product decision with its own ADR.

---

## ADR-011 — Fixtures and seeds are sample data only, and say so

**Status:** Accepted.

**Context.** A teaching system that ships real customer rows, real contracts or real prompts leaks someone's
business and cannot be shown to an auditor, a workshop or a stranger. It also fails its own first practice: real
data with no named owner and no expiry pasted into a repository is precisely the folklore-and-injection mess the
kit argues against. Synthetic data is additionally the only kind you may publish hashes for without revealing
content, which matters because spec §4.3 requires deterministic sample digests.

**Decision.** Everything under `data/`, plus `app/db/seed.sql` and the security fixtures, is fictional and labelled
as such: `data/fixtures/*` envelopes carry a `source` or `source_of_truth` key naming the spec sections, the seed
header states "sample data generated for this book" with hashes produced by running `src/ledger/chain.ts` rather
than being typed, `golden-questions.json` says "Sample data authored for education", and `app/tests/fixtures/injection-cases.json`
says its names, endpoints and keys are fictional. Hosts are `example.org`/`example.sg`/`lumen.local`; the cast is the
author's fiction universe. Real numbers that survive (prices, thresholds, the seven sentences) are quoted exactly
from §13.1/§13.3 so that every artefact agrees. Nothing in the repo holds a credential: `.env` is gitignored,
`LUMEN_JWT_SECRET` ships empty with a production-refuses-short-secrets rule in `config.ts`, and
`security/secrets.ts` prints names and presence rather than values. Prose keeps the same habit:
*"the values in this listing are sample data"*.

**Alternatives considered.**

| Option | Why not |
|---|---|
| Anonymised real data | re-identification is easy in a niche business, owners cannot be proven, and someone must do a review nobody budgeted |
| Let users bring their own seed | the tutorial's verifications, the sim's challenges and the eval suite all depend on exact known values |
| Randomly generated data at install time | kills reproducibility — a failing test cannot be re-shown, and a book citation would rot |
| Real API keys in `.env.example` for convenience | the fastest way to teach a bad habit, and a leaked credential you issued yourself |

**Consequences.** Good: the repository is safe to redistribute, workshop-copy and quote; expected outputs in the
tutorials are stable; the ledger chain in seed.sql can be re-walked in a test without a database; and an auditor
sees honest provenance labels. Cost: sample values can *look* real and get treated as truth (three of this kit's
chapters exist to prevent that), fixtures must be maintained by hand when schemas move, and a learner must be told
explicitly that this kit is safe to share while their own `data/` may not be. Known drift, recorded rather than
hidden: `data/fixtures/sentences.json` carries sample hashes that `hashContract()` does not reproduce, and its
bodies differ from `app/src/sentence/store.ts canonicalContracts()` (see [./DATA.md](./DATA.md) §3). Revisit when:
a real deployment needs real fixtures — the answer is a separate, uncommitted data directory, never this one.

---

## ADR-012 — A hard daily spend ceiling, checked before the call

**Status:** Accepted.

**Context.** Model cost in an agent system is unbounded by default: a retry loop, a fan-out, or one confused
agent in a loop can spend a month's revenue in an afternoon. Cost is also the metric a solo operator is least
likely to inspect, because the invoice arrives next month, after the decision that caused it has been forgotten.
Practice 5 treats money like review capacity: budgeted in advance, not reconciled afterwards.

**Decision.** `LUMEN_MAX_SPEND_USD_PER_DAY` defaults to **40** and is validated as a positive number in
`config.ts`. `assertCeiling(total, ceiling)` (in `cost/ceiling.ts`) throws `SPEND_CEILING_REACHED` *before* a
billable call when the day is at the cap, so the ceiling stops work rather than describing it afterwards. Today's
position is one command away (`lumen cost ceiling` → `ceiling 2026-12-24: spent USD 0.00 / 40.00 — remaining
USD 40.00`), the CLI's `cost add --check-ceiling` refuses to record past it, and cost is attributed by
`cost_entry.outcome_key` so the number that matters is **USD 3.20 per shipped outcome** with
`≤ 25 minutes` of human time. `cost report` prints per-outcome versus target, untagged spend, and a `fix first:`
recommendation whose standard move is routing from `lumen-frontier` to `lumen-fast` and keeping frontier for the
final gate.

**Alternatives considered.**

| Option | Why not |
|---|---|
| A soft warning at a threshold | a warning during an incident is a notification, and notifications are what an operator under pressure mutes |
| Monthly budget with alerts | the discovery lag is the failure: a runaway loop is measured in hours, not billing periods |
| Per-run token limits only | a run inside limits can still be repeated a thousand times; the ceiling has to be over the *sum* |
| Autoscaling the ceiling with revenue | makes the budget elastic exactly when judgement is least available |

**Consequences.** Good: no failure mode of this system can produce a five-figure surprise, the day's spend is
visible at a glance from the runbook's daily pass, and cost per outcome becomes a design constraint that pushes
work toward the local/fast lanes (which helps ADR-005). Cost: a legitimate busy day can be *stopped* by policy —
which is intended but still stings, and the escape hatch is a deliberate `--ceiling` override you must type, not an
automatic raise; the ceiling measures the UTC day (`dayKey()`), so a long night can straddle two budgets;
outcome attribution depends on callers passing `outcome_key`, and `untaggedUsd` is the honesty column that shows
when they did not; and the prices in the sample data are static (spec §13.1) while real prices move. Revisit when:
real spend runs near the ceiling routinely, at which point the discussion is about outcomes and staffing, not about
raising a number to avoid having it.

---

## Reading the twelve together

| Cluster | Records | Shared principle |
|---|---|---|
| State and time | ADR-001, ADR-008, ADR-012 | one store, append-only evidence, budgets checked before the action |
| Decision machinery | ADR-002, ADR-003, ADR-004 | deterministic over judgemental; every verdict replayable |
| Permission geometry | ADR-006, ADR-007 | deny by default, revoke automatically, keep three actions human |
| Human limits | ADR-005, ADR-009, ADR-010 | local-first, attention-budgeted, offline-capable |
| Honesty of artefacts | ADR-011, and every "cost" line above | sample data says so; a bad trade-off is written down rather than smoothed over |

Related: [./ARCHITECTURE.md](./ARCHITECTURE.md) (what these decisions built),
[./SECURITY.md](./SECURITY.md) (the threat model they answer), [./RUNBOOK.md](./RUNBOOK.md) (the rhythm that keeps
them true), [./GLOSSARY.md](./GLOSSARY.md) (the words), and Book 1 chapters 4, 6–9, 12–16.
