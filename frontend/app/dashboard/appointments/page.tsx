import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { apiBase } from "../../../lib/api";
import type { components } from "../../../lib/generated";
import { staffHost } from "../../../lib/middleware";
import { sessionName } from "../../../lib/session";

export const metadata = { title: "Appointment requests", robots: { index: false, follow: false } };

type Inbox = components["schemas"]["AppointmentPage"];
type Params = { page?: string | string[]; result?: string | string[] };
const labels = { new: "New", contacted: "Contacted", closed: "Closed" } as const;
const limit = 20;
const received = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
});

async function load(token: string, page: number) {
  const url = `${apiBase}/appointments?limit=${limit}&offset=${(page - 1) * limit}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    redirect: "error", signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (response?.status === 401) redirect("/login?error=expired");
  if (response?.status === 403) notFound();
  if (!response?.ok) return null;
  return response.json().catch(() => null) as Promise<Inbox | null>;
}

export default async function Appointments({ searchParams }: { searchParams: Promise<Params> }) {
  if (!staffHost((await headers()).get("host"))) notFound();
  const token = (await cookies()).get(sessionName())?.value;
  if (!token || !/^[\w.~+/-]+=*$/.test(token)) redirect("/login");
  const { page: raw, result } = await searchParams;
  const page = typeof raw === "string" && /^[1-9]\d{0,7}$/.test(raw) ? Number(raw) : 1;
  const data = await load(token, page);
  const pages = data && Math.max(1, Math.ceil(data.total / limit));
  if (pages && page > pages) redirect(`/dashboard/appointments?page=${pages}`);

  return (
    <main className="wrap dashboard">
      <Link className="text-link" href="/dashboard">← Staff dashboard</Link>
      <h1>Appointment requests</h1>
      <p>All times are in IST. Requests are deleted after 180 days.</p>
      {!data ? (
        <p role="alert">We couldn’t load the inbox. <a className="text-link" href={`?page=${page}`}>Try again</a></p>
      ) : (
        <>
          {result === "saved" && <p role="status">Status saved.</p>}
          {result === "changed" && <p role="alert">That request changed or expired. Check the current list.</p>}
          {result === "failed" && <p role="alert">We couldn’t confirm the change. Check the status before retrying.</p>}
          {!data.total && <p>No appointment or callback requests yet.</p>}
          {data.items.map((item) => (
            <article key={item.id} className="my-5 rounded-xl border border-slate-300 p-4">
              <h2 className="break-words">{item.name}</h2>
              <p>{item.request_type === "callback" ? "Callback" : "Appointment"} · {labels[item.status]}</p>
              <a className="text-link" href={`tel:+91${item.mobile}`}>+91 {item.mobile}</a>
              <p>Received: <time dateTime={item.created_at}>{received.format(new Date(item.created_at))}</time></p>
              {(item.preferred_date || item.preferred_time) && (
                <p>Preferred: {item.preferred_date ?? "Any date"} · {item.preferred_time?.slice(0, 5) ?? "Any time"}</p>
              )}
              <form method="post" action="/dashboard/appointments/status" className="mt-3 flex flex-wrap items-center gap-3">
                <input type="hidden" name="id" value={item.id} />
                <input type="hidden" name="page" value={page} />
                <input type="hidden" name="expected_status" value={item.status} />
                <label htmlFor={`status-${item.id}`}>Status<span className="sr-only"> for {item.name}</span></label>
                <select name="status" id={`status-${item.id}`} defaultValue={item.status}
                  className="min-h-11 rounded-md border border-slate-500 p-2">
                  {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button className="button">Save status<span className="sr-only"> for {item.name}</span></button>
              </form>
            </article>
          ))}
          {pages && pages > 1 && (
            <nav aria-label="Inbox pages" className="flex flex-wrap items-center gap-4">
              {page > 1 && <a className="text-link" href={`?page=${page - 1}`}>Previous</a>}
              <span>Page {page} of {pages}</span>
              {page < pages && <a className="text-link" href={`?page=${page + 1}`}>Next</a>}
            </nav>
          )}
        </>
      )}
    </main>
  );
}
