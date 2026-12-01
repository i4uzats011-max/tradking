import { extractBearerOrCookie, signSessionToken } from "@/lib/auth.mjs";
import { handleOptions, jsonWithCors } from "@/lib/cors.mjs";

export async function OPTIONS(request) {
  return handleOptions(request);
}

export async function GET(request) {
  const session = extractBearerOrCookie(request);
  if (!session) {
    return jsonWithCors(request, { authenticated: false }, { status: 401 });
  }
  return jsonWithCors(request, {
    authenticated: true,
    user: { username: session.sub },
    token: signSessionToken(session.sub),
  });
}
