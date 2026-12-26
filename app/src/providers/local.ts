// app/src/providers/local.ts
// Local model support: Ollama speaking the OpenAI-compatible surface.
//
// Why a separate file instead of "just point the base URL at localhost": three things change when
// the model runs on your own machine, and each one has bitten someone.
//
//   1. The endpoint is on the loopback interface, which the SSRF policy in `security/ssrf.ts`
//      forbids by default. The local provider therefore carries its own explicitly-granted
//      policy instead of the deployer loosening the global one.
//   2. There is no API key. Sending `Authorization: Bearer` to Ollama is harmless but sending an
//      empty bearer token to a *proxy* that logs headers is how you lose a key you never had. The
//      factory only sets the header when a key exists.
//   3. Cost is not zero. A `qwen3:8b` print says 0.00 USD per token, which is true of the API bill
//      and false of the electricity: spec §13.1 prices local inference at 0.00 in / 0.00 out with an
//      estimated 0.02 USD per 1M tokens of power. The cost meter keeps both numbers so
//      "free" never hides the fact that the box is warm.
//
// Paths, for the record: Ollama serves `/v1/chat/completions` and `/v1/embeddings` (OpenAI
// compatible) plus its native `/api/chat` and `/api/embeddings`. Lumen uses the compatible ones
// only, so one code path serves both a laptop and a hosted endpoint.

import { createProviderClient, type ProviderClient } from "./client.js";
import { createGuardedFetch, policyForProvider, type SsrfPolicy, type SsrfPolicyOptions } from "../security/ssrf.js";

/** Canonical local base URL, per spec §4.1. */
export const OLLAMA_BASE_URL = "http://localhost:11434/v1";

/** Models named in spec §13.1. `lumen-local` is the price-list label, `qwen3:8b` the pulled tag. */
export const LOCAL_MODEL = "qwen3:8b";
export const LOCAL_EMBED_MODEL = "nomic-embed-text";
export const LOCAL_PRICE_LABEL = "lumen-local";

/** Estimated electricity cost per 1M tokens, USD (spec §13.1). Not a provider bill. */
export const LOCAL_ELECTRICITY_USD_PER_MTOK = 0.02;

export interface LocalProviderOptions {
  /** Default `http://localhost:11434/v1`. */
  baseUrl?: string;
  /** Chat model tag. Default `qwen3:8b`. */
  model?: string;
  /** Embedding model tag. Default `nomic-embed-text`. */
  embedModel?: string;
  /** Local means "on my laptop": a longer deadline than a tool call, shorter than a hosted batch. */
  timeoutMs?: number;
  /** Ollama keeps a model loaded for this long; surfaced as `keep_alive` on the native API only. */
  keepAlive?: string;
  /** Cap concurrent local calls. One GPU-box lane is honest for a one-person company. */
  maxInFlight?: number;
  fetchImpl?: typeof fetch;
  /** Extra allow-list entries when you also run a second local endpoint. */
  ssrf?: SsrfPolicyOptions;
}

export interface LocalDiagnostics {
  baseUrl: string;
  chatUrl: string;
  embedUrl: string;
  host: string;
  port: number;
  scheme: string;
  apiKeyRequired: boolean;
  model: string;
  embedModel: string;
  policy: SsrfPolicy;
  notes: string[];
}

/** What the local provider would do, before you run it — the output of `lumen providers local`. */
export function describeLocalProvider(options: LocalProviderOptions = {}): LocalDiagnostics {
  const baseUrl = (options.baseUrl ?? OLLAMA_BASE_URL).replace(/\/+$/, "");
  const url = new URL(baseUrl);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  const notes: string[] = [];
  if (url.protocol !== "http:") notes.push(`local endpoint is ${url.protocol}; plaintext loopback is normal on http://localhost only`);
  if (port !== 11434) notes.push(`non-default port ${port}; confirm that is Ollama and not another service on the box`);
  notes.push("no Authorization header is sent unless LUMEN_PROVIDER_API_KEY is set");
  notes.push(`electricity estimate for ${LOCAL_PRICE_LABEL}: ${LOCAL_ELECTRICITY_USD_PER_MTOK} USD per 1M tokens (spec §13.1)`);
  notes.push("an embedding-free retrieval path (memory/search) does not require the embed model");
  return {
    baseUrl,
    chatUrl: `${baseUrl}/chat/completions`,
    embedUrl: `${baseUrl}/embeddings`,
    host: url.hostname,
    port,
    scheme: url.protocol.replace(":", ""),
    apiKeyRequired: false,
    model: options.model ?? LOCAL_MODEL,
    embedModel: options.embedModel ?? LOCAL_EMBED_MODEL,
    policy: policyForProvider(baseUrl, { allowedPorts: localPorts(port), ...options.ssrf }),
    notes,
  };
}

function localPorts(port: number): number[] {
  const set = new Set([port, 11434, 8080]);
  return [...set];
}

/**
 * Build the provider. It is the ordinary HTTP client with an explicit loopback grant, so nothing
 * downstream has to know it is local: same `complete()`, same `embed()`, same usage numbers, same
 * retry ladder, same redaction.
 */
export function createLocalProvider(options: LocalProviderOptions = {}): ProviderClient {
  const info = describeLocalProvider(options);
  const guarded = createGuardedFetch({
    policy: info.policy,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? 120_000,
    maxBytes: 8 * 1024 * 1024,
    id: "provider-local",
  });
  const client = createProviderClient({
    id: "ollama",
    baseUrl: info.baseUrl,
    defaultModel: info.model,
    timeoutMs: options.timeoutMs ?? 120_000,
    fetchImpl: guarded as typeof fetch,
    // An empty key would produce an empty bearer header; the client omits the header when unset.
    apiKey: "",
  });
  return client;
}

/**
 * Cheap reachability probe: Ollama answers `GET {origin}/api/tags` with the installed models.
 * Used by `lumen providers doctor` and by the console's provider badge. Never throws.
 */
export async function probeOllama(
  options: { baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ reachable: boolean; models: string[]; checkedAt: string; error: string | null }> {
  const base = options.baseUrl ?? OLLAMA_BASE_URL;
  const origin = new URL(base).origin;
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("probe timeout")), options.timeoutMs ?? 2_000);
  try {
    const res = await (options.fetchImpl ?? fetch)(`${origin}/api/tags`, { signal: controller.signal, redirect: "error" });
    if (!res.ok) return { reachable: false, models: [], checkedAt, error: `status ${res.status}` };
    const body = (await res.json()) as { models?: { name?: string }[] };
    return { reachable: true, models: (body.models ?? []).map((m) => m.name ?? "").filter(Boolean), checkedAt, error: null };
  } catch (err) {
    return { reachable: false, models: [], checkedAt, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}
