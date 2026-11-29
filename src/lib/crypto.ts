import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { config } from "@/lib/config";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no ambiguous 0/O/1/I/L

/** CSPRNG opaque token (base64url). Never stored raw — only its SHA-256. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function accessTokenEncryptionKey(): Buffer {
  return createHash("sha256").update(`access-token|${config.appSecret}`, "utf8").digest();
}

export function encryptAccessToken(raw: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", accessTokenEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptAccessToken(payload: string): string | null {
  try {
    const [version, ivValue, tagValue, encryptedValue] = payload.split(".");
    if (version !== "v1" || !ivValue || !tagValue || !encryptedValue) return null;
    const decipher = createDecipheriv("aes-256-gcm", accessTokenEncryptionKey(), Buffer.from(ivValue, "base64url"));
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** Length-agnostic constant-time comparison (hashes both sides first). */
export function safeEqual(a: string, b: string): boolean {
  const ha = Buffer.from(sha256Hex(a), "hex");
  const hb = Buffer.from(sha256Hex(b), "hex");
  return timingSafeEqual(ha, hb);
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const KEYLEN = 64;
const SALT_BYTES = 16;

type ScryptOptions = {
  N: number;
  r: number;
  p: number;
  // scrypt's maxmem default is 32 MiB; N=16384,r=8 needs ~16 MiB. Keep a
  // bounded ceiling so a malformed stored hash cannot request huge buffers.
  maxmem: number;
};

const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** Promise-based wrapper around Node's callback `scrypt()` (non-blocking). */
function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(password, salt, KEYLEN, {
    ...SCRYPT_PARAMS,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString(
    "base64",
  )}$${Buffer.from(key).toString("base64")}`;
}

// A legitimate scrypt encoding is exactly six `$`-separated parts. The numeric
// parameters must be positive integers within safe bounds so a malformed or
// tampered database value cannot trigger unreasonable memory/CPU use.
const MAX_SCRYPT_N = 1 << 20; // 1,048,576
const MAX_SCRYPT_R = 8;
const MAX_SCRYPT_P = 4;
const MAX_SCRYPT_KEYLEN = 128;

function parseStoredHash(stored: string): {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  expected: Buffer;
} | null {
  const parts = stored.split("$");
  if (parts.length !== 6) return null;
  const [scheme, nRaw, rRaw, pRaw, saltB64, keyB64] = parts;
  if (scheme !== "scrypt") return null;
  if (!/^[1-9][0-9]{0,6}$/.test(nRaw)) return null;
  if (!/^[1-9][0-9]{0,2}$/.test(rRaw)) return null;
  if (!/^[1-9][0-9]{0,1}$/.test(pRaw)) return null;

  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isSafeInteger(N) || N > MAX_SCRYPT_N) return null;
  if (!Number.isSafeInteger(r) || r > MAX_SCRYPT_R) return null;
  if (!Number.isSafeInteger(p) || p > MAX_SCRYPT_P) return null;
  // scrypt requires N to be a power of two greater than 1.
  if (N <= 1 || (N & (N - 1)) !== 0) return null;

  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(keyB64, "base64");
  if (salt.length === 0 || expected.length === 0) return null;
  if (expected.length > MAX_SCRYPT_KEYLEN) return null;

  return { N, r, p, salt, expected };
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  let parsed: ReturnType<typeof parseStoredHash>;
  try {
    parsed = parseStoredHash(stored);
  } catch {
    return false;
  }
  if (!parsed) return false;

  const { N, r, p, salt, expected } = parsed;
  try {
    const actual = await scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });
    return (
      actual.length === expected.length &&
      timingSafeEqual(Buffer.from(actual), expected)
    );
  } catch {
    return false;
  }
}

export function randomCode(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

/** Human-friendly, non-sequential control number, e.g. SJAA-26-AB7K9M. */
export function newApplicationCode(now = new Date()): string {
  const yy = String(now.getFullYear()).slice(-2);
  return `SJAA-${yy}-${randomCode(6)}`;
}

export function newBatchCode(now = new Date()): string {
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  return `PB-${yy}${mm}-${randomCode(5)}`;
}

/** Privacy-preserving IP identifier for audit logs. */
export function hashIp(ip: string): string {
  return sha256Hex(`ip|${ip}|${config.appSecret}`).slice(0, 32);
}
