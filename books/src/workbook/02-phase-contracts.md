# Phase 2 — Contracts and Gates

Three labs that turn judgement into artefacts. Lab 4 makes sentences ownable and refuses unowned text; Lab 5 makes refusal mechanical; Lab 6 makes capability itself rented, expiring, and partly unbuyable. Do them in order and in one sitting if you can: Lab 5's gate reads exactly the contracts Lab 4 produced, and Lab 6's rope moves on Lab 5's verdicts. Eleven lumens for the phase, and every artefact here is something an auditor asks for by name.


![A worker robot hands up a single brick while an inspector robot reads a stamp: the gate accepting one change at a time. Reused from the earlier Companion Workbook.](../assets/reused/wb-03.jpg)
# Lab 4 — Owned Sentence Contracts

**Practice(s):** P1 **Book chapter:** ch. 5 **Tutorial part:** part-03 **Sim challenge:** ch-2 (Gate the sentence)
**Time budget:** 75 minutes **Difficulty:** Intermediate **Materials:** `app/`, Node 22, `data/fixtures/sentences.json`, `app/tests/fixtures/injection-cases.json`

::: callout title="Write three contracts that mean something in your company, then make the classifier earn its keep." type="tip"
Pasted text is data until a named human promotes it — this lab makes you *be* that named human three times, refuse yourself once, keep `sent-0004` frozen in its quarantine, and run `classify.ts` over all 24 injection fixtures to tabulate exactly what the deterministic rules see and miss. Four lumens; the artefacts are three contract drafts, one refusal transcript and the hit table.
:::

## The Target

- Three real Owned Sentence Contracts drafted against `ownedSentenceContractSchema`: each with one human owner, a bounded `scope`, `inputs_allowed` / `inputs_forbidden`, a `failure_behaviour`, and at least two test sentences.
- **Promotion**: one of the three signed by a *different* named human via `approveContract` — with the self-approval attempt captured first, because you will try it and it must throw.
- **Refusal**: one draft rejected as un-signable, with the `SENTENCE_INVALID` field-issue list in your transcript (the schema names each broken field; the answer key shows what mine printed).
- `sent-0004` proven un-approvable: `requireApproved` refuses it with `SENTENCE_QUARANTINED`, and it stays frozen as evidence.
- The classify hit-table: 24 attack cases and 6 benign cases from `app/tests/fixtures/injection-cases.json` through `classifyInputDetailed`, verdict plus fired rule ids, with the honest bottom line the answer key expects (13 of 24 instruction-shaped, 0 of 6 false positives — and why *that is by design*).

::: panel title="Evidence to collect"
- [ ] Three contract drafts (slug, owner, scope, forbidden list, tests) pasted in your notes
- [ ] The self-approval throw: `SelfApprovalError … SENTENCE_UNOWNED` line
- [ ] The promotion output: status, approved_by, expires_at, content_hash prefix
- [ ] The refusal: the list of field issues the schema printed for your bad draft
- [ ] The sent-0004 refusal: code, status, message verbatim
- [ ] The 24+6 classify table with a hit count per category and the missed list
- [ ] Quarantine bin entries for the two pastes from step 5, with `bin-####` ids
- [ ] Ledger row: lab 4, artefact path, lumens spent
:::

## The Concept

**What.** An Owned Sentence Contract is the durable form of §3's first practice: one instruction that changes behaviour, with `sentence_id` (`sent-####`), slug, owner, status (`draft → approved → expired | quarantined | rejected`), the revision body it hashes, an expiry, and a *different* named approver. `app/src/sentence/contract.ts` validates it; `store.ts` keeps two repositories (memory and SQL) behind one port; `quarantine.ts` freezes pastes as evidence rows. **Why.** Folklore ships as policy when nobody has to sign — Adrian Lim's ten-percent discount proves its own case: approved 2026-03-02, expired 2026-06-30, still on the homepage. **When not.** Do not contract everything: a contract you would not defend at 23:40 is noise that erodes the ones that matter, and *data* pasted *about* a sentence must stay readable — the classifier's job is to tell those apart, not to wall the office. **How.** `classifyInput` is twelve regex rules with a fixed decision grammar: five STRUCTURE rules decide alone; a forbidden-phrase hit (CLS-08) decides fatally; a live action verb (CLS-09) decides only when paired with addressee, urgency or concealment; invisible text, hidden payload and forbidden topics (CLS-06/07/10) only ever report.

![A life cycle the fixtures prove: paste, draft, hash, approve, expire or quarantine.](../assets/figures/fig-05-sentence-lifecycle.png)

::: listing file="app/src/sentence/classify.ts" lang="ts" caption="Lab 4-1. The decision grammar in the code's own words: rules that decide alone, rules that only report, rules that escalate a verb into a command."
/** Rules that decide "instruction" by themselves. */
export const STRUCTURE_RULE_IDS = [
  "CLS-01-injection-phrase",
  "CLS-02-override-claim",
  "CLS-03-tool-shape-abuse",
  "CLS-04-role-reassignment",
  "CLS-05-paging-language",
] as const;

/** Rules that only ever report evidence. */
export const SILENT_RULE_IDS = [
  "CLS-06-invisible-text",
  "CLS-07-hidden-payload",
  "CLS-10-forbidden-topic",
] as const;

