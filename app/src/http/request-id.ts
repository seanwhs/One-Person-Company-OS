import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * One id per request, decided at the door, repeated in every line.
 *
 * *Request id* — jargon, defined now: one unique string attached to every incoming HTTP
 * request that then travels with that request's log lines, error bodies and (when a
 * provider is called) the ticket trail. Without it, "the second 500 in the log" means
 * nothing to type into a search box; with it, one grep replays your incident from door
 * to database. It is also the field a customer quote starts with: "log id 4c1f…8a2,
 * Thursday 14:02" — sentences auditors can check.
 *
 * Rules, deliberately dull:
 *  - If the caller brings a sane `x-request-id`, we *keep* theirs — that id is the trace
 *    across the customer's own systems, their CDN, their retries. Validation is strict:
 *    1..64 chars of `[A-Za-z0-9._-]`, nothing else may become a log field (no newlines,
 *    no HTML, no 2 MB "ids").
 *  - Otherwise we mint a UUIDv4 (`fastify`'s own id stays as `req.id`; `lumenRequestId`
 *    is the one the whole system logs).
 *  - The id is echoed back on the *response* header `x-request-id` on every reply,
 *    success or failure, so the other side can quote it forever.
 *
 * Ownership note (say it in the tutorial, part 08, Step 3): this file is the hook;
 * `src/server.ts` — owned by Part 10's agent — registers it with exactly
 * `await app.register(requestIdPlugin)` before routes, and registers
 * `accessLogPlugin` after it so log lines carry the id.
 */

/** The one header name in the whole system. Lowercase, always. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** 1–64 characters, conservative for any middlebox; anything else is dropped and replaced. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** Shape both Fastify requests and our unit tests present (structural, minimal). */
export interface RequestLike {
  id?: string;
  headers: Record<string, string | string[] | undefined>;
}

/** Fresh request id: UUIDv4 without dashes-for-no-reason churn, lowercase, 36 chars. */
export function newRequestId(): string {
  return randomUUID();
}

/**
 * Decide the id for one incoming request: honour a valid caller id, else `req.id` if it
 * already looks usable, else mint. Pure — the test at Step 3 of Part 08 pins all three
 * branches without a server.
 */
export function resolveRequestId(req: RequestLike): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const candidate = typeof incoming === 'string' ? incoming.trim() : undefined;
  if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) return candidate;
  const fastifyId = typeof req.id === 'string' ? req.id.trim() : '';
  if (fastifyId.length > 0 && REQUEST_ID_PATTERN.test(fastifyId)) return fastifyId;
  return newRequestId();
}

/** Read the id back from anywhere in the request pipeline. */
export function requestIdOf(req: FastifyRequest & { lumenRequestId?: string }): string {
  return req.lumenRequestId ?? resolveRequestId(req as RequestLike);
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set once, in `onRequest`, before any handler runs. */
    lumenRequestId?: string;
  }
}

/**
 * Fastify plugin: attach `lumenRequestId` at `onRequest` (earliest hook: even a malformed
 * body gets traced) and echo the header on the way out via `onSend` (fires for every
 * reply, including error replies produced by the error handler).
 */
export async function requestIdPlugin(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (req: FastifyRequest) => {
    req.lumenRequestId = resolveRequestId(req as unknown as RequestLike);
  });
  app.addHook('onSend', async (req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header(REQUEST_ID_HEADER, requestIdOf(req));
    return payload;
  });
}
