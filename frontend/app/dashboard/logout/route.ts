import { sessionRedirect, validOrigin } from "../../../lib/session";

export async function POST(request: Request) {
  if (!validOrigin(request)) return new Response(null, { status: 403 });
  return sessionRedirect("/login", "");
}
