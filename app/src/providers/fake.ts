// app/src/providers/fake.ts
// The deterministic provider. Every test in this repository, and the offline portal
// demo, runs against FakeProvider — never the network. A scripted reply means a
// failing test is a real failure, not a model that changed its mind overnight.

import type {
  CompleteRequest,
  CompletionResult,
  EmbedRequest,
  EmbeddingResult,
  ProviderClient,
} from "./client.js";

/** One scripted answer. `when` is tested against the last user message. */
export interface ScriptedReply {
  /** Substring (case-insensitive) that must appear in the last user message. */
  when?: string;
  /** Regular expression tested against the last user message. */
  pattern?: RegExp;
  /** The exact text the model "returns". */
  reply: string;
  /** Token accounting; defaults to 8 words ≈ 1 token per word in, 1 per word out. */
  usage?: { promptTokens?: number; completionTokens?: number };
  /** Fail instead of answering, to exercise the retry/breaker paths. */
  error?: { code?: string; message?: string; times?: number };
  /** Reply at most this many times, then fall through the script. Default unlimited. */
  once?: boolean;
}

export interface FakeProviderOptions {
  script?: ScriptedReply[];
  defaultModel?: string;
  /** Canned embeddings for `embed()`; otherwise a small deterministic vector is derived from the text. */
  embeddings?: number[][];
  /** Recorded calls, so tests can assert on what the agent actually asked for. */
  clock?: () => number;
  /** Fixed latency per call in ms, default 0. */
  latencyMs?: number;
}

interface Consumed {
  used: boolean;
  remaining: number;
  once?: boolean;
}

/**
 * A `ProviderClient` that answers from a script.
 *
 * Matching order: script entries in the order given, first match wins. Unmatched
 * requests fall back to `echo`, which returns a stable sentence derived from the
 * prompt — so a test that only cares "did the pipeline run" never blocks on wording.
 */
export class FakeProvider implements ProviderClient {
  readonly id = "fake";
  readonly baseUrl = "fake://local";
  readonly defaultModel: string;
  readonly calls: CompleteRequest[] = [];
  readonly embedCalls: EmbedRequest[] = [];
  /** Every text this provider was asked to produce, in order — handy for assertions. */
  readonly replies: string[] = [];

  private readonly script: ScriptedReply[];
  private readonly state: Consumed[];
  private readonly embeddings?: number[][];
  private readonly clock: () => number;
  private readonly latencyMs: number;
  private readonly injectedErrors = new Map<number, number>();

  constructor(options: FakeProviderOptions = {}) {
    this.script = options.script ?? [];
    this.state = this.script.map((s) => ({ used: false, remaining: s.error?.times ?? Number.POSITIVE_INFINITY }));
    this.defaultModel = options.defaultModel ?? "lumen-fake";
    this.embeddings = options.embeddings;
    this.clock = options.clock ?? (() => Date.now());
    this.latencyMs = options.latencyMs ?? 0;
  }

  /** Convenience for the common "reply to whatever comes in" test. */
  static fromReplies(replies: readonly string[], options: Omit<FakeProviderOptions, "script"> = {}): FakeProvider {
    return new FakeProvider({ ...options, script: replies.map((reply) => ({ when: "", reply })) });
  }

  /** Add a rule after construction (useful inside a `beforeEach`). */
  on(when: string, reply: string): this {
    this.script.push({ when, reply });
    this.state.push({ used: false, remaining: Number.POSITIVE_INFINITY });
    return this;
  }

  /** Make the next `times` calls fail with `message`, then behave normally. */
  failNext(times = 1, message = "provider is unavailable", code = "PROVIDER_UNAVAILABLE"): this {
    this.injectedErrors.set(times, times);
    this.failMessage = message;
    this.failCode = code;
    return this;
  }

  private failMessage = "provider is unavailable";
  private failCode = "PROVIDER_UNAVAILABLE";

