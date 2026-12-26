# Chapter 13 — Incident Response and the Friday Rehearsal

Mei Tan put a flyer on the wall of Meridian Studio: *Friday, 16:00. Forty-five minutes. We break the queue on purpose.* Kai Chen said he had real work; Mei Tan pointed at the seeded board instead, at the row for `wi-0012` — *Friday rehearsal: break the queue on purpose, watch it hold* — three lumens, status as the fixture records it: **failed**. Kai had scheduled that drill twice and cancelled it twice. When he finally stopped defending the Friday, he found what the rehearsal was for: the replay command had never run against a real dead ticket, so nobody knew whether it worked. Ninety seconds into the first drill, on a fake endpoint with sample payloads, it did not. Farah, the bookkeeper from three doors down, held a kitchen stopwatch over both of them and said nothing — the week's most effective review.

> **A system you cannot break on Friday is a system that will break you on Monday.**

Figure 13-1 is this chapter's week: planned review capacity against what the week actually asked, with the reserve doing the job it was reserved for.

![Planned versus actual lumens across a week: committed work, the four-lumen reserve, and an incident drawing it down.](../assets/figures/fig-13-capacity-plan.png)

## The Four Questions

### What it is

**Incident response** is the written plan for the minutes after your company starts hurting someone: a customer charged twice, a route that sends people to a closed temple. A **Sev** — short for *severity* — names how much hurt is landing now; in Lumen the scale is three text values, `sev1`, `sev2`, `sev3`, because a severity that cannot be stored cannot be queried. An **incident** is the row that survives the incident: who led, when it opened and closed, what happened in order, what helped cause it, what changes afterward. The **Friday rehearsal** makes all of that survivable: six scripted failures, forty-five minutes, weekly, on purpose, before the real one arrives. A **drill** is one scripted failure with one measurable pass condition, so "it went fine" is not a result.

### Why it matters

Incident day *is* coming, unannounced and multiplicative. When FlashMart's provider throttled at 4,000 requests per minute and a retry without an idempotency key charged one customer 3 times, containment ran **3 h 10 min** and the screenshot was shared **4,000 times in 18 hours**. Containment happened at all because four decisions had been made beforehand, on a calm Friday, in ninety seconds each: who leads, what gets contained first, whose hand writes the timeline, which doors get shut. Rehearsal is the cheapest place to discover that a plan is fictional; real incidents price the same lesson in customers and in hours you can never book again.

### When to use it — and when not to

Run this practice from the day anything you ship could harm a client — not the first bad week. Do not improvise a response inside a rehearsal, or a rehearsal inside a live Sev-1: they share a calendar and must never share an afternoon. Do not rehearse against production databases or real payment providers; a drill that charges a card is itself an incident. And never use "incident" as a synonym for "bug": a bug is wrong code; an incident is wrong code *reaching someone*.

### How it works in practice

Four artefacts, in the order you touch them: a severity ladder you cannot renegotiate mid-fire; a first-fifteen-minutes checklist — contain, name a lead, keep the scribe busy, do not fix before you can say what happened; an `incident` row as the durable memory, fed by ledger lines written while the clock runs; and the blameless review — timeline, contributory factors, owned dated actions — that closes the row. The Friday rehearsal drills all four at once, against the commands in this chapter.

## Severity is a promise about paging

Severity is not the size of the problem; it is the size of the *response you have pre-authorized*. Three definitions, written while calm, used while shaken:

Table 13-1. The severity ladder, what each class promises, and what it costs you per day.

| Severity | Meaning | The promise it buys | Reserve cost |
|---|---|---|---|
| `sev1` | Customers are being hurt *now* — money, mail, or truth | You page; the 4-lumen reserve is released; work stops | 2–6 lumens before the review starts |
| `sev2` | Degraded, contained, some customers affected, no money moving wrongly | Fix today; no page; reserve borrowed with the lead's name logged | Up to 2 lumens |
| `sev3` | A finding, not a fire — caught by the gate, not the news | Fix this week, in planned lumens | 1 lumen |

