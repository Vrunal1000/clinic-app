import { ActionForm } from "@/components/action-form";
import { Area, Field, PageTitle } from "@/components/fields";
import { saveProfile } from "@/features/compliance/actions";
import { requireTenant } from "@/features/tenancy/session";

export default async function ProfilePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { tenant: t } = await requireTenant(slug);
  return (
    <>
      <PageTitle title="Profile and contacts">These details appear on your public website.</PageTitle>
      <ActionForm action={saveProfile.bind(null, slug)} submit="Save">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name in English" name="name_en" defaultValue={t.name_en} required maxLength={160} />
          <Field label="Name in Marathi" name="name_mr" lang="mr" defaultValue={t.name_mr} maxLength={160} />
          <Field label="Name in Hindi" name="name_hi" lang="hi" defaultValue={t.name_hi} maxLength={160} />
          <Field label="District" name="district" defaultValue={t.district} maxLength={80} />
          <Field label="PIN code" name="pincode" defaultValue={t.pincode} inputMode="numeric" pattern="[1-9][0-9]{5}" />
          <Field label="Phone" name="phone" type="tel" defaultValue={t.phone} maxLength={30} />
          <Field label="WhatsApp number" name="whatsapp" type="tel" defaultValue={t.whatsapp} hint="Appointment requests can continue here" />
          <Field label="Emergency phone" name="emergency_phone" type="tel" defaultValue={t.emergency_phone} maxLength={30} />
          <Field label="Grievance contact name" name="grievance_name" defaultValue={t.grievance_name} maxLength={120} />
          <Field label="Grievance phone" name="grievance_phone" type="tel" defaultValue={t.grievance_phone} maxLength={30} />
          <Field label="Grievance email" name="grievance_email" type="email" defaultValue={t.grievance_email} />
        </div>
        <Area label="Address" name="address" defaultValue={t.address} maxLength={400} />
        <Area label="Opening hours" name="opening_hours" defaultValue={t.opening_hours} maxLength={400} />
      </ActionForm>
    </>
  );
}
