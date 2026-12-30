"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { todayInIndia } from "@/features/compliance/rules";
import { getStorefront } from "@/features/storefront/data";
import { env } from "@/lib/env";
import { classifyHost } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/server";

export type AppointmentState = { status: "idle" | "sent" | "invalid" | "limited" | "failed"; whatsappUrl?: string };

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().transform((v) => v.replace(/[\s-]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "")).pipe(z.string().regex(/^[6-9]\d{9}$/)),
  date: z.union([z.literal(""), z.iso.date()]),
  time: z.enum(["any", "morning", "afternoon", "evening"]),
  kind: z.enum(["appointment", "callback"]),
  consent: z.literal("on"),
});

export async function requestAppointment(_: AppointmentState, form: FormData): Promise<AppointmentState> {
  // Hidden field that people never fill in. Report success so bots learn nothing.
  if (form.get("website")) return { status: "sent" };

  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "invalid" };
  const input = parsed.data;
  const today = todayInIndia();
  if (input.date && (input.date < today || Date.parse(input.date) > Date.parse(today) + 180 * 86_400_000)) return { status: "invalid" };

  try {
    // The tenant comes from the hostname, never from form input.
    const requestHeaders = await headers();
    const target = classifyHost(requestHeaders.get("host") ?? "", env.NEXT_PUBLIC_ROOT_DOMAIN);
    const site = target.kind === "site" ? await getStorefront(target.host) : null;
    if (!site) return { status: "failed" };

    const salt = process.env.RATE_LIMIT_SALT;
    if (!salt) throw new Error("RATE_LIMIT_SALT is not set");
    const ip = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const key = (scope: string, value: string) => `${scope}:${createHmac("sha256", salt).update(value).digest("hex")}`;
    const db = serviceClient();
    const limits = [
      [key("appt-ip", ip), 8, 3600],
      [key("appt-phone", `${site.tenant.id}:${input.phone}`), 3, 3600],
      [`appt-tenant:${site.tenant.id}`, 200, 3600],
    ] as const;
    for (const [p_key, p_max, p_seconds] of limits) {
      const { data, error } = await db.rpc("hit_rate_limit", { p_key, p_max, p_seconds });
      if (error) throw error;
      if (!data) return { status: "limited" };
    }

    const { error } = await db.from("appointments").insert({
      tenant_id: site.tenant.id,
      name: input.name,
      phone: input.phone,
      preferred_date: input.date || null,
      preferred_time: input.time,
      kind: input.kind,
      consent_at: new Date().toISOString(),
    });
    if (error) throw error;

    const message = [
      input.kind === "callback" ? "Callback request" : "Appointment request",
      `Name: ${input.name}`,
      input.date && `Date: ${input.date}`,
      `Time: ${input.time}`,
    ].filter(Boolean).join("\n");
    return {
      status: "sent",
      whatsappUrl: site.tenant.whatsapp ? `https://wa.me/${site.tenant.whatsapp}?text=${encodeURIComponent(message)}` : undefined,
    };
  } catch (error) {
    // Log the cause without patient details.
    console.error("appointment_request_failed", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return { status: "failed" };
  }
}
