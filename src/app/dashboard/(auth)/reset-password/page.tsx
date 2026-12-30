import { ActionForm } from "@/components/action-form";
import { Field, PageTitle } from "@/components/fields";
import { updatePassword } from "@/features/tenancy/actions";
import { PASSWORD_HINT, PASSWORD_MAX, PASSWORD_MIN } from "@/features/tenancy/credentials";
import { requireUser } from "@/features/tenancy/session";

export default async function ResetPasswordPage() {
  await requireUser();
  return (
    <>
      <PageTitle title="Choose a new password" />
      <ActionForm action={updatePassword} submit="Save password">
        <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} hint={PASSWORD_HINT} required />
      </ActionForm>
    </>
  );
}
