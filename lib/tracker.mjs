const DELHIVERY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BIGSHIP_PUBLIC_TRACK_URL = "https://tracking.bigship.direct/api/show-tracking";
const BIGSHIP_PUBLIC_SYNC_URL = "https://tracking.bigship.in/v1/api/v1/track";
const BIGSHIP_PUBLIC_SYNC_TOKEN =
  "bX9kR3mZqT7wYpL2nJdF5vCsAeHgUoN8iKxVhQlWtMrDyPuBcSfEjOzG4a1I6";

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
    s.includes("READY TO SHIP") ||
    s.includes("ORDER PLACED")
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

function toTimestampMs(val) {
  if (!val) return 0;
  const d = new Date(val);
  if (!Number.isNaN(d.getTime())) return d.getTime();
  // Handle DD-MM-YYYY HH:mm:ss format if returned by Bigship
  const m = String(val).match(/^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const [, dd, mm, yyyy, hh, min, ss = "00"] = m;
    const parsed = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+05:30`);
    if (!Number.isNaN(parsed.getTime())) return parsed.getTime();
  }
  return 0;
}

export function mergeScans(...scanLists) {
  const seen = new Map();
  for (const list of scanLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.status) continue;
      const status = String(item.status).trim();
      const timestamp = item.timestamp || item.eventTime || item.recordedAt || null;
      const location = String(item.location || "").trim();
      const remarks = String(item.remarks || "").trim();
      const source = item.source || "courier";
      const key = `${status.toUpperCase()}|${timestamp || ""}|${location.toUpperCase()}|${remarks.toUpperCase()}`;
      if (!seen.has(key)) {
        seen.set(key, {
          status,
          statusCategory: item.statusCategory || normalizeCategory(status),
          remarks,
          location,
          timestamp,
          source,
        });
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp));
}

export function getBigshipAccounts(credentials = null) {
  const accounts = [];
  const seenEmails = new Set();

  function add(email, password) {
    const e = String(email || "").trim();
    const p = String(password || "").trim();
    if (!e || !p) return;
    const key = e.toLowerCase();
    if (seenEmails.has(key)) return;
    seenEmails.add(key);
    accounts.push({ email: e, password: p });
  }

  if (Array.isArray(credentials)) {
    for (const c of credentials) add(c?.email, c?.password);
  } else if (credentials && typeof credentials === "object") {
    add(credentials.email, credentials.password);
  }

  add(process.env.BIGSHIP_EMAIL, process.env.BIGSHIP_PASSWORD);
  for (let i = 2; i <= 10; i++) {
    add(process.env[`BIGSHIP_EMAIL_${i}`], process.env[`BIGSHIP_PASSWORD_${i}`]);
  }

  if (process.env.BIGSHIP_ACCOUNTS) {
    try {
      const parsed = JSON.parse(process.env.BIGSHIP_ACCOUNTS);
      if (Array.isArray(parsed)) {
        for (const c of parsed) add(c?.email, c?.password);
      }
    } catch {
      // Support "email1:pass1;email2:pass2" fallback format
      for (const pair of process.env.BIGSHIP_ACCOUNTS.split(";")) {
        const idx = pair.indexOf(":");
        if (idx > 0) add(pair.slice(0, idx), pair.slice(idx + 1));
      }
    }
  }

  return accounts;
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
    const scans = [];

    if (Array.isArray(pkg.trackingStates)) {
      for (const st of pkg.trackingStates) {
        const stateScans = Array.isArray(st.scans) ? st.scans : [];
        for (const sc of stateScans) {
          scans.push({
            status: sc.scan || st.label || rawStatus,
            statusCategory: normalizeCategory(sc.scan || st.label, sc.scanType || statusType),
            remarks: sc.scanNslRemark || "",
            location: sc.scannedLocation || sc.cityLocation || "",
            timestamp: sc.scanDateTime || sc.scanDate || st.scanDateTime || pkg.status.statusDateTime || null,
            source: "delhivery-public",
          });
        }
        if (!stateScans.length && st.label) {
          scans.push({
            status: st.label,
            statusCategory: normalizeCategory(st.label),
            remarks: "",
            location: pkg.dispatchCenterId || "",
            timestamp: st.scanDateTime || st.date || null,
            source: "delhivery-public",
          });
        }
      }
    }

    scans.push({
      status: rawStatus,
      statusCategory: normalizeCategory(rawStatus, statusType),
      remarks: pkg.status.instructions || pkg.hqStatus || "",
      location: pkg.dispatchCenterId || "",
      timestamp: pkg.status.statusDateTime || null,
      source: "delhivery-public",
    });

    return {
      found: true,
      courier: "Delhivery",
      awb: pkg.awb || wbn,
      lrNumber: null,
      orderId: pkg.referenceNo || null,
      orderPlacedAt: null,
      expectedDelivery: pkg.promiseDeliveryDate || null,
      status: rawStatus,
      statusCategory: normalizeCategory(rawStatus, statusType),
      remarks: pkg.status.instructions || pkg.hqStatus || "",
      location: pkg.dispatchCenterId || "",
      eventTime: pkg.status.statusDateTime || null,
      deliveryDate: pkg.deliveryDate || pkg.status.statusDateTime || null,
      pickupDate: null,
      attempts: null,
      scans: mergeScans(scans),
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

export async function triggerBigshipPublicSync(awb) {
  const clean = String(awb || "").trim();
  if (!clean) return false;
  try {
    const res = await fetch(`${BIGSHIP_PUBLIC_SYNC_URL}?awb=${encodeURIComponent(clean)}`, {
      headers: {
        Authorization: BIGSHIP_PUBLIC_SYNC_TOKEN,
        Origin: "https://app.bigship.direct",
        Referer: "https://app.bigship.direct/",
        "User-Agent": DELHIVERY_UA,
      },
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function trackBigshipPublicSingle(trackingId, options = {}) {
  const clean = String(trackingId || "").trim();
  if (!clean) return null;

  if (options.reinitiate) {
    await triggerBigshipPublicSync(clean);
  }

  const guess = guessCourier(clean);
  const trackTypes = guess === "BIGSHIP" ? ["lr", "awb"] : ["awb", "lr"];

  for (const trackType of trackTypes) {
    try {
      const url = `${BIGSHIP_PUBLIC_TRACK_URL}?track_segment=domestic&track_type=${trackType}&track_value=${encodeURIComponent(clean)}`;
      const res = await fetch(url, {
        headers: {
          Origin: "https://app.bigship.direct",
          Referer: "https://app.bigship.direct/",
          "User-Agent": DELHIVERY_UA,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const data = json?.data;
      if (!json?.success || !data) continue;

      const checkpoints = Array.isArray(data.checkpoints) ? data.checkpoints : [];
      const scans = checkpoints.map((cp) => ({
        status: cp.order_status || cp.tag || "Update",
        statusCategory: normalizeCategory(cp.order_status || cp.tag),
        remarks: cp.message || "",
        location: cp.location || "",
        timestamp: cp.checkpoint_time || null,
        source: "bigship-public",
      }));

      if (data.order_place_time) {
        scans.push({
          status: "Order Placed",
          statusCategory: "PICKUP_SCHEDULED",
          remarks: data.CustomGlobalOrderId ? `Order ID: ${data.CustomGlobalOrderId}` : "Order placed on Bigship",
          location: "",
          timestamp: data.order_place_time,
          source: "bigship-public",
        });
      }

      const merged = mergeScans(scans);
      const latestCp = checkpoints[0] || merged[0] || {};
      const rawStatus = data.order_status || data.tag || latestCp.order_status || "In Transit";
      const statusCategory = normalizeCategory(rawStatus);

      return {
        found: true,
        courier: data.courier_name ? `Bigship (${data.courier_name})` : "Bigship",
        awb: data.tracking_number || (trackType === "awb" ? clean : null),
        lrNumber: trackType === "lr" ? clean : null,
        orderId: data.CustomGlobalOrderId ? String(data.CustomGlobalOrderId) : null,
        orderPlacedAt: data.order_place_time || null,
        expectedDelivery: data.date_expected_delivery || data.date_promised_delivery || null,
        status: rawStatus,
        statusCategory,
        remarks: latestCp.message || latestCp.remarks || rawStatus,
        location: latestCp.location || "",
        eventTime: data.latest_checkpoint_time || latestCp.checkpoint_time || data.order_place_time || null,
        deliveryDate: statusCategory === "DELIVERED" ? data.latest_checkpoint_time || null : null,
        pickupDate: null,
        attempts: null,
        scans: merged,
        rawMeta: {
          masterOrderId: data.CustomGlobalOrderId ? String(data.CustomGlobalOrderId) : null,
          courierName: data.courier_name || null,
          expectedDelivery: data.date_expected_delivery || null,
          promisedDelivery: data.date_promised_delivery || null,
          lastScanSync: data.last_scan || null,
        },
      };
    } catch {
      continue;
    }
  }

  return null;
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

async function fetchBigshipMatchesForAccount(targetIds, account) {
  const matched = new Map();
  if (!account?.email || !account?.password || !targetIds.length) return matched;

  const remaining = new Set(targetIds.map((id) => String(id).trim()));
  let token;
  try {
    token = await loginBigship(account.email, account.password);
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
            const accountScans = [];
            if (order.orderDate || order.createdAt) {
              accountScans.push({
                status: "Order Created",
                statusCategory: "PICKUP_SCHEDULED",
                remarks: `Order ID: ${order.MasterCustomOrderId || order.orderId || ""}`.trim(),
                location: order.consignor?.city || "",
                timestamp: order.orderDate || order.createdAt,
                source: "bigship-account",
              });
            }
            if (transit.date_pickup) {
              accountScans.push({
                status: "Picked Up",
                statusCategory: "IN_TRANSIT",
                remarks: "Shipment picked up",
                location: order.consignor?.city || "",
                timestamp: transit.date_pickup,
                source: "bigship-account",
              });
            }
            if (transit.date_delivery) {
              accountScans.push({
                status: rawStatus,
                statusCategory: normalizeCategory(rawStatus),
                remarks: transit.courier_remarks || rawStatus,
                location: loc,
                timestamp: transit.date_delivery,
                source: "bigship-account",
              });
            }

            matched.set(key, {
              found: true,
              courier: order.courierName ? `Bigship (${order.courierName})` : "Bigship",
              awb: order.awb_number || null,
              lrNumber: order.lr_number || null,
              orderId: String(order.MasterCustomOrderId || order.orderId || "") || null,
              orderPlacedAt: order.orderDate || order.createdAt || null,
              expectedDelivery: null,
              status: rawStatus,
              statusCategory: normalizeCategory(rawStatus),
              remarks: transit.courier_remarks || rawStatus,
              location: loc,
              eventTime: transit.date_delivery || order.updatedAt || order.OrderPlaceUpdatedAt || null,
              deliveryDate: transit.date_delivery || null,
              pickupDate: transit.date_pickup || null,
              attempts: transit.total_attempts || null,
              scans: mergeScans(accountScans),
              rawMeta: {
                masterOrderId: order.MasterCustomOrderId || null,
                orderId: order.orderId || null,
                invoiceNo: order.InvoiceNo || null,
                courierName: order.courierName || null,
                consigneeName: order.consignee?.companyName || null,
                paymentMode: order.payment_mode || null,
                weight: order.totalWeight ? `${order.totalWeight} ${order.WeightUnit || "kg"}` : null,
                bigshipAccount: account.email,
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

export async function fetchBigshipMatches(targetIds, credentials = null) {
  const accounts = getBigshipAccounts(credentials);
  const combined = new Map();
  if (!accounts.length || !targetIds.length) return combined;

  let remainingIds = targetIds.map((id) => String(id).trim()).filter(Boolean);
  for (const account of accounts) {
    if (!remainingIds.length) break;
    const foundMap = await fetchBigshipMatchesForAccount(remainingIds, account);
    for (const [k, v] of foundMap.entries()) {
      combined.set(k, v);
    }
    remainingIds = remainingIds.filter((id) => !combined.has(id));
  }

  return combined;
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
  const publicBigshipMap = new Map();

  // 1. Try Delhivery public API for 13-15 digit AWBs (or non-Bigship-only IDs)
  const delhiveryCandidates = trackingIds.filter((id) => guessCourier(id) !== "BIGSHIP");
  await runWithConcurrency(delhiveryCandidates, 5, async (id) => {
    const res = await trackDelhiverySingle(id);
    if (res?.found) delhiveryMap.set(id, res);
  });

  // 2. Try Bigship Public Tracking API (show-tracking) for ALL IDs to obtain full checkpoint scan timestamps
  await runWithConcurrency(trackingIds, 5, async (id) => {
    const res = await trackBigshipPublicSingle(id, { reinitiate: Boolean(options.reinitiate) });
    if (res?.found) publicBigshipMap.set(id, res);
  });

  // 3. Query authenticated Bigship accounts (for LR -> Order ID / AWB mapping, invoice metadata, and fallback)
  const authBigshipIds = trackingIds.filter(
    (id) => !delhiveryMap.has(id) || publicBigshipMap.has(id)
  );
  const accountBigshipMap = await fetchBigshipMatches(authBigshipIds, options.bigshipCredentials);

  // If authenticated Bigship gave us an AWB for an LR number that public tracking didn't find yet, fetch public checkpoints by AWB
  const extraAwbLookups = [];
  for (const id of trackingIds) {
    const acct = accountBigshipMap.get(id);
    if (acct?.awb && (!publicBigshipMap.has(id) || !(publicBigshipMap.get(id)?.scans?.length > 1))) {
      extraAwbLookups.push({ id, awb: acct.awb });
    }
  }
  await runWithConcurrency(extraAwbLookups, 4, async ({ id, awb }) => {
    const pub = await trackBigshipPublicSingle(awb, { reinitiate: Boolean(options.reinitiate) });
    if (pub?.found) {
      publicBigshipMap.set(id, pub);
    }
  });

  const results = new Map();
  for (const id of trackingIds) {
    const dlv = delhiveryMap.get(id);
    const pub = publicBigshipMap.get(id);
    const acct = accountBigshipMap.get(id);

    if (dlv || pub || acct) {
      const primary = dlv || pub || acct;
      const mergedScans = mergeScans(pub?.scans, dlv?.scans, acct?.scans);
      const mergedMeta = {
        ...(acct?.rawMeta || {}),
        ...(pub?.rawMeta || {}),
        ...(dlv?.rawMeta || {}),
      };
      results.set(id, {
        found: true,
        courier: acct?.courier || pub?.courier || dlv?.courier || "Auto",
        awb: dlv?.awb || pub?.awb || acct?.awb || null,
        lrNumber: pub?.lrNumber || acct?.lrNumber || null,
        orderId: pub?.orderId || acct?.orderId || dlv?.orderId || null,
        orderPlacedAt: pub?.orderPlacedAt || acct?.orderPlacedAt || null,
        expectedDelivery: pub?.expectedDelivery || dlv?.expectedDelivery || null,
        status: dlv?.status || pub?.status || acct?.status || "In Transit",
        statusCategory: dlv?.statusCategory || pub?.statusCategory || acct?.statusCategory || "IN_TRANSIT",
        remarks: dlv?.remarks || pub?.remarks || acct?.remarks || "",
        location: dlv?.location || pub?.location || acct?.location || "",
        eventTime: dlv?.eventTime || pub?.eventTime || acct?.eventTime || null,
        deliveryDate: dlv?.deliveryDate || pub?.deliveryDate || acct?.deliveryDate || null,
        pickupDate: acct?.pickupDate || pub?.pickupDate || null,
        attempts: acct?.attempts || null,
        scans: mergedScans,
        rawMeta: Object.keys(mergedMeta).length ? mergedMeta : null,
      });
    } else {
      results.set(id, {
        found: false,
        courier: guessCourier(id) === "DELHIVERY" ? "Delhivery" : "Bigship",
        awb: null,
        lrNumber: null,
        orderId: null,
        orderPlacedAt: null,
        expectedDelivery: null,
        status: "Not Found",
        statusCategory: "NOT_FOUND",
        remarks: "Tracking ID not found in Delhivery or Bigship (public & configured accounts)",
        location: "",
        eventTime: null,
        deliveryDate: null,
        pickupDate: null,
        attempts: null,
        scans: [],
        rawMeta: null,
      });
    }
  }
  return results;
}

export async function syncShipmentsInDb(collections, options = {}) {
  const { shipments, logs } = collections;
  const forceAll = Boolean(options.forceAll);
  const onlyFailed = Boolean(options.onlyFailed);
  const targetIds =
    Array.isArray(options.trackingIds) && options.trackingIds.length
      ? options.trackingIds.map((v) => String(v).trim())
      : null;

  const query = {};
  if (targetIds) {
    query.trackingId = { $in: targetIds };
  } else if (onlyFailed) {
    query.$or = [
      { statusCategory: { $in: ["NOT_FOUND", "PENDING", "UNDELIVERED"] } },
      { lastAttemptFailed: true },
    ];
  } else if (!forceAll) {
    query.statusCategory = { $nin: ["DELIVERED", "CANCELLED"] };
  }

  const docs = await shipments.find(query).toArray();
  if (!docs.length && !targetIds && !forceAll) {
    const total = await shipments.countDocuments();
    const note = onlyFailed
      ? "No failed or pending shipments to retry"
      : total === 0
      ? "No shipments in database"
      : "All shipments already Delivered/Cancelled";
    const runLog = {
      source: options.source || "manual",
      checked: 0,
      updated: 0,
      failed: 0,
      changes: [],
      note,
      ranAt: new Date(),
    };
    await logs.insertOne(runLog);
    return runLog;
  }

  const reinitiate = Boolean(options.reinitiate || onlyFailed || (targetIds && targetIds.length <= 20));
  const trackedMap = await trackShipmentsBatch(docs, { ...options, reinitiate });
  const now = new Date();
  const changes = [];
  let updatedCount = 0;
  let failedCount = 0;

  for (const doc of docs) {
    const info = trackedMap.get(String(doc.trackingId).trim());
    if (!info) continue;

    const effectiveFound = info.found;
    const prevStatus = doc.status || "Pending";
    const prevRemarks = doc.remarks || "";
    const prevCategory = doc.statusCategory || "PENDING";

    const nextStatus = effectiveFound
      ? info.status
      : doc.status && doc.status !== "Pending"
      ? doc.status
      : info.status;
    const nextCategory = effectiveFound
      ? info.statusCategory
      : doc.status && doc.status !== "Pending"
      ? prevCategory
      : info.statusCategory;
    const nextRemarks = effectiveFound ? info.remarks : doc.remarks || info.remarks;

    const statusChanged =
      effectiveFound &&
      (prevStatus !== nextStatus ||
        prevCategory !== nextCategory ||
        (nextRemarks && nextRemarks !== prevRemarks));

    const mergedScans = mergeScans(info.scans, doc.scans);
    const prevRetries = Number(doc.retryCount) || 0;

    if (!effectiveFound) {
      failedCount++;
    }

    const updateDoc = {
      $set: {
        courier: info.courier || doc.courier,
        awb: info.awb || doc.awb || null,
        lrNumber: info.lrNumber || doc.lrNumber || null,
        orderId: info.orderId || doc.orderId || null,
        orderPlacedAt: info.orderPlacedAt || doc.orderPlacedAt || null,
        expectedDelivery: info.expectedDelivery || doc.expectedDelivery || null,
        status: nextStatus,
        statusCategory: nextCategory,
        remarks: nextRemarks,
        location: info.location || doc.location || "",
        eventTime: info.eventTime || doc.eventTime || null,
        deliveryDate: info.deliveryDate || doc.deliveryDate || null,
        pickupDate: info.pickupDate || doc.pickupDate || null,
        attempts: info.attempts || doc.attempts || null,
        scans: mergedScans,
        rawMeta: info.rawMeta ? { ...(doc.rawMeta || {}), ...info.rawMeta } : doc.rawMeta || null,
        lastCheckedAt: now,
        lastAttemptedAt: now,
        lastAttemptFailed: !effectiveFound,
        lastError: effectiveFound ? null : info.remarks || "Tracking lookup returned no match",
        retryCount: effectiveFound ? prevRetries : prevRetries + 1,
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
    } else if (!effectiveFound) {
      updateDoc.$push = {
        history: {
          status: "Retry Failed",
          statusCategory: nextCategory,
          remarks: info.remarks || "Could not locate tracking ID on Delhivery/Bigship",
          location: doc.location || "",
          eventTime: now.toISOString(),
          recordedAt: now,
        },
      };
    }

    await shipments.updateOne({ _id: doc._id }, updateDoc);
  }

  const runLog = {
    source: options.source || "manual",
    checked: docs.length,
    updated: updatedCount,
    failed: failedCount,
    changes,
    ranAt: now,
  };
  await logs.insertOne(runLog);
  return runLog;
}
