// app/src/tools/adapters/index.ts
// The adapter layer named by the registry (`tools/registry.ts`): one tiny interface, three
// read-only adapters, and the guard that refuses every red-button request.
//
// An adapter is the only code that touches the world outside the process. The registry says
// *what* a capability is; the adapter says *how* it is exercised. In this reference
// implementation every implemented adapter is read-only on purpose (spec §3's "May" column):
// reading a spec, reading a proposed diff, reading cited context. The keys that would cause
// an outside effect — send, delete, pay — deliberately have no executor. Their adapter is the
// refusal itself (`red-button-denied.ts`), and there is nothing else to route a red-button
// request to.
//
// Rules all adapters keep:
//   1. `grantGate` runs first: a call without a live grant (or on a red button) throws through
//      `assertGranted` before any read happens, so the guard is not a convention.
//   2. Answers are pure data: what the adapter returned is exactly what the caller may cite.
//   3. No adapter writes. `readOnly` is part of the type so a caller can prove it without
//      reading the implementation.

import { assertGranted } from "../grant.js";
import { RED_BUTTON_KEYS } from "../../sentence/contract.js";

export { refuseRedButton, RED_BUTTON_DENIED_ADAPTER, type RedButtonRefusal } from "./red-button-denied.js";
export { createSpecReadAdapter, SPEC_READ_KEY, type SpecReadAdapter, type SpecReadSource } from "./spec-read.js";
export { createDiffReadAdapter, DIFF_READ_KEY, type DiffReadAdapter, type DiffEvidence, type DiffReadSource } from "./diff-read.js";
export { createContextReadAdapter, CONTEXT_READ_KEY, type ContextReadAdapter, type ContextChunk, type ContextReadSource } from "./context-read.js";

/** Anything an adapter may be asked to do: who is asking, with which key, and with what input. */
export interface AdapterCall<I> {
  roleId: string;
  toolKey: string;
  input: I;
  at?: Date;
}

/** What every adapter returns: the payload plus the identity of the capability that produced it. */
export interface AdapterOutput<O> {
  tool_key: string;
  read_only: true;
  data: O;
}

/** The minimal shape: a named, read-only capability the registry can point at. */
export interface ToolAdapter<I, O> {
  /** The canonical registry key this adapter implements, e.g. `tool:read:code`. */
  readonly key: string;
  /** Adapters in this directory are read-only, structurally. There is no `write` to set false. */
  readonly readOnly: true;
  /** The red buttons this layer refuses outright, kept here so tests can enumerate them. */
  readonly refuses: readonly string[];
  invoke(call: AdapterCall<I>): Promise<AdapterOutput<O>>;
}

/**
 * The door each adapter opens with: the registry's own `assertGranted`, so the grant check and
 * the red-button refusal (RED_BUTTON_HUMAN_ONLY, raised in `grant.ts` through
 * `red-button-denied.ts`) run before a single byte is read.
 */
export async function grantGate<I, O>(
  adapter: ToolAdapter<I, O>,
  call: AdapterCall<I>,
  run: (input: I) => Promise<O> | O,
): Promise<AdapterOutput<O>> {
  assertGranted(call.roleId, adapter.key, undefined, call.at);
  if (RED_BUTTON_KEYS.includes(adapter.key as (typeof RED_BUTTON_KEYS)[number])) {
    // Unreachable while the catalogue holds only read adapters, and said out loud anyway.
    throw new Error(`adapter ${adapter.key} is a red button: this layer refuses, it never executes`);
  }
  return { tool_key: adapter.key, read_only: true, data: await run(call.input) };
}
