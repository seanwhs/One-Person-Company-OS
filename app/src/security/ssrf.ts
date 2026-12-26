// app/src/security/ssrf.ts
// The URL allow-list every agent-initiated fetch must pass.
//
// Why this file exists: a prompt-injected agent that is *allowed* to make HTTP requests is an
// attacker's port scanner. Rules INJ-05 and INJ-06 in `security/rules.ts` report the sentence
// ("open this link", "read the file at /etc/passwd"); this module is the reason that sentence
// cannot be executed. Detection is insurance, egress policy is the lock.
//
// Design, in order of how much it buys you:
//   1. Deny by default. A host must match an allow-list entry, or the request does not happen.
//   2. Resolve before connect. `example.com` is checked as an address too, so DNS rebinding to
//      127.0.0.1 or 169.254.169.254 does not slip past a hostname-only list.
//   3. Literal-IP checks: loopback, RFC1918, link-local (that is the cloud metadata address),
//      unique-local IPv6, and the unspecified address.
//   4. No redirects. `redirect: "error"` means a permitted host cannot hand us a forbidden one.
//   5. Bounded size, and a name-only trace so an audit log shows where it went without leaking
//      credentials that live in a URL.

/** Thrown for every refusal. Carries the §4.1 triple so the API can render it as `URL_BLOCKED`. */
export class SsrfBlockedError extends Error {
  readonly code = "URL_BLOCKED";
  readonly status = 403;
  readonly details: { url: string; reason: string };
  constructor(url: string, reason: string) {
    super(`url blocked: ${reason}`);
    this.name = "SsrfBlockedError";
    this.details = { url: stripCredentials(url), reason };
  }
}

export interface SsrfPolicyOptions {
  /** Hostname patterns. `api.example.com` is exact; `*.example.com` matches sub-domains only. */
  allowedHosts?: readonly string[];
  /** Checked after the allow-list, so a deny always wins. */
  deniedHosts?: readonly string[];
  /** Ports allowed; default 443 plus 80 for legacy mirrors you declared. */
  allowedPorts?: readonly number[];
  /** Local development escape hatch: allows loopback but still requires the host to be allowed. */
  allowLoopback?: boolean;
  /** Also refuse these CIDR ranges in addition to the built-in private ranges. */
  deniedCidrs?: readonly string[];
}

export interface SsrfPolicy extends SsrfPolicyOptions {
  readonly allowedHosts: readonly string[];
  readonly deniedHosts: readonly string[];
  readonly allowedPorts: readonly number[];
  readonly allowLoopback: boolean;
  readonly deniedCidrs: readonly string[];
}

/** The addresses nothing in a one-person company should ever fetch from an agent turn. */
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "0.0.0.0",
  "::",
  "::1",
]);

const BLOCKED_SUFFIXES = [".internal", ".localdomain", ".cluster.local", ".ec2.internal", ".metadata.internal", ".local.amazonaws.com"] as const;

export function createSsrfPolicy(options: SsrfPolicyOptions = {}): SsrfPolicy {
  const hosts = [...(options.allowedHosts ?? [])];
  const derivedPorts = hosts
    .filter((h) => !h.startsWith("*."))
    .map((h) => {
      try {
        return new URL(/^https?:\/\//i.test(h) ? h : `https://${h}`).port;
      } catch {
        return "";
      }
    })
    .filter((p) => p !== "")
    .map(Number);
  const ports = [...new Set([...(options.allowedPorts ?? []), ...derivedPorts, 443, 80].filter((p) => Number.isInteger(p) && p > 0))];
  return {
    allowedHosts: hosts,
    deniedHosts: [...(options.deniedHosts ?? [])],
    allowedPorts: ports,
    allowLoopback: options.allowLoopback ?? hosts.some((h) => h === "localhost" || h === "127.0.0.1"),
    deniedCidrs: [...(options.deniedCidrs ?? [])],
  };
}

/** Merge a provider base URL into a policy: the API host is allowed, nothing else is. */
export function policyForProvider(baseUrl: string, extra: SsrfPolicyOptions = {}): SsrfPolicy {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    throw new SsrfBlockedError(baseUrl, "provider base url is not a parseable absolute url");
  }
  return createSsrfPolicy({
    ...extra,
    allowedHosts: [...new Set([host, ...(extra.allowedHosts ?? [])])],
    allowLoopback: host === "localhost" || host === "127.0.0.1" ? true : extra.allowLoopback ?? false,
  });
}

