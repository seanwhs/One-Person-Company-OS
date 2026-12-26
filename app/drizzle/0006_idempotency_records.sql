-- app/drizzle/0006_idempotency_records.sql
-- Part 06 (Remember the Queue): where the stored results of kept promises live.
--
-- The queue_ticket table (added in 0004) fingerprints each promise with
-- `idempotency_key`; this table holds what the worker eventually LEARNED for that key —
-- the receipt with the result value. Together they are the whole "never cook the same
-- order twice" rule in two places: the ticket row makes duplicates rare, the stored
-- result makes re-cooking impossible, and the 24 h expiry column implements the §13.1
-- retention rule without a cron job (purge on read/purge).
--
-- Column contract matches src/queue/idempotency.ts (IdempotencyRecord) byte for byte:
-- the Postgres store in src/queue/claim.ts writes exactly these nine columns.
--   state        'in_progress' | 'completed' | 'failed' — an in_progress row IS the lock:
--                a second worker that finds one defers instead of double-cooking.
--   result       the stored plate: {"value": <JSON>} of the completed call, or null.
--   expires_at   created/stored time + 24 h (IDEMPOTENCY_RETENTION_MS). Queries treat
--                expired rows as absent; `QueueStore.purgeExpiredIdempotencyRecords` deletes.
-- No role/run foreign keys on purpose: this table serves any subsystem (queue workers,
-- routes, tools) and must not die when the role table is seeded after it.

CREATE TABLE IF NOT EXISTS idempotency_record (
  idempotency_key text PRIMARY KEY,                        -- sha256 hex (role|action|canonicalJson(payload)) or caller key
  role            text NOT NULL,                           -- provenance, e.g. 'queue:notify:email', 'direct'
  action          text NOT NULL,                           -- e.g. 'notify:email', 'caller-provided-key'
  request_hash    text NOT NULL,                           -- sha256(canonicalJson(payload)) — the conflict detector
  state           text NOT NULL,                           -- 'in_progress' | 'completed' | 'failed'
  result          jsonb,                                   -- { "value": ... } once completed, else null
  created_at      timestamptz NOT NULL,                    -- ISO-8601 UTC, per §4.3
  stored_at       timestamptz,                             -- when the result landed; null until then
  expires_at      timestamptz NOT NULL,                    -- stored/created + 24 h (§13.1)
  CONSTRAINT idempotency_record_state_check CHECK (state IN ('in_progress', 'completed', 'failed')),
  CONSTRAINT idempotency_record_result_check CHECK (state <> 'completed' OR result IS NOT NULL)
);

-- The janitor query in the claim store is a range scan on the expiry column.
CREATE INDEX IF NOT EXISTS idempotency_record_expires_idx
  ON idempotency_record (expires_at);