The database refuses to invent a fourth value — the enum is in the column, not in a slide. Listing 13-1 is the pair of runtime tables the incident lives in: `approval_request`, where a human's yes is stored, and `incident`, where the scar is.

::: listing file="app/drizzle/0004_runtime_tables.sql" lang="sql" caption="Listing 13-1. The approval_request and incident tables: severities are an enum, and a postmortem with one cause or one action cannot be inserted without lying."
-- ---------- approval_request ----------
-- The red-button room and the rope office. Nothing dangerous runs without an
-- approved row here: kind='red_button' for send/delete/pay, 'rope_change' for
-- widening an agent's leash, 'policy_change' for moving a gate.
CREATE TABLE IF NOT EXISTS approval_request (
  id            text PRIMARY KEY,                         -- apr-####
  apr_key       text NOT NULL UNIQUE,
  kind          text NOT NULL,
  requested_by  text NOT NULL,
  role_id       text REFERENCES role(id) ON DELETE RESTRICT,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'pending',
  decided_by    text,
  decided_at    timestamptz,
  CONSTRAINT approval_request_kind_check
    CHECK (kind IN ('red_button', 'rope_change', 'policy_change')),
  CONSTRAINT approval_request_status_check
    CHECK (status IN ('pending', 'approved', 'rejected'))
);

-- ---------- incident ----------
-- The written memory of breaking. Severity is sev1|sev2|sev3 (sev1 = customers
-- are hurting now). contributory_factors and actions are text[]: a post-mortem
-- with one cause and one action is a story, not an analysis.
CREATE TABLE IF NOT EXISTS incident (
  id                   text PRIMARY KEY,                  -- inc-####
  inc_key              text NOT NULL UNIQUE,
  title                text NOT NULL,
  severity             text NOT NULL,
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  summary              text NOT NULL,
  contributory_factors text[] NOT NULL DEFAULT '{}',
  actions              text[] NOT NULL DEFAULT '{}',
  CONSTRAINT incident_severity_check CHECK (severity IN ('sev1', 'sev2', 'sev3'))
);
:::

Read the array columns. `contributory_factors` and `actions` are `text[]` — lists, on purpose: systems produce outcomes, and a postmortem with a single cause stopped at the first sentence that felt comforting.

::: callout title="Severity is set by harm, not volume" type="tip"
A thousand background jobs nobody sees is `sev2` or `sev3`. One customer charged `3 times`, visible in a screenshot, is `sev1` at USD 12.90. Price the harm to the person at the other end, not the row count on your dashboard.
:::

## The first fifteen minutes

Chapter 8's rule still holds under pressure: discipline at the door, not heroics inside. Fifteen minutes, four moves, in order.

**Contain first.** The valve, not the diagnosis: pause the sender, shutter the queue, revoke the route. Containment is reversible; consequences are not. FlashMart's root cause stayed a mystery for forty minutes, and it stayed *out of the customers' way* while nobody could name it.

**Name a lead.** One human owns the clock and makes every call, including the call to stop. In a company of one that is you — and the naming is still the point, because unowned decisions are how "I thought you had it" ships.

**Keep the scribe busy.** This is where AI-native beats nostalgia: while the lead contains, the Scribe appends a ledger line beside every action, so the timeline is written *during* the incident, not reconstructed from chat. The hash chain means nobody can quietly tidy it; `lumen ledger verify` proves who knew what when.

::: callout title="Do not fix what you cannot yet name" type="danger"
The most expensive sentence in operations is *let me just try something*. A hotfix applied before containment completes and before the timeline has a line for it is unreviewed, unowned, and a second incident braided into the first. If you must act blind, log it as the lead's action, so the review has honesty to work with.
:::

**Say what happened, in one sentence.** "One customer was charged three times after retries, because the charge path had no idempotency key." If the sentence will not form, you are guessing — and guessing is what drill day is for.

## The incident is a row, and rows are citable

Here is FlashMart when the practice is real: not a war story but an approved, hashed document a golden question can cite — Listing 13-2, caged and owned by Maya Tan.

