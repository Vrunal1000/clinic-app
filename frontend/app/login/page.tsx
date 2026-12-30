import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { staffHost } from "../../lib/middleware";
import type { Query } from "../../lib/storefront";
import { Brand, ClinicArt } from "../brand";
import { LoginForm } from "./login-form";

export const metadata = { title: "Staff sign in" };

const errors = new Map([
  ["credentials", "Email or password not recognised. Check both and try again."],
  ["limit", "Too many attempts. Wait a few minutes before trying again."],
  ["unavailable", "Sign-in is temporarily unavailable. Please try again shortly."],
  ["expired", "Your session has ended. Sign in again to continue."],
]);

export default async function Login({ searchParams }: { searchParams: Promise<Query> }) {
  if (!staffHost((await headers()).get("host"))) notFound();
  const { error } = await searchParams;
  const message = typeof error === "string" && errors.get(error);
  return (
    <main className="staff-main">
      <div className="login-shell">
        <div className="login-image"><ClinicArt /></div>
        <div className="login-panel">
          <Brand />
          <h1>Staff sign in</h1>
          <p>Use your clinic account to open your dashboard.</p>
          {message && <p className="alert" role="alert">{message}</p>}
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
