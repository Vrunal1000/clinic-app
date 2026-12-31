import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApiError, currentUser } from "../../../lib/api";
import { staffHost } from "../../../lib/middleware";
import { sessionName } from "../../../lib/session";
import { Brand } from "../../brand";
import { canManage } from "../tariffs/review";
import { Workspace } from "./workspace";
import styles from "./billing.module.css";

export const metadata = { title: "Bills and estimates", robots: { index: false, follow: false } };

export default async function Billing() {
  if (!staffHost((await headers()).get("host"))) notFound();
  const token = (await cookies()).get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) redirect("/login");
  const user = await currentUser(token).catch((error: unknown) => {
    if (error instanceof ApiError && [401, 403].includes(error.status)) redirect("/login?error=expired");
    return null;
  });
  if (user && (!user.establishment_id || (!canManage(user.role) && user.role !== "staff"))) notFound();
  return (
    <div className={`wrap ${styles.workspace}`}>
      <a className="skip" href="#billing">Skip to billing</a>
      <header className="mast">
        <Brand />
        <Link className="text-link" href="/dashboard">← Dashboard</Link>
      </header>
      <main id="billing">
        <h1>Bills and estimates</h1>
        {user?.establishment_id ? (
          <Workspace key={`${user.id}:${user.establishment_id}`} manager={canManage(user.role)}
            scope={{ userId: user.id, clinicId: user.establishment_id }} />
        ) : (
          <form action="/dashboard/billing">
            <p role="alert">We couldn’t check your account.</p>
            <button className="button">Try again</button>
          </form>
        )}
      </main>
    </div>
  );
}
