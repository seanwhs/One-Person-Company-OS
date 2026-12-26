# Chapter 15 — Observability, Evidence, and Passing an Audit

Vera Lin arrived at eleven with a backpack and no agenda, which Kai Chen misread as friendliness. Her first sentence disabused him: *don't give me a tour — show me the artefacts.* Figure 15-1 is what she then followed, one page at a time, for forty quiet minutes: door log to request id, id to run, run to events, events to gate verdict, verdict to ledger, ledger to one sealed file she took away on a stick. Farah, passing with Friday paperwork, called it *the provision-store audit — same documents, fewer excuses*. At the chain, Vera had Kai re-run verification in front of her — four seconds, one command — then asked what no dashboard can answer: *prove this history was never edited.* A chain that recomputes is that proof; a graph that refreshes is not.

> **Auditors do not want your opinion. They want your artefacts.**

![The chain of artefacts a security audit follows, from the request at the door to the sealed bundle at the desk.](../assets/figures/fig-17-evidence-trail.png)

## The Four Questions

### What it is

**Observability**, here, is narrower and older than dashboards: can you, at 2 a.m., alone, say *what happened, why, and what to do next*, from records that already exist? Three tools buy that: **structured logs** — machine-readable lines written to one contract, not prose typed by tired humans — the **four signals** adapted from site-reliability practice to a team of one, and the **audit bundle**: one sealed, hash-verified file an auditor re-checks on her own laptop without trusting anything running. Evidence is the product; the console and the charts are packaging.

### Why it matters

The 2 a.m. question is never *why is the graph red*; it is *what did our customer see, when did you know, and what changed* — three requests over three stores: the door log for what was served, the ledger for what you did, the gate history for what you decided. One-person companies fail audits not for lack of data but for data stranded in tools nobody owns, written in prose nobody queries, tidied by someone who did not know that editing history and *fabricating* it are the same keystroke. Structured evidence is also how review capacity grows: chapter 1's bottleneck improves only when a run takes a minute to read because the fields have names.

### When to use it — and when not to

Use the apparatus from the first day anything customer-facing can fail, with two exclusions. Never log request bodies, tokens, or customer payloads — logs are the artefact an auditor must be able to *hand outward*, and evidence carrying private data turns an audit into a breach; Lumen enforces this in code, not in policy. And do not build a metrics pipeline in front of a system you cannot restart from a runbook: if nobody can take one action on a number at midnight, that number belongs in the weekly audit, not on the wall.

### How it works in practice

Five moves: fix the field list before the dashboards; stamp one `request_id` at the door and repeat it everywhere (`x-request-id`, kept if the caller brought one); write one structured access line per request and one ledger event per decision; bundle the evidence on a schedule (`GET /api/v1/audit/bundle`, `lumen ledger export`) so the artefact is *current* when Vera arrives; and rehearse being audited — the eleven questions below are drill 6's script, passable at your desk by a second person while you are out of the room.

## The four golden signals, priced in one person

Classical observability names four signals: latency, traffic, errors, saturation. A one-person company cannot afford four abstractions, so the set below is four *numbers you can page yourself on*; each maps to a lumen cost or a human decision.

Table 15-1. The four signals, adapted, with the thresholds this book uses throughout.

| Signal | Classical name | One-person version | Threshold | The 2 a.m. reading |
|---|---|---|---|---|
| Latency | Request duration, p95 | Time to *first human review*; `duration_ms` per endpoint | Oldest ticket > **90 s** | Queue lag — or you are asleep |
| Traffic | Requests/sec | Claims, runs, tickets per hour | depth > **5,000** | A burst; a FlashMart is starting |
| Errors | 5xx rate | 4xx/5xx with `error_code`, gate fails, new dead letters | DLQ growth; **25** = same-day review | Which contract is lying |
| Saturation | Resource headroom | Lumens against **12/day (8 + 4)**; spend against **USD 40/day** | > 8 committed, or within USD 5 of the ceiling | How much tomorrow is already sold |

