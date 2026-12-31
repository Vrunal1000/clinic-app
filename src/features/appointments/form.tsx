"use client";

import { startTransition, useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Dictionary } from "@/features/storefront/dictionary";
import { requestAppointment, type AppointmentState } from "./actions";

const field = "block space-y-1 text-sm font-medium";
const select = "h-10 w-full rounded-md border bg-background px-3 text-base font-normal";

export function AppointmentForm({ t, minDate }: { t: Dictionary; minDate: string }) {
  const [state, action, pending] = useActionState<AppointmentState, FormData>(requestAppointment, { status: "idle" });

  if (state.status === "sent") {
    return (
      <div role="status" className="space-y-4 rounded-lg border bg-card p-6">
        <p className="text-lg font-semibold">{t.sent}</p>
        {state.whatsappUrl && (
          <a className="inline-flex min-h-11 items-center rounded-md bg-emerald-800 px-4 font-medium text-white" href={state.whatsappUrl} target="_blank" rel="noopener noreferrer">
            {t.whatsapp}
          </a>
        )}
      </div>
    );
  }

  return (
    <form action={action}
      onSubmit={(event) => {
        // Submitting by hand stops React clearing the fields when the server rejects them.
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (!pending) startTransition(() => action(data));
      }}
      className="grid gap-4 rounded-lg border bg-card p-6 sm:grid-cols-2">
      <label className={field}><span>{t.name}</span><Input name="name" autoComplete="name" required minLength={2} maxLength={120} /></label>
      <label className={field}><span>{t.mobile} ({t.mobileHint})</span><Input name="phone" type="tel" inputMode="tel" autoComplete="tel-national" required maxLength={16} /></label>
      <label className={field}><span>{t.requestType}</span>
        <select name="kind" className={select}><option value="appointment">{t.appointment}</option><option value="callback">{t.callback}</option></select>
      </label>
      <label className={field}><span>{t.date}</span><Input name="date" type="date" min={minDate} /></label>
      <label className={field}><span>{t.time}</span>
        <select name="time" className={select}>
          {(["any", "morning", "afternoon", "evening"] as const).map((v) => <option key={v} value={v}>{t[v]}</option>)}
        </select>
      </label>
      <div hidden><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <label className="flex items-start gap-3 text-sm sm:col-span-2">
        <input type="checkbox" name="consent" required className="mt-0.5 size-5 shrink-0" /><span>{t.consent}</span>
      </label>
      <div className="space-y-3 sm:col-span-2">
        {state.status !== "idle" && <p role="alert" className="text-sm font-medium text-red-700">{t[state.status]}</p>}
        <Button type="submit" disabled={pending} className="min-h-11 px-6">{pending ? t.sending : t.send}</Button>
      </div>
    </form>
  );
}