::: listing file="data/fixtures/golden-questions.json" lang="json" caption="Listing 13-2. The inc-0001 postmortem as the memory cage holds it: owner, source, approved flag, hash seed, and a fingerprint that a Librarian can cite."
    {
      "doc_key": "doc-0106",
      "title": "Incident inc-0001 postmortem — FlashMart flash sale",
      "owner": "Maya Tan",
      "version": 1,
      "source": "incident ledger",
      "approved": true,
      "note": "numbers equal spec §13.1 exactly",
      "chunks": [
        {
          "chunk_no": 1,
          "text": "On Friday noon, 200,000 notifications queued against a provider throttled at 4,000 requests/minute. Retries without idempotency keys charged one customer 3 times. The screenshot was shared 4,000 times in 18 hours. Containment took 3 h 10 min. Root cause: retry without an idempotency key, and no dead-letter review.",
          "hash_seed": "gq2026|doc-0106",
          "content_hash": "ad38dd6782da62d574a1e60ab122ca7e84ea0970c3d14c9373e7e63480385261"
        }
      ]
    },
:::

Why keep it as a `memory_document` too? The row answers *what we did*; the document governs *what staff may later say*. Eval case `cit-04` demands a citation to `doc-0106` plus the five canonical figures; an assistant that recites the outage from vibes fails the suite. The postmortem is a defence.

## Six drills in forty-five minutes

Every Friday at 16:00 the deck runs: six failures, seven minutes each, five for write-down, a stopwatch and a written pass condition throughout. A pass earns a reference; a failure is the cheapest finding of the week — a `sev3`, or the seed of a contract. Table 13-2 is the deck.

Table 13-2. The six Friday drills, the command that drives each, and its pass condition.

| # | Drill | You do this | Pass condition |
|---|---|---|---|
| 1 | Depth storm | Drive depth past **5,000** (`lumen queue metrics --force-depth 5001` is the sample-data override) | Shutter reports ENGAGED; asks come back *shed, never lost*, with a retry-after; the burst drains clean |
| 2 | Outage and breaker | Drain with the failing handler (`lumen queue drain --handler fail`) | Breaker opens after **3** consecutive failures, defers claims, cools **30 s**, one half-open ticket closes it |
| 3 | Dead-letter replay | Let one ticket exhaust **5** attempts, then `lumen queue replay qkt-…` | Replay returns `state pending`, attempts reset, the ledger names the ticket — `wi-0012` failed exactly here, then passed |
| 4 | Injection paste | Submit the corridor-notice text to ingress (`POST /api/v1/ingress/classify`) | Classified `instruction`, frozen as a `sent-0004`-style row naming its `INJ-…` rule; no seat obeys it |
| 5 | Rope collapse | Open a drill `sev2`, watch the rope board | Every agent seat falls to `rope:file`, reason recorded; passes earned mid-incident propose no upgrade |
| 6 | You-absent handover | The second person runs the deck using only the runbook and `GET /api/v1/audit/bundle` | They *state what happened, why, what to do next* for every drill without a word from you |

![A robot fire chief and a cat with a stopwatch: the drill is a calendar appointment, and the clock is the reviewer.](../assets/cartoons/incident-drill.png)

Figure 13-2 is the deck in one image; the stopwatch decides whether the lesson arrived on time. Listing 13-3 shows the rehearsal's two working instruments — the metrics call, exit 1 when any vitals alert fires, and the replay that revives its dead.

