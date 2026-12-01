import { extractBearerOrCookie } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";
import { getCollections } from "@/lib/mongodb.mjs";

export async function OPTIONS(request) {
  return handleOptions(request);
}

export async function GET(request) {
  const session = extractBearerOrCookie(request);
  if (!session) {
    return jsonWithCors(request, { ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { shipments, logs, batches } = await getCollections();
    const docs = await shipments
      .find({})
      .sort({ sno: 1, updatedAt: -1 })
      .toArray();

    const lastLog = await logs.find({}).sort({ ranAt: -1 }).limit(1).toArray();
    const lastBatch = await batches.find({}).sort({ uploadedAt: -1 }).limit(1).toArray();

    const summary = {
      total: docs.length,
      totalAmount: docs.reduce((acc, d) => acc + (Number(d.amount) || 0), 0),
      delivered: docs.filter((d) => d.statusCategory === "DELIVERED").length,
      inTransit: docs.filter((d) =>
        ["IN_TRANSIT", "OUT_FOR_DELIVERY", "PICKUP_SCHEDULED"].includes(d.statusCategory)
      ).length,
      attention: docs.filter((d) =>
        ["UNDELIVERED", "RTO", "CANCELLED", "NOT_FOUND"].includes(d.statusCategory)
      ).length,
      failed: docs.filter(
        (d) =>
          ["NOT_FOUND", "PENDING", "UNDELIVERED"].includes(d.statusCategory) ||
          d.lastAttemptFailed
      ).length,
      pending: docs.filter((d) => !d.statusCategory || d.statusCategory === "PENDING").length,
      lastAgentRun: lastLog[0] || null,
      lastUpload: lastBatch[0] || null,
    };

    return jsonWithCors(request, { ok: true, shipments: docs, summary });
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Failed to load shipments" },
      { status: 500 }
    );
  }
}

export async function DELETE(request) {
  const session = extractBearerOrCookie(request);
  if (!session) {
    return jsonWithCors(request, { ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const trackingId = searchParams.get("trackingId");
    const trackingIdsParam = searchParams.get("trackingIds");
    const clearAll = searchParams.get("all") === "true";
    const { shipments } = await getCollections();

    if (clearAll) {
      const res = await shipments.deleteMany({});
      return jsonWithCors(request, { ok: true, deleted: res.deletedCount });
    }
    if (trackingIdsParam) {
      const ids = trackingIdsParam
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      if (!ids.length) {
        return jsonWithCors(request, { ok: false, error: "No trackingIds provided" }, { status: 400 });
      }
      const res = await shipments.deleteMany({ trackingId: { $in: ids } });
      return jsonWithCors(request, { ok: true, deleted: res.deletedCount });
    }
    if (!trackingId) {
      return jsonWithCors(
        request,
        { ok: false, error: "trackingId or all=true is required" },
        { status: 400 }
      );
    }
    const res = await shipments.deleteOne({ trackingId: String(trackingId).trim() });
    return jsonWithCors(request, { ok: true, deleted: res.deletedCount });
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Delete failed" },
      { status: 500 }
    );
  }
}
