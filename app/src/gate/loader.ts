// app/src/gate/loader.ts
// Reading a gate spec off disk: `<repo>/gates/<key>.yaml` → a Zod-validated GateSpec.
//
// Two decisions live here and are documented in Part 04, because both will be argued about:
//
// 1. THE CANONICAL GATE DIRECTORY. Gate specs are repository source under review, not
//    application config that changes per deployment. They therefore live in ONE place:
//    `<repo-root>/gates/` — a sibling of `app/`, so the books, the sim, the CI job and the
//    website all read the same three files. `LUMEN_GATES_DIR` overrides the location for a
//    container that mounts the specs elsewhere; nothing else may.
//
// 2. WHY THIS FILE PARSES YAML ITSELF. The pinned stack in spec §4.1 has no YAML dependency,
//    and a one-person company should not add a parser to its dependency graph just to read
//    three small files (every dependency is a future supply-chain incident — attacker model
//    A2 in §13.1). `parseMiniYaml` implements the strict subset the specs in `gates/` use:
//    nested maps, sequences, scalars, quoted strings, comments, and `>`/`|` block scalars.
//    Anything outside the subset is a loud error, never a silent mis-parse.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { gateSpecSchema, type GateSpec } from "./checks.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** `<repo-root>/gates`, derived from this file's location (works in `src/` and in `dist/`). */
export const canonicalGatesDir: string = resolve(HERE, "..", "..", "..", "gates");

/** `LUMEN_GATES_DIR` wins when set; otherwise the canonical directory. */
export function gatesDir(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env["LUMEN_GATES_DIR"];
  return raw && raw.trim().length > 0 ? resolve(raw) : canonicalGatesDir;
}

/** Error thrown for anything wrong with a gate file. Renders as the §4.1 triple. */
export class MiniYamlError extends Error {
  readonly code: "GATE_SPEC_INVALID" | "GATE_NOT_FOUND" | "GATE_SPEC_MISSING_KEY";
  readonly status = 400;
  readonly details: Record<string, unknown>;
  readonly line?: number;

  constructor(code: MiniYamlError["code"], message: string, details: Record<string, unknown> = {}, line?: number) {
    super(message);
    this.name = "MiniYamlError";
    this.code = code;
    this.details = details;
    this.line = line;
  }
}

// ---------------------------- the YAML subset ----------------------------

interface Line {
  indent: number;
  text: string;
  no: number;
}

/** Collect significant lines: comments dropped, blank lines dropped, indents measured. */
function scan(src: string): Line[] {
  const out: Line[] = [];
  const raw = src.replace(/\r\n?/g, "\n").split("\n");
  raw.forEach((line, i) => {
    const indent = line.length - line.trimStart().length;
    const body = line.trim();
    if (body.length === 0 || body.startsWith("#")) return;
    if (indent % 2 !== 0) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(i + 1)}: indentation must be a multiple of 2 spaces`, { line: i + 1 }, i + 1);
    }
    out.push({ indent, text: stripComment(body), no: i + 1 });
  });
  return out;
}

/** Drop a trailing ` # comment`, but never one inside quotes. */
function stripComment(body: string): string {
  let quote: string | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(body[i - 1] as string))) return body.slice(0, i).trimEnd();
  }
  return body;
}

const BLOCK_HEADER = /^([>|])([-+]?)\d*$/;

function scalar(token: string, lineNo: number): string | number | boolean | null {
  const t = token.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  if (t.startsWith("[") && t.endsWith("]")) {
    const inner = t.slice(1, -1).trim();
    if (inner.length === 0) return [] as unknown as string;
    return splitFlow(inner, lineNo) as unknown as string;
  }
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10);
  if (/^-?\d*\.\d+$/.test(t)) return Number.parseFloat(t);
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  return t;
}

function splitFlow(inner: string, lineNo: number): unknown[] {
  return inner
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => {
      const v = scalar(p, lineNo);
      if (Array.isArray(v)) throw new MiniYamlError("GATE_SPEC_INVALID", `nested flow sequences are outside the subset`, { line: lineNo }, lineNo);
      return v;
    });
}

