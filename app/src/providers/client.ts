// app/src/providers/client.ts
// The only place in Lumen that talks to a language model over the network.
// One adapter, one shape (OpenAI-compatible `/chat/completions`), hardened the way
// every outbound call in this kit is hardened: a deadline it cannot exceed, a bounded
// retry budget with jitter, a strict response schema, and no secret in any log line.

import { z } from "zod";

/** Who said a piece of text, in the OpenAI message sense. */
export type ProviderRole = "system" | "user" | "assistant" | "tool";

/** One message in a completion request. */
export interface ProviderMessage {
  role: ProviderRole;
  content: string;
}

/** `POST {base}/chat/completions` body, in our words. */
export interface CompleteRequest {
  model: string;
  messages: ProviderMessage[];
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
  /** Extra vendor fields, merged last so the caller can escape from this type. */
  extra?: Record<string, unknown>;
}

/** Token counts as reported by the provider (they may lie; the cost meter re-counts). */
export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** What `complete()` hands back to the agent bench. */
export interface CompletionResult {
  text: string;
  model: string;
  provider: string;
  usage: ProviderUsage;
  latencyMs: number;
  attempts: number;
  finishReason: string | null;
}

/** `POST {base}/embeddings` body. */
export interface EmbedRequest {
  model: string;
  input: string[];
}

/** One vector per input string, in request order. */
export interface EmbeddingResult {
  embeddings: number[][];
  model: string;
  usage: ProviderUsage;
  latencyMs: number;
}

/**
 * The port the rest of the system depends on. `client.ts` (HTTP), `fake.ts` (tests,
 * demos) and `local.ts` (Ollama) all satisfy it, and nothing above it knows which
 * one is wired in. `embed` is optional because a local model may not offer one.
 */
export interface ProviderClient {
  readonly id: string;
  readonly defaultModel: string;
  readonly baseUrl: string;
  complete(req: CompleteRequest): Promise<CompletionResult>;
  embed?(req: EmbedRequest): Promise<EmbeddingResult>;
}

/** Machine codes for provider failures; they render into the §4 error contract. */
export type ProviderErrorCode =
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_AUTH"
  | "PROVIDER_BAD_RESPONSE"
  | "PROVIDER_SCHEMA_INVALID"
  | "PROVIDER_URL_BLOCKED"
  | "PROVIDER_REQUEST_INVALID";

/** Thrown by every method on `ProviderClient`. Carries the §4 error triple. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;
  readonly retryable: boolean;

  constructor(
    code: ProviderErrorCode,
    message: string,
    opts: { status?: number; details?: Record<string, unknown>; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = opts.status ?? 502;
    this.details = opts.details ?? {};
    this.retryable = opts.retryable ?? false;
  }
}

// ---------------------------------------------------------------------------
// Strict response schema. `.strict()` on the parts we index into, deliberately
// permissive on the parts vendors like to add (object, created, system_fingerprint).
// A 200 whose body is not this shape is a *failure*, not a empty answer: an agent
// that reads `undefined.content` as "" will cheerfully ship nothing.
// ---------------------------------------------------------------------------

const UsageSchema = z
  .object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
    total_tokens: z.number().int().nonnegative().optional(),
  })
  .passthrough();

const ChoiceSchema = z.object({
  index: z.number().int().nonnegative().optional(),
  message: z
    .object({
      role: z.string().optional(),
      content: z.string().nullable(),
      tool_calls: z.unknown().optional(),
    })
    .passthrough(),
  finish_reason: z.string().nullable().optional(),
});

export const ChatCompletionSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    model: z.string().min(1).optional(),
    object: z.string().optional(),
    created: z.number().optional(),
    choices: z.array(ChoiceSchema).min(1, "provider returned zero choices"),
    usage: UsageSchema.optional(),
    error: z.unknown().optional(),
  })
  .passthrough();

export const EmbeddingSchema = z
  .object({
    model: z.string().optional(),
    data: z
      .array(z.object({ index: z.number().int().nonnegative().optional(), embedding: z.array(z.number()) }).passthrough())
      .min(1, "provider returned zero embeddings"),
    usage: UsageSchema.optional(),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface ProviderClientOptions {
  /** e.g. `http://localhost:11434/v1` or `https://api.example.com/v1`. No trailing slash needed. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer …`. Never logged, never interpolated into an error message. */
  apiKey?: string;
  /** Model used when a request omits one. */
  defaultModel?: string;
  /** Hard per-attempt deadline. Default 30 000 ms. */
  timeoutMs?: number;
  /** Retries *after* the first attempt. Default 3, so at most 4 requests. */
  maxRetries?: number;
  /** Cap on a single backoff sleep. Default 4 000 ms. */
  maxDelayMs?: number;
  /** Base of the exponential curve: delay = min(maxDelay, base * 2^attempt) + jitter. */
  baseDelayMs?: number;
  /** Random extra wait per attempt, 0..jitterMs. Default 250 ms, mirrors §13.1 retry policy. */
  jitterMs?: number;
  /** Refuse responses larger than this many bytes. Default 2 MiB. */
  maxResponseBytes?: number;
  /** Injectable clock + sleep so tests run the backoff curve without waiting. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Random source, injectable for deterministic tests. */
  random?: () => number;
  /** fetch replacement (FakeProvider tests, SSRF-guarded fetch in production). */
  fetchImpl?: typeof fetch;
  /** Called with the parsed URL before every request; throw to veto the host. */
  urlGuard?: (url: URL) => void;
  /** Label used in logs and error details. */
  id?: string;
}