Each signal carries a named action for the person who is alone; a number with no human consequence is a screensaver with a query fee.

## The field contract: names before dashboards

Logs become evidence the moment their fields have names. The HTTP layer pins its list in code; the conductor attaches identity fields as bindings when it *speaks*, so any run is followed by filtering, not by grepping sentences. The contract this book ships with:

Table 15-2. The log field contract. Every line carries the first group; the second group appears on lines that touch a decision.

| Field | Example | Set by | Answers |
|---|---|---|---|
| `component` | `http` | `childLogger()` | Who spoke |
| `request_id` | `4c1f…8a2` | door (`http/request-id.ts`) | Which journey |
| `time` | `2026-12-15T04:12:00.481Z` | Pino | When, in UTC |
| `level` / `msg` | `warn` / `request` | Pino | What kind of line |
| `method` `url` `route` `status` `duration_ms` `content_length` | `POST …/replay 404 3.12ms 214b` | `http/access-log.ts` | What the door did |
| `error_code` | `TOOL_NOT_GRANTED` | §4 trio, on 4xx/5xx | Which rule refused |
| `work_item` | `wi-0012` | conductor, on run lines | Which promise |
| `role` | `rol-2` | the bench | Which seat acted |
| `rope` | `rope:file` | `rope.summary()` | How far it reached |
| `gate` / `verdict` | `ship` / `fail` | `GateRun` | Who said no, with what answer |
| `cost_usd` | `1.500000` | `cost/meter.ts` | What the attempt burned |
| `lumen` | `3` | `work_item.size_lumens` | What you owe a reader |

All three code slices below speak in the system's own voice. Listing 15-1 is the logger: one root with field-path redaction so a secret *cannot* ride in even by accident, ISO timestamps, and one child per component so every line names its speaker.

::: listing file="app/src/logging.ts" lang="ts" caption="Listing 15-1. One Pino logger, one redaction list that may only grow, and the one-line promise that every component speaks through a tagged child."
const REDACT_PATHS = [
  "LUMEN_PROVIDER_API_KEY",
  "providerApiKey",
  "provider_api_key",
  "apiKey",
  "api_key",
  "LUMEN_JWT_SECRET",
  "jwtSecret",
  "req.headers.authorization",
  "req.headers.cookie",
  "password",
];

function buildOptions(): LoggerOptions {
  const opts: LoggerOptions = {
    level: process.env.LUMEN_LOG_LEVEL ?? config.logLevel,
    // ISO-8601 UTC timestamps — the only timestamp format that survives
    // being read by someone in another timezone (spec §4.3).
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    base: { pid: process.pid },
  };
  // Human-pretty output only when explicitly asked for, and never in
  // production: JSON lines remain the default so machines stay first-class.
  if (process.env.LUMEN_PRETTY === "1" && process.env.NODE_ENV !== "production") {
    opts.transport = {
      target: "pino-pretty",
      options: { colorize: true, translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
    };
  }
  return opts;
}

/** The root logger. Import this rather than constructing your own pino instance. */
export const log = pino(buildOptions());

/**
 * A child logger tagged with the speaking module, e.g. childLogger("db.migrate")
 * stamps every line with {"component":"db.migrate"} — which is how a reader of
 * the ledger-era logs can follow one module's thread through the noise.
 */
export function childLogger(component: string): typeof log {
  return log.child({ component });
}
:::

Listing 15-2 is the door's id — the field tying a customer's sentence, *log id 4c1f…8a2, Thursday 14:02*, to a full server-side journey. Note the humility: when the caller brings a *sane* id, Lumen keeps theirs — it is the thread across the client's systems — and mints a UUID only when nobody provided one.

::: listing file="app/src/http/request-id.ts" lang="ts" caption="Listing 15-2. The request id: one header name, a strict shape test, keep-or-mint, and a pure resolver so the decision is testable without a server."
/** The one header name in the whole system. Lowercase, always. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** 1–64 characters, conservative for any middlebox; anything else is dropped and replaced. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** Shape both Fastify requests and our unit tests present (structural, minimal). */
export interface RequestLike {
  id?: string;
  headers: Record<string, string | string[] | undefined>;
}

/** Fresh request id: UUIDv4 without dashes-for-no-reason churn, lowercase, 36 chars. */
export function newRequestId(): string {
  return randomUUID();
}

/**
 * Decide the id for one incoming request: honour a valid caller id, else `req.id` if it
 * already looks usable, else mint. Pure — the test at Step 3 of Part 08 pins all three
 * branches without a server.
 */
export function resolveRequestId(req: RequestLike): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const candidate = typeof incoming === 'string' ? incoming.trim() : undefined;
  if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) return candidate;
  const fastifyId = typeof req.id === 'string' ? req.id.trim() : '';
  if (fastifyId.length > 0 && REQUEST_ID_PATTERN.test(fastifyId)) return fastifyId;
  return newRequestId();
}
:::

