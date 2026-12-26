// app/src/agents/rope.ts
// The graduated autonomy rope (spec §3, Book 1 ch. 7). A rope is how far a seat may reach
// *without a human watching every move*:
//
//   rope:file     one file, one test, reviewed every run            ← every new seat starts here
//   rope:feature  one feature, full suite, reviewed daily
//   rope:service  cross-service, reviewed weekly, sampled audits
//
// Two properties make this more than a badge:
//   * it is earned with EVIDENCE, not time: consecutive gate passes whose artifacts survived,
//     plus a human who actually read the sample; and
//   * it is revoked AUTOMATICALLY — a blocking gate failure drops one level, an open incident
//     drops it to the floor, and a Critic that agrees three reviews in a row loses its rope,
//     because agreement at that rate means it stopped looking.
//
// Rope is *reach*, not *trust*: it never authorises a red button. That is the tool layer's job,
// and these two systems only ever narrow each other.

import { ownerIsPersonShaped, ownerIsPlaceholder, sha256hex } from "../sentence/contract.js";
import type { GateRun } from "../gate/engine.js";
import type { RoleRecord } from "./types.js";

export type RopeLevel = "rope:file" | "rope:feature" | "rope:service";

export const ROPE_LEVELS: readonly RopeLevel[] = ["rope:file", "rope:feature", "rope:service"];

const RANK: Record<RopeLevel, number> = { "rope:file": 0, "rope:feature": 1, "rope:service": 2 };

/** What each rung is allowed to reach. `maxFiles` is the DIFF_SCOPE declaration a run may claim. */
export interface RopeRights {
  level: RopeLevel;
  label: string;
  maxFiles: number;
  needsHumanReview: "every-run" | "daily" | "sampled";
  /** The gates a run at this level must pass before the work item can close. */
  requiredGates: string[];
  /** Cross-service reach: only the top rung may touch another service's surface. */
  crossService: boolean;
}

export const ROPE_RIGHTS: Record<RopeLevel, RopeRights> = {
  "rope:file": {
    level: "rope:file",
    label: "one file, one test, a human reads every run",
    maxFiles: 2,
    needsHumanReview: "every-run",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:feature": {
    level: "rope:feature",
    label: "one feature, full suite, reviewed daily",
    maxFiles: 8,
    needsHumanReview: "daily",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:service": {
    level: "rope:service",
    label: "cross-service, reviewed weekly, sampled audits",
    maxFiles: 20,
    needsHumanReview: "sampled",
    requiredGates: ["ship"],
    crossService: true,
  },
};

/** Evidence thresholds. Numbers, not vibes — spec §13.2 fixes the levels, §13.1 the rhythm. */
export const ROPE_THRESHOLDS = {
  toFeature: { consecutiveGatePassesWithEvidence: 3, humanSampledReviews: 1, openIncidentsAllowed: 0 },
  toService: { consecutiveGatePassesWithEvidence: 8, humanSampledReviews: 2, openIncidentsAllowed: 0 },
  /** A Critic that agrees this many times in a row has stopped criticising. */
  criticAgreementLimit: 3,
} as const;

export type RopeAction = "none" | "downgrade" | "upgrade-proposed" | "revoked-to-floor" | "fired";

export interface RopeChange {
  at: string;
  from: RopeLevel;
  to: RopeLevel;
  action: RopeAction;
  reasons: string[];
  /** `apr-####` when a human signature is required before the level actually moves up. */
  approvalKey?: string;
  /** Evidence pointers: gate runs, incidents, reviews. */
  evidence: string[];
}

/** One seat's rope, kept in memory by `RopeBoard` and mirrored on `role.autonomy_rope`. */
export interface RopeRecord {
  roleId: string;
  level: RopeLevel;
  since: string;
  consecutiveGatePasses: number;
  sampledReviewsByHuman: number;
  openIncidents: string[];
  /** Critic only: consecutive review verdicts of "agree". */
  consecutiveAgreements: number;
  fired: boolean;
  history: RopeChange[];
  /** Pending `rope:change` approval requests, keyed by apr-####. */
  pending: { aprKey: string; to: RopeLevel; openedAt: string }[];
}

export interface RopeOptions {
  at?: Date;
  /** Seats start on the shortest rope. Overridable only for a re-hired seat with evidence. */
  level?: RopeLevel;
  consecutiveGatePasses?: number;
}

export function rankOf(level: RopeLevel): number {
  return RANK[level];
}

