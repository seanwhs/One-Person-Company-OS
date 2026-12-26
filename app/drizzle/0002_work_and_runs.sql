-- 0002_work_and_runs.sql — the work rail and its instrumentation (spec §5, tables 6–9).
-- A promise (work_item) becomes an attempt (run), the attempt narrates itself
-- (run_event) and leaves evidence (artifact). Four tables, one story: what did
-- who, and can you prove it?

-- ---------- work_item ----------
-- `size_lumens` prices the item in human review minutes÷10 (1 lumen ≈ 10 focused
-- review minutes; daily budget 12 — spec §13.1), and the CHECK caps it at 12: a
-- "20-lumen item" is several promises wearing one ticket.
-- Both sentence_id and role_id are nullable: a queued item may not be assigned
-- yet — but Part 04's gates refuse to let it LEAVE the queue in that state.
CREATE TABLE IF NOT EXISTS work_item (
  id          text PRIMARY KEY,                          -- wi-####
  lumen_key   text NOT NULL UNIQUE,                      -- stable human handle, e.g. 'badge-feature'
  title       text NOT NULL,
  sentence_id text REFERENCES sentence(id) ON DELETE RESTRICT,
  role_id     text REFERENCES role(id) ON DELETE RESTRICT,
  size_lumens integer NOT NULL,
  status      text NOT NULL DEFAULT 'queued',
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  finished_at timestamptz,
  CONSTRAINT work_item_status_check
    CHECK (status IN ('queued', 'claimed', 'running', 'gated', 'blocked', 'done', 'failed')),
  CONSTRAINT work_item_size_check CHECK (size_lumens BETWEEN 1 AND 12)
);

-- ---------- run ----------
-- One attempt by one role against one item: which provider, which model, how
-- long, how much. Money is numeric(14,6), never float4/float8: cents that round
-- differently on two reads are an audit finding with a calendar to meet.
CREATE TABLE IF NOT EXISTS run (
  id           text PRIMARY KEY,                         -- run-####
  work_item_id text NOT NULL REFERENCES work_item(id) ON DELETE RESTRICT,
  role_id      text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  provider     text NOT NULL,                            -- ollama | openai-compatible | fake
  model        text NOT NULL,                            -- lumen-frontier | lumen-fast | lumen-local
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  status       text NOT NULL DEFAULT 'running',
  cost_usd     numeric(14, 6) NOT NULL DEFAULT 0,
  tokens_in    integer NOT NULL DEFAULT 0,
  tokens_out   integer NOT NULL DEFAULT 0,
  diff_stat    text,
  CONSTRAINT run_status_check CHECK (status IN ('running', 'done', 'failed', 'aborted'))
);

-- ---------- run_event ----------
-- The narration. (run_id, seq) is UNIQUE: an agent that retries appending event
-- 4 either gets a conflict or, if it is honest, reuses seq — a double-appended
-- narration would forge history, so the table refuses it structurally. Payload
-- is JSONB: an event is a fact about the run, not a schema negotiation.
-- Cascade delete: deleting a run deletes its narration; runs are born and die
-- as a unit; nothing meaningful lives only in their events.
CREATE TABLE IF NOT EXISTS run_event (
  id      text PRIMARY KEY,                              -- evt-####
  run_id  text NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  seq     integer NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  kind    text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT run_event_run_seq_uq UNIQUE (run_id, seq),
  CONSTRAINT run_event_kind_check
    CHECK (kind IN ('prompt', 'tool_call', 'tool_result', 'gate', 'error', 'note'))
);

-- ---------- artifact ----------
-- Pointers to evidence — the bytes live outside Postgres, at `uri`; the sha256
-- binds them, so an artifact whose file changed is detectable by one query.
CREATE TABLE IF NOT EXISTS artifact (
  id      text PRIMARY KEY,                              -- art-####
  run_id  text NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  kind    text NOT NULL,
  uri     text NOT NULL,
  sha256  text NOT NULL,
  CONSTRAINT artifact_kind_check CHECK (kind IN ('diff', 'report', 'screenshot', 'log')),
  CONSTRAINT artifact_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$')
);
