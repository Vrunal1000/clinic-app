import { redirect } from "next/navigation";
import { requireUser } from "@/features/tenancy/session";

export default async function HomePage() {
  const { db } = await requireUser();
  const { data, error } = await db.from("tenants").select("slug, name_en").order("name_en");
  if (error) throw new Error(`Tenant list failed: ${error.code}`);
  if (data.length === 0) redirect("/onboarding");
  if (data.length === 1) redirect(`/t/${data[0].slug}`);
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <h1 className="mb-4 text-2xl font-semibold">Choose an establishment</h1>
      <ul className="divide-y rounded-lg border">
        {data.map((t) => <li key={t.slug}><a className="block p-4 hover:bg-muted" href={`/t/${t.slug}`}>{t.name_en}</a></li>)}
      </ul>
      <p className="mt-4 text-sm"><a className="underline" href="/onboarding">Add another establishment</a></p>
    </main>
  );
}