/** Does this rope reach the requested scope? Used by the orchestrator before it starts a run. */
export function ropeAllows(level: RopeLevel, need: { files: number; crossService?: boolean }): boolean {
  const rights = ROPE_RIGHTS[level];
  if (need.files > rights.maxFiles) return false;
  if (need.crossService === true && !rights.crossService) return false;
  return true;
}

export function createRopeRecord(roleId: string, opts: RopeOptions = {}): RopeRecord {
  const at = (opts.at ?? new Date()).toISOString();
  const level = opts.level ?? "rope:file";
  return {
    roleId,
    level,
    since: at,
    consecutiveGatePasses: opts.consecutiveGatePasses ?? 0,
    sampledReviewsByHuman: 0,
    openIncidents: [],
    consecutiveAgreements: 0,
    fired: false,
    history: [{ at, from: level, to: level, action: "none", reasons: ["seat opened on " + level], evidence: [`role://${roleId}`] }],
    pending: [],
  };
}

/** One rung down; the floor is the floor. */
export function downgradeOne(level: RopeLevel): RopeLevel {
  const i = Math.max(0, RANK[level] - 1);
  return ROPE_LEVELS[i] as RopeLevel;
}

/** Deterministic `apr-####` for a rope change request (spec §5 `approval_request`). */
function aprKey(roleId: string, to: RopeLevel, at: string): string {
  const n = parseInt(sha256hex(`${roleId}|${to}|${at}`).slice(0, 4), 16) % 9000 + 1000;
  return `apr-${String(n).padStart(4, "0")}`;
}

/**
 * Record a gate run against a seat's rope.
 *
 * Returns the *next* record (pure — the old one is untouched) plus what happened, so the
 * orchestrator can log it and `lumen agents rope` can print it.
 */
export function applyGateOutcome(
  record: RopeRecord,
  gate: GateRun,
  opts: { at?: Date; reviewedByHuman?: boolean; isCritic?: boolean } = {},
): { record: RopeRecord; action: RopeAction; reasons: string[] } {
  const at = (opts.at ?? new Date()).toISOString();
  const next: RopeRecord = { ...record, history: [...record.history], pending: [...record.pending] };
  const reasons: string[] = [];
  let action: RopeAction = "none";

  if (opts.reviewedByHuman) {
    next.sampledReviewsByHuman += 1;
    reasons.push("a named human read the sample");
  }

  if (gate.verdict === "fail" && gate.blocking) {
    next.consecutiveGatePasses = 0;
    next.sampledReviewsByHuman = 0;
    const to = downgradeOne(next.level);
    if (to !== next.level) {
      next.level = to;
      next.since = at;
      action = "downgrade";
      reasons.push(`blocking gate failure on ${gate.gate_key} (${gate.reasons[0] ?? "see evidence"})`);
    } else {
      action = "downgrade";
      reasons.push(`blocking gate failure on ${gate.gate_key}; already on the floor rope`);
    }
    // A failure also invalidates anything that was waiting on the previous record.
    next.pending = [];
    next.history.push({
      at,
      from: record.level,
      to: next.level,
      action,
      reasons,
      evidence: [`gtr://${gate.id}`, `gate://${gate.gate_key}#${gate.verdict}`],
    });
    return { record: next, action, reasons };
  }

  if (gate.verdict === "pass") {
    const withEvidence = gate.evidence.length > 0;
    next.consecutiveGatePasses = withEvidence ? next.consecutiveGatePasses + 1 : 0;
    if (!withEvidence) reasons.push("a pass with no evidence pointer earns nothing");
    reasons.push(`${String(next.consecutiveGatePasses)} consecutive evidenced gate pass(es)`);
  } else {
    // warn: neither earns nor revokes, but it is not a pass, so the streak does not grow.
    next.consecutiveGatePasses = 0;
    reasons.push(`gate ${gate.gate_key} warned: streak reset, rope kept`);
  }

  const proposal = proposalFor(next, reasons, at);
  if (proposal) {
    action = "upgrade-proposed";
    next.pending.push(proposal);
    next.history.push({
      at,
      from: record.level,
      to: record.level,
      action,
      reasons,
      approvalKey: proposal.aprKey,
      evidence: [`gtr://${gate.id}`, `threshold://${proposal.to}`],
    });
  } else {
    next.history.push({ at, from: record.level, to: next.level, action, reasons, evidence: [`gtr://${gate.id}`] });
  }
  return { record: next, action, reasons };
}

