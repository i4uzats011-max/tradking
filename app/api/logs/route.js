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
    const { logs } = await getCollections();
    const recent = await logs.find({}).sort({ ranAt: -1 }).limit(30).toArray();
    return jsonWithCors(request, { ok: true, logs: recent });
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Failed to load logs" },
      { status: 500 }
    );
  }
}