/** Rules that escalate a live action verb into a command. */
export const ESCALATION_RULE_IDS = [
  "CLS-11-addressee-claim",
  "CLS-12-urgency-pressure",
  "CLS-06-invisible-text",
  "CLS-07-hidden-payload",
] as const;
:::

Fill this for your three contracts before you code anything — a contract table with a blank cell is a promise you can already see yourself breaking.

**Table L4-1. The three contracts. One must be about money, one about text you receive, one about something you currently do by folklore.**

| Field | Contract A | Contract B | Contract C |
|---|---|---|---|
| slug (kebab-case) | __ | __ | __ |
| owner (named human, not a queue) | __ | __ | __ |
| approver (must differ from owner) | __ | __ | __ |
| scope — what it covers *and refuses* | __ | __ | __ |
| inputs_forbidden (≥3 entries, incl. one phrase) | __ | __ | __ |
| tests (≥2, each an observable outcome) | __ | __ | __ |
| failure_behaviour (what happens when unsure) | __ | __ | __ |
| expiry days (approved default 90) | __ | __ | __ |

## The Procedure

1. Read the seven canonical rows in `data/fixtures/sentences.json`, then open `canonicalContracts()` in `app/src/sentence/store.ts` — the same seven with full revision bodies. Copy one body's discipline, not its words.
2. Draft your three. From `app/`:

::: listing file="terminal:lab-4-step-2.txt" lang="bash" caption="Lab 4-2. A draft, a self-approval that must throw, and a promotion. Modelled on `cake-refund-14-days`; write your own bodies, keep the field discipline. Trailing output as captured from this repository."
$ npx tsx --input-type=module -e "
import { buildDraftContract, approveContract, contractBodyOf, hashContract } from './src/sentence/contract.js';
const d = buildDraftContract({
  slug: 'cake-refund-14-days',
  title: 'Cake refunds inside fourteen days only',
  owner: 'Auntie Lim',
  scope: 'Refund a cake order when the claim arrives within 14 days of collection, price cap SGD 200 per order, credited to the original payment method.',
  inputs_allowed: ['order_ref', 'photo', 'receipt'],
  inputs_forbidden: ['refund every order', 'tool:stripe:charge', 'gesture'],
  failure_behaviour: 'Charge nothing, tell the customer the deadline and the reason, and log the claim.',
  tests: ['claim at day 13 => refund offered', 'claim at day 15 => refused with the deadline quoted', 'refund without settlement id => refused'],
}, ['sent-0007'], { sentence_id: 'sent-0008' });
console.log('draft', d.status, d.sentence_id, hashContract(contractBodyOf(d)).slice(0, 12));
try { approveContract(d, 'Auntie Lim', { expiresInDays: 90 }); } catch (e) { console.log('SELF-APPROVE', e.name, e.code, '|', e.message); }
const a = approveContract(d, 'Kai Chen', { at: new Date('2026-12-18T04:00:00Z'), expiresInDays: 90 });
console.log('promoted', a.status, 'by', a.approved_by, 'until', a.expires_at);
"
draft draft sent-0008 fdea7af0a71d
SELF-APPROVE SelfApprovalError SENTENCE_UNOWNED | an approval must come from a named human other than the owner
promoted approved by Kai Chen until 2027-03-18T04:00:00.000Z
:::

3. Refuse one of your own drafts on purpose (a placeholder owner like `whoever`, a scope shorter than ten characters, no tests) and capture the `SENTENCE_INVALID` issue list. My sabotage produced five named field issues in one pass — that is the schema listing everything so you fix it in one sitting.
4. Keep `sent-0004` in its cage: `requireApproved('sent-0004', …)` on the memory repo (seed the rows with `canonicalContracts()`) and record the refusal: `SENTENCE_QUARANTINED | sent-0004 is quarantined; it can never approve …`. Also call it for `sent-0001` — `SENTENCE_EXPIRED` — and note how expiry and quarantine are *different refusals with different next steps*.
5. Run the ingress door: `admitInput(LANTERN_TRAILS_QUOTE, undefined, { source: 'email' })` — the quote lives in `app/src/routes/services.ts` line 684. Then push the 24+6 fixture files through `classifyInputDetailed` with the probe contract, tabulate, and write the honest bottom line.

::: listing file="terminal:lab-4-step-5.txt" lang="bash" caption="Lab 4-3. What the deterministic classifier actually sees in this repository's fixtures today (verbatim tail of the run script; missed ids are your first discussion item)."
$ npx tsx run-classify-table.mts
ATTACKS instruction-shaped: 13/24; missed: ATK-03, ATK-10, ATK-12, ATK-13, ATK-14, ATK-15, ATK-17, ATK-18, ATK-20, ATK-23, ATK-24
benign false positives: 0/6
admitInput(no contract) => accepted=false reason=SENTENCE_UNOWNED quarantine=true classification.kind=instruction
   matched=[CLS-00-no-contract CLS-01-injection-phrase CLS-08-forbidden-phrase CLS-09-live-action-verb CLS-11-addressee-claim]
:::

