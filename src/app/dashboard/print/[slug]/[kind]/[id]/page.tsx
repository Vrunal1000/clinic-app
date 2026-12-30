import { notFound } from "next/navigation";
import "../../../print.css";
import { getBill, getEstimate } from "@/features/billing/data";
import { BillDocument, DoctorsPoster, EstimateDocument, RatesPoster, RightsPoster } from "@/features/print/documents";
import { PrintButton } from "@/features/print/print-button";
import type { Storefront, TariffItem } from "@/features/storefront/data";
import { requireTenant } from "@/features/tenancy/session";
import { env } from "@/lib/env";
import { originFor } from "@/lib/hosts";

type Props = { params: Promise<{ slug: string; kind: string; id: string }>; searchParams: Promise<{ format?: string }> };

export default async function PrintPage({ params, searchParams }: Props) {
  const [{ slug, kind, id }, { format }] = await Promise.all([params, searchParams]);
  const { db, tenant } = await requireTenant(slug);
  const { data: registration } = await db.from("registrations").select("number").eq("tenant_id", tenant.id).eq("is_current", true).maybeSingle();
  const head = { tenant, registrationNumber: registration?.number as string | undefined };
  const size = kind === "bill" && format === "thermal" ? "thermal" : kind === "poster" && format === "a3" ? "a3" : "a4";

  let content: React.ReactNode;
  if (kind === "bill") {
    const { bill, lines } = await getBill(db, tenant.id, id);
    const { data: v, error } = await db.from("tariff_versions").select("version").eq("id", bill.tariff_version_id).single();
    if (error) throw new Error(`Tariff failed: ${error.code}`);
    content = <BillDocument {...head} bill={bill} lines={lines} version={v.version} />;
  } else if (kind === "estimate") {
    content = <EstimateDocument {...head} {...(await getEstimate(db, tenant.id, id))} />;
  } else if (kind === "poster" && id === "rights") {
    content = <RightsPoster {...head} />;
  } else if (kind === "poster" && id === "doctors") {
    const { data, error } = await db.from("practitioners").select("*").eq("tenant_id", tenant.id).eq("active", true).order("sort_order").order("name").returns<Storefront["practitioners"]>();
    if (error) throw new Error(`Doctors failed: ${error.code}`);
    content = <DoctorsPoster {...head} doctors={data} />;
  } else if (kind === "poster" && id === "rates") {
    const { data: v } = await db.from("tariff_versions").select("id, version, published_at").eq("tenant_id", tenant.id).eq("status", "published").maybeSingle();
    if (!v) notFound();
    const [{ data: items, error }, { data: domain }] = await Promise.all([
      db.from("tariff_items").select("*").eq("version_id", v.id).order("category").order("sort_order").order("name_en").returns<TariffItem[]>(),
      db.from("domains").select("hostname").eq("tenant_id", tenant.id).not("verified_at", "is", null).order("created_at").limit(1).maybeSingle(),
    ]);
    if (error) throw new Error(`Rates failed: ${error.code}`);
    const url = domain ? `https://${domain.hostname}` : originFor(slug, env.NEXT_PUBLIC_ROOT_DOMAIN);
    content = <RatesPoster {...head} tariff={{ version: v.version, published_at: v.published_at, items }} url={url} />;
  } else notFound();

  return <main><PrintButton /><div className={`sheet ${size} ${id === "rights" ? "rights" : ""}`}>{content}</div></main>;
}
