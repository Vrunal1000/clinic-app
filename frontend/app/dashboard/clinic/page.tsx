import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApiError, currentUser } from "../../../lib/api";
import { staffHost } from "../../../lib/middleware";
import { sessionName } from "../../../lib/session";
import { Brand } from "../../brand";
import { Editor } from "./editor";
import styles from "./editor.module.css";

export const metadata = { title: "Edit clinic website", robots: { index: false, follow: false } };

export default async function Clinic() {
  if (!staffHost((await headers()).get("host"))) notFound();
  const token = (await cookies()).get(sessionName())?.value;
  if (!token) redirect("/login");
  const user = await currentUser(token).catch((error: unknown) => {
    if (error instanceof ApiError && [401, 403].includes(error.status)) redirect("/login?error=expired");
    return null;
  });
  if (user && (user.role !== "clinic_owner" || !user.establishment_id)) notFound();
  return (
    <div className="wrap">
      <a className="skip" href="#clinic">Skip to editor</a>
      <header className="mast">
        <Brand />
        <Link className="text-link" href="/dashboard">← Dashboard</Link>
      </header>
      <main className={styles.editor} id="clinic">
        <h1>Clinic website</h1>
        {user ? <Editor /> : (
          <form action="/dashboard/clinic">
            <p>Couldn’t check your account.</p>
            <button>Try again</button>
          </form>
        )}
      </main>
    </div>
  );
}