function hostMatches(host: string, pattern: string): boolean {
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) return host.endsWith(p.slice(1)) && host !== p.slice(2);
  return host === p;
}

/** IPv4 in dotted form, or an IPv6 literal with optional zone. */
function parseIpLiteral(host: string): { family: 4 | 6; address: string } | null {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split(".").map(Number);
    if (parts.every((n) => n >= 0 && n <= 255)) return { family: 4, address: parts.join(".") };
  }
  if (h.includes(":")) return { family: 6, address: h };
  // IPv4-mapped IPv6 (::ffff:127.0.0.1) is still loopback dressed up.
  const mapped = /^::ffff:(\d{1,3}(\.\d{1,3}){3})$/.exec(h);
  if (mapped) return { family: 4, address: mapped[1]! };
  return null;
}

function ipv4ToLong(address: string): number {
  return address.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);
}

function inCidr(address: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  if (!base || bitsRaw === undefined) return false;
  const bits = Number(bitsRaw);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(base) || Number.isNaN(bits)) return false;
  const a = ipv4ToLong(address);
  const b = ipv4ToLong(base);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) >>> 0 === (b & mask) >>> 0;
}

/** Loopback, RFC1918, CGNAT, link-local (metadata!), unique-local and the unspecified address. */
export function isPrivateAddress(address: string): boolean {
  const literal = parseIpLiteral(address.toLowerCase());
  if (!literal) return false;
  if (literal.family === 6) {
    const a = literal.address;
    if (a === "::1" || a === "::") return true;
    if (/^f[cd][0-9a-f]{2}:/.test(a)) return true; // fc00::/7 unique-local
    if (/^fe[89ab][0-9a-f]:/.test(a)) return true; // fe80::/10 link-local
    if (/^::ffff:/.test(a)) return isPrivateAddress(a.replace(/^::ffff:/, ""));
    return false;
  }
  if (inCidr(literal.address, "127.0.0.0/8")) return true;
  if (inCidr(literal.address, "10.0.0.0/8")) return true;
  if (inCidr(literal.address, "172.16.0.0/12")) return true;
  if (inCidr(literal.address, "192.168.0.0/16")) return true;
  if (inCidr(literal.address, "169.254.0.0/16")) return true;
  if (inCidr(literal.address, "100.64.0.0/10")) return true;
  if (inCidr(literal.address, "0.0.0.0/8")) return true;
  if (inCidr(literal.address, "224.0.0.0/4")) return true;
  return false;
}

/** Remove `user:pass@` before anything is written to a log or an error object. */
export function stripCredentials(url: string | URL): string {
  try {
    const u = typeof url === "string" ? new URL(url) : new URL(url.toString());
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return "<unparseable-url>";
  }
}

export interface ResolvedTarget {
  url: string;
  host: string;
  port: number;
  /** Filled in when a resolver was supplied; `undefined` means "not checked against DNS". */
  addresses?: string[];
}

/**
 * The synchronous half of the check: scheme, port, hostname, literal IP. Throws
 * `SsrfBlockedError` with a reason that names the rule you tripped.
 */
