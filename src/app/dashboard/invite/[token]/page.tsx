import { notFound, redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/fields";
import { acceptInvite } from "@/features/tenancy/actions";
import { userClient } from "@/lib/supabase/server";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/.test(token)) notFound();
  const { data } = await (await userClient()).auth.getUser();
  if (!data.user) redirect(`/login?next=/invite/${token}`);
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <PageTitle title="Join the clinic">{`You are signed in as ${data.user.email}. The invitation works only for the invited email.`}</PageTitle>
      <ActionForm action={acceptInvite.bind(null, token)} submit="Accept invitation" />
    </main>
  );
}