/** `key: value` split. Returns null when the line is not a mapping entry. */
function splitKey(text: string): { key: string; rest: string } | null {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ":" && (i + 1 >= text.length || /\s/.test(text[i + 1] as string))) {
      return { key: text.slice(0, i).trim().replace(/^["']|["']$/g, ""), rest: text.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseNode(lines: Line[], start: number, indent: number): { value: unknown; next: number } {
  const first = lines[start];
  if (!first) return { value: null, next: start };
  if (first.text === "-" || first.text.startsWith("- ")) return parseSeq(lines, start, first.indent);
  return parseMap(lines, start, indent);
}

function parseSeq(lines: Line[], start: number, indent: number): { value: unknown[]; next: number } {
  const items: unknown[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: unexpected indent inside a sequence`, { line: line.no }, line.no);
    }
    if (!line.text.startsWith("-")) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: expected a sequence item beginning with "-"`, { line: line.no }, line.no);
    }
    const rest = line.text === "-" ? "" : line.text.slice(1).trim();
    const itemIndent = line.indent + 2;
    if (rest.length === 0) {
      // A block on the following, deeper-indented lines.
      const child = lines[i + 1];
      if (child && child.indent > line.indent) {
        const r = parseNode(lines, i + 1, child.indent);
        items.push(r.value);
        i = r.next;
        continue;
      }
      items.push(null);
      i += 1;
      continue;
    }
    const kv = splitKey(rest);
    if (kv) {
      // Inline first key of a map item, remaining keys on the deeper-indented lines below.
      const synthetic: Line[] = [{ indent: itemIndent, text: rest, no: line.no }];
      let j = i + 1;
      while (j < lines.length && lines[j]!.indent >= itemIndent) {
        synthetic.push(lines[j] as Line);
        j += 1;
      }
      const r = parseMap(synthetic, 0, itemIndent);
      items.push(r.value);
      i = j;
      continue;
    }
    items.push(scalar(rest, line.no));
    i += 1;
  }
  return { value: items, next: i };
}

function parseMap(lines: Line[], start: number, indent: number): { value: Record<string, unknown>; next: number } {
  const out: Record<string, unknown> = {};
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: unexpected indent (${String(line.indent)} after ${String(indent)})`, { line: line.no }, line.no);
    }
    if (line.text.startsWith("- ")) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: sequence item where a mapping key was expected`, { line: line.no }, line.no);
    }
    const kv = splitKey(line.text);
    if (!kv) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: not a "key: value" pair: ${line.text}`, { line: line.no }, line.no);
    }
    const { key, rest } = kv;
    if (key in out) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: duplicate key "${key}"`, { line: line.no }, line.no);
    }
    const block = BLOCK_HEADER.exec(rest);
    if (block) {
      const style = block[1] as string;
      const fold = block[2] === "-";
      const parts: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j]!.indent > indent) {
        parts.push(lines[j]!.text);
        j += 1;
      }
      out[key] = style === "|" ? parts.join(fold ? "\n" : "\n") : parts.join(" ");
      i = j;
      continue;
    }
    if (rest.length > 0) {
      out[key] = scalar(rest, line.no);
      i += 1;
      continue;
    }
    const child = lines[i + 1];
    if (child && child.indent > indent) {
      const r = parseNode(lines, i + 1, child.indent);
      out[key] = r.value;
      i = r.next;
      continue;
    }
    if (child && child.indent === indent && child.text.startsWith("-")) {
      // Sequences written at the same indentation as their key — valid YAML, supported here.
      const r = parseSeq(lines, i + 1, indent);
      out[key] = r.value;
      i = r.next;
      continue;
    }
    out[key] = null;
    i += 1;
  }
  return { value: out, next: i };
}

/** Parse the YAML subset used by `gates/*.yaml`. Throws {@link MiniYamlError} with a line number. */
export function parseMiniYaml(src: string): unknown {
  const lines = scan(src);
  if (lines.length === 0) return {};
  const root = lines[0]!.indent;
  const { value, next } = parseNode(lines, 0, root);
  if (next !== lines.length) {
    const offender = lines[next] as Line;
    throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(offender.no)}: content left over after the document root`, { line: offender.no }, offender.no);
  }
  return value;
}

// ---------------------------- loading specs ----------------------------

/** `ship` → `<repo>/gates/ship.yaml`; an explicit path is used as given. */
export function resolveGatePath(nameOrPath: string, dir: string = gatesDir()): string {
  if (nameOrPath.endsWith(".yaml") || nameOrPath.endsWith(".yml")) return resolve(nameOrPath);
  if (nameOrPath.includes("/") && existsSync(resolve(nameOrPath))) return resolve(nameOrPath);
  return join(dir, `${nameOrPath.replace(/\.ya?ml$/, "")}.yaml`);
}

/** Parse + validate text you already have. Used by tests and by `lumen gate run --from`. */
export function loadGateFromString(text: string, sourceRef: string): GateSpec {
  const parsed = parseMiniYaml(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new MiniYamlError("GATE_SPEC_INVALID", `${sourceRef}: a gate spec must be a mapping at the top level`, { source: sourceRef });
  }
  const result = gateSpecSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join(".") || "(root)", message: i.message }));
    const summary = issues.slice(0, 3).map((i) => `${i.path} — ${i.message}`).join("; ");
    throw new MiniYamlError("GATE_SPEC_INVALID", `${sourceRef}: gate spec does not validate: ${summary}`, { source: sourceRef, issues });
  }
  const name = basename(sourceRef).replace(/\.ya?ml$/, "");
  if (name.length > 0 && name !== "stdin" && name !== result.data.gate_key) {
    throw new MiniYamlError(
      "GATE_SPEC_MISSING_KEY",
      `${sourceRef} declares gate_key "${result.data.gate_key}" but the filename says "${name}"; one of them is lying`,
      { source: sourceRef, declared: result.data.gate_key, filename: name },
    );
  }
  return result.data;
}

/** Load `<repo>/gates/<key>.yaml`. Sync on purpose: a CLI must be able to fail before it connects anywhere. */
export function loadGate(nameOrPath: string, opts: { dir?: string; env?: NodeJS.ProcessEnv } = {}): GateSpec {
  const dir = opts.dir ?? gatesDir(opts.env ?? process.env);
  const path = resolveGatePath(nameOrPath, dir);
  if (!existsSync(path)) {
    const available = listGateKeys(dir);
    throw new MiniYamlError(
      "GATE_NOT_FOUND",
      `no gate spec at ${path}; ${available.length > 0 ? `available: ${available.join(", ")}` : "no specs found in this directory"}`,
      { path, dir, available },
    );
  }
  return loadGateFromString(readFileSync(path, "utf8"), path);
}

/** Which gates exist, as keys. Used by `lumen gate list` and by the error above. */
export function listGateKeys(dir: string = gatesDir()): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .map((f) => f.replace(/\.ya?ml$/, ""))
    .sort();
}
