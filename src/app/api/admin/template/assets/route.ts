import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { csrfOk, requireAdminApi } from "@/lib/auth";
import { IntakeBusyError, withIntakeSlot } from "@/lib/intake-gate";
import { clientIp, readFormDataBounded, RequestBodyTooLargeError, serviceUnavailable } from "@/lib/request";
import { TemplateAssetError, uploadTemplateAsset } from "@/lib/template-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

class UploadBodyError extends Error {
  constructor(
    public status: number,
    public message: string,
  ) {
    super(message);
    this.name = "UploadBodyError";
  }
}

/**
 * Private template asset upload. Admin-only, CSRF-protected. The image is
 * validated and re-encoded by the asset service (1 MB / 4 MP, PNG/JPEG only)
 * and stored outside the public web root under an opaque key. Returns the key
 * plus integrity metadata to embed in the document JSON.
 */
export async function POST(req: Request) {
  const { ctx, error } = await requireAdminApi();
  if (error) return error;
  if (!csrfOk(req, ctx.csrfToken)) return json(403, { ok: false, error: "Security validation failed." });

  let uploaded!: { assetKey: string; metadata: import("@/lib/template-document").AssetMetadata };
  try {
    uploaded = await withIntakeSlot(async () => {
      // Bounded multipart parsing happens inside the permit so a request waiting
      // for image-processing capacity never retains a parsed body.
      const formData = await readFormDataBounded(req, 2 * 1024 * 1024);
      const file = formData.get("file");
      if (!(file instanceof File) || file.size === 0) {
        throw new UploadBodyError(422, "An image file is required.");
      }
      if (file.size > 1024 * 1024) {
        throw new UploadBodyError(413, "Asset must be 1 MB or smaller.");
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      return uploadTemplateAsset({ buffer, byteLength: buffer.length });
    }, { signal: req.signal });
  } catch (err) {
    if (err instanceof IntakeBusyError) {
      return serviceUnavailable("The image processor is busy right now. Please try again in a few seconds.");
    }
    if (err instanceof UploadBodyError) {
      return json(err.status, { ok: false, error: err.message });
    }
    if (err instanceof RequestBodyTooLargeError) {
      return json(413, { ok: false, error: "The request is too large. Assets must be 1 MB or smaller." });
    }
    if (err instanceof TemplateAssetError) {
      return json(err.status, { ok: false, error: err.message });
    }
    return json(422, { ok: false, error: "The image could not be processed." });
  }

  await audit({
    adminId: ctx.admin.id,
    action: "template.asset_uploaded",
    entityType: "template_asset",
    entityId: uploaded.assetKey,
    metadata: {
      mimeType: uploaded.metadata.mimeType,
      width: uploaded.metadata.width,
      height: uploaded.metadata.height,
      byteLength: uploaded.metadata.byteLength,
    },
    ip: clientIp(req),
  });

  return json(200, { ok: true, assetKey: uploaded.assetKey, metadata: uploaded.metadata });
}