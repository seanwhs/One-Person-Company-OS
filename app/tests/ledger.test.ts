import { describe, expect, it } from 'vitest';
import { canonicalJson, entryHash, genesis, hashedPayload, sealEntry, type LedgerEntryCore } from '../src/ledger/chain.js';
import { appendLedgerEntry, createInMemoryLedger, ledgerIdForSeq } from '../src/ledger/append.js';
import { verifyLedgerEntries, verifyLedger } from '../src/ledger/verify.js';
import { buildAuditBundle, verifyAuditBundle, serializeAuditBundle } from '../src/ledger/export.js';
import { sha256Hex } from '../src/ledger/chain.js';
import { AppError } from '../src/errors.js';

/**
 * The book that refuses to be edited backwards (ECOSYSTEM-SPEC §5 hash rule, §13.1
 * genesis, Book 1 ch. 9 “hash on arrival; the ledger is the audit”).
 *
 * Rules under test, in plain words first:
 *   - the chain starts from sixty-four zeros — nothing before it to argue with;
 *   - each entry is sealed `entry_hash = sha256(prev_hash + canonicalJson(payload))`;
 *   - canonicalJson sorts keys and drops whitespace, so "same meaning" hashes the same
 *     and "one differing character" never does;
 *   - mutating ANY payload must make `verifyLedger` name the exact seq of the first
 *     broken page — the machine-readable incident, not a shrug;
 *   - append order is PROVABLE: seq strictly increases and every prev_hash is the
 *     previous entry's entry_hash, so "was this rewritten in the middle?" has an answer.
 */

function core(seq: number, over: Partial<LedgerEntryCore> = {}): LedgerEntryCore {
  return {
    id: ledgerIdForSeq(seq),
    seq,
    at: `2026-01-09T0${(seq % 6) + 3}:0${seq % 6}:00.000Z`,
    actor: 'rol-6',
    action: 'note.append',
    subjectType: 'note',
    subjectId: `n-${seq}`,
    payload: { seq, note: `page ${seq}` },
    ...over,
  };
}

describe('canonicalJson + entryHash: the one encoder', () => {
  it('sorts keys, removes whitespace, and is stable where JSON.stringify is not', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 1, b: undefined }).concat('!'));
    expect(canonicalJson(new Date('2026-01-09T00:00:00.000Z'))).toBe('"2026-01-09T00:00:00.000Z"');
    expect(() => canonicalJson(Number.NaN)).toThrow(TypeError);
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => canonicalJson(cyclic)).toThrow(TypeError);
  });

  it('one comma inside the payload moves the entry hash completely', () => {
    const h1 = entryHash(genesis, { note: 'refund cap SGD 500' });
    const h2 = entryHash(genesis, { note: 'refund cap SGD 5000' });
    expect(h1).not.toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('genesis is 64 zeros', () => {
    expect(genesis).toBe('0'.repeat(64));
  });
});

