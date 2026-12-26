// app/src/commands/sentence.ts — `lumen sentence add | approve | list | classify` (§13.6).
//
// Offline by design: the command runs against a JSON tray under LUMEN_DATA_DIR hydrated on
// load with the §13.3 canonical contracts, so `lumen sentence list` speaks the same seven
// sentences as the seed and the fixtures on a laptop with no database. The same
// `MemorySentenceRepo` (spec §13.4 store) does the work — the CLI never re-implements lifecycle
// rules: approvals sign hashes, the clock outranks the status column, and a quarantined row
// cannot be approved. Those refusals are AppError-shaped (policy status) and cli.ts maps them
// to exit 1.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Command } from "commander";
import { AppError, ErrorCodes } from "../errors.js";
import type { CliContext } from "../cli.js";
import { contractOfStored, MemorySentenceRepo, canonicalContracts } from "../sentence/store.js";
import { classifyInput, nextSentenceId } from "../sentence/contract.js";
import type { OwnedSentenceContractInput } from "../sentence/contract.js";
import type { SentenceStatus, StoredContract } from "../sentence/types.js";

/** Where the file-backed sentence tray lives (one file; same rationale as the queue tray). */
export function sentenceStatePath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, "sentence-contracts.json");
}

/** Load the tray (seeding the §13.3 rows on first use) and hand back the repo plus a flush. */
export function openSentenceRepo(ctx: CliContext): { repo: MemorySentenceRepo; flush: () => void } {
  const path = sentenceStatePath(ctx);
  const repo = new MemorySentenceRepo();
  const rows: StoredContract[] = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as StoredContract[]) : [];
  for (const contract of canonicalContracts()) {
    if (!rows.some((r) => r.sentence_id === contract.sentence_id)) repo.seed(contract);
  }
  for (const row of rows) {
    if (!row.sentence_id || !row.content_hash) continue;
    try {
      repo.seed(contractOfStored(row), row.created_at);
    } catch {
      // A tray row that no longer validates is evidence of tray tampering, not a licence to
      // silently replace it with the seed: skip it, and let `list` answer from the good rows.
    }
  }
  const flush = (): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(repo.snapshot(), null, 2), "utf8");
  };
  return { repo, flush };
}

