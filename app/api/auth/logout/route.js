import { AUTH_COOKIE_NAME } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";

export async function OPTIONS(request) {
  return handleOptions(request);
}

export async function POST(request) {
  const response = jsonWithCors(request, { ok: true });
  response.cookies.set(AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