describe('append: order that can be proven later', () => {
  it('seals seq 1 to genesis and every later seq to the previous entry hash', async () => {
    const ledger = createInMemoryLedger();
    const e1 = await appendLedgerEntry(ledger, core(1));
    expect(e1.seq).toBe(1);
    expect(e1.id).toBe('led-0001');
    expect(e1.prevHash).toBe(genesis);
    // the sealed hash, re-derived independently — every head column counts, not just the body:
    expect(e1.entryHash).toBe(entryHash(genesis, hashedPayload(core(1))));
    const e2 = await appendLedgerEntry(ledger, core(2));
    const e3 = await appendLedgerEntry(ledger, core(3));
    expect([e2.prevHash, e3.prevHash]).toEqual([e1.entryHash, e2.entryHash]);
    const report = verifyLedgerEntries(ledger.entries);
    expect(report.ok).toBe(true);
    expect(report.firstBrokenSeq).toBeNull();
    // append order is provable by reading the book itself:
    expect(ledger.entries.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(ledger.entries.every((e, i) => i === 0 || e.prevHash === ledger.entries[i - 1]!.entryHash)).toBe(true);
  });

  it('refuses to append onto an already-tampered tail (no signing over a broken page)', async () => {
    const ledger = createInMemoryLedger();
    await appendLedgerEntry(ledger, core(1));
    await appendLedgerEntry(ledger, core(2));
    ledger.entries[1]!.payload = { tampered: true };
    let caught: unknown;
    try {
      await appendLedgerEntry(ledger, core(3));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('LEDGER_CHAIN_BROKEN');
    expect((caught as AppError).details.first_broken_seq).toBe(2);
  });

  it('the store port has no update and no delete — the API cannot do the forbidden thing', () => {
    const ledger = createInMemoryLedger();
    expect(Object.keys(ledger).sort()).toEqual(['appendEntry', 'entries', 'listEntries']);
    expect(ledger).not.toHaveProperty('update');
    expect(ledger).not.toHaveProperty('delete');
  });
});

describe('verify: naming the exact page', () => {
  it('mutating ONE payload ⇒ verify fails, naming the exact seq', async () => {
    const ledger = createInMemoryLedger();
    for (const s of [1, 2, 3, 4]) await appendLedgerEntry(ledger, core(s));
    expect((await verifyLedger(ledger)).ok).toBe(true);

    (ledger.entries[2] as { payload: unknown }).payload = { seq: 3, note: 'page 3 REWRITTEN' };
    const report = await verifyLedger(ledger);
    expect(report.ok).toBe(false);
    expect(report.firstBrokenSeq).toBe(3);
    expect(report.breaks[0]?.kind).toBe('entry_hash');
    expect(report.breaks[0]?.seq).toBe(3);
  });

  it('deleting a middle page is caught as a sequence gap AND a re-link', async () => {
    const ledger = createInMemoryLedger();
    for (const s of [1, 2, 3]) await appendLedgerEntry(ledger, core(s));
    ledger.entries.splice(1, 1); // page 2 torn out at 3 a.m.
    const report = await verifyLedger(ledger);
    expect(report.ok).toBe(false);
    expect(report.firstBrokenSeq).toBe(3);
    const kinds = report.breaks.map((b) => b.kind);
    expect(kinds).toContain('sequence_gap');
    expect(kinds).toContain('chain_link');
  });

  it('an empty ledger is trivially clean, anchored at 64 zeros', async () => {
    const report = verifyLedgerEntries([]);
    expect(report.ok).toBe(true);
    expect(report.entriesChecked).toBe(0);
    expect(report.genesis).toBe(genesis);
  });

  it('reordering two entries breaks the chain at the swap', async () => {
    const ledger = createInMemoryLedger();
    for (const s of [1, 2, 3]) await appendLedgerEntry(ledger, core(s));
    const one = ledger.entries[0]!;
    ledger.entries.splice(0, 1);
    ledger.entries.push({ ...one, seq: 4 }); // "rewrite history": move page 1 to the end
    const report = await verifyLedger(ledger);
    expect(report.ok).toBe(false);
    expect(report.firstBrokenSeq).not.toBeNull();
  });
});

describe('audit bundle: Vera offline-verifies what she was given', () => {
  it('builds, fingerprints, and survives a round trip; a poked entry fails both checks by name', async () => {
    const ledger = createInMemoryLedger();
    for (const s of [1, 2, 3]) await appendLedgerEntry(ledger, core(s));
    const bundle = await buildAuditBundle(ledger, { generatedAt: '2026-01-09T04:00:00.000Z' });
    expect(bundle.range).toEqual({ fromSeq: 1, toSeq: 3, entries: 3 });
    expect(bundle.chain.ok).toBe(true);
    expect(bundle.entriesSha256).toBe(sha256Hex(canonicalJson(bundle.entries)));
    expect(verifyAuditBundle(bundle)).toEqual({ ok: true, fingerprintMatches: true, chainOk: true, firstBrokenSeq: null });

    const text = serializeAuditBundle(bundle);
    expect(text).toContain('lumen-audit-bundle/v1');

    // hand the bundle to Vera — then someone edits ONE entry before she checks:
    (bundle.entries[1] as { payload: unknown }).payload = { tampered: 'mid-chain' };
    const verdict = verifyAuditBundle(bundle);
    expect(verdict.ok).toBe(false);
    expect(verdict.fingerprintMatches, 'the whole-set fingerprint notices instantly').toBe(false);
    expect(verdict.chainOk, 'and the hash walk names the exact seq too').toBe(false);
    expect(verdict.firstBrokenSeq).toBe(2);
  });

  it('sealEntry is pure — signing is not storing', () => {
    const sealed = sealEntry(core(9), genesis);
    expect(sealed.entryHash.length).toBe(64);
    // and the head being part of what gets hashed is the point: change the TIMESTAMP only…
    const moved = sealEntry({ ...core(9), at: '2030-01-01T00:00:00.000Z' }, genesis);
    expect(moved.entryHash).not.toBe(sealed.entryHash);
    // …or the SEQ/actor: a naive ledger that hashes only the body would miss both.
    const reSeq = sealEntry({ ...core(9), actor: 'rol-2' }, genesis);
    expect(reSeq.entryHash).not.toBe(sealed.entryHash);
  });
});