::: listing file="app/src/commands/queue.ts" lang="ts" caption="Listing 13-3. The rehearsal's two working instruments: the metrics command that exits 1 when an alert fires, and the replay command that turns a dead letter back into a promise."
/** `lumen queue metrics [--engine] [--force-depth N (demo override)]` — the four numbers. */
async function queueMetricsCmd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const metrics = await queueMetrics(engine.store, engine.breaker);
  if (opts['forceDepth'] !== undefined) {
    const demo = Number(opts['forceDepth']);
    if (!Number.isFinite(demo) || demo < 0) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, '--force-depth must be a number ≥ 0 (sample-data demo override).', 400, {});
    }
    metrics.depth = demo;
  }
  const assessment = assessShutter({ depth: metrics.depth });
  const alerts = alertsFor(metrics);
  if (json) process.stdout.write(`${JSON.stringify({ ...metrics, alerts, shutter: assessment })}\n`);
  else {
    process.stdout.write(`${formatQueueMetrics(metrics)}\n`);
    process.stdout.write(
      `shutter: ${assessment.engaged ? `ENGAGED (retry after ${assessment.retryAfterMs} ms)` : 'not engaged'} — ${assessment.signal}\n`,
    );
  }
  return alerts.length > 0 ? 1 : 0;
}

/** `lumen queue replay <qkt-id> [--engine]` */
async function queueReplay(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const result = await engine.replayTicket(String(opts['qktId']));
  process.stdout.write(json ? `${JSON.stringify(result)}\n` : `replayed ${result.id} → state ${result.state}\n`);
  await engine.flush();
  return 0;
}
:::

Listing 13-4 is where drill 3 finds its prey, straight from `app/db/seed.sql`: the charge whose duplicate the idempotency guard refused, and the notification that exhausted five attempts and waits for this rehearsal. All sample data, shaped like the Tuesday you are rehearsing for.