const DEFAULTS = {
  timeoutMs: 30_000,
  maxRetries: 3,
  maxDelayMs: 4_000,
  baseDelayMs: 500,
  jitterMs: 250,
  maxResponseBytes: 2 * 1024 * 1024,
  defaultModel: "lumen-fast",
} as const;

/** Statuses worth another attempt. 429 is retried only when `Retry-After` is sane. */
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

/** Exponential backoff, capped, plus jitter so 40 retries do not stampede in step. */
export function backoffDelayMs(attempt: number, opts: Pick<ProviderClientOptions, "baseDelayMs" | "maxDelayMs" | "jitterMs">, random: () => number): number {
  const base = opts.baseDelayMs ?? DEFAULTS.baseDelayMs;
  const cap = opts.maxDelayMs ?? DEFAULTS.maxDelayMs;
  const jitter = opts.jitterMs ?? DEFAULTS.jitterMs;
  const grown = Math.min(cap, base * Math.pow(2, attempt));
  return Math.round(grown + jitter * random());
}

/** Strip anything that looks like a credential from a URL before it can be logged. */
export function redactUrl(raw: string | URL): string {
  try {
    const u = typeof raw === "string" ? new URL(raw) : raw;
    if (u.username || u.password) {
      u.username = "redacted";
      u.password = "redacted";
    }
    for (const key of [...u.searchParams.keys()]) {
      if (/key|token|secret|signature|auth/i.test(key)) u.searchParams.set(key, "redacted");
    }
    u.hash = "";
    return u.toString();
  } catch {
    return "<unparseable-url>";
  }
}

function clampRetryAfter(header: string | null, cap: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds * 1000, 0), cap);
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - Date.now(), 0), cap);
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Build the HTTP provider client. Everything an agent can ask a model to do goes
 * through `complete()` / `embed()` on the object this returns.
 */
