import { AUTH_COOKIE_NAME, signSessionToken, verifyCredentials } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";

export async function OPTIONS(request) {
  return handleOptions(request);
}

export async function POST(request) {
  try {
    const body = await request.json();
    const username = body?.username || "";
    const password = body?.password || "";

    if (!verifyCredentials(username, password)) {
      return jsonWithCors(
        request,
        { ok: false, error: "Invalid ID or password" },
        { status: 401 }
      );
    }

    const token = signSessionToken(String(username).trim());
    const response = jsonWithCors(request, {
      ok: true,
      user: { username: String(username).trim() },
      token,
    });

    const isHttps =
      request.headers.get("x-forwarded-proto") === "https" ||
      String(request.url || "").startsWith("https://");

    response.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });

    return response;
  } catch (err) {
    return jsonWithCors(
      request,
      { ok: false, error: err?.message || "Login failed" },
      { status: 500 }
    );
  }
}
