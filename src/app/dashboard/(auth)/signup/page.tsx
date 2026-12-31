import { ActionForm } from "@/components/action-form";
import { Field, PageTitle } from "@/components/fields";
import { signUp } from "@/features/tenancy/actions";
import { PASSWORD_HINT, PASSWORD_MAX, PASSWORD_MIN, USERNAME_MIN } from "@/features/tenancy/credentials";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <>
      <PageTitle title="Create an account">Your clinic gets a 30-day trial.</PageTitle>
      <ActionForm action={signUp} submit="Create account">
        <input type="hidden" name="next" value={typeof next === "string" ? next : ""} />
        <Field label="Email" name="email" type="email" autoComplete="email" minLength={USERNAME_MIN} hint={`This is your username. At least ${USERNAME_MIN} characters`} required />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} hint={PASSWORD_HINT} required />
      </ActionForm>
      <p className="text-sm"><a className="underline" href="/login">Sign in</a></p>
    </>
  );
}