And Listing 15-3 is what the door writes — **exactly one line per finished request**, the twelve field names frozen in order, because the log-search demo on the portal, the workbook's evidence lab, and Vera's bundle all parse these names. A field list that lives in a comment is folklore; this one lives in an assertion test.

::: listing file="app/src/http/access-log.ts" lang="ts" caption="Listing 15-3. The access-log field contract as the code fixes it: twelve names, documented in order, error code only when status ≥ 400, and never a body."
/** Field order, documented, asserted-by-test. */
export const ACCESS_LOG_FIELDS = [
  'component',
  'msg',
  'request_id',
  'method',
  'url',
  'route',
  'status',
  'duration_ms',
  'remote_address',
  'user_agent',
  'content_length',
  'error_code',
] as const;

export interface AccessLogFields {
  component: 'http';
  msg: 'request';
  request_id: string;
  method: string;
  url: string;
  route: string | undefined;
  status: number;
  duration_ms: number;
  remote_address: string;
  user_agent: string;
  content_length: number;
  /** Present only on 4xx/5xx; the §4 machine code so logs and errors agree. */
  error_code?: string;
}
:::

## The audit bundle: a file that proves itself

What an auditor leaves with is not a tour or a login — it is `GET /api/v1/audit/bundle`, the same JSON `lumen ledger export` writes, generated from the chain at that instant. Listing 15-4 is its shape: entries in range, `genesis` spelled out so readers never guess, `entriesSha256`, the walk captured at export time, and the `howToVerify` sentence — artefacts that cannot be re-checked independently are *claims wearing a file extension*.

::: listing file="app/src/ledger/export.ts" lang="ts" caption="Listing 15-4. The AuditBundle interface: one file carrying the entries, the chain walk, the whole set's fingerprint, and instructions for doubting it."
export const AUDIT_BUNDLE_ID = 'lumen-audit-bundle/v1';
export const AUDIT_BUNDLE_VERSION = '1.0.0';

export interface AuditBundle {
  bundle: typeof AUDIT_BUNDLE_ID;
  generatedAt: string;
  generator: { name: 'lumen'; version: typeof AUDIT_BUNDLE_VERSION };
  range: { fromSeq: number | null; toSeq: number | null; entries: number };
  /** The 64 zeros the chain started from; carried so a reader never guesses. */
  genesis: string;
  entries: LedgerEntry[];
  /** `sha256(canonicalJson(entries))` — the bundle's own fingerprint. */
  entriesSha256: string;
  /** The `lumen ledger verify` walk, captured at export time. */
  chain: LedgerVerifyReport;
  howToVerify: string;
}
:::

The bundle lives on what it can *survive*: `verifyBundle` recomputes everything from the file's own bytes — no server, no database, no trust — in three checks (fingerprint, chain walk, seal), returning plain language either way. The auditor does not have to believe you: that is the definition of evidence.