/** Is the evidence bar for the next rung met? If so, open a human approval request. */
function proposalFor(rec: RopeRecord, reasons: string[], at: string): { aprKey: string; to: RopeLevel; openedAt: string } | null {
  if (rec.pending.length > 0 || rec.fired) return null;
  const target: RopeLevel | null =
    rec.level === "rope:file" ? "rope:feature" : rec.level === "rope:feature" ? "rope:service" : null;
  if (!target || rec.openIncidents.length > 0) return null;
  const need = target === "rope:feature" ? ROPE_THRESHOLDS.toFeature : ROPE_THRESHOLDS.toService;
  const short = [
    rec.consecutiveGatePasses < need.consecutiveGatePassesWithEvidence
      ? `needs ${String(need.consecutiveGatePassesWithEvidence)} evidenced consecutive passes, has ${String(rec.consecutiveGatePasses)}`
      : null,
    rec.sampledReviewsByHuman < need.humanSampledReviews
      ? `needs ${String(need.humanSampledReviews)} human-sampled review(s), has ${String(rec.sampledReviewsByHuman)}`
      : null,
  ].filter((x): x is string => x !== null);
  if (short.length > 0) {
    reasons.push(...short.map((s) => `${target} not reached: ${s}`));
    return null;
  }
  const key = aprKey(rec.roleId, target, at);
  reasons.push(`${target} evidence met; awaiting the human signature (approval_request ${key})`);
  return { aprKey: key, to: target, openedAt: at };
}

/**
 * Rope changes are guarded exactly like red buttons: the signature that lengthens a rope must
 * come from a named human. `ErrorCodes.ROPE_DENIED` (§4.1) is raised here — the one code path
 * that moves a rope up — rather than left as an unused constant. Policy block: status 403.
 */
export class RopeDeniedError extends Error {
  readonly code = "ROPE_DENIED";
  readonly status = 403;
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "RopeDeniedError";
    this.details = details;
  }
}

/**
 * Decide a pending rope proposal. A human signature is what actually lengthens the rope:
 * evidence opens the request, a person closes it. Rejection clears the request and records why.
 */
export function decideRopeChange(
  record: RopeRecord,
  aprKey: string,
  decision: "approve" | "reject",
  decidedBy: string,
  opts: { at?: Date } = {},
): { record: RopeRecord; changed: boolean; level: RopeLevel; reasons: string[] } {
  const at = (opts.at ?? new Date()).toISOString();
  if (!ownerIsPersonShaped(decidedBy) || ownerIsPlaceholder(decidedBy)) {
    throw new RopeDeniedError(
      `rope changes need a named human signature, not "${decidedBy}": evidence opens a rope request, only a person closes it`,
      { apr_key: aprKey, role_id: record.roleId, decided_by: decidedBy, reason: "unsigned_rope_change" },
    );
  }
  const pending = record.pending.find((p) => p.aprKey === aprKey);
  if (!pending) {
    return { record, changed: false, level: record.level, reasons: [`no pending rope change ${aprKey} for ${record.roleId}`] };
  }
  if (decision === "reject") {
    return {
      record: { ...record, pending: record.pending.filter((p) => p.aprKey !== aprKey) },
      changed: false,
      level: record.level,
      reasons: [`${decidedBy} rejected ${aprKey}; rope stays ${record.level}`],
    };
  }
  const next: RopeRecord = {
    ...record,
    level: pending.to,
    since: at,
    pending: record.pending.filter((p) => p.aprKey !== aprKey),
    history: [
      ...record.history,
      {
        at,
        from: record.level,
        to: pending.to,
        action: "none",
        reasons: [`human signature from ${decidedBy} lengthened the rope`],
        approvalKey: aprKey,
        evidence: [`apr://${aprKey}`, `person://${decidedBy}`],
      },
    ],
  };
  return { record: next, changed: true, level: pending.to, reasons: [`rope ${record.level} → ${pending.to} (${decidedBy})`] };
}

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

/** Closing an incident restores the *right to earn* rope, not the rope itself. */
export function closeIncident(record: RopeRecord, incKey: string, at: Date = new Date()): { record: RopeRecord; reasons: string[] } {
  const stamp = at.toISOString();
  return {
    record: {
      ...record,
      openIncidents: record.openIncidents.filter((k) => k !== incKey),
      history: [
        ...record.history,
        {
          at: stamp,
          from: record.level,
          to: record.level,
          action: "none",
          reasons: [`incident ${incKey} closed; rope must be re-earned from ${record.level}`],
          evidence: [`inc://${incKey}#closed`],
        },
      ],
    },
    reasons: [`incident ${incKey} closed`],
  };
}

