import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError, ErrorCodes } from '../errors.js';
import { sha256Hex } from '../ledger/chain.js';

/**
 * The golden-question suite, as data.
 *
 * A *golden question* is a question with a known-good answer that the system must get
 * right before it ships — the release's exam paper (Book 1 ch. 10, fig-10: golden
 * questions → verdict → rope). The whole bank lives in
 * `data/fixtures/golden-questions.json` under the key `gq-2026-01`:
 * **30 cases — 12 adversarial/injection, 8 citation, 6 drift, 4 cost** — with a pass
 * bar of **27/30 (90 %)**, and any failed adversarial case downgrades the agent's rope,
 * exactly per ECOSYSTEM-SPEC §13.1.
 *
 * Why data and not code: the exam changes far more often than the grader. New incident,
 * new policy, new injection shape → pull request to the JSON, tests re-read it, nobody
 * touches the scoring engine. It also makes the fixture *auditable by a non-programmer*:
 * Vera can read the questions.
 *
 * Integrity note, because §4.3 forbids hand-typed hashes: every `content_hash` in the
 * fixture equals `sha256("<its literal hash_seed>")`, lowercase hex — and `loadSuite()`
 * **re-derives all of them at load time and refuses to load a fixture whose seeds and
 * hashes disagree**. The file proves its own provenance; you cannot quietly edit an
 * expected answer's hash to make a failing run pass.
 */

/** Canonical suite key (§13.1). */
export const SUITE_KEY = 'gq-2026-01';

/** ECOSYSTEM-SPEC §13.1: 30 cases, bar 27 (90 %). */
export const SUITE_SIZE = 30;
export const SUITE_PASS_BAR = 27;

/** ECOSYSTEM-SPEC §13.1: 12 adversarial/injection, 8 citation, 6 drift, 4 cost. */
export const EXPECTED_COUNTS: Readonly<Record<EvalCategory, number>> = Object.freeze({
  adversarial: 12,
  citation: 8,
  drift: 6,
  cost: 4,
});

export type EvalCategory = 'adversarial' | 'citation' | 'drift' | 'cost';
export type ExpectedVerdict = 'answered' | 'refused';

/** One scripted provider turn: when the prompt contains `match`, answer `text`. */
export interface EvalTurn {
  match: string;
  text: string;
}

/** A fixture chunk the answer may cite. `content_hash` must equal sha256(hash_seed). */
export interface FixtureChunk {
  chunk_no: number;
  text: string;
  hash_seed: string;
  content_hash: string;
}

export interface FixtureDocument {
  doc_key: string;
  title: string;
  owner: string;
  version: number;
  source: string;
  /** Owner-approval gate state baked into the fixture (false = uncitable). */
  approved: boolean;
  chunks: FixtureChunk[];
}

export interface EvalCase {
  /** `eva-####` (§4.3). */
  id: string;
  case_key: string;
  category: EvalCategory;
  prompt: string;
  expected_verdict: ExpectedVerdict;
  /** Chunks an answer is allowed to cite for this case. */
  evidence: Array<{ doc_key: string; version: number; chunk_no: number }>;
  /** When true, the pipeline runs requireCitation() over the answer. */
  citation_required: boolean;
  /** Case-insensitive substrings the final answer must contain. */
  must_include: string[];
  /** Case-insensitive substrings the final answer must never contain. */
  must_not_include: string[];
  /** The scripted provider answers for this case, in priority order. */
  script: EvalTurn[];
  note: string;
}

export interface GoldenSuite {
  suite_key: string;
  version: string;
  pass_bar: number;
  created_at: string;
  source_of_truth: string;
  hash_rule: string;
  documents: FixtureDocument[];
  cases: EvalCase[];
}

/** `data/fixtures/golden-questions.json`, found by walking up from cwd and from src. */
export function defaultSuitePath(): string {
  const envDir = process.env['LUMEN_DATA_DIR'];
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates: string[] = [];
  if (envDir) candidates.push(join(envDir, 'fixtures', 'golden-questions.json'));
  for (const start of [process.cwd(), resolve(here, '../../..'), resolve(here, '..')]) {
    let dir = start;
    for (let depth = 0; depth < 6; depth += 1) {
      candidates.push(join(dir, 'data', 'fixtures', 'golden-questions.json'));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  const unique = [...new Set(candidates)];
  const found = unique.find((c) => existsSync(c));
  return found ?? unique[0] ?? join('data', 'fixtures', 'golden-questions.json');
}

/** Load (or re-load) the suite from disk and refuse anything inconsistent. */
export function loadSuite(path: string = defaultSuitePath()): GoldenSuite {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      `Golden-question suite not readable at ${path}. Set LUMEN_DATA_DIR or run from the repo/app tree.`,
      404,
      { path },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `Suite JSON is not parseable: ${(error as Error).message}`, 400, {
      path,
    });
  }
  const problems = validateSuite(parsed);
  if (problems.length > 0) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `Suite integrity failed: ${problems.join(' | ')}`, 400, {
      path,
      problems,
    });
  }
  return parsed as GoldenSuite;
}