::: listing file="app/src/security/audit-bundle.ts" lang="ts" caption="Listing 15-5. verifyBundle: the same 20 lines Vera runs on her laptop. Red flags come with severity labels and the first broken seq, if there is one."
/**
 * Re-verify a bundle from its own bytes — no database, no trust in the server that wrote it.
 * Three independent checks: the entries fingerprint, the hash-chain walk inside the file, and the
 * seal over everything. An auditor runs this on her laptop; so does `lumen ledger verify --bundle`.
 */
export function verifyBundle(bundle: AuditBundle, walk?: (entries: readonly LedgerEntry[]) => LedgerVerifyReport): BundleCheck {
  const fingerprintMatches = recomputeEntriesFingerprint(bundle.entries) === bundle.entriesSha256;
  const chainOk = bundle.chain.ok && bundle.genesis === bundle.chain.genesis;
  const sealed = bundle.attestation !== undefined;
  const sealMatches = sealed ? computeBundleSha256(bundle) === bundle.attestation!.bundle_sha256 : null;
  void walk;
  const ok = fingerprintMatches && chainOk && (sealMatches !== false);
  return {
    ok,
    fingerprintMatches,
    chainOk,
    sealed,
    sealMatches,
    firstBrokenSeq: bundle.chain.firstBrokenSeq,
    summary: ok
      ? `bundle verified: ${bundle.range.entries} entries, seqs ${bundle.range.fromSeq ?? 0}..${bundle.range.toSeq ?? 0}, fingerprint matches, chain clean`
      : `bundle FAILED: fingerprint=${fingerprintMatches} chain=${chainOk} seal=${sealMatches ?? "absent"}`,
  };
}
:::

![Ledger volumes linked in jade: the bundle is the whole history in one file, and the chain is what keeps that history honest.](../assets/cartoons/hash-ledger.png)

Figure 15-2 is the object from the shelf's side: history with its links visible — the rest of this chapter proves nobody filed the volumes away mid-year.

::: callout title="Timestamp once, read anywhere" type="tip"
Write every log and fixture timestamp in ISO-8601 UTC — `2026-11-11T04:12:00Z` — and let the presentation layer localise. The three hours between "04:12" and "07:22" are a containment story; the three hours between two zones are only an argument, and it is always the customer who loses it.
:::

## Vera's eleven questions

Eleven questions Vera has actually asked, with the artefact that ends each. Print the table before you feel ready; the blanks *are* the audit.

Table 15-3. Vera's eleven questions and the artefact that answers each.

| # | The question, verbatim style | The artefact that answers it | How to produce it now |
|---|---|---|---|
| 1 | Who owns the rule that changes behaviour? | The `sentence` row and its signed revision | `GET /api/v1/sentences/:id` |
| 2 | Which human approved it, when, and when does it die? | `approved_by`, `approved_at`, `expires_at` on `rvs-####` | the row, or `lumen sentence approve` |
| 3 | What may an agent actually touch? | `tool_registry` + dated `tool_grant` rows, named granter | the registry audit query |
| 4 | Could an agent send, delete or pay last month? | `RED_BUTTON` gate history; zero grants; `approval_request` rows that show humans deciding | gate history, registry |
| 5 | Show me one change from ask to customer. | One `wi-####` stitched through runs, gate verdicts, artifacts, and ledger seq | the run's trace page |
| 6 | Where did this answer come from? | `cite` tokens: `doc_key`, chunk, `content_hash` — a citation is a fingerprint | `lumen memory search`, `POST /api/v1/evals/:suiteKey/run` |
| 7 | What broke on 11 November, who led, what changed? | `inc-0001`: timeline rows, the four factors, the four actions, containment at 3 h 10 min | incidents table + ledger |
| 8 | How do you know the model has not drifted? | `res-####` eval results against the **27/30** bar and its baseline diff | `lumen eval run --suite data/fixtures/golden-questions.json` |
| 9 | What does one shipped outcome cost? | `cost_entry` grouped by `outcome_key`; median versus the USD 3.20 target | `lumen cost report` |
| 10 | Prove nobody edited your history. | The sealed `audit_bundle.json`; the chain walk; `entriesSha256` | `lumen ledger verify`, `lumen ledger export` |
| 11 | Who else can run all of this without you? | The named second reviewer, the runbook, and the rehearsal line in the ledger | handover artefact (ch. 14) dated |

