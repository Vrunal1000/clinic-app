import { ArrowRight, LogOut } from "lucide-react";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApiError, currentUser } from "../../lib/api";
import { staffHost } from "../../lib/middleware";
import { sessionName } from "../../lib/session";
import { Brand } from "../brand";
import { canManage } from "./tariffs/review";

export const metadata = { title: "Staff dashboard" };

export default async function Dashboard() {
  if (!staffHost((await headers()).get("host"))) notFound();
  const token = (await cookies()).get(sessionName())?.value;
  if (!token) redirect("/login");
  const user = await currentUser(token).catch((error: unknown) => {
    if (error instanceof ApiError && [401, 403].includes(error.status)) redirect("/login?error=expired");
    return null;
  });
  return (
    <div className="wrap dashboard">
      <header className="mast">
        <Brand />
        <form method="post" action="/dashboard/logout">
          <button className="text-link">Sign out <LogOut size={17} /></button>
        </form>
      </header>
      <main>
        <p className="eyebrow">Staff dashboard</p>
        {user ? (
          <>
            <h1>Welcome, {user.full_name}</h1>
            <h2>Account details</h2>
            <dl>
              <div><dt>Email address</dt><dd>{user.email}</dd></div>
              <div><dt>Role</dt><dd className="role">{user.role.replaceAll("_", " ")}</dd></div>
              {user.establishment_id && <div><dt>Clinic ID</dt><dd>{user.establishment_id}</dd></div>}
            </dl>
            {user.establishment_id && (
              <div className="actions">
                {user.role === "clinic_owner" && <Link className="button" href="/dashboard/clinic">Edit clinic website</Link>}
                <Link className="button" href="/dashboard/appointments">Appointment and callback requests</Link>
                {user.role !== "superadmin" && <Link className="button" href="/dashboard/billing">Bills and estimates</Link>}
              </div>
            )}
            {canManage(user.role) && (
              <div className="actions">
                <Link className="button" href="/dashboard/tariffs">
                  Manage tariffs <ArrowRight size={18} aria-hidden />
                </Link>
                <p>Import a rate card, resume review or publish a draft.</p>
              </div>
            )}
          </>
        ) : (
          <>
            <h1>We couldn’t load your account.</h1>
            <p>Please check your connection and try again shortly.</p>
            <form action="/dashboard"><button className="button">Try again</button></form>
          </>
        )}
      </main>
    </div>
  );
}