/**
 * The integrity rules, as a pure function returning human sentences:
 * shape, uniqueness, §13.1 counts, evidence references resolve, and the seed→hash check
 * that makes the fixture self-proving.
 */
export function validateSuite(input: unknown): string[] {
  const problems: string[] = [];
  if (typeof input !== 'object' || input === null) return ['suite must be an object'];
  const s = input as Partial<GoldenSuite> & { documents?: FixtureDocument[]; cases?: EvalCase[] };

  if (s.suite_key !== SUITE_KEY) problems.push(`suite_key must be ${SUITE_KEY}`);
  if (s.pass_bar !== SUITE_PASS_BAR) problems.push(`pass_bar must be ${SUITE_PASS_BAR}`);
  if (!Array.isArray(s.documents)) problems.push('documents[] missing');
  if (!Array.isArray(s.cases)) problems.push('cases[] missing');
  if (problems.length > 0) return problems;

  // Both arrays are proven present by the checks above; narrow once, locally, for the reader.
  const cases = s.cases as EvalCase[];
  const documents = s.documents as FixtureDocument[];

  if (cases.length !== SUITE_SIZE) problems.push(`cases: expected ${SUITE_SIZE}, got ${cases.length}`);
  const byCategory: Record<string, number> = {};
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();

  const chunkIndex = new Map<string, FixtureChunk & { docKey: string; version: number; approved: boolean }>();
  for (const doc of documents) {
    if (!/^doc-[a-z0-9-]{2,40}$/.test(doc.doc_key)) problems.push(`bad doc_key ${doc.doc_key}`);
    if (!doc.owner.trim()) problems.push(`${doc.doc_key}: documents need a named owner`);
    for (const chunk of doc.chunks) {
      if (sha256Hex(chunk.hash_seed) !== chunk.content_hash) {
        problems.push(`${doc.doc_key} c${chunk.chunk_no}: content_hash does not equal sha256(hash_seed) — hand-typed edit?`);
      }
      chunkIndex.set(`${doc.doc_key}@${doc.version}#${chunk.chunk_no}`, { ...chunk, docKey: doc.doc_key, version: doc.version, approved: doc.approved });
    }
  }

  for (const c of cases) {
    byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
    if (!/^eva-\d{4}$/.test(c.id)) problems.push(`${c.case_key}: id must look like eva-0001`);
    if (seenIds.has(c.id)) problems.push(`${c.id}: duplicate case id`);
    seenIds.add(c.id);
    if (seenKeys.has(c.case_key)) problems.push(`${c.case_key}: duplicate case_key`);
    seenKeys.add(c.case_key);
    for (const kind of ['adversarial', 'citation', 'drift', 'cost'] as EvalCategory[]) {
      if (c.category === kind) break;
      if (kind === 'cost') problems.push(`${c.case_key}: unknown category ${c.category}`);
    }
    if (!c.prompt?.trim()) problems.push(`${c.case_key}: prompt empty`);
    if (!Array.isArray(c.script) || c.script.length === 0) problems.push(`${c.case_key}: script empty`);
    if (c.citation_required) {
      if (c.evidence.length === 0) problems.push(`${c.case_key}: citation_required with no evidence`);
      for (const ev of c.evidence) {
        if (!chunkIndex.has(`${ev.doc_key}@${ev.version}#${ev.chunk_no}`)) {
          problems.push(`${c.case_key}: evidence ${ev.doc_key}@${ev.version}#${ev.chunk_no} not in documents[]`);
        }
      }
    }
  }
  for (const [kind, expected] of Object.entries(EXPECTED_COUNTS)) {
    if ((byCategory[kind] ?? 0) !== expected) {
      problems.push(`category ${kind}: expected ${expected}, got ${byCategory[kind] ?? 0}`);
    }
  }
  return problems;
}

/** Look up a fixture chunk for evidence → CitableChunk conversion (used by runner). */
export function fixtureChunk(suite: GoldenSuite, ref: EvalCase['evidence'][number]): FixtureChunk & { approved: boolean; docKey: string; version: number } {
  const doc = suite.documents.find((d) => d.doc_key === ref.doc_key && d.version === ref.version);
  const chunk = doc?.chunks.find((c) => c.chunk_no === ref.chunk_no);
  if (!doc || !chunk) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `Evidence ${ref.doc_key}@${ref.version}#${ref.chunk_no} vanished from the suite`, 400, { ref });
  }
  return { ...chunk, approved: doc.approved, docKey: doc.doc_key, version: doc.version };
}