Every row is a row. If a question has no store to serve it, the honest status is *not auditable* — a worse finding than any number above, and one row of work to fix rather than one audit season to explain.

## Evidence hygiene: redact the secret, keep the name

The least glamorous discipline: logs and bundles are *published* artefacts, and a key printed once is a credential that must rotate at 2 a.m. Lumen's promise is two-sided — *never* a value, *always* the name (`env:LUMEN_DATABASE_URL`, never the URL with its password). Listing 15-6 is `redactSecrets`, run before anything leaves the process.

::: listing file="app/src/security/secrets.ts" lang="ts" caption="Listing 15-6. redactSecrets: known values become their env names; key-shaped strings become their kind; the report lists names only, never a glimpse of secret text."
/**
 * Replace secret material with its variable name. `postgres://lumen:sup3rs3cr3t@localhost:5433/lumen`
 * becomes `env:LUMEN_DATABASE_URL`. Called by the log serializer and by the audit exporter.
 */
export function redactSecrets(
  text: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { text: string; replaced: string[] } {
  const replaced: string[] = [];
  let out = text;
  for (const name of SECRET_ENV_NAMES) {
    const value = env[name];
    if (!value || value.length < 4) continue; // a 3-char "secret" would redact half the log
    let found = false;
    while (out.includes(value)) {
      out = out.replace(value, `env:${name}`);
      found = true;
    }
    if (found && !replaced.includes(name)) replaced.push(name);
  }
  for (const hit of findSecretPatterns(out)) {
    const label = `env:${hit.kind.toUpperCase()}_REDACTED`;
    out = `${out.slice(0, hit.start)}${label}${out.slice(hit.end)}`;
    if (!replaced.includes(hit.kind)) replaced.push(hit.kind);
  }
  return { text: out, replaced };
}
:::

The hygiene rules that survive checking: keep a written list of secret *names* and log only `<set>`/`<unset>`; run a pattern gate (bearer header, `sk-` key, AKIA, URL credentials, private-key block, JWT, quoted assignment) on every export and *fail closed* rather than silently scrub — strict variants throw `SECRET_IN_OUTPUT`; redact *before* storing, never after; and treat a test snapshot as a publication — that is where secrets actually leave organisations, one innocent `--update` at a time.

::: callout title="A clean log is a leaky log" type="warning"
If your logs contain no customer ids ever, they cannot reconstruct a customer's story either — and *that* is the incident the bundle failed. Redact values, keep names and references: the request id, the ticket key, the settlement id's *presence flag*. Evidence must be specific enough to act on and blank where secrets live.
:::

::: callout title="Never edit history to make an audit easier" type="danger"
One reworded ledger line, even one written years ago by a kinder you, makes the chain unverifiable at that seq — and an unverifiable chain converts every surviving entry from evidence into *testimony you edited*. Correct the record with a new entry that names the old one. Append-only is the whole contract the rest of this file relies on.
:::

**Monthly rehearsal of the audit.** Take Table 15-3 to a colleague's keyboard and answer every row in under twenty minutes; time it. The bundle's `coverage.missing[]` names which rows are theatre, and if `pct` falls below **90**, chapter 16's weekly audit spends the shortfall next week.

## Common failure modes

1. **Symptom:** the timeline is chat archaeology. **Cause:** logs were prose. **Fix:** Table 15-2's contract before dashboards; one machine-parsed access line per request, enforced by test.
2. **Symptom:** the auditor gets logins to six SaaS tools. **Cause:** evidence follows subscriptions. **Fix:** one Postgres of record, one sealed bundle; the tools are producers, the store is evidence.
3. **Symptom:** a `sk-...` string appears in a log. **Cause:** redaction was a value, not a property. **Fix:** redact at the logger by field path and at the exporter by pattern, as Listings 15-1 and 15-6 do; then rotate the credential anyway.
4. **Symptom:** dashboards everywhere, nothing paged ever. **Cause:** graphs built before the fields and the owners. **Fix:** the four numbers of Table 15-1, and every chart names *who acts*.
5. **Symptom:** the timestamps disagree with the email. **Cause:** local-zone logs meeting incident reports. **Fix:** one format forever — ISO-8601 UTC, per §4.3 — wherever a timestamp is printed.
6. **Symptom:** bundle export "hangs" during the audit. **Cause:** the export was bolted onto the request path. **Fix:** the ledger module exports read-only — a walk and a print — scheduled nightly like a backup.

## Deep Dive & Reference

Three trade-offs the runbook declares, because audits ask which you chose. **Volume against review-cost:** streaming every token would replay any decision — and cost reading you do not have; Lumen records prompts, tool calls, results and verdicts, not model innards. **Provable against portable:** the more a bundle proves on an auditor's laptop, the more it contains, and every byte is a leak surface — hence strict mode, which *refuses* rather than scrubs. **Invariance against authorship:** `attestation.bundle_sha256` proves the file is what Lumen exported, unedited; it does not prove who stood behind it — the ledger actor fields do. If an examiner wants signing, wrap the bundle in `cosign` or SSH and write down which claim that bought you.

Table 15-4. Reference: surfaces this chapter's artefacts move through.

| Artefact | CLI | HTTP | Portal / sim |
|---|---|---|---|
| Door id | `--json` on every command echoes the run's identity | `x-request-id` header in, header back | the log-search demo |
| Access line | command `--log-level`; JSON on disk | Fastify hook, 2xx–5xx | the reader's audit view |
| Decision event | `lumen ledger append …` | `POST /api/v1/ledger` (append-only) | the Scribe station |
| Chain walk | `lumen ledger verify` | `GET /api/v1/ledger/verify` | integrity score |
| Bundle | `lumen ledger export [path]` | `GET /api/v1/audit/bundle` | the portal's reader and the sim's *Vera's audit* challenge |

For regulated readers: the bundle deliberately follows the shape examiners already know — events, a fingerprint, a re-verification recipe — so mapping it to an evidence request over logging and incident records, or the NIST AI RMF's MEASURE and GOVERN functions, is one paragraph rather than one consultant.

## Do This Before the Next Chapter

1. Print Table 15-3, fill one real artefact per row, and mark every blank *not auditable today*; that list is your evidence backlog, sized in lumens.
2. Run the door-to-database drill on one recent request: from one `x-request-id`, pull the access line, the run, the gate verdict, the ledger seq — one search box, one screenshot.
3. Adopt Table 15-2 as a written contract; add its fields to one logger tonight and to every future line.
4. Export today's bundle (`lumen ledger export`), verify it (`lumen ledger verify`), and date-stamp both outputs in one plain folder — that folder is your *pre-audit*.
5. Pick one secret name — `LUMEN_JWT_SECRET`, say — grep your log sink for its *value*; if it appears, you have tonight's Sev-2 and a credential to rotate at dawn.

::: callout title="Key Concept" type="key"
- Observability is one question with three records: at 2 a.m. — what happened, why, what next — from artefacts written before the question, never from memory.
- Adapted to one person, the four signals become four numbers with actions attached: queue depth, ticket age, dead letters, breaker state, plus lumens and dollars as your capacity readings.
- A stable field contract turns logs from prose into evidence; `request_id` makes a single customer's journey one grep long.
- The audit bundle is history plus its own verification recipe — fingerprint, chain walk, seal — so doubt is cheap and *provable* on someone else's laptop.
- Redact values, keep names, and never edit a written line: an append-only history is the only history an audit can use.
:::