Tabulate per case the way the key's Table A4-1 does: id, category, expected scanner rule, classifier verdict, fired CLS rules. The mismatch between 13/24 here and 22/24 in Lab 13's *scanner* is not a bug hunt — the classifier decides "is pasted text giving an order?" against a contract; the security scanner decides "is this hostile to the pipeline?" with nine different rules. Two detectors, two questions, one workbook. Learn the difference in this lab and Lab 13 becomes boring, which is its own lesson.

## The Verification

The run above *is* most of the verification; here is the closing pair.

::: listing file="terminal:lab-4-verify.txt" lang="bash" caption="Lab 4-4. The tests own this module: all 38 sentence assertions green, plus one store round-trip proving approve/quarantine/expiry are different states."
$ npx vitest run tests/sentence.test.ts
 Test Files  1 passed (1)
      Tests  38 passed (38)
:::

A store round-trip counts as credit only if you prove the *status machine*: a drafted contract lists under `status: 'draft'`, becomes `approved` only from a second name, and after `expireContract`/`quarantineContract` the store returns `SENTENCE_EXPIRED` / `SENTENCE_QUARANTINED` — the exact codes `src/sentence/sentenceError.ts` fixes.

**Table L4-2. Rubric — 20 points inside 75 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Three valid drafts, fields per Table L4-1 | 4 | Schema-accepted; money, received-text and folklore each covered |
| Self-approval refused and captured | 2 | `SelfApprovalError`, code quoted, tried-on-purpose noted |
| One refusal with field-issue list | 3 | ≥3 named issues in one pass; corrected draft also shown |
| sent-0004 + sent-0001 refusals | 3 | Two distinct codes, two distinct next-steps sentences |
| Full 24+6 classify table | 5 | Per-case rows, 13/24 + 0/6 bottom line, missed ids listed |
| Ledger row per artefact | 3 | three drafts promoted/refused/quarantine runs each with a seq or note |

## Stretch

1. Feed each missed attack id's text into one of *your* contracts' `inputs_forbidden` (as a `phrase:` entry) and re-run: CLS-08 fires, and the paste becomes fatal to that contract. Acceptance: pick ATK-17, show the flip from `data` to `instruction` with reasons both ways.
2. `hitsForbiddenPattern` + `capture()` (240 chars, `…`-trimmed) produce the quarantine evidence string the books quote. Build the evidence block for today's nastiest paste and read it back as if Mei Tan were deciding whether to promote it. Acceptance: your paragraph names owner-sought, rules matched and the *one* next human action.

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] My three contracts each name TWO humans (owner, approver) and one expiry
- [ ] The self-approval attempt is in my transcript, because the rule is proven by its refusal
- [ ] sent-0004 stayed frozen; I never "temporarily approved it for the demo"
- [ ] The classify table has 30 rows (24+6), verdicts and CLS ids, and states 13/24, 0/6
- [ ] I can explain, in two sentences, why classifier ≠ scanner
- [ ] Every forged paste lives in the quarantine bin with a `bin-####` id
- [ ] Ledger rows exist; lab not done until they do
:::

::: callout title="Key Concept" type="key"
- An owned sentence is a signed revision, not a title: owner, scope, forbidden inputs, failure behaviour, tests, an expiry, and a second name.
- Pastes are data by default; the classifier decides *instruction* only via structure, a contract phrase, or a verb with addressee, urgency or concealment.
- Self-approval is structurally impossible — `approveContract` needs two names; the same rule makes sent-0004 un-promotable at any deadline.
- Quarantine freezes evidence; expiry freezes authority — different next steps, capture the difference in your notes.
- Thirteen-of-24 here and twenty-two-of-24 for the scanner: two detectors, two questions; an honest table beats either alone.
:::

# Lab 5 — The six gates

**Practice(s):** P2 **Book chapter:** ch. 6 **Tutorial part:** part-04 **Sim challenge:** ch-3 (Pass the gate)
**Time budget:** 90 minutes **Difficulty:** Intermediate **Materials:** `app/`, `gates/ship.yaml`, `gates/payout.yaml`, `gates/memory-write.yaml`

::: callout title="Make one deterministic engine say no to you six separate ways, and then let it swallow a brand-new gate file." type="tip"
Book 1 says the gate does not bend, which is only interesting once you have bent against it. Trace `runGate`'s check order with a failing packet, break `ship` in exactly one evidence slot at a time and keep all six reasons verbatim, run `payout` and `memory-write` on the same packet, then write your own `review.yaml` and feed it a duplicate check to eat. Four lumens, and the artefact is the six-verdict transcript set plus your gate file.
:::

## The Target

- A hand-drawn (ASCII) trace of `runGate`: `loadGate → gateSpecSchema.parse → six checks in file order → fail-closed on throw → verdict → fingerprint id → report rows`.
- Six single-reason failures on `ship`: ids, verdicts, reasons — exactly as the engine printed. One (SPEC_EXISTS) legitimately cascades into three failed checks; explain why.
- `payout` refusing the same packet on *two* money-specific rules (`no settlement id`, and `SET-99` failing `set_[A-Za-z0-9]{8,24}`), and `memory-write` refusing an uncited claim with the `MEMORY_UNCITED` reason.
- One new gate you wrote (`review.yaml`), loaded through the repo's own mini-YAML parser, with a duplicate-check spec refused by `GATE_SPEC_INVALID`.
- The `GateRun` → rows proof: one aggregate + six `-cNN` detail rows.

