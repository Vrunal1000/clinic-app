export const base = "/api/ai/parse-and-translate-tariffs";
export const pageSize = 50;
export const fields = {
  code: "Service code", category: "Category", name_en: "English name",
  name_mr: "Marathi name", name_hi: "Hindi name", price_text: "Standard rate (₹)",
};
export const categories = ["consultation", "procedure", "investigation", "room", "package"];
export type Field = keyof typeof fields;
type Draft = { draft_id: string; revision: number };
type Rate = {
  name_en: string; name_mr: string; name_hi: string; category: string; standard_rate_inr: string;
  description_en?: string; description_mr?: string; description_hi?: string;
};
export type Overview = Draft & {
  version: number; live_version: number | null; website_live: boolean; owner: boolean;
  warnings: string[]; jobs: { job_id: string; status: string }[];
  changes: { code: string; before: Rate | null; after: Rate | null }[];
  poster: { status: string; version: number; displayed: boolean } | null;
};
type Editable = {
  id?: string; code: string; category: string | null; name_en: string; name_mr: string;
  name_hi: string; price_text: string; selected: boolean; approved: boolean;
};
export type Row = Editable & {
  id: string; source_page: number | null; source_text: string; flags: string[];
  transliteration_hi?: string; transliteration_mr?: string;
  translated: string[]; eligible: boolean; action: "add" | "update" | "unchanged" | "exclude";
};
export type Job = Draft & {
  job_id: string;
  mapping_sheet?: string | null;
  status: "queued" | "running" | "review" | "mapping" | "failed" | "cancelled" | "applied";
  error: string | null; headers: string[]; review_revision: number; rows: Row[]; warnings: string[];
  counts: {
    total: number; selected: number; excluded: number; unresolved: number; eligible: number;
    added: number; updated: number; unchanged: number;
  };
};
export type Edit =
  | { action: "save" | "add"; row: Editable }
  | { action: "map"; mapping: Record<string, string> }
  | { action: "approve" | "retry" | "cancel" | "refresh" };
export type Filter = "all" | "attention" | "add" | "update" | "unchanged" | "excluded";

export function canManage(role: string) {
  return role === "clinic_owner" || role === "clinic_admin";
}

export function uploadProblem(file: Pick<File, "name" | "size">) {
  if (!file.size) return "This file is empty. Choose a rate card with service names and prices.";
  if (file.size > 10 * 1024 ** 2) return "Choose a file of 10 MB or less.";
  if (!/\.(csv|xlsx?|jpe?g|png|pdf)$/i.test(file.name)) return "Choose a CSV, Excel, JPEG, PNG or PDF file.";
  return null;
}

// Never send source text or inherit approval when editing a previously approved rate.
export function editFields(row?: Row): Editable {
  return {
    ...(row && { id: row.id }), code: row?.code ?? "", category: row?.category ?? null,
    name_en: row?.name_en ?? "", name_mr: row?.name_mr ?? "", name_hi: row?.name_hi ?? "",
    price_text: row?.price_text ?? "", selected: row?.selected ?? true, approved: false,
  };
}

export function matches(row: Row, filter: Filter) {
  if (filter === "all") return true;
  if (!row.selected) return filter === "excluded";
  if (filter === "attention") return !row.approved;
  return row.action === filter;
}

export function sameDraft(job: Draft, draft: Draft) {
  return job.draft_id === draft.draft_id && job.revision === draft.revision;
}

export function canApply(
  job: Draft & { status: string; counts: Pick<Job["counts"], "selected" | "unresolved"> },
  draft: Draft,
) {
  return job.status === "review" && sameDraft(job, draft)
    && job.counts.selected > 0 && job.counts.unresolved === 0;
}
