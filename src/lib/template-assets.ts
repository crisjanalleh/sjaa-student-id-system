import { createHash } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { randomToken } from "@/lib/crypto";
import type { AssetMetadata } from "@/lib/template-document";

/**
 * Private template asset storage.
 *
 * Assets (logos, signatory signatures, imported artwork) live OUTSIDE the public
 * web root under random opaque keys. The only way to read them is through the
 * authenticated admin API route (see
 * src/app/api/admin/template/assets/[key]/route.ts); nothing here is served
 * statically. Metadata (mimeType, dimensions, sha256, byteLength) is stored in
 * the document JSON (`TemplateDocument.assets`) so exports can verify integrity
 * and historical versions keep their own asset references.
 *
 * v1 NO-DELETION POLICY: assets are never auto-deleted. `deleteUnreferencedAssets`
 * is a documented no-op; cleanup is manual only, because a referenced asset may
 * still be needed by an old print batch or historical version.
 */

const ASSET_ROOT =
  process.env.TEMPLATE_ASSET_ROOT?.trim() ||
  path.join(process.cwd(), "storage", "template-assets");
// tpl_<32 hex>.<png|jpg> — opaque, unguessable, shardable by the first hex pair.
const KEY_RE = /^tpl_[a-f0-9]{32}\.(png|jpg)$/;

/** 1 MB application-level cap (matches the existing signature limit). */
export const MAX_ASSET_BYTES = 1024 * 1024;
/** 4 MP decompression-bomb guard (matches the existing signature limit). */
export const MAX_ASSET_PIXELS = 4_000_000;
/** Smallest plausible real image; rejects empty/truncated payloads. */
const MIN_ASSET_BYTES = 64;
/** Absolute dimension sanity ceiling (pixels are separately capped at 4 MP). */
const MAX_ASSET_DIMENSION = 8000;

export class TemplateAssetError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "TemplateAssetError";
  }
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

function pathForKey(storageKey: string): string {
  if (!KEY_RE.test(storageKey)) {
    throw new TemplateAssetError(400, "Invalid asset key.");
  }
  // Shard by the first two hex chars of the random suffix (after "tpl_").
  // turbopackIgnore: ASSET_ROOT is env-overridable for tests; do not trace the
  // whole project for this runtime-resolved storage path.
  return path.join(/* turbopackIgnore: true */ ASSET_ROOT, storageKey.slice(4, 6), storageKey);
}

function keyFor(mimeType: "image/png" | "image/jpeg"): string {
  const ext = mimeType === "image/png" ? "png" : "jpg";
  const digest = createHash("sha256").update(randomToken(24)).digest("hex").slice(0, 32);
  return `tpl_${digest}.${ext}`;
}

/**
 * Secure upload pipeline:
 *  1. application-level size cap (1 MB original)
 *  2. decodability + real-image check via sharp (ignores browser MIME)
 *  3. format allowlist (PNG/JPEG only) + pixel/dimension bounds (bomb guard)
 *  4. EXIF orientation applied, all metadata stripped
 *  5. re-encode to the SAME controlled format (PNG compressionLevel 9 / JPEG
 *     quality 85) — transparency preserved for PNG, flattened for JPEG
 *  6. random opaque storage key, stored outside the public web root
 *
 * Returns the storage key plus integrity metadata for the document JSON.
 */
export async function uploadTemplateAsset(input: {
  buffer: Buffer;
  byteLength: number;
}): Promise<{ assetKey: string; metadata: AssetMetadata }> {
  if (input.byteLength > MAX_ASSET_BYTES) {
    throw new TemplateAssetError(413, `Asset exceeds the 1 MB limit.`);
  }
  if (input.byteLength < MIN_ASSET_BYTES) {
    throw new TemplateAssetError(422, "The uploaded file is not a valid image.");
  }

  let metadata: import("sharp").Metadata;
  try {
    metadata = await sharp(input.buffer, {
      limitInputPixels: MAX_ASSET_PIXELS,
    }).metadata();
  } catch {
    throw new TemplateAssetError(422, "Only genuine PNG or JPG images are accepted.");
  }

  if (!metadata.format || !["png", "jpeg"].includes(metadata.format)) {
    throw new TemplateAssetError(422, "Only PNG or JPG images are accepted.");
  }
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new TemplateAssetError(422, "The image has invalid dimensions.");
  }
  if (width > MAX_ASSET_DIMENSION || height > MAX_ASSET_DIMENSION) {
    throw new TemplateAssetError(422, "The image dimensions are too large.");
  }
  if (width * height > MAX_ASSET_PIXELS) {
    throw new TemplateAssetError(422, "The image exceeds the 4 MP limit.");
  }

  const isPng = metadata.format === "png";
  let output: Buffer;
  try {
    const pipeline = sharp(input.buffer, { limitInputPixels: MAX_ASSET_PIXELS }).rotate();
    if (isPng) {
      // Preserve alpha (logos/signatures need transparency); strip metadata.
      output = await pipeline.png({ compressionLevel: 9 }).toBuffer();
    } else {
      // JPEG has no alpha; flatten transparent pixels onto white first.
      output = await pipeline
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer();
    }
  } catch {
    throw new TemplateAssetError(422, "The image could not be processed.");
  }

  const mimeType: "image/png" | "image/jpeg" = isPng ? "image/png" : "image/jpeg";
  const assetKey = keyFor(mimeType);
  const dest = pathForKey(assetKey);
  await ensureDir(path.dirname(dest));
  await writeFile(dest, output, { mode: 0o640 });

  const sha256 = createHash("sha256").update(output).digest("hex");
  const outMeta = await sharp(output, { limitInputPixels: MAX_ASSET_PIXELS }).metadata();
  const outWidth = outMeta.width ?? width;
  const outHeight = outMeta.height ?? height;

  return {
    assetKey,
    metadata: {
      assetKey,
      mimeType,
      width: outWidth,
      height: outHeight,
      sha256,
      byteLength: output.length,
    },
  };
}

/** Authenticated read for admin preview / historical render. */
export async function readTemplateAsset(storageKey: string): Promise<Buffer> {
  return readFile(pathForKey(storageKey));
}

/**
 * Manual-only deletion. v1 never auto-deletes referenced assets; this exists so
 * an administrator can explicitly remove an unreferenced asset. Callers MUST
 * verify the asset is not referenced by any document/version/batch first.
 */
export async function deleteTemplateAsset(storageKey: string): Promise<void> {
  if (!KEY_RE.test(storageKey)) {
    throw new TemplateAssetError(400, "Invalid asset key.");
  }
  try {
    await unlink(pathForKey(storageKey));
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }
    throw error;
  }
}

/**
 * v1 NO-DELETION POLICY: never auto-delete. Returns zero counts so callers can
 * log intent without risking referenced assets. Manual cleanup only.
 */
export async function deleteUnreferencedAssets(): Promise<{ scanned: number; deleted: number }> {
  return { scanned: 0, deleted: 0 };
}

/**
 * Normalize an existing data-URL signature (legacy `designSettings.signatorySignature`)
 * into private asset storage. Used on first publish after migration so historical
 * data URLs stop being embedded in config. Returns the new key + metadata.
 */
export async function assetKeyFromDataUrl(
  dataUrl: string,
): Promise<{ assetKey: string; metadata: AssetMetadata }> {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) {
    throw new TemplateAssetError(422, "Upload a valid PNG or JPG image.");
  }
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length === 0) {
    throw new TemplateAssetError(422, "The image is empty.");
  }
  return uploadTemplateAsset({ buffer: bytes, byteLength: bytes.length });
}