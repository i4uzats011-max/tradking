import { verifyCronOrAuth } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";
import { getCollections } from "@/lib/mongodb.mjs";
import { syncShipmentsInDb } from "@/lib/tracker.mjs";

export const maxDuration = 60;

export async function OPTIONS(request) {
  return handleOptions(request);
}

async function runTrack(request, { forceAll = false, onlyFailed = false, reinitiate = false, trackingIds = null, source = "manual" } = {}) {
  const session = verifyCronOrAuth(request);
  if (!session) {
    return jsonWithCors(request, { ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const collections = await getCollections();
    const summary = await syncShipmentsInDb(collections, {
      forceAll,
      onlyFailed,
      reinitiate,
      trackingIds,
      source: session.isCron ? "vercel-cron" : onlyFailed ? "retry-failed" : source,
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
  return runTrack(request, {
    forceAll: Boolean(body?.forceAll),
    onlyFailed: Boolean(body?.onlyFailed),
    reinitiate: Boolean(body?.reinitiate || body?.onlyFailed),
    trackingIds: Array.isArray(body?.trackingIds) ? body.trackingIds : null,
    source: "manual-ui",
  });
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const forceAll = searchParams.get("forceAll") === "true";
  const onlyFailed = searchParams.get("onlyFailed") === "true";
  return runTrack(request, {
    forceAll,
    onlyFailed,
    reinitiate: onlyFailed,
    source: "cron-get",
  });
}