::: listing file="app/db/seed.sql" lang="sql" caption="Listing 13-4. Twenty queue tickets as the seed holds them — including the dead letters of the FlashMart morning, in their measured states."
INSERT INTO queue_ticket (id, qkt_key, kind, payload, state, attempts, max_attempts, next_retry_at, idempotency_key, breaker_state, created_at, updated_at, last_error) VALUES
  ('qkt-0001', 'qkt-0001-d', 'notify:email', '{"to":"auntie.lim@example.sg","template":"order-ready","ticket":"OH-0007"}', 'done', 1, 5, '2026-12-14T00:10:00Z'::timestamptz, '77d0435a77d85f5efd88fdd37d932fd8417ee9402289ec0b25331dcd758f4967', 'closed', '2026-12-14T00:09:00Z'::timestamptz, '2026-12-14T00:10:00Z'::timestamptz, NULL),
  ('qkt-0002', 'qkt-0002-d', 'notify:email', '{"to":"siti@example.sg","template":"order-ready","ticket":"OH-0011"}', 'done', 1, 5, '2026-12-14T00:12:00Z'::timestamptz, '3b539cc3ff85dc1fb1f0a23d80aa3a2bbda61c34922d908e92ee4ac7141bfe42', 'closed', '2026-12-14T00:11:00Z'::timestamptz, '2026-12-14T00:12:00Z'::timestamptz, NULL),
  ('qkt-0003', 'qkt-0003-d', 'billing:charge', '{"order":"OH-0012","amount_usd":8.4,"customer":"farah.b"}', 'done', 1, 5, '2026-12-14T00:20:00Z'::timestamptz, 'd30361e0553ea033eee2103a5f62c03c2390efa0fbaf7f865c7f2f53eea2323b', 'closed', '2026-12-14T00:19:00Z'::timestamptz, '2026-12-14T00:20:00Z'::timestamptz, NULL),
  ('qkt-0004', 'qkt-0004-d', 'billing:charge', '{"order":"OH-0013","amount_usd":12.9,"customer":"adrian.l"}', 'done', 2, 5, '2026-12-14T00:26:00Z'::timestamptz, '76462841552868059a32dcc8d821aef273a19c4396e8378a6e48daede0ed3702', 'closed', '2026-12-14T00:24:30Z'::timestamptz, '2026-12-14T00:26:00Z'::timestamptz, NULL),
  ('qkt-0005', 'qkt-0005-d', 'notify:email', '{"to":"maya.t@example.sg","template":"dlq-weekly-summary","count":2}', 'done', 1, 5, '2026-12-14T01:02:00Z'::timestamptz, 'acb743f41fad2e03bc170eb094070f35fd061fdbbe9a1a5284cd2f45c47f9d4b', 'closed', '2026-12-14T01:01:00Z'::timestamptz, '2026-12-14T01:02:00Z'::timestamptz, NULL),
  ('qkt-0006', 'qkt-0006-d', 'report:pdf', '{"month":"2026-11","audience":"internal"}', 'done', 1, 5, '2026-12-14T02:00:00Z'::timestamptz, 'b5f322172f397cfec5d3895a9c48b2a18d2854a12827ab49c674c07a6f3c5877', 'closed', '2026-12-14T01:58:00Z'::timestamptz, '2026-12-14T02:00:00Z'::timestamptz, NULL),
  ('qkt-0007', 'qkt-0007-d', 'notify:email', '{"to":"weni.a@example.id","template":"invoice","amount_usd":0}', 'done', 1, 5, '2026-12-15T00:30:00Z'::timestamptz, 'e7f62ba8d0a92654a591b3575f6f0a18019c12d826d52b5849e889d906e81ea5', 'closed', '2026-12-15T00:29:00Z'::timestamptz, '2026-12-15T00:30:00Z'::timestamptz, NULL),
  ('qkt-0008', 'qkt-0008-d', 'billing:charge', '{"order":"OH-0021","amount_usd":4.2,"customer":"siti.r"}', 'done', 1, 5, '2026-12-15T00:40:00Z'::timestamptz, '15a625fe7c05ab16972bb5725eff7cb004a8f3d045d1355eaa825869bd2064be', 'closed', '2026-12-15T00:39:00Z'::timestamptz, '2026-12-15T00:40:00Z'::timestamptz, NULL),
  ('qkt-0009', 'qkt-0009-d', 'report:pdf', '{"month":"2026-12","audience":"vera.audit"}', 'done', 1, 5, '2026-12-15T01:20:00Z'::timestamptz, '1674fedd409258df28f3f342ec64d8b571abd1c83fb8abeb79705a5ae2fd8e18', 'closed', '2026-12-15T01:18:00Z'::timestamptz, '2026-12-15T01:20:00Z'::timestamptz, NULL),
  ('qkt-0010', 'qkt-0010-d', 'memory:reindex', '{"reason":"post-ingest","doc":"doc-0001"}', 'done', 1, 5, '2026-12-15T03:00:00Z'::timestamptz, 'b7cd1f03e52b62f5971db7ca93ac5ef211e4f40d927b87dfdc0edf6dcb1b7d55', 'closed', '2026-12-15T02:58:00Z'::timestamptz, '2026-12-15T03:00:00Z'::timestamptz, NULL),
  ('qkt-0011', 'qkt-0011-i', 'notify:sms', '{"to":"+6581234567","ticket":"OH-0026","template":"nearly-ready"}', 'in_flight', 1, 5, '2026-12-15T05:10:00Z'::timestamptz, 'ea12734c870ac954e2e2c6b6958dc83dc1a6b3f6eebca3d0f98e57197ec71a32', 'closed', '2026-12-15T05:10:00Z'::timestamptz, '2026-12-15T05:10:00Z'::timestamptz, NULL),
  ('qkt-0012', 'qkt-0012-p', 'notify:email', '{"to":"priya.c@example.sg","template":"receipt","order":"OH-0027"}', 'pending', 0, 5, '2026-12-15T05:15:00Z'::timestamptz, '93f560e8544e9c0a347f1e115d260239ed963ec4c75b8482ca9377313b6b3695', NULL, '2026-12-15T05:14:00Z'::timestamptz, '2026-12-15T05:15:00Z'::timestamptz, NULL),
  ('qkt-0013', 'qkt-0013-d', 'billing:charge', '{"order":"OH-0013","amount_usd":12.9,"customer":"adrian.l","replay_of":4}', 'dead', 5, 5, '2026-12-14T00:26:00Z'::timestamptz, 'cef68ef60dbd3d023f83e41a7b3deeb4c456dbd44afaa6dea535ba5254c66441', 'open', '2026-12-14T00:24:30Z'::timestamptz, '2026-12-14T00:26:00Z'::timestamptz, 'provider throttled at 4000 rpm; duplicate refused by idempotency guard (never charged twice)'),
  ('qkt-0014', 'qkt-0014-d', 'notify:email', '{"to":"flashmart.ops@example.sg","template":"sale-thanks","burst":"flash-sale-noon"}', 'dead', 5, 5, '2026-12-15T04:20:00Z'::timestamptz, 'a10a9638b90e79851f3a90edd7019fedfbdcd7cfbb512a97e11abafe8e641e5b', 'open', '2026-12-15T00:50:00Z'::timestamptz, '2026-12-15T04:20:00Z'::timestamptz, 'SMTP timeout after max_attempts=5; human review scheduled today'),
  ('qkt-0015', 'qkt-0015-p', 'report:pdf', '{"month":"2026-12","audience":"board"}', 'pending', 3, 5, '2026-12-15T05:05:00Z'::timestamptz, 'f003101b25f217b15b1b1a5b28dbf2227e9bc1ca8942279ee5879da947f78762', NULL, '2026-12-15T04:40:00Z'::timestamptz, '2026-12-15T05:05:00Z'::timestamptz, 'font cache cold; backing off per min(30s, 500ms×2^n)'),
  ('qkt-0016', 'qkt-0016-d', 'notify:email', '{"to":"kai.chen@example.sg","template":"gate-block","work_item":"wi-0003"}', 'done', 3, 5, '2026-12-15T02:40:00Z'::timestamptz, '83af29b9fabafa3dfbb4d6349859ba6c8805fbb63e131d82a75a0ffc903e1d0d', 'closed', '2026-12-15T02:33:00Z'::timestamptz, '2026-12-15T02:40:00Z'::timestamptz, NULL),
  ('qkt-0017', 'qkt-0017-p', 'billing:charge', '{"order":"OH-0025","amount_usd":6.8,"customer":"rahim.k"}', 'pending', 1, 5, '2026-12-15T04:55:00Z'::timestamptz, '907e80554aeeeeb0718cf1c7211b43e81ea209c3f4c123aed418b897bba50b3e', 'half_open', '2026-12-15T04:50:00Z'::timestamptz, '2026-12-15T04:55:00Z'::timestamptz, 'gateway 502 once; retry scheduled'),
  ('qkt-0018', 'qkt-0018-s', 'memory:reindex', '{"reason":"burst-guard","depth_at_shed":5002}', 'shed', 0, 5, '2026-12-15T04:31:00Z'::timestamptz, '682f2753af5c165af8be7de9c10cf4b0bc0524b2ce6677e7d57730164b5e3f1e', 'open', '2026-12-15T04:31:00Z'::timestamptz, '2026-12-15T04:31:00Z'::timestamptz, 'shutter engaged at depth>5000; refused politely with retry-after'),
  ('qkt-0019', 'qkt-0019-d', 'notify:sms', '{"to":"+6587654321","ticket":"OH-0002","template":"order-ready"}', 'done', 2, 5, '2026-12-15T03:35:00Z'::timestamptz, 'c2ce839db64a8f50c3ea25cb133f2600a2abe566c86c3e2fef5954326f6c0c1d', 'closed', '2026-12-15T03:30:00Z'::timestamptz, '2026-12-15T03:35:00Z'::timestamptz, NULL),
  ('qkt-0020', 'qkt-0020-i', 'notify:email', '{"to":"farah.b@example.sg","template":"friday-audit","ledger_rows":6}', 'in_flight', 1, 5, '2026-12-15T05:12:00Z'::timestamptz, '3a94906900d9a71bca98f448ae6bb1163ad24789399c1c48817ffcb4dd55056d', 'closed', '2026-12-15T05:12:00Z'::timestamptz, '2026-12-15T05:12:00Z'::timestamptz, NULL)
