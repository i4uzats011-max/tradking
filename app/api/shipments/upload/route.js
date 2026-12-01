import * as XLSX from "xlsx";
import { extractBearerOrCookie } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";
import { getCollections } from "@/lib/mongodb.mjs";
import { guessCourier, syncShipmentsInDb } from "@/lib/tracker.mjs";

export const maxDuration = 60;

export async function OPTIONS(request) {
  return handleOptions(request);
}

function normalizeRow(raw, idx) {
  const entries = {};
  for (const [k, v] of Object.entries(raw || {})) {
    entries[String(k).trim().toUpperCase().replace(/\s+/g, " ")] = v;
  }

  const trackingRaw =
    entries["TRACKING ID"] ??
    entries["TRACKING_ID"] ??
    entries["TRACKING"] ??
    entries["AWB"] ??
    entries["AWB NUMBER"] ??
    entries["LR NO"] ??
    entries["LR NUMBER"] ??
    "";
  const trackingId = String(trackingRaw).trim();
  if (!trackingId) return null;

  const snoRaw = entries["S.NO"] ?? entries["S NO"] ?? entries["SNO"] ?? entries["SR NO"] ?? idx + 1;
  const sno = Number(snoRaw) || idx + 1;
  const name = String(entries["NAME"] ?? entries["PARTY NAME"] ?? entries["CUSTOMER"] ?? "Unnamed").trim();
  if (name.includes("(REPLACE ME)")) return null;
  const state = String(entries["STATE"] ?? "").trim();
  const amount = Number(String(entries["AMOUNT"] ?? "0").replace(/[^0-9.-]/g, "")) || 0;

  return { sno, name, state, amount, trackingId };
}

function parseWorkbookBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName =
    wb.SheetNames.find((n) => n.trim().toUpperCase() === "DATA") || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(ws, { defval: "" });
  return rawRows.map((r, i) => normalizeRow(r, i)).filter(Boolean);
}

export async function POST(request) {
  const session = extractBearerOrCookie(request);
  if (!session) {
    return jsonWithCors(request, { ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const contentType = request.headers.get("content-type") || "";
    let rows = [];
    let fileName = "upload.xlsx";
    let autoTrack = true;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!file) {
        return jsonWithCors(request, { ok: false, error: "No file uploaded" }, { status: 400 });
      }
      fileName = file.name || fileName;
      autoTrack = formData.get("autoTrack") !== "false";
      const buf = Buffer.from(await file.arrayBuffer());
      rows = parseWorkbookBuffer(buf);
    } else {
      const body = await request.json();
      fileName = body?.fileName || fileName;
      autoTrack = body?.autoTrack !== false;
      const rawRows = Array.isArray(body?.rows) ? body.rows : [];
      rows = rawRows.map((r, i) => normalizeRow(r, i)).filter(Boolean);
    }

    if (!rows.length) {
      return jsonWithCors(
        request,
        { ok: false, error: "No valid rows with TRACKING ID found in file." },
        { status: 400 }
      );
    }

    const { shipments, batches } = await getCollections();
    const now = new Date();
    let inserted = 0;
    let updated = 0;

    for (const row of rows) {
      const existing = await shipments.findOne({ trackingId: row.trackingId });
      if (existing) {
        await shipments.updateOne(
          { _id: existing._id },
          {
            $set: {
              sno: row.sno,
              name: row.name,
              state: row.state,
              amount: row.amount,
              sourceFile: fileName,
              updatedAt: now,
            },
          }
        );
        updated++;
      } else {
        const guessed = guessCourier(row.trackingId);
        await shipments.insertOne({
          sno: row.sno,
          name: row.name,
          state: row.state,
          amount: row.amount,
          trackingId: row.trackingId,
          courier: guessed === "DELHIVERY" ? "Delhivery" : guessed === "BIGSHIP" ? "Bigship" : "Auto",
          awb: null,
          lrNumber: null,
          orderId: null,
          orderPlacedAt: null,
          expectedDelivery: null,
          status: "Pending",
          statusCategory: "PENDING",
          remarks: "Uploaded — awaiting tracking sync",
          location: row.state || "",
          eventTime: null,
          deliveryDate: null,
          pickupDate: null,
          attempts: null,
          scans: [],
          retryCount: 0,
          lastAttemptFailed: false,
          lastError: null,
          sourceFile: fileName,
          history: [
            {
              status: "Uploaded",
              statusCategory: "PENDING",
              remarks: `Imported from ${fileName}`,
              location: row.state || "",
              eventTime: now.toISOString(),
              recordedAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
          lastCheckedAt: null,
        });
        inserted++;
      }
    }

    await batches.insertOne({
      fileName,
      totalRows: rows.length,
      inserted,
      updated,
      uploadedBy: session.sub,
      uploadedAt: now,
    });

    let trackSummary = null;
    if (autoTrack) {
      const { logs } = await getCollections();
      trackSummary = await syncShipmentsInDb(
        { shipments, logs },
        {
          trackingIds: rows.map((r) => r.trackingId),
          source: "upload-auto-track",
        }
      );
    }

    return jsonWithCors(request, {
      ok: true,
      fileName,
      totalRows: rows.length,
      inserted,
      updated,
      trackSummary,
    });
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Upload failed" },
      { status: 500 }
    );
  }
}
