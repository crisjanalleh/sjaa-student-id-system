import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { readTemplateAsset, TemplateAssetError } from "@/lib/template-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

/**
 * Authenticated template asset stream. Assets live outside the public web root
 * under random opaque keys; this endpoint is the ONLY way to view them, and it
 * requires an admin session. Cache is disabled to avoid leaking into
 * shared/browser caches. The key is validated against a strict allowlist
 * pattern, which also blocks path traversal.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { error } = await requireAdminApi();
  if (error) return error;

  const { key } = await params;
  if (!key || key.length > 64) {
    return json(400, { ok: false, error: "Invalid asset key." });
  }

  try {
    const buffer = await readTemplateAsset(key);
    const isPng = key.endsWith(".png");
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "content-type": isPng ? "image/png" : "image/jpeg",
        "content-length": String(buffer.length),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  } catch (err) {
    if (err instanceof TemplateAssetError) {
      return json(err.status, { ok: false, error: err.message });
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "ENOENT"
    ) {
      return json(404, { ok: false, error: "Asset file not found." });
    }
    console.error(
      "Template asset could not be read:",
      err instanceof Error ? err.message : err,
    );
    return json(500, { ok: false, error: "The asset could not be loaded. Please try again or contact the system administrator." });
  }
}