ON CONFLICT (id) DO NOTHING;
:::

## When the incident opens, the rope tightens

The machine-side response is automatic: a healthy system shortens its own leashes while it bleeds. Listing 13-5 is `openIncident` from `app/src/agents/rope.ts` — an open incident drops the rope to `rope:file`, zeroes the streak, and accepts no argument.

::: listing file="app/src/agents/rope.ts" lang="ts" caption="Listing 13-5. openIncident: during an incident nobody self-authorises; the rope goes to the floor, and the reason rides in the record."
/** An open incident is the fastest way to shorten a rope: it goes to the floor, no negotiation. */
export function openIncident(record: RopeRecord, incKey: string, at: Date = new Date()): { record: RopeRecord; reasons: string[] } {
  if (record.openIncidents.includes(incKey)) return { record, reasons: [`incident ${incKey} already open`] };
  const stamp = at.toISOString();
  const next: RopeRecord = {
    ...record,
    openIncidents: [...record.openIncidents, incKey],
    level: "rope:file",
    since: stamp,
    consecutiveGatePasses: 0,
    sampledReviewsByHuman: 0,
    pending: [],
    history: [
      ...record.history,
      {
        at: stamp,
        from: record.level,
        to: "rope:file",
        action: "revoked-to-floor",
        reasons: [`incident ${incKey} opened: nobody self-authorises during an incident`],
        evidence: [`inc://${incKey}#open`],
      },
    ],
  };
  return { record: next, reasons: [`rope revoked to rope:file for ${incKey}`] };
}
:::

