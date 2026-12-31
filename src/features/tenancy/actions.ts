"use server";

import { z } from "zod";
import { dbFailure, done, fail, goTo, type ActionState } from "@/lib/action";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";
import { userClient } from "@/lib/supabase/server";
import { newPassword, PASSWORD_MAX, username } from "./credentials";
import { requireUser } from "./session";

const appOrigin = () => originFor("app", env.NEXT_PUBLIC_ROOT_DOMAIN);
const signInInput = z.object({ email: z.email().transform((v) => v.toLowerCase()), password: z.string().min(1).max(PASSWORD_MAX) });
const signUpInput = z.object({ email: username, password: newPassword });
const INVITE = /^\/invite\/[a-f0-9]{64}$/;
const safeNext = (value: FormDataEntryValue | null): `/${string}` =>
  typeof value === "string" && INVITE.test(value) ? (value as `/${string}`) : "/";

export async function signIn(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = signInInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail("Email or password is incorrect.");
  const { error } = await (await userClient()).auth.signInWithPassword(parsed.data);
  if (error) return fail(error.code === "email_not_confirmed" ? "Confirm your email address first." : "Email or password is incorrect.");
  return goTo(safeNext(form.get("next")));
}

export async function signUp(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = signUpInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(parsed.error.issues.map((i) => i.message).join(" "));
  const next = encodeURIComponent(safeNext(form.get("next")));
  const { error } = await (await userClient()).auth.signUp({ ...parsed.data, options: { emailRedirectTo: `${appOrigin()}/auth/confirm?next=${next}` } });
  if (error) {
    console.error("sign_up_failed", error.code);
    return fail(error.status === 429 ? "Too many attempts. Try again later." : "The account could not be created.");
  }
  return done("Check your email for a confirmation link. If you already have an account, sign in instead.");
}

export async function requestPasswordReset(_: ActionState, form: FormData): Promise<ActionState> {
  const email = z.email().safeParse(form.get("email"));
  if (!email.success) return fail("Enter a valid email address.");
  const { error } = await (await userClient()).auth.resetPasswordForEmail(email.data, { redirectTo: `${appOrigin()}/auth/confirm?next=/reset-password` });
  if (error) console.error("password_reset_failed", error.code);
  return done("If this email has an account, a reset link is on its way.");
}

export async function updatePassword(_: ActionState, form: FormData): Promise<ActionState> {
  const password = newPassword.safeParse(form.get("password"));
  if (!password.success) return fail(password.error.issues.map((i) => i.message).join(" "));
  const { db } = await requireUser();
  const { error } = await db.auth.updateUser({ password: password.data });
  if (error) return fail("The password could not be changed. Choose a different one.");
  return goTo("/");
}

export async function signOut(): Promise<ActionState> {
  await (await userClient()).auth.signOut();
  return goTo("/login");
}

const onboarding = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
  facility: z.string().regex(/^[a-z_]+:[a-z_]+$/),
  systems: z.array(z.enum(["allopathy", "ayurveda", "homoeopathy", "unani", "siddha", "yoga_naturopathy"])).min(1),
  beds: z.coerce.number().int().min(0).max(10000),
});

export async function createTenant(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = onboarding.safeParse({ ...Object.fromEntries(form), systems: form.getAll("systems") });
  if (!parsed.success) return fail("Check the name, web address and systems of medicine. The address needs 3 to 40 letters, numbers or hyphens.");
  const { name, slug, facility, systems, beds } = parsed.data;
  const [type, subtype] = facility.split(":");
  if (type === "hospital" && beds < 1) return fail("Enter the number of in-patient beds.");
  const { db } = await requireUser();
  const { error } = await db.rpc("create_tenant", { p_slug: slug, p_name: name, p_type: type, p_subtype: subtype, p_systems: systems, p_beds: type === "hospital" ? beds : 0 });
  if (error) return error.code === "23505" ? fail("This web address is taken.") : dbFailure(error);
  return goTo(`/t/${slug}`);
}

export async function acceptInvite(token: string): Promise<ActionState> {
  const { db } = await requireUser();
  const { error } = await db.rpc("accept_invite", { p_token: token });
  if (error) return dbFailure(error);
  return goTo("/");
}
