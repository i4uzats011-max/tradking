const DELHIVERY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function normalizeCategory(rawStatus, statusType = "") {
  const s = String(rawStatus || "").trim().toUpperCase();
  const t = String(statusType || "").trim().toUpperCase();
  if (!s || s === "PENDING" || s === "UNKNOWN") return "PENDING";
  if (s === "NOT_FOUND" || s === "NOT FOUND") return "NOT_FOUND";
  if (s.includes("RTO") || s.includes("RETURN")) return "RTO";
  if (s.includes("CANCEL")) return "CANCELLED";
  if (s.includes("DELIVERED") && !s.includes("UNDELIVERED") && !s.includes("NOT DELIVERED")) {
    return "DELIVERED";
  }
  if (t === "DL") return "DELIVERED";
  if (s.includes("UNDELIVERED") || s.includes("NDR") || s.includes("ATTEMPT") || s.includes("EXCEPTION")) {
    return "UNDELIVERED";
  }
  if (s.includes("OUT FOR DELIVERY") || s === "OFD" || s.includes("DISPATCHED")) {
    return "OUT_FOR_DELIVERY";
  }
  if (
    s.includes("PICKUP") ||
    s.includes("MANIFEST") ||
    s.includes("BOOKED") ||
    s.includes("READY TO SHIP")
  ) {
    return "PICKUP_SCHEDULED";
  }
  if (s.includes("TRANSIT") || s.includes("REACHED") || s.includes("SHIPPED") || t === "UD") {
    return "IN_TRANSIT";
  }
  return "IN_TRANSIT";
}

export function guessCourier(trackingId) {
  const clean = String(trackingId || "").trim();
  if (/^\d{13,15}$/.test(clean)) return "DELHIVERY";
  if (/^\d{8,10}$/.test(clean)) return "BIGSHIP";
  return "AUTO";
}

