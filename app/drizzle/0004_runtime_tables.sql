-- 0004_runtime_tables.sql — the nine tables that run the company (spec §5, tables 13–21).
-- Gates judge work, evals judge the model, cost entries judge the money, the
-- queue holds promises, approvals hold red buttons, incidents hold the scars.

-- ---------- gate / gate_run ----------
-- The gate catalogue is data, so `lumen gate run` can enumerate it and a website
-- sim can draw it. Six canonical checks land here in the seed (SPEC_EXISTS,
-- OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON, Part 04).
-- A verdict (gate_run) is an event, not a field: re-running appends, history
-- stays; the `reason` must always stand alone without a database to explain it.
CREATE TABLE IF NOT EXISTS gate (
  id          text PRIMARY KEY,                           -- gt-####
  gate_key    text NOT NULL UNIQUE,                       -- e.g. 'RED_BUTTON'
  description text NOT NULL,
  blocking    boolean NOT NULL DEFAULT true,
  check_type  text NOT NULL                               -- file-exists | predicate | script
);

CREATE TABLE IF NOT EXISTS gate_run (
  id            text PRIMARY KEY,                         -- gr-####
  gate_id       text NOT NULL REFERENCES gate(id) ON DELETE RESTRICT,
  work_item_id  text REFERENCES work_item(id) ON DELETE RESTRICT,
  verdict       text NOT NULL,
  reason        text NOT NULL,
  evidence_uri  text,
  ran_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gate_run_verdict_check CHECK (verdict IN ('pass', 'fail', 'warn'))
);

-- ---------- eval_suite / eval_case / eval_result ----------
-- Golden questions live in a versioned file; the database remembers which file,
-- what each case demanded, and how the last runs scored. `must_not_include` is
-- the trap half of the suite: a good answer must also refuse to say certain
-- things. expected_verdict lets a case pass by REFUSING (the injection cases).
CREATE TABLE IF NOT EXISTS eval_suite (
  id                     text PRIMARY KEY,                -- es-####
  suite_key              text NOT NULL UNIQUE,            -- e.g. 'gq-2026-01'
  description            text NOT NULL,
  golden_questions_path  text NOT NULL
);

CREATE TABLE IF NOT EXISTS eval_case (
  id                text PRIMARY KEY,                     -- evc-####
  suite_id          text NOT NULL REFERENCES eval_suite(id) ON DELETE CASCADE,
  case_key          text NOT NULL,
  prompt            text NOT NULL,
  must_include      text[] NOT NULL DEFAULT '{}',
  must_not_include  text[] NOT NULL DEFAULT '{}',
  citation_required boolean NOT NULL DEFAULT false,
  expected_verdict  text NOT NULL DEFAULT 'pass',
  CONSTRAINT eval_case_suite_key_uq UNIQUE (suite_id, case_key)
);

CREATE TABLE IF NOT EXISTS eval_result (
  id       text PRIMARY KEY,                              -- res-####
  case_id  text NOT NULL REFERENCES eval_case(id) ON DELETE CASCADE,
  run_id   text REFERENCES run(id) ON DELETE RESTRICT,
  verdict  text NOT NULL,
  score    numeric(5, 2) NOT NULL DEFAULT 0,
  detail   text,
  ran_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT eval_result_verdict_check CHECK (verdict IN ('pass', 'fail'))
);

-- ---------- cost_entry ----------
-- One bill line, attributable to role, run, and — via outcome_key, usually a
-- wi-#### — to the thing a customer would recognise. Cost-per-outcome is then a
-- GROUP BY, not a meeting. usd uses numeric(14,6): fractions of a cent are real
-- when the ceiling is daily.
CREATE TABLE IF NOT EXISTS cost_entry (
  id           text PRIMARY KEY,                          -- cst-####
  at           timestamptz NOT NULL DEFAULT now(),
  role_id      text REFERENCES role(id) ON DELETE RESTRICT,
  run_id       text REFERENCES run(id) ON DELETE RESTRICT,
  provider     text NOT NULL,
  model        text NOT NULL,
  tokens_in    integer NOT NULL,
  tokens_out   integer NOT NULL,
  usd          numeric(14, 6) NOT NULL,
  outcome_key  text,
  CONSTRAINT cost_entry_usd_check CHECK (usd >= 0)
);

-- ---------- queue_ticket ----------
-- Remember the Queue: the durable promise with a dead-letter path.
--   state          pending → in_flight → done, with dead (needs a human) and
--                  shed (politely refused at the shutter, never silently).
--   attempts /
--   max_attempts   canonical retry policy: 5, backoff min(30s, 500ms×2^n)+jitter
--                  (spec §13.1) — the TIMER is next_retry_at, no scheduler.
--   idempotency-   sha256(role|action|canonicalJson(payload)); the UNIQUE index
--   key            is the one sentence that must never be negotiable: never
--                  cook the same order twice (this constraint IS the FlashMart
--                  fix, written as DDL instead of a memo).
CREATE TABLE IF NOT EXISTS queue_ticket (
  id               text PRIMARY KEY,                      -- qkt-####
  qkt_key          text NOT NULL UNIQUE,                  -- human-readable ticket label
  kind             text NOT NULL,                         -- e.g. 'notify:email'
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  state            text NOT NULL DEFAULT 'pending',
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 5,
  next_retry_at    timestamptz NOT NULL DEFAULT now(),
  idempotency_key  text NOT NULL UNIQUE,
  breaker_state    text,                                  -- NULL | closed | open | half_open
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  CONSTRAINT queue_ticket_state_check
    CHECK (state IN ('pending', 'in_flight', 'done', 'dead', 'shed')),
  CONSTRAINT queue_ticket_breaker_check
    CHECK (breaker_state IS NULL OR breaker_state IN ('closed', 'open', 'half_open')),
  CONSTRAINT queue_ticket_attempts_check
    CHECK (attempts >= 0 AND attempts <= max_attempts)
);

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
