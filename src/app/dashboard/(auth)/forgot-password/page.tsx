import { ActionForm } from "@/components/action-form";
import { Field, PageTitle } from "@/components/fields";
import { requestPasswordReset } from "@/features/tenancy/actions";

export default function ForgotPasswordPage() {
  return (
    <>
      <PageTitle title="Reset your password" />
      <ActionForm action={requestPasswordReset} submit="Send reset link">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
      </ActionForm>
    </>
  );
}
