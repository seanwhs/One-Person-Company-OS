// app/src/commands/index.ts
// The single registration list for every `lumen` domain command. This file is
// a visible index on purpose: to see what the CLI can do, read the list; to add
// a domain, append two lines (an import and a registrar) — never restructure.
//
// Series order (one domain per tutorial part, ECOSYSTEM-SPEC §10):
//   Part 02  db, version            ← landed below
//   Part 03  sentence               registerSentence(cli, ctx);
//   Part 04  gate                   registerGate(cli, ctx);
//   Part 05  tools, agents          registerTool(cli, ctx); registerAgents(cli, ctx);
//   Part 06  queue                  registerQueue(cli, ctx);
//   Part 07  ledger, memory         registerLedger(cli, ctx); registerMemory(cli, ctx);
//   Part 08  eval, cost             registerEval(cli, ctx); registerCost(cli, ctx);
//   Part 09  security               registerSecurity(cli, ctx);
//   Part 10  serve                  registerServe(cli, ctx);   (starts the API from the CLI)
//   Part 11  check                  registerCheck(cli, ctx);   (the graduation pipeline)

import type { Command } from "commander";
import type { CliContext } from "../cli.js";
import { registerDb } from "./db.js";
import { registerVersion } from "./version.js";
import { registerQueue } from "./queue.js";
import { registerLedger, registerMemory } from "./memory.js";
import { registerEval } from "./eval.js";
import { registerCost } from "./cost.js";
import { registerSentence } from "./sentence.js";
import { registerGate } from "./gate.js";
import { registerTool } from "./tool.js";
import { registerAgents } from "./agents.js";
import { registerSecurity } from "./security.js";
import { registerServe } from "./serve.js";

/** One module's contribution to the CLI: attach subcommands, declare nothing else. */
export type CommandRegistrar = (cli: Command, ctx: CliContext) => void;

/**
 * The explicit list. Later parts append their registrar HERE and nowhere else;
 * cli.ts iterates this array, so no other file changes when a domain lands.
 */
export const commandModules: CommandRegistrar[] = [
  registerDb,
  registerVersion,
  registerSentence,
  registerGate,
  registerQueue,
  registerTool,
  registerAgents,
  registerLedger,
  registerMemory,
  registerEval,
  registerCost,
  registerSecurity,
  registerServe,
];

export function registerCommands(cli: Command, ctx: CliContext): void {
  for (const register of commandModules) {
    register(cli, ctx);
  }
}
