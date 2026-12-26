// app/src/commands/version.ts
// `lumen version` — one line of truth for humans, a JSON object for scripts.
// It prints the same version/package/node the server prints at /api/v1/version,
// because "works on my machine" starts with knowing which machine you mean.

import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import type { CliContext } from "../cli.js";

const require = createRequire(import.meta.url);
// Reads app/package.json in dev (src/commands) and in build (dist/commands).
const here = dirname(fileURLToPath(import.meta.url));
const pkg = require(resolve(here, "..", "..", "package.json")) as {
  name: string;
  version: string;
};

export function registerVersion(cli: Command, ctx: CliContext): void {
  cli
    .command("version")
    .description("print the Lumen package version and the runtime identity")
    .action((_opts: unknown, cmd: Command) => {
      const info = {
        name: pkg.name,
        version: pkg.version,
        node: process.version,
        platform: `${process.platform}-${process.arch}`,
        dataDir: ctx.config.dataDir,
      };
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify(info)}\n`);
      } else {
        process.stdout.write(
          `${info.name} ${info.version} (node ${info.node}, ${info.platform})\n`,
        );
      }
      ctx.setExitCode(0);
    });
}
