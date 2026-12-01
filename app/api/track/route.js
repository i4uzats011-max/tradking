import { verifyCronOrAuth } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";
import { getCollections } from "@/lib/mongodb.mjs";
import { syncShipmentsInDb } from "@/lib/tracker.mjs";

export const maxDuration = 60;

export async function OPTIONS(request) {
  return handleOptions(request);
}

async function runTrack(request, forceAll = false, trackingIds = null, source = "manual") {
  const session = verifyCronOrAuth(request);
  if (!session) {
    return jsonWithCors(request, { ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const collections = await getCollections();
    const summary = await syncShipmentsInDb(collections, {
      forceAll,
      trackingIds,
      source: session.isCron ? "vercel-cron" : source,
    });
    return jsonWithCors(request, { ok: true, summary });
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Tracking failed" },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return runTrack(
    request,
    Boolean(body?.forceAll),
    Array.isArray(body?.trackingIds) ? body.trackingIds : null,
    "manual-ui"
  );
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const forceAll = searchParams.get("forceAll") === "true";
  return runTrack(request, forceAll, null, "cron-get");
}