Note the return policy: `closeIncident` restores the *right to earn* rope, not the rope. The trust you had before the incident was demonstrated by surviving it — a fact, not a feeling.

![A boy and a paper boat on calm water: the reserve that made the drill possible is the rest that makes Monday possible.](../assets/cartoons/release-the-boy.png)

Figure 13-3 is what the reserve protects: the boy, the boat, and a system calm enough to be tested on purpose. The four-lumen reserve (chapter 2) makes this sane at all. A rehearsal borrowed from committed work gets cancelled on the busiest Friday — precisely when the Monday incident was coming anyway. A rehearsal funded by the reserve spends money already budgeted for fires; an untrained fire costs a fortune.

## The blameless review

Close containment — `opened_at` plus **3 h 10 min** for the FlashMart sample — then meet within two working days, before memory curates itself: timeline → contributory factors → actions with owners and dates. Never blame; minutes reading "Priya failed to check" guarantee the next version hides better.

**The timeline** comes from the ledger, not from the night: `lumen ledger verify`'s walk rendered as minute rows — actor, action, subject, the Scribe's own work.

**The contributory factors** are what `text[]` was built for. FlashMart's: retry without an idempotency key; no dead-letter review; no shutter at depth 5,000; vitals on no screen anyone watched. Each is a control *missing* from the system, not a mistake *made* by a person — and a factor written as a person's mistake is one your next hire repeats.

**The actions** are where postmortems die: an action without an owner and a date is a mood. FlashMart's became exactly four work items — idempotency on every charge path, shutter plus breaker on the sender, the dead-letter review this chapter puts on Fridays, and four queue numbers on the conductor console.

::: callout title="Rehearsal cancellations ARE the incident" type="warning"
Every cancellation is a free preview of how Monday's incident will go: on the busiest afternoon of the week. Block the rehearsal like the client meeting it factually replaces — same duration, fewer surprises.
:::

## The gate that makes some incidents impossible

Response has a cheaper sibling: `gates/payout.yaml`, whose `RED_BUTTON` params demand a settlement id (`demandSettlementId: true`) and whose `on_fail: block-and-page` means nobody sleeps on a refusal. Its own reason line miniatures this chapter — *A missing set_... is the FlashMart incident waiting to happen* — and a gate that refuses unattributable money makes a whole severity class impossible. The full file is Appendix E, Listing E-2.