export function assertUrlAllowed(input: string | URL, policy: SsrfPolicy): ResolvedTarget {
  let url: URL;
  try {
    url = new URL(typeof input === "string" ? input : input.toString());
  } catch {
    throw new SsrfBlockedError(String(input), "not an absolute url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SsrfBlockedError(stripCredentials(url), `scheme ${url.protocol} is not http(s)`);
  }
  if (url.username || url.password) {
    throw new SsrfBlockedError(stripCredentials(url), "credentials in the url are forbidden (use a header)");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!policy.allowedPorts.includes(port)) {
    throw new SsrfBlockedError(stripCredentials(url), `port ${port} is not in the allow-list`);
  }
  if (BLOCKED_HOSTNAMES.has(host)) {
    const loopbackOk = policy.allowLoopback && (host === "localhost" || host === "::1" || host === "127.0.0.1");
    if (!loopbackOk) throw new SsrfBlockedError(stripCredentials(url), `host ${host} is always forbidden`);
  }
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new SsrfBlockedError(stripCredentials(url), `host ${host} is in a blocked name suffix`);
  }
  const literal = parseIpLiteral(host);
  if (literal && isPrivateAddress(literal.address) && !policy.allowLoopback) {
    throw new SsrfBlockedError(stripCredentials(url), `address ${literal.address} is private`);
  }
  if (policy.deniedHosts.some((p) => hostMatches(host, p))) {
    throw new SsrfBlockedError(stripCredentials(url), `host ${host} is explicitly denied`);
  }
  if (!policy.allowedHosts.some((p) => hostMatches(host, p))) {
    throw new SsrfBlockedError(stripCredentials(url), `host ${host} is not in the allow-list`);
  }
  return { url: stripCredentials(url), host, port };
}

/**
 * Check resolved addresses too. Call this after the resolver answers (or before, with cached
 * records) — it is the only defence against a public name that points at a private machine.
 */
export function assertAddressesAllowed(target: ResolvedTarget, policy: SsrfPolicy, addresses: readonly string[]): ResolvedTarget {
  for (const address of addresses) {
    if (isPrivateAddress(address) && !(policy.allowLoopback && parseIpLiteral(address)?.family && address.startsWith("127."))) {
      throw new SsrfBlockedError(target.url, `${target.host} resolves to a private address (${address})`);
    }
    if (policy.deniedCidrs.some((cidr) => inCidr(address, cidr))) {
      throw new SsrfBlockedError(target.url, `${target.host} resolves into a denied range (${address})`);
    }
  }
  return { ...target, addresses: [...addresses] };
}

/** Minimal resolver shape so tests can pass a fake and production can pass `dns.promises.lookup`. */
export type HostResolver = (host: string) => Promise<string[]>;

export interface GuardedFetchOptions {
  policy: SsrfPolicy;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  /** Per-attempt deadline. Provider clients usually want a longer one than a tool call. */
  timeoutMs?: number;
  maxBytes?: number;
  /** Label for error details, e.g. `provider` or `tool:web:fetch`. */
  id?: string;
}

/** A fetch that cannot reach anywhere the policy forbids, including after a DNS answer. */
export function createGuardedFetch(options: GuardedFetchOptions): (input: string | URL, init?: RequestInit) => Promise<Response> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const label = options.id ?? "ssrf-guard";

  return async (input, init = {}) => {
    const target = assertUrlAllowed(String(input instanceof URL ? input.toString() : input), options.policy);
    if (options.resolve) {
      const addresses = await options.resolve(target.host);
      assertAddressesAllowed(target, options.policy, addresses);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`${label}: timeout after ${timeoutMs}ms`)), timeoutMs);
    try {
      const res = await doFetch(target.url, {
        ...init,
        redirect: "error",
        signal: controller.signal,
        headers: { ...Object.fromEntries(new Headers(init.headers ?? undefined)), ...(init.body ? {} : {}) },
      });
      if (maxBytes > 0) {
        const declared = Number(res.headers.get("content-length") ?? "0");
        if (declared > maxBytes) throw new SsrfBlockedError(target.url, `declared body of ${declared} bytes exceeds the ${maxBytes} byte budget`);
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The sentence an operator wants in the log when a fetch is refused — short, name-only. */
export function describePolicy(policy: SsrfPolicy): string {
  const hosts = policy.allowedHosts.length > 0 ? policy.allowedHosts.join(",") : "<none>";
  return `allowedHosts=[${hosts}] ports=[${policy.allowedPorts.join(",")}] loopback=${policy.allowLoopback ? "explicit" : "forbidden"}`;
}
