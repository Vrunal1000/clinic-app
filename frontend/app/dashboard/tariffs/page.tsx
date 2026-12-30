import { ArrowLeft, LogOut } from "lucide-react";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApiError, currentUser } from "../../../lib/api";
import { staffHost } from "../../../lib/middleware";
import { sessionName } from "../../../lib/session";
import { Brand } from "../../brand";
import { canManage } from "./review";
import { Workspace } from "./workspace";

export const metadata = { title: "Manage tariffs" };

export default async function Tariffs() {
  if (!staffHost((await headers()).get("host"))) notFound();
  const token = (await cookies()).get(sessionName())?.value;
  if (!token) redirect("/login");
  const user = await currentUser(token).catch((error: unknown) => {
    if (error instanceof ApiError && [401, 403].includes(error.status)) redirect("/login?error=expired");
    return null;
  });
  if (user && !canManage(user.role)) notFound();
  return (
    <div className="wrap">
      <a className="skip" href="#tariffs">Skip to tariffs</a>
      <header className="mast">
        <Brand />
        <nav aria-label="Staff">
          <Link href="/dashboard"><ArrowLeft size={17} aria-hidden /> Dashboard</Link>
          <form method="post" action="/dashboard/logout">
            <button className="text-link">Sign out <LogOut size={17} aria-hidden /></button>
          </form>
        </nav>
      </header>
      <main id="tariffs">
        {user ? <Workspace /> : (
          <div className="empty">
            <h1>We couldn’t check your account.</h1>
            <form action="/dashboard/tariffs"><button className="text-link">Try again</button></form>
          </div>
        )}
      </main>
    </div>
  );
}
