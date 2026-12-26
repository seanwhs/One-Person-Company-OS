-- 0003_ledger_and_memory.sql — evidence you can trust (spec §5, tables 10–12).
-- Two practices share this file because they share one idea: a fact is only as
-- good as the fingerprint that seals it. The ledger chains hashes forward in
-- time (history nobody can edit quietly); memory binds hashes to documents
-- (context nobody can poison quietly).

-- ---------- ledger_entry ----------
-- Append-only by construction. seq is UNIQUE and the verifier (Part 07) demands
-- it be gap-free from 1; prev_hash is the previous entry's entry_hash — six
-- zeros at seq 1 (genesis, spec §5 + §13.1); entry_hash seals THIS row:
--   entry_hash = sha256(prev_hash + canonicalJson({ head, payload }))
-- The DB cannot compute that rule (it is application law), but it can insist on
-- shapes: 64-char hex hashes, positive seq. Editing history is not forbidden by
-- trigger here — it is made *visible* by the chain, which is stronger than a
-- permission someone can hold a key to.
CREATE TABLE IF NOT EXISTS ledger_entry (
  id            text PRIMARY KEY,                        -- led-####
  seq           integer NOT NULL UNIQUE,
  at            timestamptz NOT NULL DEFAULT now(),
  actor         text NOT NULL,                           -- named human or role id
  action        text NOT NULL,                           -- '<domain>.<verb>', e.g. sentence.approve
  subject_type  text NOT NULL,                           -- e.g. 'sentence'
  subject_id    text NOT NULL,                           -- e.g. 'sent-0005'
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash     text NOT NULL,
  entry_hash    text NOT NULL,
  CONSTRAINT ledger_entry_seq_check        CHECK (seq > 0),
  CONSTRAINT ledger_entry_prev_hash_check  CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ledger_entry_hash_check       CHECK (entry_hash ~ '^[0-9a-f]{64}$')
);

-- ---------- memory_document ----------
-- Cage the Memory, bars one and two: everything ingested arrives hashed, and
-- `approved` is a separate boolean. A false-approved document may be retrieved
-- under a debugger's nose but never cited into an answer (Part 07 refuses that,
-- and the refusal itself is a ledger event).
CREATE TABLE IF NOT EXISTS memory_document (
  id            text PRIMARY KEY,                        -- doc-####
  doc_key       text NOT NULL UNIQUE,                    -- human handle, e.g. 'refund-policy-v3'
  title         text NOT NULL,
  source        text NOT NULL,                           -- url, path, or person it came from
  owner         text NOT NULL,
  approved      boolean NOT NULL DEFAULT false,
  content_hash  text NOT NULL,                           -- sha256 of the exact bytes approved
  version       integer NOT NULL DEFAULT 1,
  ingested_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memory_document_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$')
);

-- ---------- memory_chunk ----------
-- Retrieval happens at chunk level so a citation can name a paragraph, not a
-- 200-page PDF. Each chunk self-hashes; a poisoned paragraph can be named
-- exactly, not merely suspected. (doc_id, chunk_no) unique + dense by convention.
CREATE TABLE IF NOT EXISTS memory_chunk (
  id           text PRIMARY KEY,                         -- chk-####
  doc_id       text NOT NULL REFERENCES memory_document(id) ON DELETE CASCADE,
  chunk_no     integer NOT NULL,
  text         text NOT NULL,
  token_count  integer NOT NULL,
  content_hash text NOT NULL,
  CONSTRAINT memory_chunk_doc_no_uq UNIQUE (doc_id, chunk_no),
  CONSTRAINT memory_chunk_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$')
);