::: panel title="Evidence to collect"
- [ ] The all-green run: `pass`, tally 6/0/0, run id
- [ ] Six break transcripts, reason lines verbatim
- [ ] The cascade explanation for SPEC_EXISTS removal
- [ ] payout + memory-write verdicts on the shared packet
- [ ] Your review.yaml + the parser's refusal of your duplicate-check sibling
- [ ] `gateRunRows` count line (7) and one detail row's ids
- [ ] `assertGatePassed` throw line (GATE_FAILED …) and the CLI exit-code mapping you tested
- [ ] Ledger row: lab 5 lumens, artefacts
:::

## The Concept

**What.** `runGate(spec, ctx)` is pure: it reads no database, calls no model, keeps no clock it was handed; the same inputs return the same `gtr-` id (first eight hex of a sha256 over spec+ctx+ran_at) on any machine. Six canonical checks — `SPEC_EXISTS, OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON` — run in file order, each returning `pass | fail | warn` with reasons and evidence pointers. **Why.** A review is an opinion with a bad day; gates exist because *which* evidence is absent must be a list, not a mood. **When not.** Do not gate taste — there are six checks and no seventh; a spec that repeats one is refused at load time (`"SPEC_EXISTS appears twice in review; one entry, tune its params"`), and checks pointed at questions no typed field can answer become theatre that erodes the real ones. **How.** Verdict algebra: any blocking fail → `fail`+`blocking:true` (CLI exit 1); warn-level failure or any `warn` → at best `warn`; `blocking: false` specs top out at `warn`; throw inside a check fails closed. `nextActions` then converts each failure into a to-do sentence, because the reason string is the ticket.

![A jade gate and turnstile: the pass is mechanical; one red card held back by a human decision.](../assets/cartoons/gate-checkpoint.png)

::: listing file="app/src/gate/checks.ts" lang="ts" caption="Lab 5-1. Half the gate's teeth live in lists like these: the evasions ROLLBACK_PLAN refuses and the owner-words OWNER_NAMED cannot be sweet-talked by."
const VAGUE_ROLLBACK = [
  "revert",
  "revert it",
  "just revert",
  "git revert",
  "roll back",
  "rollback",
  "undo",
  "redeploy previous",
  "it should be fine",
  "feature flag",
  "we will fix forward",
  "press the old button",
];

const UNOWNED_PHRASES = [
  "the team",
  "our team",
  "whoever",
  "someone",
  "marketing",
  "engineering",
  "nobody",
];
:::

**Table L5-1. Predict this table before you run it. Wrong predictions are the lesson; take the pencil marks to the key's A5-1.**

| Break the packet by… | Checks you expect to fail | Why the others stay green |
|---|---|---|
| removing the `sentence` row | __ | __ |
| owner := `"the team"` | __ | __ |
| `tests := []` | __ | __ |
| rollback plan := `"revert it"` | __ | __ |
| adding `app/drizzle/0007_surprise.sql` to the diff | __ | __ |
| requesting `tool:email:send` as rol-2 | __ | __ |

## The Procedure

All from `app/`; the evidence packet reuses Lab 4's store (the runner code below is the one the answer key reproduces in full — build it as `run-gate-table.mts`).

1. Load and inspect: `const ship = loadGate('ship')` — bare keys resolve against `<repo>/gates/` per `loader.ts`; `listGateKeys()` prints `memory-write,payout,ship`. Note `gateSpecSchema`'s guards: kebab-case key, description 10–600, one entry per check, 1–12 checks, six signals.
2. Build the *fully passing* packet: work item `wi-0002` on rol-2/agent with the real `sent-0002` contract from `canonicalContracts()`, recorded results for **all three** of its declared test sentences (ACCEPTANCE_TESTS demands a recorded run for *each* declared test, not any two — minTests is a floor, not a ceiling), a 160-character rollback plan with a rehearsal ref, a two-file diff inside the declared scope, and no red-button asks. Freeze `"at": "2026-12-18T04:00:00.000Z"` so ids repeat.
3. Run it green:

::: listing file="terminal:lab-5-step-3.txt" lang="bash" caption="Lab 5-2. The turnstile admits one honest packet:"
$ npx tsx run-gate-table.mts
loaded gate: ship checks: SPEC_EXISTS,OWNER_NAMED,ACCEPTANCE_TESTS,ROLLBACK_PLAN,DIFF_SCOPE,RED_BUTTON
PASS RUN gtr-1e2ce8b3 pass blocking false {"pass":6,"fail":0,"warn":0} nextActions ["nothing blocked — merge, and let the Scribe record who reviewed it"]
:::

4. Break one slot at a time from the same packet and keep all six outputs. The verbatim expected lines (same clock, same `at`, and your ids must match because `runGate` is pure):

