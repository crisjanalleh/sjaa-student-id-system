import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

let service: typeof import("@/lib/template-assets");
let root: string;

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), "tpl-assets-"));
  process.env.TEMPLATE_ASSET_ROOT = root;
  service = await import("@/lib/template-assets");
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

async function pngBuffer(width = 64, height = 64): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#3366cc" } })
    .png()
    .toBuffer();
}

async function jpegBuffer(width = 64, height = 64): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#cc6633" } })
    .jpeg()
    .toBuffer();
}

test("uploads a valid PNG and returns an opaque key + integrity metadata", async () => {
  const buf = await pngBuffer();
  const { assetKey, metadata } = await service.uploadTemplateAsset({
    buffer: buf,
    byteLength: buf.length,
  });
  assert.match(assetKey, /^tpl_[a-f0-9]{32}\.png$/);
  assert.equal(metadata.assetKey, assetKey);
  assert.equal(metadata.mimeType, "image/png");
  assert.equal(metadata.sha256.length, 64);
  assert.ok(metadata.byteLength > 0);
  assert.ok(metadata.width > 0 && metadata.height > 0);
});

test("uploads a valid JPEG and uses a .jpg key", async () => {
  const buf = await jpegBuffer();
  const { assetKey, metadata } = await service.uploadTemplateAsset({
    buffer: buf,
    byteLength: buf.length,
  });
  assert.match(assetKey, /^tpl_[a-f0-9]{32}\.jpg$/);
  assert.equal(metadata.mimeType, "image/jpeg");
});

test("rejects an asset larger than 1 MB", async () => {
  const big = Buffer.alloc(1024 * 1024 + 1, 0x61);
  await assert.rejects(
    () => service.uploadTemplateAsset({ buffer: big, byteLength: big.length }),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 413,
  );
});

test("rejects a payload that is too small to be a real image", async () => {
  const tiny = Buffer.alloc(16, 0x00);
  await assert.rejects(
    () => service.uploadTemplateAsset({ buffer: tiny, byteLength: tiny.length }),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 422,
  );
});

test("rejects a non-image payload", async () => {
  const text = Buffer.from("this is definitely not an image file");
  await assert.rejects(
    () => service.uploadTemplateAsset({ buffer: text, byteLength: text.length }),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 422,
  );
});

test("rejects a GIF (format not in the PNG/JPEG allowlist)", async () => {
  const gif = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "#00ff00" },
  })
    .gif()
    .toBuffer();
  await assert.rejects(
    () => service.uploadTemplateAsset({ buffer: gif, byteLength: gif.length }),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 422,
  );
});

test("rejects a decompression-bomb image exceeding 4 MP", async () => {
  // 3000x2000 = 6 MP solid colour: tiny on disk, but over the pixel cap.
  const bomb = await sharp({
    create: { width: 3000, height: 2000, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  await assert.rejects(
    () => service.uploadTemplateAsset({ buffer: bomb, byteLength: bomb.length }),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 422,
  );
});

test("reads back a stored asset by key", async () => {
  const buf = await pngBuffer();
  const { assetKey } = await service.uploadTemplateAsset({
    buffer: buf,
    byteLength: buf.length,
  });
  const read = await service.readTemplateAsset(assetKey);
  assert.ok(read.length > 0);
});

test("rejects path traversal in the storage key", async () => {
  await assert.rejects(
    () => service.readTemplateAsset("../../etc/passwd"),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 400,
  );
  await assert.rejects(
    () => service.deleteTemplateAsset("tpl_notahexkey.png"),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 400,
  );
});

test("deletes a stored asset (manual cleanup)", async () => {
  const buf = await pngBuffer();
  const { assetKey } = await service.uploadTemplateAsset({
    buffer: buf,
    byteLength: buf.length,
  });
  const info = await stat(path.join(root, assetKey.slice(4, 6), assetKey));
  assert.ok(info.size > 0);
  await service.deleteTemplateAsset(assetKey);
  await assert.rejects(() => stat(path.join(root, assetKey.slice(4, 6), assetKey)));
});

test("deleteUnreferencedAssets is a v1 no-op (never auto-deletes)", async () => {
  const result = await service.deleteUnreferencedAssets();
  assert.deepEqual(result, { scanned: 0, deleted: 0 });
});

test("normalizes a data-URL signature into asset storage", async () => {
  const png = await pngBuffer(48, 24);
  const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
  const { assetKey, metadata } = await service.assetKeyFromDataUrl(dataUrl);
  assert.match(assetKey, /^tpl_[a-f0-9]{32}\.png$/);
  assert.equal(metadata.mimeType, "image/png");
});

test("rejects a malformed data-URL signature", async () => {
  await assert.rejects(
    () => service.assetKeyFromDataUrl("data:image/gif;base64,AAAA"),
    (err: unknown) =>
      err instanceof service.TemplateAssetError && err.status === 422,
  );
});