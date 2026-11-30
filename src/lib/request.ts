import { isIP } from "node:net";
import { config } from "@/lib/config";

/**
 * Sentinel returned when the client IP cannot be determined. In local direct
 * development there is no reliable peer address, so callers receive this
 * explicit value. Production deployments that rely on per-client identity MUST
 * configure a trusted proxy (TRUSTED_PROXY=true + TRUSTED_PROXY_HEADER);
 * security-sensitive endpoints treat `UNKNOWN_CLIENT_IP` as "unidentified" and
 * fail closed rather than collapsing every client into one shared bucket.
 */
export const UNKNOWN_CLIENT_IP = "unknown";

const MAX_HEADER_LEN = 64;

/**
 * Validate a single candidate client-IP token using Node's IP parser. Returns
 * the normalized address (canonical form for IPv6) or null when the value is
 * empty, overlong, malformed, or ambiguous (e.g. an IPv4-mapped form we do not
 * accept as a distinct identity).
 */
export function normalizeClientIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value || value.length > MAX_HEADER_LEN) return null;
  const family = isIP(value);
  if (family === 0) return null;
  // Reject IPv4-mapped IPv6 (e.g. ::ffff:1.2.3.4): ambiguous identity that
  // could be used to bypass per-IP buckets.
  if (family === 6 && value.toLowerCase().startsWith("::ffff:")) return null;
  return value;
}

/**
 * Resolve the client IP under an explicit trusted-proxy contract.
 *
 * - When `TRUSTED_PROXY` is false (local direct dev), the peer address is not
 *   trusted and `UNKNOWN_CLIENT_IP` is returned.
 * - When `TRUSTED_PROXY` is true, only the configured `TRUSTED_PROXY_HEADER`
 *   is read. For `x-forwarded-for` only the LAST comma-separated hop is used
 *   (the single trusted proxy appends the real peer last; earlier entries are
 *   client-controlled and MUST NOT be trusted). Malformed or spoofed values
 *   yield `UNKNOWN_CLIENT_IP` rather than an attacker-chosen identity.
 */
export function clientIp(req: Request): string {
  if (!config.trustedProxy) return UNKNOWN_CLIENT_IP;

  const header = config.trustedProxyHeader;
  const raw = req.headers.get(header);
  if (header === "x-forwarded-for") {
    // A single trusted proxy appends the real peer last.
    const parts = (raw || "").split(",");
    const last = parts[parts.length - 1];
    return normalizeClientIp(last) ?? UNKNOWN_CLIENT_IP;
  }
  return normalizeClientIp(raw) ?? UNKNOWN_CLIENT_IP;
}

/** True when the request resolved to a real, usable client identity. */
export function hasClientIdentity(ip: string): boolean {
  return ip !== UNKNOWN_CLIENT_IP;
}

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the permitted size.");
    this.name = "RequestBodyTooLargeError";
  }
}

export class InvalidJsonBodyError extends Error {
  constructor() {
    super("Request body must be a JSON object.");
    this.name = "InvalidJsonBodyError";
  }
}

async function readBytesBounded(req: Request, maxBytes: number): Promise<Buffer> {
  const declaredLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new RequestBodyTooLargeError();
  }
  if (!req.body) return Buffer.alloc(0);

  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLargeError();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function readJsonObjectBounded(
  req: Request,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse((await readBytesBounded(req, maxBytes)).toString("utf8"));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error;
    throw new InvalidJsonBodyError();
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidJsonBodyError();
  }
  return value as Record<string, unknown>;
}

export async function readFormDataBounded(
  req: Request,
  maxBytes: number,
): Promise<FormData> {
  const contentType = req.headers.get("content-type");
  if (!contentType) throw new TypeError("Form request is missing its content type.");
  return new Response(Uint8Array.from(await readBytesBounded(req, maxBytes)), {
    headers: { "content-type": contentType },
  }).formData();
}

export function userAgent(req: Request): string {
  return (req.headers.get("user-agent") || "").slice(0, 300);
}

/**
 * Build a consistent 429 response that always carries an accurate Retry-After
 * header derived from the rate-limit result. `message` must never contain keys,
 * IP addresses, usernames, or other sensitive state.
 */
export function tooManyRequests(
  retryAfterSeconds: number,
  message: string,
): Response {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status: 429,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(seconds),
      "cache-control": "no-store",
    },
  });
}

/**
 * Build a consistent 503 Service Unavailable response for fail-closed security
 * checks and intake-capacity exhaustion. `message` must never contain keys, IP
 * addresses, usernames, or other sensitive state. Always carries Retry-After
 * and Cache-Control: no-store so clients retry rather than blindly repeating.
 */
export function serviceUnavailable(message: string, retryAfterSeconds = 10): Response {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(seconds),
      "cache-control": "no-store",
    },
  });
}