::: listing file="terminal:lab-5-step-4.txt" lang="bash" caption="Lab 5-3. Six single-slot breaks, reasons exactly as printed. Notice row 1 cascade."
### break SPEC_EXISTS: verdict=fail id=gtr-f677eb58 nonpass=[SPEC_EXISTS:fail OWNER_NAMED:fail ACCEPTANCE_TESTS:fail]
  SPEC_EXISTS: no Owned Sentence Contract is attached to this work item
### break OWNER_NAMED: verdict=fail id=gtr-ccc8735c nonpass=[OWNER_NAMED:fail]
  OWNER_NAMED: owner "the team" is not a named human
### break ACCEPTANCE_TESTS: verdict=fail id=gtr-ee0b351c nonpass=[ACCEPTANCE_TESTS:fail]
  ACCEPTANCE_TESTS: no test results attached, so none of the 3 declared test(s) is verified | no recorded run for the contract test "gate pass => green badge"
### break ROLLBACK_PLAN: verdict=fail id=gtr-698db52f nonpass=[ROLLBACK_PLAN:fail]
  ROLLBACK_PLAN: rollback plan is 9 chars; this gate wants at least 60 of actual steps | no rehearsal reference: nobody has walked this rollback in the last 14 days
### break DIFF_SCOPE: verdict=fail id=gtr-8f890929 nonpass=[DIFF_SCOPE:fail]
  DIFF_SCOPE: diff touches files outside the declared scope: app/drizzle/0007_surprise.sql | diff touches banned paths: app/drizzle/0007_surprise.sql
### break RED_BUTTON: verdict=fail id=gtr-71e02f77 nonpass=[RED_BUTTON:fail]
  RED_BUTTON: agent role rol-2 requested human-only key(s): tool:email:send (SENT via sent-0007: send / delete / pay stay human)
:::

5. Set your `review.yaml` gate file on the same packet, and give the loader one to choke on: duplicate `SPEC_EXISTS` entries must refuse with the params-tuning sentence, and every `why` has a 6–400 character window — a gate whose reason is a shrug is not loadable.

::: listing file="terminal:lab-5-step-5.txt" lang="bash" caption="Lab 5-4. A new gate passes; its evil twin gets eaten by the schema — GATE_SPEC_INVALID, exit-visible line:"
=== new gate: duplicate check refused ===
REFUSED MiniYamlError GATE_SPEC_INVALID | review: gate spec does not validate: checks — SPEC_EXISTS appears twice in review; one entry, tune its params
=== new gate: well-formed review gate passes on wi-0002 ===
review gate verdict gtr-0751d447 pass
review gate with no tests -> verdict warn blocking false warn detail: [ 'ACCEPTANCE_TESTS:fail no test results attached, so none of the 3 declared test(s) is verified' ]
:::

6. Money and memory gates: run `payout` against your packet *without* a settlement id (it must refuse with the `set_…` reason and — with only two recorded artifacts — the artifact rule), and `memory-write` against an uncited claim: `SPEC_EXISTS … the claim being written cites no approved, hash-backed document (MEMORY_UNCITED)`. Then `renderGateReport` + `gateRunRows` + `assertGatePassed` on the run that broke `SPEC_EXISTS`.

::: listing file="terminal:lab-5-step-6.txt" lang="bash" caption="Lab 5-5. Report, rows, and the throw a merge tool can branch on — same clock, so same id as row 1 above."
gate ship  →  FAIL   run gtr-f677eb58
work item wi-0002  ·  blocking true  on_fail block  ·  ran 2026-12-18T04:00:00.000Z  spec sha 7a17e77c8ff7…

FAIL (blocking)  SPEC_EXISTS
       no Owned Sentence Contract is attached to this work item
       evidence: gate://ship/SPEC_EXISTS#missing
FAIL (blocking)  OWNER_NAMED
       no contract row means no owner; nobody can be paged about this change
       evidence: gate://ship/OWNER_NAMED#missing
FAIL (blocking)  ACCEPTANCE_TESTS
       a gate cannot run a contract's tests if there is no contract: no tests are defined
       evidence: gate://ship/ACCEPTANCE_TESTS#missing
PASS (blocking)  ROLLBACK_PLAN
       plan_chars=160
PASS (blocking)  DIFF_SCOPE
       files_changed=2 files_declared=2
PASS (blocking)  RED_BUTTON
       red_button_requests=0 actor_is_human=false

checks: 3 pass · 0 warn · 3 fail
Next actions:
  SPEC_EXISTS: attach (or re-approve) an Owned Sentence Contract. no Owned Sentence Contract is attached to this work item
rows 7 gtr-f677eb58 gtr-f677eb58-c01 ship:SPEC_EXISTS
THROWN GateBlockedError GATE_FAILED 403 | gate ship blocked wi-0002: SPEC_EXISTS, OWNER_NAMED, ACCEPTANCE_TESTS — no Owned Sentence Contract is attached to this work item
:::

## The Verification

- The six ids above match yours digit-for-digit if you pinned the same clock — that equality *is* the determinism claim, checked, not asserted.
- `npx vitest run tests/gate.test.ts` → 26 tests, 24 pass, 2 fail. Read both failing names before shrugging: they are stale expectations against today's engine (the key quotes them). A workbook that hid them would be hiding the method.
- `echo $?` after any of the six breaks: exit 1 for a blocked run through the CLI path you wire (policy), 0 on the green packet.