export function createProviderClient(options: ProviderClientOptions): ProviderClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new ProviderError("PROVIDER_REQUEST_INVALID", `provider base url must be http(s): ${baseUrl}`, { status: 500 });
  }
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxRetries = options.maxRetries ?? DEFAULTS.maxRetries;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULTS.maxResponseBytes;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const doFetch = options.fetchImpl ?? fetch;
  const id = options.id ?? "provider";

  interface RawCall {
    body: unknown;
    path: string;
  }

  async function call<T>(raw: RawCall, schema: z.ZodType<T>, label: string): Promise<{ data: T; latencyMs: number; attempts: number }> {
    const url = `${baseUrl}${raw.path}`;
    if (options.urlGuard) {
      try {
        options.urlGuard(new URL(url));
      } catch (err) {
        throw new ProviderError("PROVIDER_URL_BLOCKED", `provider host refused by ssrf policy: ${redactUrl(url)}`, {
          status: 500,
          details: { reason: (err as Error).message },
        });
      }
    }

    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
    let lastError: ProviderError | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const started = now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
      try {
        const res = await doFetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(raw.body),
          signal: controller.signal,
          redirect: "error",
        });
        const latencyMs = now() - started;

        if (!res.ok) {
          const snippet = (await safeText(res)).slice(0, 400);
          const err = statusToError(res.status, snippet, url, label, attempt);
          if (!err.retryable || attempt === maxRetries) throw err;
          await sleep(clampRetryAfter(res.headers.get("retry-after"), options.maxDelayMs ?? DEFAULTS.maxDelayMs) ?? backoffDelayMs(attempt, options, random));
          lastError = err;
          continue;
        }

        const text = await safeText(res);
        if (text.length > maxResponseBytes) {
          throw new ProviderError("PROVIDER_BAD_RESPONSE", `${label} response exceeded ${maxResponseBytes} bytes`, {
            status: 502,
            details: { url: redactUrl(url), bytes: text.length },
          });
        }
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new ProviderError("PROVIDER_BAD_RESPONSE", `${label} response was not valid JSON`, {
            status: 502,
            details: { url: redactUrl(url), snippet: text.slice(0, 200) },
          });
        }
        const parsed = schema.safeParse(json);
        if (!parsed.success) {
          throw new ProviderError("PROVIDER_SCHEMA_INVALID", `${label} response did not match the provider schema`, {
            status: 502,
            retryable: false,
            details: { url: redactUrl(url), issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) },
          });
        }
        return { data: parsed.data as T, latencyMs, attempts: attempt + 1 };
      } catch (err) {
        if (err instanceof ProviderError) {
          if (!err.retryable) throw err;
          lastError = err;
          if (err.code === "PROVIDER_TIMEOUT" && attempt < maxRetries) await sleep(backoffDelayMs(attempt, options, random));
          continue;
        }
        const aborted = (err as Error)?.name === "AbortError" || controller.signal.aborted;
        const network = aborted
          ? new ProviderError("PROVIDER_TIMEOUT", `${label} timed out after ${timeoutMs} ms`, { status: 504, retryable: true, details: { url: redactUrl(url), attempt } })
          : new ProviderError("PROVIDER_UNAVAILABLE", `${label} transport failed: ${(err as Error).message}`, {
              status: 503,
              retryable: true,
              details: { url: redactUrl(url), attempt },
            });
        lastError = network;
        if (attempt === maxRetries) throw network;
        await sleep(backoffDelayMs(attempt, options, random));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new ProviderError("PROVIDER_UNAVAILABLE", `${label} failed`, { status: 503 });
  }

  return {
    id,
    defaultModel: options.defaultModel ?? DEFAULTS.defaultModel,
    baseUrl,
    async complete(req: CompleteRequest): Promise<CompletionResult> {
      if (!req.messages?.length) {
        throw new ProviderError("PROVIDER_REQUEST_INVALID", "complete() needs at least one message", { status: 400 });
      }
      const { data, latencyMs, attempts } = await call(
        {
          path: "/chat/completions",
          body: {
            model: req.model || options.defaultModel || DEFAULTS.defaultModel,
            messages: req.messages,
            temperature: req.temperature,
            max_tokens: req.maxTokens,
            stop: req.stop,
            stream: false,
            ...req.extra,
          },
        },
        ChatCompletionSchema,
        "chat/completions",
      );
      const choice = data.choices[0];
      const text = choice?.message?.content;
      if (typeof text !== "string") {
        throw new ProviderError("PROVIDER_SCHEMA_INVALID", "provider returned a choice with no text content", {
          status: 502,
          details: { finish_reason: choice?.finish_reason ?? null },
        });
      }
      return {
        text,
        model: data.model ?? req.model,
        provider: id,
        usage: toUsage(data.usage),
        latencyMs,
        attempts,
        finishReason: choice?.finish_reason ?? null,
      };
    },
    async embed(req: EmbedRequest): Promise<EmbeddingResult> {
      const { data, latencyMs } = await call({ path: "/embeddings", body: { model: req.model, input: req.input } }, EmbeddingSchema, "embeddings");
      const sorted = [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return { embeddings: sorted.map((d) => d.embedding), model: data.model ?? req.model, usage: toUsage(data.usage), latencyMs };
    },
  };
}

function toUsage(usage: z.infer<typeof UsageSchema> | undefined): ProviderUsage {
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  return { promptTokens, completionTokens, totalTokens: usage?.total_tokens ?? promptTokens + completionTokens };
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function statusToError(status: number, snippet: string, url: string, label: string, attempt: number): ProviderError {
  const details = { url: redactUrl(url), status, snippet, attempt };
  if (status === 401 || status === 403) {
    return new ProviderError("PROVIDER_AUTH", `${label} rejected our credentials (check LUMEN_PROVIDER_API_KEY)`, { status: 502, details });
  }
  if (status === 429) {
    return new ProviderError("PROVIDER_RATE_LIMITED", `${label} is throttling us`, { status: 429, retryable: true, details });
  }
  if (status >= 500) {
    return new ProviderError("PROVIDER_UNAVAILABLE", `${label} is unavailable`, { status: 503, retryable: true, details });
  }
  if (status === 408 || status === 409 || status === 425 || status === 529) {
    return new ProviderError("PROVIDER_UNAVAILABLE", `${label} asked us to slow down`, { status: 503, retryable: true, details });
  }
  return new ProviderError("PROVIDER_REQUEST_INVALID", `${label} refused the request`, { status: 400, details });
}

/** True when a thrown value is a provider failure worth counting against a breaker. */
export function isProviderError(err: unknown): err is ProviderError {
  return err instanceof ProviderError || (typeof err === "object" && err !== null && (err as { name?: string }).name === "ProviderError");
}