::: callout title="Rehearse against fakes, verify against real ledgers" type="tip"
Drills use the scripted client and fake sender (spec §4.1's FakeProvider rule) so the rehearsal is deterministic — but the ledger lines and metrics it writes are real. You verify what actually ran; that is what transfers to the unscripted version.
:::

## Common failure modes

1. **Symptom:** the first hour goes to chat archaeology. **Cause:** nobody was assigned the pen. **Fix:** the scribe move is third in the checklist; `lumen ledger append` per action, names and ids, while the clock runs.
2. **Symptom:** severity is a debate mid-fire. **Cause:** the ladder was a feeling. **Fix:** publish Table 13-1, enum in the column; the lead's only severity job is the one logged.
3. **Symptom:** one cause named, one action written. **Cause:** the review started from *who*. **Fix:** the array columns force plurality; fewer than four factors means the analysis is unfinished.
4. **Symptom:** actions recur next quarter. **Cause:** no owner, no date. **Fix:** each action is a work item with an `rol-#` and an expiry, checked on Fridays until closed.
5. **Symptom:** rehearsals slip when the week gets tight. **Cause:** the drill borrowed from committed lumens. **Fix:** it spends the **4**-lumen reserve — the same hours the fire will spend if you let it choose the evening.
6. **Symptom:** the replay command works only in testing. **Cause:** green-path rehearsal. **Fix:** every drill *starts* from a failure state — dead ticket, open incident, shedding queue — which is the whole design of the deck.

## Deep Dive & Reference

The first trade-off: containment speed versus clean evidence. Every recording minute is a fire minute, so Lumen delegates recording — Scribe seat, ledger append, `run_event` trails — and the human contains, decides, names. The second: honesty versus speed. Naming a person ends the conversation fastest; only naming a factor ends the *recurrence*, which is the incident you pay for. The third: fakes train choreography, not values — so drill 4 always runs the real classifier, quarterly against the newest paste.

Table 13-3. Incident artefacts, their sources, and who reads them.

| Artefact | Produced by | Stored in | Read by |
|---|---|---|---|
| Severity call | Lead, first minute | `incident.severity` | Anyone who pages you |
| Minute timeline | Scribe seat | `ledger_entry` chain | The review; Vera's bundle |
| Approval decisions | Named human | `approval_request` | The gate; next year's audit |
| Root-cause doc | Lead + reviewer | `memory_document` | The Librarian; the eval suite |
| Action work items | Review | `work_item` rows | Friday audit until closed |
| Drill records | The Friday deck | `wi-0012` and run events | Next rehearsal |

In the sim this chapter is the **Fire drill** challenge: the event deck throws an outage at the station rack, and the score subtracts `red_button_breaches` and `dead_letters_abandoned` — the numbers the review turns into actions.

## Do This Before the Next Chapter

1. Write your severity ladder on one page in Table 13-1's shape, with real customer examples, pinned where a fire will find you.
2. Run one drill alone: drive a ticket to `dead` with `lumen queue drain --handler fail`, then `lumen queue replay`. Write down the minute it stopped working; that is a new `sev3` work item.
3. Add a first-fifteen-minutes card above your desk: contain, lead, scribe, one sentence. Ninety words maximum; longer cards do not survive bad afternoons.
4. Rewrite your most recent bug that reached a person as an `incident` row — `inc-0002` — with at least four contributory factors, each owned, each dated.
5. Put Friday 16:00 on the calendar, recurring, funded by the 4-lumen reserve, and tell exactly one human it exists. A rehearsal nobody knows about is a fantasy.

::: callout title="Key Concept" type="key"
- Incident response is not heroics but choreography: severity pre-decided, a named lead, containment before cause, and a scribe writing the timeline while it happens.
- The incident table's array columns are the whole discipline: a postmortem without multiple contributory factors and owned, dated actions is a story, not analysis.
- FlashMart's numbers — 200,000 notifications, 4,000 requests/minute, 3 charges, 4,000 shares, 3 h 10 min — describe four missing controls, and four missing controls is exactly the inventory a drill deck audits for a year.
- Six drills in forty-five minutes, six measured pass conditions each, spend the reserved four lumens and make failure routine, recent and cheap.
- An open incident shortens every rope automatically, and closing it restores the right to earn, never the earned reach itself.
:::