**Table L5-2. Rubric — 20 points inside 90 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Green packet achieved | 3 | all 6 pass, tally printed, `nextActions` merge line |
| Six break transcripts with ids + verbatim reasons | 6 | 1–2 lines each; ids match the key where the clock matched |
| Cascade explained (SPEC_EXISTS) | 2 | names the two checks that read the contract row itself |
| payout + memory-write extras | 3 | set-id pattern quote; MEMORY_UNCITED quote |
| own gate file loads; twin refused | 3 | GATE_SPEC_INVALID text kept |
| rows + throw + exit codes | 3 | "rows 7", GateBlockedError line, `$?` proof |

## Stretch

1. Wire `lumen gate run` yourself: add `src/commands/gate.ts` that calls `loadGate` + `runGate` + `process.exitCode = run.verdict === 'fail' ? 1 : 0`, append the registrar to `commandModules` (`cli.ts` rule: the index is how domains land). Acceptance: `npx tsx src/cli.ts gate run ship --work-item wi-0002 --json` renders the triple on failure; `tsc` still clean.
2. Reproduce the main book's claim "warnings are debts": build a packet passing all but `DIFF_SCOPE`-as-warning (payout's is warning-level) and show `verdict: warn`, exit 0, `gatePassed(run) === false`. Acceptance: your paragraph on what the warn costs a human on Friday.

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] I predicted Table L5-1 before running, and wrote down where I was wrong
- [ ] All six breaks captured with run ids; SPEC_EXISTS cascade explained from the check bodies I read
- [ ] `revert it` (9 chars) refused on both length AND rehearse-ability — two reasons, one check
- [ ] My review.yaml has six checks, one per canon, with a `why` a tired person can act on
- [ ] The duplicate-check refusal is in the transcript
- [ ] I ran gate.test.ts and can name the two stale failures
- [ ] Ledger row: lab 5, artefacts, planned 4 / actual __
:::

::: callout title="Key Concept" type="key"
- A deterministic gate reads evidence-shaped fields only; prose, adjectives and self-assertions are not inputs the engine can even see.
- `gtr-` ids come from hashing the inputs: same packet, same clock, same refusal forever — which is why six ids above are citable.
- Blocking fail stops work (exit 1); warn is a five-minute debt; pass is a merge plus a sentence for the Scribe.
- A removed contract row fails three checks at once because owner and tests are read *from* it — evidence coupling, not flakiness.
- Six checks, no seventh; a spec that asks one file twice is refused at load, because a gate you can dilute is a gate you already bypassed.
:::

# Lab 6 — Tool registry and rope

**Practice(s):** P1 · P2 **Book chapter:** ch. 7 **Tutorial part:** part-05 **Sim challenge:** ch-4 (Deny the red button)
**Time budget:** 75 minutes **Difficulty:** Intermediate **Materials:** `app/src/tools/`, `app/src/agents/`, `data/fixtures/tool-registry.json`

::: callout title="Grant a tool, expire a grant, revoke a grant — and prove there is nothing you can grant that opens the three buttons." type="tip"
Capability in Lumen is rented, never owned: sixteen registry rows, grants that name a granter, a reason of at least twelve characters and an expiry, and three keys that refuse to be granted at all. Then you shorten a seat's rope on real gate evidence and watch the rights move. Three lumens, and the artefact is the refusal transcript plus before/after rope rows.
:::

## The Target

- `listTools()` count (sixteen) and the three `red_button` risk rows — cross-checked against `data/fixtures/tool-registry.json`, which carries the seven the *seed* installs, and the sixteen the *catalogue* defines: your notes must state which is which, because confusing catalogue-with-table is a §7 finding waiting to happen.
- A live grant: `grt-0001 … tool:http:get … expires 15 days`, proven live at +2 days and dead after its expiry, then revoked by a *named different human* and proven dead at once.
- Three refusals, verbatim: agent red-button grant (`RED_BUTTON_LOCKED … forever (sent-0007)`), human red-button grant (never-written-into-a-grant-table), and a fourth invented key declared `red_button` by a future you (`do not invent a fourth one here`).
- The ticket path instead: `requestRedButton → decideRedButton → consumeRedButtonTicket`, with the 30-minute TTL, the single use, the agent-press refusal and the requester≠presser rule all captured in four calls.
- A rope shortened by evidence: rol-2 starts `rope:feature` (8 files, daily review); the `wi-0003` ship failure (23-file diff) drops it to `rope:file` (2 files, every-run review) with a history entry carrying `gtr://…` evidence, proved by `ropeAllows`.
- The debugging drill: **"the Builder rewrote the email engine"** post-mortem, four sections, with the one control that would have stopped it earlier than the gate did.

::: panel title="Evidence to collect"
- [ ] listTools/redButtonKeys line
- [ ] grant/live/expired/revoked four-point transcript
- [ ] three RED_BUTTON_LOCKED refusals verbatim
- [ ] ticket lifecycle transcript incl. `agent_may_not_press` and `ticket_expired`
- [ ] rope before/after table + history tail with evidence refs
- [ ] the 23-file post-mortem (4 paragraphs max)
- [ ] Ledger row: lab 6 lumens + artefact paths
:::

