import { ActionForm } from "@/components/action-form";
import { Choice, Field, PageTitle } from "@/components/fields";
import { SYSTEM_NAMES } from "@/features/storefront/dictionary";
import { createTenant } from "@/features/tenancy/actions";
import { FACILITIES } from "@/features/tenancy/options";
import { requireUser } from "@/features/tenancy/session";
import { env } from "@/lib/env";

export default async function OnboardingPage() {
  await requireUser();
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <PageTitle title="Set up your establishment">You can add doctors, rates and contacts next.</PageTitle>
      <ActionForm action={createTenant} submit="Create">
        <Field label="Name in English" name="name" required maxLength={160} />
        <Field label="Web address" name="slug" required pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" hint={`Your site will be at name.${env.NEXT_PUBLIC_ROOT_DOMAIN}. This cannot be changed later.`} />
        <Choice label="Type of establishment" name="facility" options={FACILITIES} />
        <Field label="In-patient beds" name="beds" type="number" min={0} max={10000} defaultValue={0} hint="Hospitals, nursing homes, maternity homes and sanatoriums only" />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Systems of medicine</legend>
          {Object.entries(SYSTEM_NAMES).map(([value, name]) => (
            <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" name="systems" value={value} className="size-4" />{name.en}</label>
          ))}
          <p className="text-xs text-muted-foreground">The Bill does not name Yoga and Naturopathy. Coverage depends on Government recognition.</p>
        </fieldset>
      </ActionForm>
    </main>
  );
}
