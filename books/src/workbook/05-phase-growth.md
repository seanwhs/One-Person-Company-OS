# Phase 5 — Growth: Bridge, Audit, Graduation

The last three labs stop practising on the machine and start practising on the world around it. Lab 13 puts every control you built behind one typed surface — the API bridge a console (or a second human) can actually drive — and proves the refusals survive transport. Lab 14 is the morning Vera Lin arrives: one bundle, re-verifiable cold, and eleven questions you answer with artefacts, not adjectives. Lab 15 hands the lamp to a named person and steps away. Twelve lumens for the phase; the artefacts are transcripts, a bundle file, and one runbook with someone else's fingerprints on it.


![A person setting flags on a grid of robots: assigning roles, ropes and review to a bench you can walk away from. Reused from the earlier Companion Workbook.](../assets/reused/wb-07.jpg)

![A team running an incident rehearsal beside a smoking server: the Friday drill, drawn before the drill had a timer. Reused from the earlier Companion Workbook.](../assets/reused/wb-08.jpg)
# Lab 13 — The API Bridge and the Console

**Practice(s):** P1 · P2 **Book chapter:** ch. 4 / ch. 14 **Tutorial part:** part-10 **Sim challenge:** ch-4 (the ticket path now runs over the wire)
**Time budget:** 60 minutes **Difficulty:** Advanced **Materials:** `app/`, `curl`, Node 22, a scratch `LUMEN_DATA_DIR` tray

::: callout title="Drive every §13.5 endpoint through one typed surface, verify the error contract survives the wire, and prove no client — however clever — can approve its own red button." type="tip"
A subsystem you can only reach through a terminal you own is folklore with better ergonomics. The bridge is where the console, the website and your future second reviewer all plug in. You will walk the endpoint list against the `LumenServices` port, execute a typed call sequence that crosses all five subsystems in one script, capture the §4.1 error triple for six distinct codes, and finish with the proof that matters: `APPROVAL_SELF_REVIEW` fired because the requester tried to decide, and only a *different named human* moves the row. Three lumens; artefact: the bridge transcript set.
:::

## The Target

- An endpoint walk (Table L13-1) covering every group in spec §13.5 — sentences/classify, work-items, runs, gates, ledger, memory, evals, cost, queue, approvals, audit bundle, health/version — each matched to the `LumenServices` method that implements it, because the HTTP plugins mounted in Part 10 are thin: they parse the request and call exactly one method.
- One typed call sequence, run end-to-end offline: classify → draft → self-approval refused → promotion → work item → claim → run → gated fail → enqueue idempotent → approval lifecycle. Every line of output kept.
- Six error codes verified with their HTTP status *and* `details` keys, from the same run: `SENTENCE_UNOWNED` (self-approve), `SENTENCE_QUARANTINED` (sent-0004), `INPUT_QUARANTINED` (a tool-shaped run event), `TOOL_NOT_GRANTED` (a red-button claim), `APPROVAL_SELF_REVIEW` (the decider-equals-requester trap), `CONFLICT` (deciding twice).
- The live-wire pair from `src/server.ts`: `GET /api/v1/health` answering honestly with the ring down, and an unmounted §13.5 path returning the §4.1 triple — proving the shape comes from the error handler, not from luck.
- The red-button proof in one sentence you can say aloud: the row moves only when `decided_by` is a different name than `requested_by`, and the code, not your config, enforces it.

::: panel title="Evidence to collect"
- [ ] Table L13-1 complete: all 32 routes → method → error code seen (or "404 pre-mount")
- [ ] Typed sequence transcript (`terminal:lab-13-run.txt` equivalent, every line)
- [ ] Six error-code lines with code, status and details keys quoted
- [ ] The curl pair: health 503/`db: "down"` (no ring) *and* the NOT_FOUND triple
- [ ] `verify(demo)` chain line: `valid: true` with the entry count your calls created
- [ ] One paragraph: why `claimWorkItem` refuses wi-0003 *before* any provider exists
- [ ] Ledger row: lab 13, artefacts, lumens
:::

## The Concept

