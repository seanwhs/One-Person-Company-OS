-- 0001_init.sql — roles, tools, and the owned-sentence pair (spec §5, tables 1–5).
-- Lumen's first five tables answer three questions: who is on the team, what may
-- they touch, and which sentences are allowed to change behaviour.
-- Every enum is a CHECK constraint on a text column (Part 02, Decision 2).
-- Applied exactly once by `lumen db migrate`, inside a transaction the migrator
-- opens for this whole file: every statement lands, or none does. The IF NOT
-- EXISTS guards are insurance for a human who re-runs the file during a drill.

-- ---------- role ----------
-- The six canonical roles (spec §3): Architect is the only row with kind='human'.
-- `autonomy_rope` is how much rope (freedom before review) the role gets.
CREATE TABLE IF NOT EXISTS role (
  id              text PRIMARY KEY,                      -- rol-#
  name            text NOT NULL UNIQUE,
  kind            text NOT NULL,                         -- human | agent
  job             text NOT NULL,
  autonomy_rope   text NOT NULL,                         -- rope:file | rope:feature | rope:service
  fired_condition text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_kind_check CHECK (kind IN ('human', 'agent')),
  CONSTRAINT role_rope_check CHECK (autonomy_rope IN ('rope:file', 'rope:feature', 'rope:service'))
);

-- ---------- tool_registry ----------
-- What exists and how dangerous it is. The three red buttons are ordinary rows
-- with risk='red_button': denial becomes data you can query, not code you trust.
CREATE TABLE IF NOT EXISTS tool_registry (
  id           text PRIMARY KEY,                         -- tl-####
  key          text NOT NULL UNIQUE,                      -- tool:email:send
  display_name text NOT NULL,
  risk         text NOT NULL,
  adapter      text NOT NULL,                            -- module that performs the call
  CONSTRAINT tool_registry_risk_check
    CHECK (risk IN ('low', 'medium', 'high', 'red_button'))
);

-- ---------- tool_grant ----------
-- Permission as history: who gave what to whom, with reason and expiry.
-- No row => no tool. RESTRICT on delete: you cannot erase a role while a grant
-- still speaks for it; the ledger remembers.
CREATE TABLE IF NOT EXISTS tool_grant (
  id         text PRIMARY KEY,                           -- grt-####
  role_id    text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  tool_key   text NOT NULL REFERENCES tool_registry(key) ON DELETE RESTRICT,
  granted_by text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,                                -- NULL = until revoked (rare)
  reason     text NOT NULL
);

-- ---------- sentence ----------
-- Own the Sentence: any instruction that changes behaviour is a row with a named
-- human owner, a status, and (below) a signed revision. `owner` is nullable
-- because sent-0004 — the temple itinerary — must be storable as evidence that
-- NOBODY owned it. Its absence is the datum.
CREATE TABLE IF NOT EXISTS sentence (
  id                  text PRIMARY KEY,                  -- sent-####
  slug                text NOT NULL UNIQUE,               -- kebab-case handle
  title               text NOT NULL,
  owner               text,                              -- a named human, or NULL (the lesson)
  status              text NOT NULL DEFAULT 'draft',
  current_revision_id text,                              -- sentence_revision.id, set after insert
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sentence_status_check
    CHECK (status IN ('draft', 'approved', 'expired', 'quarantined', 'rejected'))
);

-- ---------- sentence_revision ----------
-- The signed text itself. Immutable by convention, versioned by design: an edit
-- adds revision_no + 1, and `content_hash` is sha256 of the canonical JSON of
-- this revision's body — the exact bytes the approval signed. A silent edit to
-- the body breaks the hash check in `lumen sentence` (Part 03), not a policy memo.
CREATE TABLE IF NOT EXISTS sentence_revision (
  id                text PRIMARY KEY,                    -- rvs-####
  sentence_id       text NOT NULL REFERENCES sentence(id) ON DELETE RESTRICT,
  revision_no       integer NOT NULL,
  body              text NOT NULL,
  scope             text NOT NULL,
  inputs_allowed    text[] NOT NULL DEFAULT '{}',
  inputs_forbidden  text[] NOT NULL DEFAULT '{}',
  failure_behavior  text NOT NULL,
  tests             text[] NOT NULL DEFAULT '{}',
  approved_by       text,
  approved_at       timestamptz,
  expires_at        timestamptz,
  content_hash      text NOT NULL,
  CONSTRAINT sentence_revision_sentence_no_uq UNIQUE (sentence_id, revision_no),
  CONSTRAINT sentence_revision_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT sentence_revision_no_check   CHECK (revision_no > 0)
);
