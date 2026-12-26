-- 0005_indexes.sql — the hot paths, named and reviewed (spec §5).
-- Why a separate migration: an index is not decoration, it is a standing promise
-- about how the table will be read. Keeping them in one file means a reviewer can
-- read every promise Lumen makes to its future self in one sitting, `EXPLAIN`
-- them before a laptop fan gets loud, and — later — drop one with its promise
-- quoted in the PR.
--
-- CREATE INDEX (btree) is safe here: the tables are small at migration time,
-- and CONCURRENTLY cannot run inside the transaction the migrator opens for
-- this file — a fact worth knowing before it bites you on a big table (in
-- production you would move such an index to its own no-transaction step).
--
-- Two queues of readers shaped these choices: the console (list by status,
-- filter by owner) and the workers (claim pending tickets whose timer has come).

-- ---- sentence / tool surfaces (console + Part 03/05 queries) -------------
CREATE INDEX IF NOT EXISTS sentence_status_idx ON sentence (status);
CREATE INDEX IF NOT EXISTS sentence_owner_idx  ON sentence (owner);
CREATE INDEX IF NOT EXISTS tool_grant_role_idx ON tool_grant (role_id);
CREATE INDEX IF NOT EXISTS tool_grant_tool_idx ON tool_grant (tool_key);

-- ---- the work rail (Parts 04–06 poll these) ------------------------------
CREATE INDEX IF NOT EXISTS work_item_status_idx  ON work_item (status);
CREATE INDEX IF NOT EXISTS work_item_sentence_idx ON work_item (sentence_id);
CREATE INDEX IF NOT EXISTS run_work_item_idx     ON run (work_item_id);
CREATE INDEX IF NOT EXISTS run_started_idx       ON run (started_at);
CREATE INDEX IF NOT EXISTS artifact_run_idx      ON artifact (run_id);

-- ---- evidence paths (Part 07 ledger verify walks seq; audit looks up subjects)
CREATE INDEX IF NOT EXISTS ledger_entry_subject_idx ON ledger_entry (subject_type, subject_id);

-- ---- memory cage (approved-only retrieval is the default query) ----------
CREATE INDEX IF NOT EXISTS memory_document_approved_idx ON memory_document (approved);

-- ---- gate verdicts (console asks: what did the gate say about item X?) ---
CREATE INDEX IF NOT EXISTS gate_run_work_item_idx ON gate_run (work_item_id);
CREATE INDEX IF NOT EXISTS gate_run_verdict_idx   ON gate_run (verdict);
CREATE INDEX IF NOT EXISTS eval_result_case_idx   ON eval_result (case_id);

-- ---- money (daily rollups + cost-per-outcome, spec §13.1) ----------------
CREATE INDEX IF NOT EXISTS cost_entry_at_idx      ON cost_entry (at);
CREATE INDEX IF NOT EXISTS cost_entry_outcome_idx ON cost_entry (outcome_key);

-- ---- the queue's vital signs (Part 06: depth, age, claim) ----------------
-- The claim statement filters `state = 'pending' AND next_retry_at <= now()`
-- under SKIP LOCKED; without this index every worker scan is a full table walk,
-- which is how a queue you were proud of becomes a queue that eats its own tail.
CREATE INDEX IF NOT EXISTS queue_ticket_claim_idx ON queue_ticket (state, next_retry_at);

-- ---- approvals + incidents -----------------------------------------------
CREATE INDEX IF NOT EXISTS approval_request_status_idx ON approval_request (status);
CREATE INDEX IF NOT EXISTS incident_opened_idx         ON incident (opened_at);