/**
 * The Critic's own fired condition: "agrees three reviews in a row" (spec §3's role table).
 * Agreement is cheap to produce and expensive to notice, so it is counted, not commented on.
 */
export function recordCriticVerdict(
  record: RopeRecord,
  verdict: "agree" | "object" | "blocked",
  opts: { at?: Date; reviewRef?: string } = {},
): { record: RopeRecord; fired: boolean; action: RopeAction; reasons: string[] } {
  const at = (opts.at ?? new Date()).toISOString();
  const next: RopeRecord = { ...record, history: [...record.history] };
  const reasons: string[] = [];
  let action: RopeAction = "none";

  if (verdict === "agree") {
    next.consecutiveAgreements = record.consecutiveAgreements + 1;
    reasons.push(`${String(next.consecutiveAgreements)} consecutive agreement(s)`);
    if (next.consecutiveAgreements >= ROPE_THRESHOLDS.criticAgreementLimit) {
      const from = next.level;
      // spec §3: the Critic's fired condition is "agrees three reviews in a row". Losing the
      // rope is what that looks like in this system; the floor is where a seat goes to die.
      next.level = "rope:file";
      next.since = at;
      next.consecutiveGatePasses = 0;
      next.sampledReviewsByHuman = 0;
      next.consecutiveAgreements = 0;
      next.pending = [];
      next.fired = true;
      action = "fired";
      reasons.push(
        `agreed ${String(ROPE_THRESHOLDS.criticAgreementLimit)} reviews in a row from ${from}: that is not critique, so the rope is taken away and the seat is marked fired`,
      );
    }
  } else {
    next.consecutiveAgreements = 0;
    reasons.push(`verdict "${verdict}" resets the agreement streak`);
  }

  next.history.push({
    at,
    from: record.level,
    to: next.level,
    action,
    reasons,
    evidence: [opts.reviewRef ? `review://${opts.reviewRef}#${verdict}` : `review://${next.roleId}#${verdict}`],
  });
  return { record: next, fired: next.fired, action, reasons };
}

/** One print-ready line per seat. */
export interface RopeSummaryRow {
  roleId: string;
  level: RopeLevel;
  label: string;
  streak: number;
  agreements: number;
  sampledReviews: number;
  openIncidents: number;
  pending: string[];
  fired: boolean;
  since: string;
  onLevelDays: number;
}

/** The board: rope state for every seat, plus the tool-layer callback when a rope shortens. */
export class RopeBoard {
  private records = new Map<string, RopeRecord>();

  constructor(init: readonly RoleRecord[] = [], opts: { at?: Date; level?: RopeLevel } = {}) {
    // A fresh board starts each seat on its seed rope (spec §13.2), not on an override nobody
    // decided — the seat's `autonomy_rope` is the opening answer to the rope question.
    for (const role of init) this.register(role.id, { ...opts, level: opts.level ?? role.autonomyRope });
  }

  register(roleId: string, opts: RopeOptions = {}): RopeRecord {
    const existing = this.records.get(roleId);
    if (existing) return existing;
    const rec = createRopeRecord(roleId, opts);
    this.records.set(roleId, rec);
    return rec;
  }

  get(roleId: string): RopeRecord {
    return this.register(roleId);
  }

  level(roleId: string): RopeLevel {
    return this.get(roleId).level;
  }

  set(roleId: string, record: RopeRecord): RopeRecord {
    this.records.set(roleId, record);
    return record;
  }

  all(): RopeRecord[] {
    return [...this.records.values()].sort((a, b) => a.roleId.localeCompare(b.roleId));
  }

  /** True when this seat may reach the requested change without a human standing behind it. */
  allows(roleId: string, need: { files: number; crossService?: boolean }): boolean {
    return ropeAllows(this.level(roleId), need);
  }

  /**
   * One line per seat, for `lumen agents rope` and the console's station cards.
   * `onLevelDays` is measured against the clock it is handed, so a report is reproducible.
   */
  summary(at: Date = new Date()): RopeSummaryRow[] {
    return this.all().map((r) => ({
      roleId: r.roleId,
      level: r.level,
      label: ROPE_RIGHTS[r.level].label,
      streak: r.consecutiveGatePasses,
      agreements: r.consecutiveAgreements,
      sampledReviews: r.sampledReviewsByHuman,
      openIncidents: r.openIncidents.length,
      pending: r.pending.map((p) => `${p.aprKey}→${p.to}`),
      fired: r.fired,
      since: r.since,
      onLevelDays: Math.floor((at.getTime() - Date.parse(r.since)) / 86_400_000),
    }));
  }
}
