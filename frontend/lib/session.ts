import "server-only";
import { NextResponse } from "next/server";
import { staffHost } from "./middleware";

export function sessionName() {
  return process.env.NODE_ENV === "production" ? "__Host-clinic-session" : "clinic-session";
}

export function validOrigin(request: Request) {
  const host = request.headers.get("host")?.toLowerCase() || "";
  if (!staffHost(host)) return false;
  const protocol = process.env.NODE_ENV === "production" ? "https" : "http";
  return request.headers.get("origin") === `${protocol}://${host}`;
}

export function sessionRedirect(path: string, token?: string, seconds = 0) {
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "private, no-store" },
  });
  if (token !== undefined) {
    response.cookies.set(sessionName(), token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: seconds,
    });
  }
  return response;
}