export async function trackDelhiverySingle(waybill) {
  const wbn = String(waybill || "").trim();
  if (!wbn) return null;
  try {
    const res = await fetch(
      `https://dlv-api.delhivery.com/v3/unified-tracking?wbn=${encodeURIComponent(wbn)}`,
      {
        headers: {
          "User-Agent": DELHIVERY_UA,
          Origin: "https://www.delhivery.com",
          Referer: "https://www.delhivery.com/",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(12000),
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const pkg = json?.data?.[0];
    if (!pkg || !pkg.status) return null;

    const rawStatus = pkg.status.status || pkg.hqStatus || "In Transit";
    const statusType = pkg.status.statusType || "";
    return {
      found: true,
      courier: "Delhivery",
      awb: pkg.awb || wbn,
      lrNumber: null,
      status: rawStatus,
      statusCategory: normalizeCategory(rawStatus, statusType),
      remarks: pkg.status.instructions || pkg.hqStatus || "",
      location: pkg.dispatchCenterId || "",
      eventTime: pkg.status.statusDateTime || null,
      deliveryDate: pkg.deliveryDate || pkg.status.statusDateTime || null,
      pickupDate: null,
      attempts: null,
      rawMeta: {
        hqStatus: pkg.hqStatus || null,
        productType: pkg.productType || null,
        referenceNo: pkg.referenceNo || null,
        packageType: pkg.packageType || null,
      },
    };
  } catch {
    return null;
  }
}

export async function loginBigship(email, password) {
  if (!email || !password) return null;
  const res = await fetch("https://appapi.bigship.direct/api/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://app.bigship.direct",
      Referer: "https://app.bigship.direct/",
      "User-Agent": DELHIVERY_UA,
    },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json?.data?.token || null;
}

export async function fetchBigshipMatches(targetIds, credentials = {}) {
  const email = credentials.email || process.env.BIGSHIP_EMAIL;
  const password = credentials.password || process.env.BIGSHIP_PASSWORD;
  const matched = new Map();
  if (!email || !password || !targetIds.length) return matched;

  const remaining = new Set(targetIds.map((id) => String(id).trim()));
  let token;
  try {
    token = await loginBigship(email, password);
  } catch {
    return matched;
  }
  if (!token) return matched;

  const maxPages = 15;
  const batchSize = 5;

  async function fetchPage(page) {
    try {
      const res = await fetch("https://appapi.bigship.direct/api/get-order-list", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Origin: "https://app.bigship.direct",
          Referer: "https://app.bigship.direct/",
          "User-Agent": DELHIVERY_UA,
        },
        body: JSON.stringify({
          type: 0,
          page,
          perPage: 100,
          search: "",
          search_type: "",
          fromDate: "",
          toDate: "",
          search_by_verticalId: "",
          search_by_weightCategoryId: "",
          segment_type: "",
          channel_type: "",
          payment_mode_id: "",
          is_report_download: 0,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return [];
      const json = await res.json();
      return json?.data?.getOrderList || [];
    } catch {
      return [];
    }
  }

  for (let start = 1; start <= maxPages && remaining.size > 0; start += batchSize) {
    const pageNums = Array.from(
      { length: Math.min(batchSize, maxPages - start + 1) },
      (_, idx) => start + idx
    );
    const pages = await Promise.all(pageNums.map((p) => fetchPage(p)));
    let reachedEnd = false;

    for (const list of pages) {
      if (!list.length) {
        reachedEnd = true;
        continue;
      }

      for (const order of list) {
        const candidates = [
          order.lr_number,
          order.awb_number,
          order.reference_number,
          order.MasterCustomOrderId,
          order.orderId,
        ]
          .filter(Boolean)
          .map((v) => String(v).trim());

        for (const key of candidates) {
          if (remaining.has(key)) {
            const transit = order.domestic_transit_stats || {};
            const rawStatus = order.status || "Unknown";
            const city = order.consignee?.city || "";
            const state = order.consignee?.state || "";
            const loc = [city, state].filter(Boolean).join(", ");
            matched.set(key, {
              found: true,
              courier: order.courierName ? `Bigship (${order.courierName})` : "Bigship",
              awb: order.awb_number || null,
              lrNumber: order.lr_number || null,
              status: rawStatus,
              statusCategory: normalizeCategory(rawStatus),
              remarks: transit.courier_remarks || rawStatus,
              location: loc,
              eventTime: transit.date_delivery || order.updatedAt || order.OrderPlaceUpdatedAt || null,
              deliveryDate: transit.date_delivery || null,
              pickupDate: transit.date_pickup || null,
              attempts: transit.total_attempts || null,
              rawMeta: {
                masterOrderId: order.MasterCustomOrderId || null,
                invoiceNo: order.InvoiceNo || null,
                courierName: order.courierName || null,
                consigneeName: order.consignee?.companyName || null,
                paymentMode: order.payment_mode || null,
                weight: order.totalWeight ? `${order.totalWeight} ${order.WeightUnit || "kg"}` : null,
              },
            });
            remaining.delete(key);
          }
        }
      }

      if (list.length < 100) reachedEnd = true;
    }

    if (reachedEnd) break;
  }

  return matched;
}

async function runWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function trackShipmentsBatch(shipments, options = {}) {
  const trackingIds = shipments.map((s) => String(s.trackingId || "").trim()).filter(Boolean);
  const delhiveryMap = new Map();

  // 1. Try Delhivery public API for 13-15 digit AWBs (or any ID not clearly Bigship-only)
  const delhiveryCandidates = trackingIds.filter((id) => guessCourier(id) !== "BIGSHIP");
  await runWithConcurrency(delhiveryCandidates, 5, async (id) => {
    const res = await trackDelhiverySingle(id);
    if (res?.found) delhiveryMap.set(id, res);
  });

  // 2. Query Bigship for everything not yet resolved by Delhivery (e.g. 9-digit LR numbers & fallback)
  const bigshipCandidates = trackingIds.filter((id) => !delhiveryMap.has(id));
  const bigshipMap = await fetchBigshipMatches(bigshipCandidates, options.bigshipCredentials);

  // 3. Also enrich Delhivery items if Bigship has them? Not needed unless Delhivery failed.
  const results = new Map();
  for (const id of trackingIds) {
    if (delhiveryMap.has(id)) {
      results.set(id, delhiveryMap.get(id));
    } else if (bigshipMap.has(id)) {
      results.set(id, bigshipMap.get(id));
    } else {
      results.set(id, {
        found: false,
        courier: guessCourier(id) === "DELHIVERY" ? "Delhivery" : "Bigship",
        awb: null,
        lrNumber: null,
        status: "Not Found",
        statusCategory: "NOT_FOUND",
        remarks: "Tracking ID not found in Delhivery/Bigship right now",
        location: "",
        eventTime: null,
        deliveryDate: null,
        pickupDate: null,
        attempts: null,
        rawMeta: null,
      });
    }
  }
  return results;
}

export async function syncShipmentsInDb(collections, options = {}) {
  const { shipments, logs } = collections;
  const forceAll = Boolean(options.forceAll);
  const targetIds = Array.isArray(options.trackingIds) && options.trackingIds.length
    ? options.trackingIds.map((v) => String(v).trim())
    : null;

  const query = {};
  if (targetIds) {
    query.trackingId = { $in: targetIds };
  } else if (!forceAll) {
    query.statusCategory = { $nin: ["DELIVERED", "CANCELLED"] };
  }

  let docs = await shipments.find(query).toArray();
  // If nothing active (all delivered) and no explicit filter, still allow checking if forceAll or if zero pending
  if (!docs.length && !targetIds && !forceAll) {
    // Check if there are any shipments at all
    const total = await shipments.countDocuments();
    const runLog = {
      source: options.source || "manual",
      checked: 0,
      updated: 0,
      changes: [],
      note: total === 0 ? "No shipments in database" : "All shipments already Delivered/Cancelled",
      ranAt: new Date(),
    };
    await logs.insertOne(runLog);
    return runLog;
  }

  const trackedMap = await trackShipmentsBatch(docs, options);
  const now = new Date();
  const changes = [];
  let updatedCount = 0;

  for (const doc of docs) {
    const info = trackedMap.get(String(doc.trackingId).trim());
    if (!info) continue;

    // Preserve previous known status if API returned NOT_FOUND for an already tracked shipment
    const effectiveFound = info.found;
    const prevStatus = doc.status || "Pending";
    const prevRemarks = doc.remarks || "";
    const prevCategory = doc.statusCategory || "PENDING";

    const nextStatus = effectiveFound ? info.status : (doc.status && doc.status !== "Pending" ? doc.status : info.status);
    const nextCategory = effectiveFound ? info.statusCategory : (doc.status && doc.status !== "Pending" ? prevCategory : info.statusCategory);
    const nextRemarks = effectiveFound ? info.remarks : (doc.remarks || info.remarks);

    const statusChanged =
      effectiveFound &&
      (prevStatus !== nextStatus ||
        prevCategory !== nextCategory ||
        (nextRemarks && nextRemarks !== prevRemarks));

    const updateDoc = {
      $set: {
        courier: info.courier || doc.courier,
        awb: info.awb || doc.awb || null,
        lrNumber: info.lrNumber || doc.lrNumber || null,
        status: nextStatus,
        statusCategory: nextCategory,
        remarks: nextRemarks,
        location: info.location || doc.location || "",
        eventTime: info.eventTime || doc.eventTime || null,
        deliveryDate: info.deliveryDate || doc.deliveryDate || null,
        pickupDate: info.pickupDate || doc.pickupDate || null,
        attempts: info.attempts || doc.attempts || null,
        rawMeta: info.rawMeta || doc.rawMeta || null,
        lastCheckedAt: now,
      },
    };

    if (statusChanged) {
      updateDoc.$set.lastStatusChangedAt = now;
      updateDoc.$push = {
        history: {
          status: nextStatus,
          statusCategory: nextCategory,
          remarks: nextRemarks,
          location: info.location || "",
          eventTime: info.eventTime || now.toISOString(),
          recordedAt: now,
        },
      };
      changes.push({
        trackingId: doc.trackingId,
        name: doc.name,
        fromStatus: prevStatus,
        toStatus: nextStatus,
        courier: info.courier,
      });
      updatedCount++;
    }

    await shipments.updateOne({ _id: doc._id }, updateDoc);
  }

  const runLog = {
    source: options.source || "manual",
    checked: docs.length,
    updated: updatedCount,
    changes,
    ranAt: now,
  };
  await logs.insertOne(runLog);
  return runLog;
}
