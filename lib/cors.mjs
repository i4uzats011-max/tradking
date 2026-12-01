import { NextResponse } from "next/server";

export function corsHeaders(request) {
  const origin = request?.headers?.get("origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin === "null" ? "*" : origin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Cron-Secret",
    "Access-Control-Allow-Credentials": "true",
  };
}

export function jsonWithCors(request, data, init = {}) {
  const headers = {
    ...corsHeaders(request),
    ...(init.headers || {}),
  };
  return NextResponse.json(data, { ...init, headers });
}

export function handleOptions(request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}