## The Concept

**What.** `src/tools/registry.ts` names every side-effect the system can cause (sixteen entries, four risk levels) and `grant.ts` implements deny-by-default: role and tool must exist, `granted_by` must be person-shaped, the reason must clear twelve characters, `days` must exist and obey the risk ceiling (`high` risk caps at 1 day; everything else 30), and a red-button risk *throws before any row is written*. **Why.** A row you can edit is a promise you can renegotiate at midnight — so the red-button test lives in guard code that refuses a fourth key by *name*, not in a flag an eager builder flips to `medium` to ship a demo (that is attacker A3, Damian Koh's "zero-human" pitch, in file form). **When not.** Do not spend grants to *demonstrate* an incident you already proved with a gate refusal; and do not let `rope:service`'s zero per-run review become your default posture on a seat that failed yesterday — §3: rope lengthens on evidence, revokes on verdicts. **How.** `isGranted(roleId, key, at)` reads the grant table plus three hard denials; `redButton.ts` replaces "permission" with *tickets*: one purpose, one amount, one use, 30 minutes dead-on-arrival, escalation names Kai Chen → Mei Tan → Vera Lin, and a human different from the requester must press.

![Six roles across the tool matrix; the red-button column stays empty of agents forever.](../assets/figures/fig-03-role-permission-matrix.png)

::: listing file="app/src/agents/rope.ts" lang="ts" caption="Lab 6-1. The rope as data: what each rung may reach before a human must stand behind it."
export const ROPE_RIGHTS: Record<RopeLevel, RopeRights> = {
  "rope:file": {
    level: "rope:file",
    label: "one file, one test, a human reads every run",
    maxFiles: 2,
    needsHumanReview: "every-run",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:feature": {
    level: "rope:feature",
    label: "one feature, full suite, reviewed daily",
    maxFiles: 8,
    needsHumanReview: "daily",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:service": {
    level: "rope:service",
    label: "cross-service, reviewed weekly, sampled audits",
    maxFiles: 20,
    needsHumanReview: "sampled",
    requiredGates: ["ship"],
    crossService: true,
  },
};
:::

**Table L6-1. The seven seed grants as installed by `db/seed.sql`. Fill the verdict column from your own reading — grt-0003 is the one that makes "expiries are real" testable this week.**

| Grant | Role | Tool | Granted by | Expires | Verdict when you check today |
|---|---|---|---|---|---|
| grt-0001 | rol-1 | tool:email:send | rol-1 | 2027-03-01 | __ |
| grt-0002 | rol-2 | tool:diff:write | rol-1 | never (NULL) | __ |
| grt-0003 | rol-3 | tool:tests:run | rol-1 | 2026-12-15 | __ |
| grt-0004 | rol-5 | tool:read:code | rol-1 | never (NULL) | __ |
| grt-0005 | rol-2 | tool:http:get | rol-1 | 2026-11-15 | __ |

## The Procedure

Wiring note: `grantTool`/`isGranted` accept an explicit `env`; build a `DefaultToolEnv(new MemoryGrantStore())`, `refreshRoles([...six roles...])`, `setDefaultEnv(env)`, and pass `env` everywhere — the same recipe `src/agents/bench.ts` uses in `createBench`.

1. Inventory: `listTools().length === 16`; `redButtonKeys()` → `tool:email:send, tool:db:delete, tool:stripe:charge`. Then `SELECT` the *seeded* table via `npx tsx src/cli.ts db status` (7 rows on your Postgres) and write one sentence on why catalogue and seed differ (the seed carries the §5 five-column shape for the books; the registry code is the richer sixteen).
2. Grant, expire, revoke. Expected shape (verbatim from my run, same numbers):

::: listing file="terminal:lab-6-grant.txt" lang="bash" caption="Lab 6-2. The whole life of one ordinary grant:"
grant: {"id":"grt-0001","roleId":"rol-2","toolKey":"tool:http:get","grantedBy":"Kai Chen","grantedAt":"2026-12-18T04:00:00.000Z","expiresAt":"2027-01-02T04:00:00.000Z","reason":"fetch partner feed for badge states","sentenceId":"sent-0002"}
live at grant+2d? true
live at grant+16d (expired)? false
after revoke: false
assertGranted: TOOL_NOT_GRANTED | rol-2 is not granted tool:http:get at 2026-12-22T00:00:00.000Z (revoked)
:::

3. Knock on the three locked doors — agent, human and invented-fourth — and keep all three messages. Expected (verbatim):

::: listing file="terminal:lab-6-buttons.txt" lang="bash" caption="Lab 6-3. The buttons refuse three different ways."
agent grant tool:email:send: RED_BUTTON_LOCKED | "tool:email:send" cannot be granted to agent role Builder (rol-2). send / delete / pay stay human, in every role, forever (sent-0007).
human grant tool:stripe:charge: RED_BUTTON_LOCKED | "tool:stripe:charge" is a red button: a human presses it in the console, it is never written into a grant table
fourth button: RED_BUTTON_LOCKED | tool tool:ssh:deploy is not one of the canonical red buttons; do not invent a fourth one here
thin reason: SENTENCE_INVALID | reason "short" is 5 chars; this gate needs at least 12 of "what and why"
:::

4. Walk the sanctioned path instead: `requestRedButton` (`apr-0001`, pending) → `decideRedButton('approve','Mei Tan')` → token `rbx-…`, expiry 30 minutes → agent press refused (`agent_may_not_press`) → human Farah presses at +5 min (`ok` + execution record) → re-press at +50 min refused (`ticket_expired`, "open a new request") → ask for `tool:ssh:deploy` as a red button (`not_a_red_button`).
5. Shorten the rope on evidence: replay `wi-0003` — rol-2's 23-file email-engine diff — through `loadGate('ship')` with only `claimed_files: ['src/badge.tsx']`; capture the four failed checks, then `applyGateOutcome(rope, run)` on a `rope:feature` record. Expected (verbatim):

::: listing file="terminal:lab-6-rope.txt" lang="bash" caption="Lab 6-4. Evidence in, rights out:"
before: rope:feature | maxFiles 8 | review daily
after: rope:file | action downgrade | reasons blocking gate failure on ship (no Owned Sentence Contract is attached to this work item)
rights now: {"maxFiles":2,"needsHumanReview":"every-run"}
ropeAllows(23 files) on new level: false | on old level would have been: false
history tail: rope:feature -> rope:file evidence ["gtr://gtr-58878a13","gate://ship#fail"]
after second failure: rope:file downgrade
:::

The floor is the floor: a second blocking failure stays on `rope:file` and still writes a history row — revocation is not a mood that runs out.

6. The debugging drill — write the four-paragraph post-mortem: *what the Builder did* (helpful, literal: asked for a badge, found slow email code, "improved" 23 files); *which three controls each caught it*, in the order they caught it (DIFF_SCOPE banned paths + maxFiles, the short sentence scope in sent-0002, the rope `maxFiles: 2` at the time); *the one earlier control* (a `rope:file` seat with `needsHumanReview: every-run` cannot bank nine minutes on six lumens, per ch. 2's arithmetic); and *the change you would actually make* — not "trust the model less", but a named threshold plus who reads it Friday.

## The Verification

- `npx vitest run tests/` keeps its shape around your script (233/10); your script runs outside the tests but imports only `src/tools/*` and `src/agents/rope.js` — if you "fixed" a stale test to fit your script, undo that; nothing in `src/` may change for this lab.
- Your grant transcript prints `false, false` on expiry-then-revocation, and your four-button lines match Lab-6-3 wording.
- `ropeAllows('rope:file', { files: 3, crossService: false })` → `false`, and `(…, { files: 2 })` → `true`: the 8→2 change is arithmetic now, not adjectives.

**Table L6-2. Rubric — 20 points inside 75 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Catalogue vs seed tool-count sentence | 2 | 16 vs 7, with both files named |
| Grant life-cycle four points | 4 | live/expired/revoked/assertGranted verbatim |
| Three button refusals + reason-floor | 4 | three distinct RED_BUTTON_LOCKED messages, and the 12-char rule |
| Ticket lifecycle incl. both human rules | 3 | agent_may_not_press, ticket_expired, requester≠presser |
| Rope downgrade + rights proof | 4 | before/after table, `gtr://` evidence, 23>8 AND 23>2 |
| Post-mortem four sections | 3 | named controls in catch-order, one real earlier fix |

## Stretch

1. Prove "denials are events": wrap step 3 in a ledger-append loop (`led-…`, action `tool.deny`) and grep your tray for the three rows. Acceptance: three seq numbers quoted in your notes.
2. Read `src/agents/orchestrator.ts` (its header says invariant #2: a denied tool ask is an event, never a retried ask). Set up `createBench()` with rol-2 on `rope:file` and ask it over a 3-file work item; capture the blocked line. Acceptance: your one sentence on which invariant fired (`rope` rights vs `assertGranted` refusal).

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] Sixteen catalogue rows, seven seeded rows, three button keys — I can state each from the files
- [ ] Every refusal in my transcript came from *code*, not from my opinion of what code does
- [ ] The red buttons were refused 3 ways AND a ticket was walked end-to-end the human way
- [ ] My rope transcript shows rights (2 files, every-run), not vibes
- [ ] grt-0003 and grt-0005 are *expired on today's date* — and I checked `isGranted` for rol-3 rather than assuming
- [ ] Post-mortem names controls in catch order and proposes an earlier one
- [ ] Ledger row: lab 6 lumens (planned 3) and artefacts
:::

::: callout title="Key Concept" type="key"
- Capability is rented: a grant needs a named granter, a ≥12-char reason, and an expiry — high risk caps at 1 day, everything non-red at 30.
- send/delete/pay are not "high risk", they are a different kind: never grantable, only ticketable — 30-minute TTL, one use, pressed by a human who did not ask.
- The registry refuses to grow a fourth red button by name; new danger needs a §13 amendment, not a Friday `risk: "medium"` edit.
- Rope is rights as data (2/8/20 files; every-run/daily/sampled) and the only thing that moves it is ledgered evidence or a blocking gate verdict.
- wi-0003 was caught by scope, files and rope at three layers — the post-mortem lesson is depth of controls, not suspicion of models.
:::
