import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { childLogger } from '../logging.js';
import { REQUEST_ID_HEADER, requestIdOf } from './request-id.js';

/**
 * Access logs you can actually query.
 *
 * Not `console.log(req.method + ' ' + req.url)`. That sentence can't be grepped per
 * request id, can't be grouped by route, can't tell an auditor which 400s carried which
 * machine code from the §4 error contract. `access-log.ts` emits **exactly one pino line
 * per request** (every finished request, 2xx to 5xx) in a fixed field list, and this
 * file — this comment, specifically — is the only sanctioned *documentation* of that
 * list. If Part 10's console wants a new field, it comes here first, because the
 * website's log-search demo, Vera's bundle, and Lab 9 all parse these names.
 *
 * The stable fields (`ACCESS_LOG_FIELDS`, in emission order):
 *   component        string   always `"http"`
 *   msg              string   always `"request"`
 *   request_id       string   `x-request-id` kept or minted (request-id.ts)
 *   method           string   HTTP verb as received, uppercase
 *   url              string   full path + query as received (never a body!)
 *   route            string   Fastify route pattern, e.g. `/api/v1/queue/tickets/:id/replay`
 *   status           number   final HTTP status
 *   duration_ms      number   wall ms, 2-decimal rounded, measured at onResponse
 *   remote_address   string   req.ip
 *   user_agent       string   raw UA header, ≤256 chars
 *   content_length   number   response byte length (0 when unknown)
 *   error_code       string?   §4 machine code, present only when status ≥ 400
 *
 * Note on `component`: pino already stamps it from the child-logger binding
 * (`childLogger('http')`), and this field list carries it too, so a raw line contains the
 * key twice with the same value. Parsers that keep the last occurrence (Node, Python) read
 * `"http"`; a strict duplicate-key parser should be pointed at `ACCESS_LOG_FIELDS` instead.
 *
 * pino's own `time` and `level` ride on every line without being listed here — they are
 * the logger's, not ours. Nothing else may be logged at this hook: no request bodies,
 * no query values beyond `url`, no authorization material. Logs are evidence; evidence
 * with customer payloads in it becomes a breach, not a debug session.
 */

/** Field order, documented, asserted-by-test. */
export const ACCESS_LOG_FIELDS = [
  'component',
  'msg',
  'request_id',
  'method',
  'url',
  'route',
  'status',
  'duration_ms',
  'remote_address',
  'user_agent',
  'content_length',
  'error_code',
] as const;

export interface AccessLogFields {
  component: 'http';
  msg: 'request';
  request_id: string;
  method: string;
  url: string;
  route: string | undefined;
  status: number;
  duration_ms: number;
  remote_address: string;
  user_agent: string;
  content_length: number;
  /** Present only on 4xx/5xx; the §4 machine code so logs and errors agree. */
  error_code?: string;
}

/** Structural input so the builder is unit-testable with plain objects. */
export interface AccessLogInput {
  requestId: string;
  method: string;
  url: string;
  route?: string;
  status: number;
  startedAtMs: number;
  endedAtMs: number;
  remoteAddress?: string;
  userAgent?: string;
  contentLength?: number;
  /** Pass the serialized reply (or its `.error.code` once extracted) to surface error codes. */
  errorCode?: string | null;
}

const USER_AGENT_MAX = 256;

/** Pure field builder — one place the list above is ever materialised. */
export function buildAccessLogFields(input: AccessLogInput): AccessLogFields {
  const fields: AccessLogFields = {
    component: 'http',
    msg: 'request',
    request_id: input.requestId,
    method: input.method.toUpperCase(),
    url: input.url,
    route: input.route,
    status: input.status,
    duration_ms: Math.round((input.endedAtMs - input.startedAtMs) * 100) / 100,
    remote_address: input.remoteAddress ?? 'unknown',
    user_agent: (input.userAgent ?? '').slice(0, USER_AGENT_MAX),
    content_length: input.contentLength ?? 0,
  };
  if (input.status >= 400 && input.errorCode) {
    fields.error_code = input.errorCode;
  }
  return fields;
}

/** Dig the machine code out of a §4 error body, if the reply is a string we can parse. */
export function errorCodeFromBody(payload: unknown): string | null {
  if (typeof payload === 'string') {
    try {
      return errorCodeFromBody(JSON.parse(payload));
    } catch {
      return null;
    }
  }
  if (payload && typeof payload === 'object') {
    const err = (payload as { error?: unknown }).error;
    if (err && typeof err === 'object') {
      const code = (err as { code?: unknown }).code;
      if (typeof code === 'string') return code;
    }
  }
  return null;
}

interface RequestState {
  startedAtMs: number;
  errorCode: string | null;
  contentLength: number;
}

/** Bytes of the reply body actually handed to the socket (0 for a stream we do not measure). */
export function serializedByteLength(payload: unknown): number {
  if (typeof payload === 'string') return Buffer.byteLength(payload, 'utf8');
  if (Buffer.isBuffer(payload)) return payload.byteLength;
  if (payload && typeof payload === 'object' && 'byteLength' in payload) {
    const n = (payload as { byteLength?: unknown }).byteLength;
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
  }
  return 0;
}

const kAccess = Symbol('lumen.access');

declare module 'fastify' {
  interface FastifyRequest {
    [kAccess]?: RequestState;
  }
}

/**
 * Fastify plugin. `onRequest` stamps the start time (after request-id.ts has stamped the
 * id — `server.ts` registers request-id first), `onSend` captures the §4 machine code and
 * body size, `onResponse` writes the single structured line via `childLogger('http')`.
 */
export async function accessLogPlugin(app: FastifyInstance): Promise<void> {
  const log = childLogger('http');

  app.addHook('onRequest', async (req: FastifyRequest) => {
    (req as FastifyRequest & { [kAccess]?: RequestState })[kAccess] = {
      startedAtMs: Date.now(),
      errorCode: null,
      contentLength: 0,
    };
  });

  app.addHook('onSend', async (req: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    const state = (req as FastifyRequest & { [kAccess]?: RequestState })[kAccess];
    if (state) {
      state.errorCode = reply.statusCode >= 400 ? errorCodeFromBody(payload) : null;
      // `content-length` is set by Fastify *after* the onSend hooks, so the header alone
      // would report 0 for every reply. The hook receives the serialized payload, which is
      // the honest byte count; the header wins when someone set it deliberately.
      const length = reply.getHeader('content-length');
      const fromHeader = typeof length === 'number' ? length : Number(length ?? 0) || 0;
      state.contentLength = fromHeader > 0 ? fromHeader : serializedByteLength(payload);
    }
    return payload;
  });

  app.addHook('onResponse', async (req: FastifyRequest, reply: FastifyReply) => {
    const state = (req as FastifyRequest & { [kAccess]?: RequestState })[kAccess];
    const fields = buildAccessLogFields({
      requestId: requestIdOf(req),
      method: req.method,
      url: req.url,
      route: req.routeOptions?.url,
      status: reply.statusCode,
      startedAtMs: state?.startedAtMs ?? Date.now(),
      endedAtMs: Date.now(),
      remoteAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      contentLength: state?.contentLength,
      errorCode: state?.errorCode,
    });
    const level = fields.status >= 500 ? 'error' : fields.status >= 400 ? 'warn' : 'info';
    log[level](fields, fields.msg);
  });
}

export { REQUEST_ID_HEADER };