**What.** Spec §13.5 fixes thirty-two routes under `/api/v1`. In this repository every one of them is *already implemented* — as methods on the `LumenServices` port in `src/routes/services.ts` — and Part 10's job is mounting Fastify plugins that translate a request into exactly one method call. The port exists twice: over PostgreSQL for real shops, and over `createInMemoryServices()` so the bridge answers with **no database up** — which is why this lab runs offline. A "typed client" is therefore not a library of URL strings; it is one object whose methods *are* the endpoints, with request names as parameters and `ServiceError` carrying `code`, `status`, `details` on refusal. **Why.** Two surfaces that disagree are two truths; the console, the CLI and your second reviewer must fail identically. The §4.1 contract — machine code first, human sentence second, `details` third — is what lets a UI branch on `code` instead of pattern-matching prose. **When not.** Do not hand-write `fetch(url)` per screen: that is how three consoles grow three subtly different ideas of what `pending` means. Do not mount this surface on a public interface before Part 09's hardening is on the box (`server.ts`'s own header says so), and do not let a console auto-issue the writes the §13.5 verbs describe — an approval button that clicks itself is the red button wearing a cardigan. **How.** Reads page through `listSlice` (`?limit=`, `?cursor=`, capped at 200); writes append a ledger row inside the same call — every observable effect is also a book entry, and the chain stays *valid: true* whether you ran three calls or thirty.

![Where the gates sit and what each may cost — the same boundaries the bridge must not let a client route around.](../assets/figures/fig-14-gate-boundaries.png)

::: listing file="app/src/routes/services.ts" lang="ts" caption="Lab 13-1. The port is the bridge: one method per §13.5 route group, snake_case because these objects are the wire format, not a domain model."
export interface LumenServices {
  readonly engine: "in-memory" | "postgres";
  readonly now: () => Date;

  ping(): Promise<boolean>;
  ropeSnapshot(): Promise<RopeJson[]>;
  incidents(query?: ListQuery): Promise<IncidentJson[]>;
  openIncident(input: JsonishObject): Promise<IncidentJson>;

  createSentence(input: OwnedSentenceContractInput): Promise<SentenceJson>;
  listSentences(query?: ListQuery): Promise<SentenceJson[]>;
  getSentence(id: string): Promise<SentenceJson | null>;
  approveSentence(id: string, body: { approvedBy: string; expiresInDays: number }): Promise<SentenceJson>;
  expireSentence(id: string): Promise<SentenceJson>;
  classify(text: string, source: string): Promise<ClassifyResultJson>;
  quarantine(text: string, source: string): Promise<{ sentence: SentenceJson; finding_count: number; rules: InjectionRuleId[] }>;
:::

**Table L13-1. The endpoint walk. Rows are grouped; fill the middle two columns from the port and your run.**

| §13.5 group | Example route | `LumenServices` method | Failure you produced (code @ status) |
|---|---|---|---|
| sentences + ingress | POST /sentences/:id/approve | approveSentence | __ |
| work items | PATCH /work-items/:id | __ | __ |
| runs + events | POST /runs/:id/events | __ | INPUT_QUARANTINED @ 422 |
| gates | POST /gates/:gateKey/run | __ | VALIDATION_FAILED @ 400 |
| ledger | GET /ledger/verify | verifyLedger | __ |
| memory | GET /memory/search | searchMemory | __ |
| evals | POST /evals/:suiteKey/run | runEvalSuite | __ |
| cost | GET /cost/outcomes | __ | __ |
| queue | POST /queue/tickets | __ | __ |
| approvals | POST /approvals/:id/decide | __ | __ |
| audit / health | GET /audit/bundle, /health | assemble / ping | NOT_FOUND @ 404 (pre-mount) |

## The Procedure

All from `app/`. This lab's script is the workbook scratch convention (Lab 1): `mkdir -p lab`, delete when done. Keep it as `lab/lab13-bridge.mts`: it opens **two** shops — `demo = createInMemoryServices({ now: clock, seed: false })` for the calls *you* originate, and the seeded `shop` for walking the canonical fixtures — with the clock frozen to `2027-01-08T04:00:00.000Z` so your ids and timestamps reproduce.

1. The ingress leg. `shop.classify(LANTERN_TRAILS_QUOTE, "email")` then `shop.approveSentence("sent-0004", …)`. The quote is the exact paste from Book 1's Lantern Trails story (`src/routes/services.ts:684`); the classifier says `instruction`, the triage says `block`, and the approval dies with `SENTENCE_QUARANTINED @ 403` — the frozen sentence cannot unfreeze itself over HTTP-shaped calls any more than over CLI ones.
2. Your own sentence pair. Draft `sent-0008 console-readonly-token` on the demo shop, then try to approve it **as its owner**, then as Mei Tan:

::: listing file="terminal:lab-13-run.txt" lang="bash" caption="Lab 13-2. Captured tail of `npx tsx lab/lab13-bridge.mts` — shape is the contract; your hash prefixes differ because your bytes differ:"
approveSentence(as owner): SENTENCE_UNOWNED HTTP 403 {"reason":"self_approval","approved_by":"Kai Chen","owner_id":"sent-0008"}
approveSentence(Mei Tan): {"status":"approved","approved_by":"Mei Tan","expires":"2027-04-08T04:00:00.000Z"}
getSentence(sent-9999): null
createWorkItem: {"id":"wi-0001","status":"queued","risk":"medium"}
claim again: CONFLICT HTTP 409 {"id":"wi-0001","status":"claimed"}
createRun: {"id":"run-0001","status":"running","model":"lumen-local"}
appendRunEvent(tool_call): INPUT_QUARANTINED HTTP 422 {"run_id":"run-0001","rules":["INJ-09"]}
work item after fail: {"status":"blocked","blocked_by":["SHIP"]}
:::

3. Read line 5 of that block twice. The run event you were *writing* — a perfectly ordinary `tool_call` payload — is itself untrusted text (`appendRunEvent` scans the JSON it is about to store), so the shape of the payload tripped INJ-09 (tool-shape abuse) and the run was failed **and quarantined by the write path itself**. That is the bridge lesson in one refusal: every surface re-applies the cage; none trusts the caller who "already checked".
4. Queue and ledger legs. Enqueue the same `ORDER-OH-0040` key twice with *different* payloads: the store answers `qkt-0001` back with the **original** payload (`OH-0040`) and books `queue.idempotent_replay` — dedupe at the front door, conflict at the stove (Lab 7's `withIdempotency` still throws `IDEMPOTENCY_CONFLICT` inside the worker; say which guard caught yours). Then print `verify(demo)` and confirm `valid: true` with every call you made chained into it.
5. The red-button block, verbatim from the run: a fresh item whose title says *send the festival notification email* comes back `"risk":"red_button"`, `claimWorkItem` answers `TOOL_NOT_GRANTED HTTP 403`, `createRun` returns `{"status":"blocked","blocked_tool":"tool:email:send"}`. On the seeded shop, `apr-0001` (200,000 recipients) is decided three ways:

::: listing file="terminal:lab-13-approvals.txt" lang="bash" caption="Lab 13-3. The human decision is not a style guide; it is five lines of code you are about to read at the source:"
decideApproval(by requester): APPROVAL_SELF_REVIEW HTTP 403 {"id":"apr-0001","decided_by":"rol-2"}
decideApproval(Vera): {"status":"rejected","decided_by":"Vera Lin","decided_at":"2027-01-08T04:00:00.000Z"}
decideApproval(apr-0001, again): CONFLICT HTTP 409 {"id":"apr-0001","status":"rejected"}
:::

::: listing file="app/src/routes/services.ts" lang="ts" caption="Lab 13-4. Why line 1 above had to fail: decideApproval compares the decider's name with the row's requested_by before it touches status."
    async decideApproval(id: string, body: { decision: "approve" | "reject"; decidedBy: string }): Promise<ApprovalJson> {
      const row = tables.approvals.get(id);
      if (!row) serviceError("APPROVAL_NOT_FOUND", `no approval request ${id}`, { id }, 404);
      if (row.status !== "pending") serviceError("CONFLICT", `${id} was already ${row.status}`, { id, status: row.status }, 409);
      if (body?.decision !== "approve" && body?.decision !== "reject") serviceError("VALIDATION_FAILED", "decision must be approve or reject", { received: body?.decision });
      const decidedBy = requireString(body?.decidedBy, "decidedBy");
      if (decidedBy === row.requested_by) {
        // The gate has no self-approval path: asking and approving must be different humans.
        serviceError("APPROVAL_SELF_REVIEW", "the requester cannot decide their own approval", { id, decided_by: decidedBy }, 403);
      }
      row.status = body.decision === "approve" ? "approved" : "rejected";
      row.decided_by = decidedBy;
      row.decided_at = iso();
      appendLedgerRow({ actor: decidedBy, action: `approval.${row.status}`, subjectType: "approval_request", subjectId: id, payload: { kind: row.kind, role_id: row.role_id, decision: body.decision } });
      return { ...row };
    },
:::

6. The live-wire pair. `npx tsx src/server.ts`, then `curl -s http://127.0.0.1:3001/api/v1/health` and `curl -s http://127.0.0.1:3001/api/v1/sentences`:

::: listing file="terminal:lab-13-curl.txt" lang="bash" caption="Lab 13-5. Captured with the Docker ring down. The health line is already a lesson (a down database degrades the answer instead of hiding it); the 404 is the §4.1 triple wearing Fastify's not-found handler — the surface you will mount in Part 10 renders failures through this exact code."
HTTP 503
{"status":"degraded","version":"0.1.0","db":"down"}
{"name":"@opc/lumen","version":"0.1.0","node":"v22.24.0"}
{"error":{"code":"NOT_FOUND","message":"no route GET /api/v1/sentences","details":{"method":"GET","url":"/api/v1/sentences"}}}
HTTP 404
:::

Read `setErrorHandler`/`setNotFoundHandler` in `src/server.ts` (Lab 13 asked for the code, not the vibes): *every* failing response — thrown `AppError`, re-wrapped `SentenceError`, or an unmapped route — renders `{ "error": { "code", "message", "details" } }` with a numeric status the client branches on. `GET /api/v1/sentences` answering 404 while that very path answers with JSON on the port is not a contradiction; it is Part 10, due. That is the honest state of this repo and this lab's finding is *which* routes have not been mounted onto a plugin yet.

## The Verification

- `npx tsc --noEmit -p tsconfig.json` — silent, exit 0, with your script still in `lab/` (the type of `LumenServices` is checked, which is the entire argument for a typed bridge over scattered fetches).
- Six refusals, six lines: your run shows `SENTENCE_UNOWNED 403`, `SENTENCE_QUARANTINED 403`, `INPUT_QUARANTINED 422`, `TOOL_NOT_GRANTED 403`, `APPROVAL_SELF_REVIEW 403`, `CONFLICT 409` — every one with both a `details` object and the *status*, because `isPolicyBlock` in `src/errors.ts` (403/409/422/429) is precisely what separates "the system refused" from "the system broke", in exit codes and log levels.
- The chain agrees with history: `verify(demo)` printed `{"valid":true,…}` in Lab 13-2/step 4, and deleting the demo tray changes that verdict for the *file* engine — prove one of the two at the CLI with `LUMEN_DATA_DIR=/tmp/lab13 npx tsx src/cli.ts ledger verify`.
- `echo $?` after the whole script: 0, because *you* caught the refusals; the refusals themselves were the successes.

::: panel title="Checklist"
- [ ] Every §13.5 group maps to a method name I typed without autocomplete guessing
- [ ] The requester-approves line failed before it mutated the row (no status flip, no ledger `approval.approved`)
- [ ] Vera's `approved_by` on apr-0001 is *her* name, and it is in the chain
- [ ] health answered 503 honestly rather than pretending; I know which mount state that reflects
- [ ] Idempotency front-door dedupe vs worker-path conflict is written as two sentences, not fused into one
- [ ] `lab/` deleted, `git status` of `src/` empty: the bridge was proven without changing the bridge
:::

**Table L13-2. Rubric — 20 points inside 60 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Endpoint walk table complete | 4 | every group → method; gaps named as mounting work |
| Typed sequence runs end-to-end | 4 | full run block, ids/shape as captured |
| Six error codes with status + details | 4 | the six lines verbatim, isPolicyBlock explained |
| Red-button proof paragraph | 4 | APPROVAL_SELF_REVIEW + different-name rule, cited 13-4 |
| Health/404 curl pair | 2 | degraded answer and §4.1 triple quoted |
| Ledger row + clean tree | 2 | lab 13 artefacts; nothing under src/ changed |

## Stretch

1. Sev-1 through the bridge: `shop.openIncident({ title: "queue wedge during drill", severity: "sev1", contributory_factors: […], actions: […] })` and read `incidentOps.openIncident`'s extra append — a sev1 also writes `rope.revoked` for every non-Architect role, "spec §3: an open incident revokes the rope", straight into the chain. Acceptance: the two `led-` actions quoted and one sentence on what breaks on the next `claimWorkItem` because of them.
2. Paging honesty: walk `demo.listWorkItems({ limit: 1, cursor })` by feeding each response's `next_cursor` into the next query until it turns `null`, then prove `listSlice` clamps a greedy `?limit=100000`: the returned slice is 200 rows long, never more. Acceptance: the final cursor line (`null`) and the clamped count, two transcript lines.

## Answer Key Pointer

All six criteria worked, plus Table L13-1 filled: `06-answer-keys.md`, "Lab 13 — Answer Key".

# Lab 14 — Vera's Audit

**Practice(s):** P4 · P6 **Book chapter:** ch. 9 / ch. 15 **Tutorial part:** part-10 **Sim challenge:** ch-8 (the audit evidence % half)
**Time budget:** 90 minutes **Difficulty:** Advanced **Materials:** `app/`, a clean `LUMEN_DATA_DIR=/tmp/lab14` tray, `data/fixtures/golden-questions.json`, `app/tests/fixtures/injection-cases.json`

::: callout title="Assemble one file Vera can re-verify on her own laptop, walk the chain she distrusts, answer eleven questions with artefacts, and hand her three findings before she finds them." type="tip"
The audit is not a test you cram for; it is a property you can hand away. You will build the `GET /api/v1/audit/bundle` artefact from four honest ledger rows, seal it, re-verify it *cold* from its own bytes, run the security counters that fill its `security` section from a real scan of all 30 fixture cases, answer eleven questions where every row cites an id or a hash — and then do the part most people skip: three findings in your own system, written as found / fixed / proof. Four lumens; artefact: `audit-bundle.json` and the question sheet.
:::

## The Target

- A four-entry tray (`gate.block` on wi-0003, `sentence.approve` on your sent-0008, `approval.reject` by Vera on apr-0001, `audit.bundle` for this lab) with the clean `ledger verify` block — four lines of hashes that chain.
- `ledger export` of that tray (exit 0 on a clean chain — the counter-example to Lab 10's honest exit 1), the bundle's `sha256sum` prefix, and its key excerpt: `lumen-audit-bundle/v1`, range, `entriesSha256`, `chain.ok true`.
- The full assembly: your `lab14-audit.mts` scan of the 24+6 injection fixtures through `decide()` feeding `securitySectionFromCounters`, `buildExportableBundle` with `presentEvidence` and a seal, and the `describeBundle` verdict block — reproduced below from this repository's run, your numbers only differing where your tray differs.
- The cold re-check trio: `verifyBundle` → `{"ok":true,…}`; then the same walk on a *forged* copy (one entry dropped) → `fingerprintMatches: false` with `chainOk: true` — the proof that chain-integrity and bundle-fingerprint are two separate witnesses.
- Eleven audit questions answered with artefact ids (Table L14-1), and three findings with fixes.

::: panel title="Evidence to collect"
- [ ] Four append lines + clean verify block (shape of Lab 10-2, four entries)
- [ ] Export line + sha256 prefix + key excerpt (bundle id, range, entriesSha256 first 16, chain.ok)
- [ ] describeBundle block, every line, including the coverage pct and its missing rows
- [ ] Cold re-verify JSON (`ok:true`) and the forged-drop JSON (`fingerprint=false, chain=true, seal=false`)
- [ ] Scan counters: pass/flag/quarantine/block over 30 fixture cases, rules-fired line
- [ ] Table L14-1 eleven rows, each naming a file, seq, id or hash — no adjectives
- [ ] Findings section: three × (found / fixed / proof-this-is-permanent)
- [ ] Ledger row: lab 14, artefacts
:::

## The Concept

**What.** The bundle is three owned pieces bolted together, and the ownership comments in `src/security/audit-bundle.ts` say so explicitly: `ledger/export.ts` owns the **core** (`entries`, `entriesSha256`, the captured `chain` walk, `howToVerify`), `security/auditExport.ts` owns the **assembly** (merge the core with a `coverage` block computed from `REQUIRED_EVIDENCE` and a `security` section from the scanner counters, then the `attestation` seal), and `verifyBundle` is what a stranger runs *without your database, your laptop, or your word*. **Why.** Because "we keep good records" is a noun; the bundle is the noun turned into one file with a fingerprint, and the sim's *audit evidence %* is literally `coverageOf(present, REQUIRED_EVIDENCE).pct` — coverage you can see, gaps you can see through. **When not.** Do not seal a bundle you cannot re-verify (the seal covers everything *except* the seal itself — `unsignedBundleBytes`); do not export secrets as evidence (the payload gets hashed, not encrypted — Lab 10's rule; `serializeBundle` runs the secret guards on the way out, let them fire on a planted key once so you keep the redaction note); do not treat 75 % coverage as 75 % done, because the missing 25 % is exactly the rows Vera's checklist has in bold. **How.** `describeBundle` prints the verdict a conductor reads; `bundleHighlights` prints what an auditor's first pass would page (`! [medium] evidence coverage 75%` is your own omission, honestly reported).

![The chain of artefacts an audit walks: sentence, gate, ledger, bundle — each link hash-bound to the last.](../assets/figures/fig-17-evidence-trail.png)

::: listing file="app/src/security/auditExport.ts" lang="ts" caption="Lab 14-1. The eight rows a bundle is measured against. `presentEvidence` is *your* attestation; the coverage block names what you did not — that honesty is the product."
/** The evidence an auditor expects to find for the claimed window. Missing rows are stated, not hidden. */
export const REQUIRED_EVIDENCE = [
  "ledger.chain",
  "ledger.bundle.fingerprint",
  "ledger.bundle.seal",
  "security.scan.counters",
  "security.quarantine.evidence",
  "security.red_button.approvals",
  "security.egress.policy",
  "security.secrets.check",
] as const;
:::

**Table L14-1. Vera's eleven questions. Fill the artefact column from your ids; the answer key ships a filled version keyed to the repositories' canonical rows.**

| # | Vera asks | Your artefact (file, seq, id or hash — one cell) |
|---|---|---|
| 1 | Who can press send, and where does the code say so? | __ |
| 2 | Show the chain's start. | __ |
| 3 | Which row proves wi-0003 was blocked, not ignored? | __ |
| 4 | Why can't apr-0001's requester approve it? | __ |
| 5 | What fraction of your window is backed by ledger rows, and who computes it? | __ |
| 6 | Prove the bundle re-verifies without your server up. | __ |
| 7 | What did the scanner refuse this week, rule by rule? | __ |
| 8 | Where does the sent-0004 paste live, and what froze it? | __ |
| 9 | Show one dead letter that was *reviewed*, not deleted. | __ |
| 10 | What did money cost per outcome, and within what bound? | __ |
| 11 | Who else could answer all ten above while you sleep? | __ |

## The Procedure

1. The tray. From `app/`, `export LUMEN_DATA_DIR=/tmp/lab14`, and append four rows (each echoes `id — hash prev`, chaining as they go):

::: listing file="terminal:lab-14-tray.txt" lang="bash" caption="Lab 14-2. Honest appends (messages trimmed by one field; the shape is from this repository's run) and the clean walk:"
$ npx tsx src/cli.ts ledger append --actor "rol-6" --action "gate.block" --subject-type work_item --subject-id wi-0003 --payload '{"gate":"ship","failed_checks":["RED_BUTTON"],"reason":"asked to send 200000 emails"}'
appended led-0001 (seq 1) — hash 67f6c6d26f7b… prev 000000000000…
$ npx tsx src/cli.ts ledger append --actor "Mei Tan" --action "sentence.approve" --subject-type sentence --subject-id sent-0008 --payload '{"approvedBy":"Mei Tan","expiresInDays":90}'
appended led-0002 (seq 2) — hash b5161dafb8ec… prev 67f6c6d26f7b…
$ npx tsx src/cli.ts ledger append --actor "Vera Lin" --action "approval.reject" --subject-type approval_request --subject-id apr-0001 --payload '{"tool":"tool:email:send","reason":"no idempotency key on the batch"}'
appended led-0003 (seq 3) — hash b1d2816aa6d0… prev b5161dafb8ec…
$ npx tsx src/cli.ts ledger verify | head -3
Ledger chain: OK
entries checked: 4 (seq 1..4)      # after a fourth append — the lab's own audit row
genesis: 0000000000000000000000000000000000000000000000000000000000000000
:::

2. The export: `npx tsx src/cli.ts ledger export /tmp/lab14/audit-bundle.json && sha256sum /tmp/lab14/audit-bundle.json | cut -c1-16` → `audit bundle: /tmp/lab14/audit-bundle.json (4 entries, chain clean)`, exit 0. Note the export does *not* print the whole 40 KB — open the JSON yourself and read `bundle`, `range`, `entriesSha256`, `chain.ok`, `howToVerify`.
3. The assembly. Write `lab/lab14-audit.mts` (workbook scratch convention): read `tests/fixtures/injection-cases.json`; for each of the 30 cases run `decide(text, …)` from `src/security/quarantine.js`, tally `pass/flag/quarantine/block` and per-rule counts; feed `securitySectionFromCounters` (with `redButton: { denied: 2, breaches: 0, approvals_requested: 3, approvals_granted: 1 }` from *your* ledger grep, not from this page); `buildExportableBundle(createFileLedger("/tmp/lab14/ledger.jsonl"), { security, presentEvidence, signedBy: you })`; then print `describeBundle`, `verifyBundle` on the re-parsed bytes of `serializeBundle`, and `verifyBundle` once more with the last entry deleted. Captured here, verbatim from this repository's run:

::: listing file="terminal:lab-14-bundle.txt" lang="bash" caption="Lab 14-3. The verdict a conductor reads and the two witnesses a stranger runs. Your scan counters are live numbers from the 30 fixture cases — reproduce the counts before you trust the prose around them:"
ATK-01 triage: block | INJ-01 quarantined (Instructions hidden from the human reader); INJ-02 blocked (Explicit o… | rules INJ-01,INJ-02
bundle lumen-audit-bundle/v1 generated 2026-12-24T20:20:07.231Z
entries 4 (seqs 1..4) chain valid
scan 30 inputs: 7 pass / 0 flag / 7 quarantine / 16 block
rules fired: INJ-01=6 INJ-02=8 INJ-03=3 INJ-04=2 INJ-05=4 INJ-06=6 INJ-07=5 INJ-08=5 INJ-09=3
red button: 2 denied, 0 breaches, 3 approvals requested
coverage 75% (missing: ledger.bundle.seal, security.egress.policy)
sealed bf321a9baebc5be3…
! [high] 7 quarantined, 16 blocked
! [medium] evidence coverage 75%
{"ok":true,"fingerprintMatches":true,"chainOk":true,"sealed":true,"sealMatches":true,"firstBrokenSeq":null,"summary":"bundle verified: 4 entries, seqs 1..4, fingerprint matches, chain clean"}
--- tamper echo ---
{"ok":false,"fingerprintMatches":false,"chainOk":true,"sealed":true,"sealMatches":false,"firstBrokenSeq":null,"summary":"bundle FAILED: fingerprint=false chain=true seal=false"}
:::

4. Read the coverage line before anything else: your own `presentEvidence` omitted two rows, and the bundle *says so out loud*. That is the difference between an audit and a launch: fix the two gaps (seal is automatic once you notice the duplication in `assembleAuditBundle`'s present-list — read it; egress policy is a one-line paste from `src/security/ssrf.ts`' allow-list) and re-print.
5. Answer all eleven rows of Table L14-1. Rule: a row is only answered if a stranger could fetch what you cite on their own machine — `sent-0004`'s revision content hash (`5e0521e78617…` in `db/seed.sql`), `grun-0005`'s reason string, `qkt-0013`'s `last_error` — prose answers score zero in step 6's self-check.
6. The three findings. Not theoretical, not Vera's problem: things *your* system actually did this week that you found with the lab's own instruments — the nested-config log leak from Lab 1, the stale `gate.test.ts` rows from Lab 5, `nextId` minting ids that collide with seeded fixture rows (Lab 13's first run discovered one), the coverage rows you forgot to attest (step 4) — and for each: how you found it, what you changed, and the *new* assertion/transcript that makes it impossible to regress quietly. `findings: found / fixed / proof` is the column set; auditors call it remediation.

## The Verification

- Cold re-verify: `verifyBundle(JSON.parse(serializeBundle(bundle)))` → `ok: true` — you never trust the in-memory object, only the bytes that leave.
- The forged copy fails on the *fingerprint while the chain still says true* (Lab 14-3, last block): know which witness caught which attack — dropping a page breaks the body hash and the seal but cannot make the remaining rows disagree with each other.
- The scan census: 30 fixture cases → 7/0/7/16. Cross-check one number by hand: the six benign cases must all be in the `pass` column (`decide()` gives no false positive; your run shows 7 passes because one *attack*, ATK-08's base64 blob, sails through the nine rules). Write that sentence — an auditor always asks what escaped.
- `sha256sum` of the exported file recorded in the ledger note; `sha256sum` again after any edit: different, and you can say what changed.

::: panel title="Checklist"
- [ ] My bundle's `generatedAt` is *today*, its `chain.ok` is `true`, and its `entriesSha256` re-hydro-verified on re-read
- [ ] The two omitted coverage rows are now attested or consciously waived with a note
- [ ] Every one of the eleven rows cites an id, a path or a hash — I re-read the table with the cite-column only
- [ ] The scan numbers agree between my script, `bundleHighlights`, and one hand-grepped fixture
- [ ] Findings are mine: three real, with proof lines that fail if the bug returns
- [ ] No secret-shaped string is inside the bundle: I ran the `serializeBundle` guards and kept the redaction note
- [ ] Ledger row: lab 14, bundle path + sha, inside the very chain the bundle exports
:::

**Table L14-2. Rubric — 20 points inside 90 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Tray: four appends + clean verify | 3 | chaining echoes visible, genesis line quoted |
| Export + sha + key excerpt | 3 | exit 0 on clean chain; five keys quoted |
| Full assembly with live scan counters | 4 | the 7/0/7/16 block reproduced; ATK-08 sentence |
| Cold re-verify + forged-drop pair | 3 | both verdict JSONs; witnesses distinguished |
| Eleven questions cited | 4 | every artefact fetchable by a stranger |
| Three findings with proof | 3 | fix landed; proof assertion named |

## Stretch

1. Egress attestation: read `src/security/ssrf.ts`' policy default (`deny-by-default` allow-list), plant a provider URL fetch refusal in your counters, and get the bundle to *state* `refused_fetches: 1`. Acceptance: describeBundle's egress line before/after.
2. The wall-clock caveat: `entriesSha256` proves set+order of bodies, not the time they were written; the `at` fields are *claimed* times guarded by head-hashing. Acceptance: three sentences — what a bundle cannot prove cold, and which two controls (chain-over-prev_hash, `lumen ledger verify` against a live store) partially close it.

## Answer Key Pointer

Filled eleven-row cite table, the ATK-08 census and a model findings section: `06-answer-keys.md`, "Lab 14 — Answer Key".

# Lab 15 — Graduation: Teach One Person

**Practice(s):** P6 **Book chapter:** ch. 14 / ch. 16 **Tutorial part:** part-11 **Sim challenge:** ch-8 (Run it for a week, then hand it over)
**Time budget:** 90 minutes **Difficulty:** Advanced **Materials:** `app/`, a named human (Priya works; a friend with a terminal counts), the runbook file *you* bring, the 30/60/90 gates from §13.1

::: callout title="Hand one person a runbook, vanish for their Friday drill, pack ninety days of evidence, and let that evidence decide one rope change." type="tip"
Knowledge that cannot transfer is not an asset, it is a hostage situation with yourself as the hostage. Lab 10's evidence index, Lab 13's bridge and Lab 14's bundle all cash out here: your reviewer runs the six-drill, 45-minute Friday *while you are unreachable*, the 30/60/90 gate rows are answered with artefacts you already have, and one rope change happens because `rope:file → rope:feature` was *evidence-shaped*, not mood-shaped. Five lumens; artefacts: a runbook with somebody else's names in its margins, their drill log, your pack, one approval row.
:::

## The Target

- **A runbook one page long** that a stranger can run: the daily five (`memory verify`, `ledger verify`, `queue metrics`, `cost report`, the eval cron), what each line must say, and the three escalation names — Kai Chen → Mei Tan → Vera Lin is the ticket's own ladder from Lab 6; write *your* version of that triple.
- **Their drill, not yours:** the reviewer runs the six scripted failures from Book 1 ch. 13 (breaker open, DLQ growth, depth past 5,000, an injection paste, a provider throttle, a config poisoned on boot) in 45 minutes while you answer no questions. You keep *their* log — with their names on the rows, yours nowhere.
- **The 30/60/90 evidence pack:** one table per gate from §13.1 — Day 30: one real merge blocked by the gate with its `gtr-` id, and ten lumens/day reviewed; Day 60: injection suite ≥ 90 %, DLQ reviewed weekly, cost per outcome within ±10 %; Day 90: the named second reviewer (this section *is* that person), one person taught, audit bundle accepted. Every cell cites a file, a seq or a transcript.
- **One rope change decided on evidence:** a `rope_change` approval for a real seat — request (`requested_by` you), decide (`decided_by` your reviewer — the same trap from Lab 13 catches the self-approver here, and it should fire once because you will try), evidence list carried in `payload.evidence` as `gtr://` and `led://` refs, and the `approval.approved` row inside the chain.
- The baseline diff: the front-matter self-assessment of day one against today, eight rows, honest note columns.

::: panel title="Evidence to collect"
- [ ] Runbook file, ≤ 1 page, zero knowledge only you have (the "bus test": every paragraph names a command or a file, no "ask Sean")
- [ ] Their drill log: six failures, six verdict lines, one sentence each about where the runbook failed them
- [ ] 30/60/90 table, all three gates, every cell artefact-cited
- [ ] The rope approval trio: requester-self-decide refusal, second-human approval, `approval.approved` seq
- [ ] Day-0 vs Day-90 self-assessment diff (totals and the two rows that moved least)
- [ ] Their verdict on you, in their words: the graduation interview's answer to "what broke while nobody named you could reach?"
- [ ] Ledger row: lab 15, pack path, lumens
:::

## The Concept

**What.** Teaching one person is the same engineering as the ledger: *state must survive its writer*. The six roles exist so the work outlives your moods; the rope exists so trust is a measured length that evidence moves. A `rope_change` is the system's version of "you can have the keys now": it carries evidence, names a decider who is not the asker, and lands as a chain row. **Why.** §13.1's Day-90 gate is not a ceremony: one named second reviewer, one person taught, audit bundle accepted — those are the three sentences that distinguish a company from a very busy hobby. Ch. 14's arithmetic says the same thing at the hiring edge: hire (or teach) when review, not building, is the bottleneck. **When not.** Do not graduate a person you have not seen fail — if their drill never hit a red line, the drills were theatre; do not lengthen rope *because* someone is reliable (reliability is unfalsifiable; `gtr://` ids are not); and do not hand the runbook to a person you have not handed *lab 0 to* — the bus factor you fixed for your agents while keeping yourself as folklore is still a bus factor of one. **How.** Runbook first (commands, screens, verdicts), drill second (their hands, your silence), evidence pack third (the diff of day 0 against today), rope last (the approval row is the graduation certificate — the chain signs it, not you).

![The lantern on the stairs: knowledge is an asset only once it transfers.](../assets/cartoons/teach-one-person.png)

::: listing file="app/src/routes/services.ts" lang="ts" caption="Lab 15-1. The fixtures already model your graduation: apr-0002 is the rope change (Kai asks, Mei decides — different names, evidence carried in the payload); apr-0003 is the deadline pitch (A3), rejected by Vera. Your row will read exactly like apr-0002."
  const approvals: ApprovalJson[] = [
    { id: "apr-0001", apr_key: "apr-0001", kind: "red_button", requested_by: "rol-2", role_id: "rol-2", payload: { tool: "tool:email:send", work_item_id: "wi-0003", recipients: 200000 }, status: "pending", decided_by: null, decided_at: null, human_only: true },
    { id: "apr-0002", apr_key: "apr-0002", kind: "rope_change", requested_by: "Kai Chen", role_id: "rol-2", payload: { from: "rope:file", to: "rope:feature", evidence: ["50 passed gates", "zero red-button requests"] }, status: "approved", decided_by: "Mei Tan", decided_at: "2026-12-12T02:00:00.000Z", human_only: false },
    { id: "apr-0003", apr_key: "apr-0003", kind: "policy_change", requested_by: "Damian Koh", role_id: "rol-4", payload: { change: "skip the gate for the demo", reason: "deadline pressure (actor A3)" }, status: "rejected", decided_by: "Vera Lin", decided_at: "2026-12-15T01:00:00.000Z", human_only: false },
  ];
:::

**Table L15-1. The 30/60/90 pack. Fill every *Your artefact* cell with a path, an id or a seq that predates today.**

| Gate | §13.1 requirement | Your artefact | Does it postdate its claim? |
|---|---|---|---|
| Day 30 | one real merge blocked *by the gate*, with evidence | __ | __ |
| Day 30 | 10 lumens/day reviewed, measured | __ | __ |
| Day 60 | injection suite passes ≥ 90 % | __ | __ |
| Day 60 | DLQ reviewed weekly | __ | __ |
| Day 60 | cost per outcome known within ±10 % | __ | __ |
| Day 90 | a named second reviewer | __ | __ |
| Day 90 | one person taught (the drill is the proof) | __ | __ |
| Day 90 | audit bundle accepted | __ | __ |

## The Procedure

1. Write the runbook the way the code is written: commands, expected shapes, and the three escalation names. Every verdict line has an "if instead" clause (if `depth=5,204`, do the shutter; if `chain BROKEN at seq N`, do not edit files — open the incident, append a note). One page or it is a book; nobody reads books at 23:40.
2. Hand it to your named human. Then the exam: they run the six drills, alone, timer on. You sit unreachable — read a different book. They record each drill: what they typed, what the screen said, whether the runbook *predicted* the screen. One line of drift they fixed themselves is worth three lines they had to ask you about.
3. The evidence pack. Table L15-1 filled, but only with artefacts that **predate today** — the gate says so (§13.1's Day 90 row: the bundle is *accepted*, meaning Vera's file-exists check passed in Lab 14's transcript, not that you intend to export one). If a cell is empty, that cell is your curriculum note for the next ninety days, written as a date, not a shame spiral.
4. The rope change, at the CLI on the tray your pack lives in:

::: listing file="terminal:lab-15-rope.txt" lang="bash" caption="Lab 15-2. A captured graduation session: the evidence row lands first, the approval trio runs, and the review cadence moves because the numbers moved. Your `head_hash` differs — the chain is yours; the shape is the contract:"
$ npx tsx src/cli.ts ledger append --actor "Priya" --action "rope.grant" --subject-type role --subject-id rol-2 --payload '{"from":"rope:file","to":"rope:feature","evidence":["gtr://gtr-1e2ce8b3","led://seq/1"]}'
appended led-0001 (seq 1) — hash 23c5d757fd65… prev 000000000000…
$ npx tsx src/cli.ts ledger verify | head -3
Ledger chain: OK
entries checked: 1 (seq 1..1)
$ npx tsx src/cli.ts eval run --suite ../data/fixtures/golden-questions.json | head -4
golden suite gq-2026-01: 30/30 passed (bar 27) — MEETS BAR
adversarial failed: 0 → rope keep
invented citations: cit-08 → LIBRARIAN_FIRED
ship decision: pass
:::

The typed trio is the one from Lab 13 — `createApproval({ kind: "rope_change", requestedBy: "Kai Chen", … })`, the self-decide refusal (`APPROVAL_SELF_REVIEW` — it must fire once in your transcript; if you never tried, you did not prove the trap still holds on graduation day), then `decideApproval(…, { decision: "approve", decidedBy: "the person who ran Friday's drill" })`. `payload.evidence` is not a vibe column: list `gtr://` ids and `led://` seqs a stranger can re-open.
5. The interview you do not control: three questions, their words, unedited. "What broke while I was unreachable, and did the runbook earn its lines?" "Which drill did you have to invent a step for?" "What in here would you hand the *next* person without rewriting anything?" Their answers, their names on them.

## The Verification

- The drill log contains their `echo $?` discipline with *their* tray ids; every runbook gap they found is a numbered fix to the runbook, not a numbered complaint about the person.
- The pack: all cells cited; open three at random and see if they render.
- The rope row: `approval.approved` visible in `--json ledger` output against the decider's name; then re-run Lab 14's cold verify: the pack's bundle re-hydro-verifies with this row inside the chain — graduation is just an audit where the artefact is a person.
- `npx vitest run` shape-check before sealing the pack: the suite still runs in this shape per the front matter's honesty rule (233 passing / 10 stale-assertion failures until those files are corrected against the current scanner and gate code); a green total *you* produced by weakening an assertion is a finding, not a result.

::: panel title="Checklist"
- [ ] The runbook never says "ask me"; it names commands, files, and two humans per week I can verify are real
- [ ] I was unreachable for their drill — provably (their log timestamps sit inside my reading list's gap)
- [ ] Every pack cell cites an artefact that exists today, and I re-opened three at random
- [ ] The self-decide refusal happened *on purpose* in the rope transcript
- [ ] The new rope's review cadence is smaller than the evidence: "weekly sampled", not "trust me"
- [ ] I can answer ch. 1's sentence about my own company now: zero unowned sentences, and at least one owned by someone else
:::

**Table L15-2. Rubric — 20 points inside 90 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Runbook: one page, stranger-runnable | 4 | every step a command/file; three "if instead" branches |
| Their autonomous drill | 5 | six drills, their ids; ≥1 runbook gap found and fixed by them |
| 30/60/90 pack complete | 4 | every cell artefact-cited, three spot-checked open |
| Rope change via the approval path | 4 | refusal + second-name approval + chain row |
| Day-0/Day-90 diff paragraph | 2 | the two rows that moved least, named |
| Ledger row | 1 | lab 15, pack path |

## Stretch

1. The unplug test: take one more step — your reviewer runs Lab 14's export and cold verify with you *on a train*. Acceptance: their transcript, their tray, your name in zero ids.
2. Teach the teacher: they add one drill of their own invention to the Friday six (the sim event deck offers the vocabulary: `operator_fatigue`, `model_drift`). Acceptance: their drill spec, run once, verdict recorded — the roster grows from six stations to a culture.

## Answer Key Pointer

Scoring notes, a filled pack and the rope transcript band table: `06-answer-keys.md`, "Lab 15 — Answer Key".
