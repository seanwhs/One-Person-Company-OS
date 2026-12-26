// app/src/providers/index.ts
// The provider factory: one place that turns configuration into a `ProviderClient`.
//
// `agents/`, `memory/` and `evals/` must not each grow their own HTTP code. They call
// `createProvider(env)` (or pass their own client in tests) and get one of three things:
//
//   * `fake`   — scripted, deterministic. The engine every test in this repo uses, and the default
//                when no `LUMEN_PROVIDER_BASE_URL` is set, so a fresh clone runs the whole suite and
//                the whole tutorial with no account and no network.
//   * `local`  — Ollama on the loopback interface, with its own explicit SSRF grant (see local.ts).
//   * `remote` — any OpenAI-compatible `/chat/completions` host, guarded by the SSRF policy that
//                matches the configured base URL and nothing else.
//
// Every client returned here is wrapped by `withUsageAccounting`, so cost accrues whether the caller
// remembered to bill it or not. Forgetting to record usage is the quiet half of a spend blowout.

import { createProviderClient, ProviderError, type CompleteRequest, type CompletionResult, type EmbedRequest, type EmbeddingResult, type ProviderClient } from "./client.js";
import { FakeProvider } from "./fake.js";
import { createLocalProvider, OLLAMA_BASE_URL, LOCAL_MODEL, LOCAL_EMBED_MODEL, probeOllama, describeLocalProvider } from "./local.js";
import { policyForProvider, createGuardedFetch } from "../security/ssrf.js";

/** Which engine a base URL means. Exported so the CLI and the console can print it. */
export type ProviderKind = "fake" | "local" | "remote";

export interface ProviderEnv {
  /** NodeJS.ProcessEnv is assignable; every named key below is what Lumen actually reads. */
  [key: string]: string | undefined;
  /** `LUMEN_PROVIDER_BASE_URL`. Empty or unset means the deterministic fake. */
  LUMEN_PROVIDER_BASE_URL?: string;
  /** `LUMEN_PROVIDER_API_KEY`. Never logged: only the name appears (see security/secrets.ts). */
  LUMEN_PROVIDER_API_KEY?: string;
  /** `LUMEN_MODEL`. */
  LUMEN_MODEL?: string;
  LUMEN_LOCAL_MODEL?: string;
  LUMEN_LOCAL_EMBED_MODEL?: string;
  /** Milliseconds per attempt. Default 30 000 remote, 120 000 local. */
  LUMEN_PROVIDER_TIMEOUT_MS?: string;
  /** Extra retry budget after the first attempt. Default 3. */
  LUMEN_PROVIDER_MAX_RETRIES?: string;
  /** Comma-separated hosts added to the allow-list (proxy, gateway, second Ollama box). */
  LUMEN_ALLOWED_HOSTS?: string;
}

export interface ProviderFactoryOptions {
  fetchImpl?: typeof fetch;
  /** Override the SSRF allow-list entirely. Use in tests; production should pass hosts instead. */
  ssrfPolicy?: import("../security/ssrf.js").SsrfPolicyOptions;
  /** Sink for every completed call, so cost and telemetry accrue at the adapter, not the caller. */
  onUsage?: (usage: UsageObservation) => void | Promise<void>;
  timeoutMs?: number;
  maxRetries?: number;
  /** Script for the fake engine; ignored by the real ones. */
  script?: ConstructorParameters<typeof FakeProvider>[0];
}

/** One billed completion, in the shape `cost/meter.ts` records. */
export interface UsageObservation {
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  attempts: number;
  kind: "chat" | "embed";
  at: string;
}