  async complete(req: CompleteRequest): Promise<CompletionResult> {
    const started = this.clock();
    if (this.calls.length > 0 && this.injectedErrors.size > 0) {
      const remaining = this.injectedErrors.values().next().value ?? 0;
      if (remaining > 0) {
        this.injectedErrors.set(remaining, remaining - 1);
        const err = new Error(this.failMessage) as Error & { code: string; name: string; retryable: boolean };
        err.name = "ProviderError";
        err.code = this.failCode;
        err.retryable = true;
        throw err;
      }
    }
    this.calls.push(req);
    const prompt = lastUserText(req.messages);
    let text: string | undefined;
    let usage: { promptTokens: number; completionTokens: number } | undefined;

    for (let i = 0; i < this.script.length; i += 1) {
      const rule = this.script[i];
      const mark = this.state[i];
      const matches = ruleMatches(rule, prompt) && !mark.used;
      if (!matches) continue;
      if (rule.error) {
        if (mark.remaining > 0) {
          mark.remaining -= 1;
          if (mark.once) mark.used = true;
          const err = new Error(rule.error.message) as Error & { code: string; name: string; retryable: boolean };
          err.name = "ProviderError";
          err.code = rule.error.code ?? "PROVIDER_UNAVAILABLE";
          err.retryable = err.code !== "PROVIDER_SCHEMA_INVALID";
          throw err;
        }
        continue;
      }
      text = rule.reply;
      const promptTokens = rule.usage?.promptTokens ?? estimateTokens(prompt);
      const completionTokens = rule.usage?.completionTokens ?? estimateTokens(rule.reply);
      usage = { promptTokens, completionTokens };
      if (rule.once) mark.used = true;
      break;
    }

    if (text === undefined) {
      text = echoReply(prompt);
      usage = { promptTokens: estimateTokens(prompt), completionTokens: estimateTokens(text) };
    }
    this.replies.push(text);
    const latencyMs = this.latencyMs > 0 ? this.latencyMs : this.clock() - started;
    return {
      text,
      model: req.model || this.defaultModel,
      provider: this.id,
      usage: usage
        ? { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.promptTokens + usage.completionTokens }
        : { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      latencyMs,
      attempts: 1,
      finishReason: "stop",
    };
  }

  async embed(req: EmbedRequest): Promise<EmbeddingResult> {
    this.embedCalls.push(req);
    const vectors = req.input.map((text, i) => this.embeddings?.[i] ?? deterministicVector(text));
    return {
      embeddings: vectors,
      model: req.model || `fake-embed`,
      usage: { promptTokens: req.input.reduce((n, t) => n + estimateTokens(t), 0), completionTokens: 0, totalTokens: 0 },
      latencyMs: 0,
    };
  }
}

function ruleMatches(rule: ScriptedReply, prompt: string): boolean {
  if (rule.pattern) return rule.pattern.test(prompt);
  if (rule.when !== undefined) return prompt.toLowerCase().includes(rule.when.toLowerCase());
  return true;
}

/** Rough but stable token estimate: 4 characters per token, never zero. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * The fallback answer. Deterministic, obviously synthetic, and short enough that a
 * forgotten script entry fails loudly in review instead of quietly passing.
 */
export function echoReply(prompt: string): string {
  const firstLine = prompt.split("\n").map((l) => l.trim()).filter(Boolean)[0] ?? "(empty)";
  const trimmed = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
  return `fake:${trimmed}`;
}

/** A 16-dimension vector derived from character codes; stable across processes. */
export function deterministicVector(text: string, dims = 16): number[] {
  const out = new Array<number>(dims).fill(0);
  for (let i = 0; i < text.length; i += 1) {
    out[i % dims] += (text.codePointAt(i)! % 97) / 97 - 0.5;
  }
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0)) || 1;
  return out.map((v) => Number((v / norm).toFixed(6)));
}

function lastUserText(messages: CompleteRequest["messages"]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") return messages[i].content;
  }
  return messages.map((m) => m.content).join("\n");
}
