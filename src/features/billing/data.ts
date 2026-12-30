import "server-only";
import { notFound } from "next/navigation";
import type { requireTenant } from "@/features/tenancy/session";

type Db = Awaited<ReturnType<typeof requireTenant>>["db"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type Bill = {
  id: string; number: number | null; tariff_version_id: string; patient_name: string; patient_phone: string; practitioner_name: string;
  status: "draft" | "finalized" | "cancelled"; discount_paise: number; total_paise: number; replaces_bill_id: string | null;
  cancel_reason: string | null; finalized_at: string | null; created_at: string;
};
export type BillLine = {
  id: string; kind: "tariff" | "additional" | "emergency"; description: string; quantity: number; unit_price_paise: number;
  amount_paise: number; emergency_reason: string | null; estimate_line_id: string | null;
};
export type Estimate = {
  id: string; number: number | null; patient_name: string; patient_phone: string; reason: string;
  status: "draft" | "issued" | "consented" | "declined"; consent_name: string | null; consent_relation: string | null;
  consent_method: string | null; decided_at: string | null; issued_at: string | null; created_at: string;
};
export type EstimateLine = { id: string; description: string; quantity: number; unit_price_paise: number };

export async function getBill(db: Db, tenantId: string, id: string) {
  if (!UUID.test(id)) notFound();
  const [bill, lines] = await Promise.all([
    db.from("bills").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle<Bill>(),
    db.from("bill_lines").select("*").eq("tenant_id", tenantId).eq("bill_id", id).order("kind").order("description").returns<BillLine[]>(),
  ]);
  if (bill.error || lines.error) throw new Error("Bill could not be loaded");
  if (!bill.data) notFound();
  return { bill: bill.data, lines: lines.data };
}

export async function getEstimate(db: Db, tenantId: string, id: string) {
  if (!UUID.test(id)) notFound();
  const [estimate, lines] = await Promise.all([
    db.from("estimates").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle<Estimate>(),
    db.from("estimate_lines").select("*").eq("tenant_id", tenantId).eq("estimate_id", id).order("description").returns<EstimateLine[]>(),
  ]);
  if (estimate.error || lines.error) throw new Error("Estimate could not be loaded");
  if (!estimate.data) notFound();
  return { estimate: estimate.data, lines: lines.data };
}

export const sum = (lines: { quantity: number; unit_price_paise: number }[]) =>
  lines.reduce((total, l) => total + l.quantity * l.unit_price_paise, 0);