/** Decide the engine from the base URL, with no side effects. */
export function providerKindOf(baseUrl: string | undefined): ProviderKind {
  const raw = (baseUrl ?? "").trim();
  if (raw === "" || /^fake:/i.test(raw) || raw.toLowerCase() === "fake") return "fake";
  const host = hostOf(raw);
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost")) return "local";
  return "remote";
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** The model name to send when the caller does not pick one. */
export function defaultModelFor(kind: ProviderKind, env: ProviderEnv = {}): string {
  if (kind === "local") return env.LUMEN_LOCAL_MODEL ?? env.LUMEN_MODEL ?? LOCAL_MODEL;
  if (kind === "fake") return env.LUMEN_MODEL ?? "lumen-fake";
  return env.LUMEN_MODEL ?? "lumen-fast";
}

/**
 * Build the client described by the environment. This is the only provider entry point the rest of
 * the app needs; `commands/serve.ts` calls it once and hands the result to the agent bench.
 */
export function createProvider(env: ProviderEnv = process.env, options: ProviderFactoryOptions = {}): ProviderClient {
  const baseUrl = (env.LUMEN_PROVIDER_BASE_URL ?? "").trim();
  const kind = providerKindOf(baseUrl);
  const model = defaultModelFor(kind, env);
  const timeoutMs = options.timeoutMs ?? num(env.LUMEN_PROVIDER_TIMEOUT_MS, kind === "local" ? 120_000 : 30_000);
  const maxRetries = options.maxRetries ?? num(env.LUMEN_PROVIDER_MAX_RETRIES, 3);

  let client: ProviderClient;
  if (kind === "fake") {
    client = new FakeProvider({ ...options.script, defaultModel: options.script?.defaultModel ?? model });
  } else if (kind === "local") {
    client = createLocalProvider({
      baseUrl: baseUrl || OLLAMA_BASE_URL,
      model,
      embedModel: env.LUMEN_LOCAL_EMBED_MODEL ?? LOCAL_EMBED_MODEL,
      timeoutMs,
      fetchImpl: options.fetchImpl,
      ssrf: options.ssrfPolicy,
    });
  } else {
    const policy = policyForProvider(baseUrl, {
      ...(options.ssrfPolicy ?? {}),
      allowedHosts: [...(options.ssrfPolicy?.allowedHosts ?? []), ...hosts(env.LUMEN_ALLOWED_HOSTS)],
    });
    const guarded = createGuardedFetch({ policy, fetchImpl: options.fetchImpl, timeoutMs, id: "provider" });
    client = createProviderClient({
      id: hostOf(baseUrl) || "provider",
      baseUrl,
      apiKey: env.LUMEN_PROVIDER_API_KEY ?? "",
      defaultModel: model,
      timeoutMs,
      maxRetries,
      fetchImpl: guarded as typeof fetch,
    });
  }
  return options.onUsage ? withUsageAccounting(client, options.onUsage) : client;
}

function num(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function hosts(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((h) => h.trim()).filter(Boolean);
}

/**
 * Wrap any client so every call is metered. The wrapper is transparent: same interface, same
 * results, plus a usage record the cost module can price. A sink that throws is swallowed into a
 * returned-but-flagged observation, because losing a completion over a bookkeeping bug is worse.
 */
export function withUsageAccounting(inner: ProviderClient, onUsage: (usage: UsageObservation) => void | Promise<void>): ProviderClient {
  return {
    id: inner.id,
    defaultModel: inner.defaultModel,
    baseUrl: inner.baseUrl,
    async complete(req: CompleteRequest): Promise<CompletionResult> {
      const res = await inner.complete(req);
      await report(onUsage, {
        provider: res.provider,
        model: res.model,
        tokensIn: res.usage.promptTokens,
        tokensOut: res.usage.completionTokens,
        latencyMs: res.latencyMs,
        attempts: res.attempts,
        kind: "chat",
        at: new Date().toISOString(),
      });
      return res;
    },
    async embed(req: EmbedRequest): Promise<EmbeddingResult> {
      if (!inner.embed) {
        throw new ProviderError("PROVIDER_REQUEST_INVALID", `provider ${inner.id} offers no embeddings`, { status: 400 });
      }
      const res = await inner.embed(req);
      await report(onUsage, {
        provider: res.model,
        model: res.model,
        tokensIn: res.usage.promptTokens,
        tokensOut: res.usage.completionTokens,
        latencyMs: res.latencyMs,
        attempts: 1,
        kind: "embed",
        at: new Date().toISOString(),
      });
      return res;
    },
  };
}

async function report(sink: (usage: UsageObservation) => void | Promise<void>, usage: UsageObservation): Promise<void> {
  try {
    await sink(usage);
  } catch {
    // Bookkeeping must never eat an answer. `lumen cost report` shows the gap and the ledger entry stands.
  }
}

export { FakeProvider } from "./fake.js";
export { createLocalProvider, describeLocalProvider, probeOllama, OLLAMA_BASE_URL, LOCAL_MODEL, LOCAL_EMBED_MODEL, LOCAL_ELECTRICITY_USD_PER_MTOK } from "./local.js";
export { createProviderClient, ProviderError, isProviderError, redactUrl, type ProviderClient, type CompletionResult, type CompleteRequest, type ProviderUsage, type EmbedRequest, type EmbeddingResult, type ProviderErrorCode } from "./client.js";
