import { ActionForm } from "@/components/action-form";
import { Field, PageTitle } from "@/components/fields";
import { signIn } from "@/features/tenancy/actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <>
      <PageTitle title="Sign in" />
      {error && <p role="alert" className="text-sm font-medium text-red-700">This link is invalid or has expired.</p>}
      <ActionForm action={signIn} submit="Sign in">
        <input type="hidden" name="next" value={typeof next === "string" ? next : ""} />
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      </ActionForm>
      <p className="flex gap-4 text-sm"><a className="underline" href="/signup">Create an account</a><a className="underline" href="/forgot-password">Forgot password</a></p>
    </>
  );
}