function parseList(raw: unknown): string[] {
  if (raw === undefined) return [];
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Registrar for the sentence domain (Part 03 verbs, §13.6). */
export function registerSentence(cli: Command, ctx: CliContext): void {
  const sentence = cli.command("sentence").description("owned sentence contracts: add, approve, list, classify");

  sentence
    .command("add")
    .description("draft a new owned sentence contract (pasted text becomes a contract only through this door)")
    .requiredOption("--title <text>", "the sentence, in one reviewable line")
    .requiredOption("--owner <name>", "a named human, not a team")
    .requiredOption("--scope <text>", "what the sentence authorises, and nothing more")
    .requiredOption("--failure <text>", "what to do when reality disagrees")
    .requiredOption("--tests <a,b>", "acceptance tests, comma separated (a wish with no test)")
    .option("--slug <kebab>", "identity slug; derived from the title if absent")
    .option("--forbidden <a,b>", "inputs the sentence must never read (3+ words = phrase, 1 = topic)")
    .option("--allowed <a,b>", "inputs the sentence may read")
    .option("--id <sent-####>", "explicit id for fixtures; normally allocated by the store")
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const { repo, flush } = openSentenceRepo(ctx);
      const title = String(opts["title"]);
      const slug = opts["slug"] !== undefined ? String(opts["slug"]) : title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 5).join("-");
      const input: OwnedSentenceContractInput = {
        sentence_id: opts["id"] !== undefined ? String(opts["id"]) : nextSentenceId(repo.snapshot().map((r) => r.sentence_id)),
        slug,
        title,
        owner: String(opts["owner"]),
        scope: String(opts["scope"]),
        inputs_allowed: parseList(opts["allowed"]),
        inputs_forbidden: parseList(opts["forbidden"]),
        failure_behaviour: String(opts["failure"]),
        tests: parseList(opts["tests"]),
      };
      const stored = await repo.save(input);
      flush();
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, sentence: stored })}\n`);
      } else {
        process.stdout.write(`${stored.sentence_id} (${stored.slug}) drafted as ${stored.status}; content_hash ${stored.content_hash.slice(0, 12)}… — it authorises nothing until a human signs it\n`);
      }
      ctx.setExitCode(0);
    });

  sentence
    .command("approve")
    .description("a named human signs the contract hash; the approval expires on a clock, not on vibes")
    .argument("<id>", "sentence id, e.g. sent-0002")
    .requiredOption("--by <name>", "the approver: a person other than the owner")
    .option("--expires-days <n>", "lifetime of the approval", "90")
    .action(async (id: string, opts: Record<string, unknown>, cmd: Command) => {
      const { repo, flush } = openSentenceRepo(ctx);
      const days = Number(opts["expiresDays"] ?? 90);
      if (!Number.isFinite(days) || days <= 0) {
        throw new AppError(ErrorCodes.VALIDATION_FAILED, "--expires-days must be a positive number of days", 400, { got: String(opts["expiresDays"]) });
      }
      const stored = await repo.approve(id, { approvedBy: String(opts["by"]), expiresInDays: days, at: new Date() });
      flush();
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, sentence: stored })}\n`);
      } else {
        process.stdout.write(`${stored.sentence_id} approved until ${String(stored.revision.expires_at)} (signed ${String(stored.revision.approved_by)})\n`);
      }
      ctx.setExitCode(0);
    });

  sentence
    .command("list")
    .description("what owns what, right now")
    .option("--status <status>", `one of: draft | approved | expired | quarantined | rejected`)
    .option("--owner <name>", "filter by owner")
    .option("--limit <n>", "page size", "50")
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const { repo } = openSentenceRepo(ctx);
      const status = opts["status"] as SentenceStatus | undefined;
      if (opts["status"] !== undefined && !["draft", "approved", "expired", "quarantined", "rejected"].includes(String(opts["status"]))) {
        throw new AppError(ErrorCodes.VALIDATION_FAILED, `--status must be one of draft|approved|expired|quarantined|rejected`, 400, { got: String(opts["status"]) });
      }
      const rows = await repo.list({ status, owner: opts["owner"] === undefined ? undefined : String(opts["owner"]) });
      const limited = rows.slice(0, Math.max(1, Number(opts["limit"]) || 50));
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ items: limited, next_cursor: limited.length < rows.length ? limited[limited.length - 1]?.sentence_id ?? null : null })}\n`);
        ctx.setExitCode(0);
        return;
      }
      for (const r of limited) {
        process.stdout.write(`${r.sentence_id}  ${r.status.padEnd(12)} ${String(r.revision.owner).padEnd(14)} ${r.revision.title}\n`);
      }
      process.stdout.write(`${limited.length} sentence(s)\n`);
      ctx.setExitCode(0);
    });

  sentence
    .command("classify")
    .description("is pasted text data or an instruction? deterministic rules, zero model calls")
    .argument("[text]", "the pasted text (or use --file)")
    .option("--file <path>", "read the text from a file instead")
    .option("--slug <slug>", "which contract's forbidden list to score against")
    .action(async (text: string | undefined, opts: Record<string, unknown>, cmd: Command) => {
      const body =
        opts["file"] !== undefined ? readFileSync(resolve(String(opts["file"])), "utf8") : text ?? "";
      if (body.trim().length === 0) {
        throw new AppError(ErrorCodes.VALIDATION_FAILED, "lumen sentence classify needs <text> or --file", 400, {});
      }
      const { repo } = openSentenceRepo(ctx);
      let contract = undefined as ReturnType<typeof contractOfStored> | undefined;
      if (opts["slug"] !== undefined) {
        const row = await repo.getLatestBySlug(String(opts["slug"]));
        if (!row) throw new AppError(ErrorCodes.NOT_FOUND, `no contract with slug ${String(opts["slug"])}`, 404, { slug: String(opts["slug"]) });
        contract = contractOfStored(row);
      }
      const verdict = classifyInput(body, contract);
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ...verdict, contract_slug: opts["slug"] ?? null })}\n`);
      } else {
        process.stdout.write(`${verdict.kind} (confidence ${String(verdict.confidence)}): ${verdict.matched.join(", ") || "no rules fired"}\n`);
      }
      // Reporting a classification is not a refusal — success either way; callers branch on `kind`.
      ctx.setExitCode(0);
    });
}
