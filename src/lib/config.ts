/**
 * Central configuration. Every secret comes from the environment — nothing
 * sensitive is hardcoded. See .env.example for the full contract.
 */

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * The trusted client-IP header contract.
 *
 * `TRUSTED_PROXY` must be `true` only when the application origin is reachable
 * exclusively through a trusted reverse proxy / Cloudflare edge that overwrites
 * (sanitizes) the selected header on every request. `TRUSTED_PROXY_HEADER`
 * names the single header that carries the real client IP. Supported values:
 *
 *   - `cf-connecting-ip`  (Cloudflare Tunnel / Cloudflare proxy)
 *   - `x-real-ip`         (conventional reverse proxy that sets X-Real-IP)
 *   - `x-forwarded-for`   (conventional reverse proxy; only the LAST hop is
 *                          trusted, because a single trusted proxy appends the
 *                          real peer last and earlier entries are client-
 *                          controlled)
 *
 * When `TRUSTED_PROXY` is false (local direct development) the client IP is
 * unavailable and callers receive the explicit `unknown` sentinel (see
 * src/lib/request.ts). Production deployments that depend on per-client
 * identity MUST configure a trusted proxy; otherwise security-sensitive
 * endpoints fail closed.
 */
const TRUSTED_PROXY_HEADERS = ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"] as const;
type TrustedProxyHeader = (typeof TRUSTED_PROXY_HEADERS)[number];

export function trustedProxyHeaderEnv(): TrustedProxyHeader {
  const raw = process.env.TRUSTED_PROXY_HEADER;
  if (!raw || raw.trim() === "") return "x-forwarded-for";
  const value = raw.trim().toLowerCase();
  if ((TRUSTED_PROXY_HEADERS as readonly string[]).includes(value)) {
    return value as TrustedProxyHeader;
  }
  // A typo'd or unsupported explicit header must never silently fall back to a
  // different trust boundary. Fail fast only when the operator has opted into
  // trusted-proxy mode; with TRUSTED_PROXY=false (local direct dev) the header
  // is ignored and the default is used so local development stays usable.
  if (process.env.TRUSTED_PROXY === "true") {
    throw new Error(
      `Unsupported TRUSTED_PROXY_HEADER "${raw}". Supported values: cf-connecting-ip, x-real-ip, x-forwarded-for.`,
    );
  }
  return "x-forwarded-for";
}

const DEV_SECRET =
  "dev-only-insecure-secret-set-APP_SECRET-in-production-0123456789abcdef";

const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const configuredAppSecret = process.env.APP_SECRET;
const isDevSecret =
  !configuredAppSecret || configuredAppSecret.length < 32;

if (process.env.NODE_ENV === "production" && isDevSecret) {
  throw new Error("APP_SECRET must be configured with at least 32 characters in production.");
}

export const config = {
  appUrl,
  timeZone: process.env.APP_TIMEZONE || "Asia/Manila",
  appSecret:
    configuredAppSecret && configuredAppSecret.length >= 32
      ? configuredAppSecret
      : DEV_SECRET,
  isDevSecret,
  isProduction: process.env.NODE_ENV === "production",
  trustedProxy: process.env.TRUSTED_PROXY === "true",
  trustedProxyHeader: trustedProxyHeaderEnv(),
  secureCookies: appUrl.startsWith("https://"),
  sessionIdleMinutes: intEnv("SESSION_IDLE_TIMEOUT", 30),
  sessionAbsoluteHours: intEnv("SESSION_ABSOLUTE_TIMEOUT", 12),
  publicTokenDefaultTtlDays: intEnv("PUBLIC_TOKEN_DEFAULT_TTL", 30),
  maxUploadMb: intEnv("MAX_UPLOAD_MB", 5),
  submissionsPerHour: intEnv("RATE_LIMIT_SUBMISSIONS_PER_HOUR", 100),
  tokenSubmissionsPerHour: intEnv("RATE_LIMIT_TOKEN_SUBMISSIONS_PER_HOUR", 5000),
  setupSecret: process.env.SETUP_SECRET || "",
  privacyNotice:
    process.env.PRIVACY_NOTICE ||
    "The information you provide in this form is collected by San Jose Adventist Academy solely for processing your Student ID application. It is accessed only by authorized school personnel and is not shared with third parties outside the issuance process. For questions about your data, please contact the Administration Office.",
  mail: {
    host: process.env.MAIL_HOST || "",
    port: intEnv("MAIL_PORT", 587),
    username: process.env.MAIL_USERNAME || "",
    password: process.env.MAIL_PASSWORD || "",
    encryption: (process.env.MAIL_ENCRYPTION || "tls").toLowerCase(),
    fromAddress: process.env.MAIL_FROM_ADDRESS || "",
    fromName: process.env.MAIL_FROM_NAME || "San Jose Adventist Academy",
  },
} as const;

export const SCHOOL = {
  name: "San Jose Adventist Academy",
  shortName: "SJAA",
  motto: "The School that Trains for Service.",
  location: "San Jose, Occ. Mindoro",
  address: "V. Mariano St, San Roque 2, San Jose, Occidental Mindoro",
  established: "1996",
} as const;
