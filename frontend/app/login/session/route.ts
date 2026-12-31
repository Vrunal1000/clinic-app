import { ApiError, authenticate } from "../../../lib/api";
import { sessionRedirect, validOrigin } from "../../../lib/session";

export async function POST(request: Request) {
  if (!validOrigin(request)) return new Response(null, { status: 403 });
  const form = await request.formData().catch(() => null);
  const email = form?.get("email");
  const password = form?.get("password");
  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
    return sessionRedirect("/login?error=credentials");
  }
  try {
    const { access_token, expires_in } = await authenticate(email.trim(), password);
    if (!access_token || !Number.isSafeInteger(expires_in) || expires_in <= 0) {
      return sessionRedirect("/login?error=unavailable");
    }
    return sessionRedirect("/dashboard", access_token, expires_in);
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 503;
    if (status === 429) return sessionRedirect("/login?error=limit");
    return sessionRedirect([401, 403, 422].includes(status) ? "/login?error=credentials" : "/login?error=unavailable");
  }
}
