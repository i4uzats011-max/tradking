import crypto from "node:crypto";

export const AUTH_COOKIE_NAME = "cargo_tracker_session";
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getSecret() {
  return process.env.AUTH_SECRET || process.env.ADMIN_PASSWORD || "cargo-tracker-default-secret";
}

export function getAdminCredentials() {
  return {
    username: process.env.ADMIN_USER || "admin",
    password: process.env.ADMIN_PASSWORD || "SayCargo@2026",
  };
}

export function verifyCredentials(username, password) {
  const expected = getAdminCredentials();
  const uBuf = Buffer.from(String(username || "").trim());
  const euBuf = Buffer.from(expected.username);
  const pBuf = Buffer.from(String(password || ""));
  const epBuf = Buffer.from(expected.password);
  if (uBuf.length !== euBuf.length || pBuf.length !== epBuf.length) return false;
  return crypto.timingSafeEqual(uBuf, euBuf) && crypto.timingSafeEqual(pBuf, epBuf);
}

export function signSessionToken(username) {
  const payload = {
    sub: username,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac("sha256", getSecret())
    .update(encoded)
    .digest("base64url");
  const sBuf = Buffer.from(sig);
  const eBuf = Buffer.from(expectedSig);
  if (sBuf.length !== eBuf.length || !crypto.timingSafeEqual(sBuf, eBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload?.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerOrCookie(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    const verified = verifySessionToken(token);
    if (verified) return verified;
  }
  const nextCookie = request.cookies?.get?.(AUTH_COOKIE_NAME)?.value;
  if (nextCookie) {
    const verified = verifySessionToken(nextCookie);
    if (verified) return verified;
  }
  const cookieHeader = request.headers.get("cookie") || "";
  const match = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${AUTH_COOKIE_NAME}=`));
  if (match) {
    const rawVal = match.slice(AUTH_COOKIE_NAME.length + 1);
    let raw = rawVal;
    try {
      raw = decodeURIComponent(rawVal);
    } catch {}
    return verifySessionToken(raw);
  }
  return null;
}

export function verifyCronOrAuth(request) {
  const cronSecret = process.env.CRON_SECRET;
  const headerSecret = request.headers.get("x-cron-secret") || "";
  const authHeader = request.headers.get("authorization") || "";
  if (cronSecret) {
    if (headerSecret === cronSecret) return { sub: "cron", isCron: true };
    if (authHeader === `Bearer ${cronSecret}`) return { sub: "cron", isCron: true };
  }
  return extractBearerOrCookie(request);
}
