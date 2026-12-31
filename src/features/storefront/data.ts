import "server-only";
import { cache } from "react";
import type { FacilitySubtype } from "@/features/compliance/rules";
import { env } from "@/lib/env";
import { anonClient } from "@/lib/supabase/server";

export type TariffCategory = "opd" | "procedure" | "lab_test" | "bed_room";

export type TariffItem = {
  id: string;
  category: TariffCategory;
  code: string;
  name_en: string;
  name_mr: string;
  name_hi: string;
  unit: string;
  price_paise: number;
};

export type ScheduleSlot = { days: string; hours: string };

export type Storefront = {
  tenant: {
    id: string;
    slug: string;
    name_en: string;
    name_mr: string;
    name_hi: string;
    facility_type: string;
    facility_subtype: FacilitySubtype;
    systems: string[];
    bed_count: number;
    address: string;
    district: string;
    pincode: string;
    phone: string;
    whatsapp: string;
    emergency_phone: string;
    grievance_name: string;
    grievance_phone: string;
    grievance_email: string;
    opening_hours: string;
  };
  registration: {
    id: string;
    kind: "provisional" | "permanent" | "prior_law";
    number: string;
    issued_on: string;
    expires_on: string;
    certificate_path: string | null;
  } | null;
  practitioners: {
    id: string;
    name: string;
    qualification: string;
    council: string;
    registration_number: string;
    speciality: string;
    schedule: ScheduleSlot[];
  }[];
  tariff: { version: number; published_at: string; items: TariffItem[] } | null;
};

/** Resolves a hostname to its published site. Null means unknown or unpublished. */
export const getStorefront = cache(async (host: string): Promise<Storefront | null> => {
  const { data, error } = await anonClient().rpc("get_storefront", {
    p_host: host,
    p_root: env.NEXT_PUBLIC_ROOT_DOMAIN.replace(/:\d+$/, ""),
  });
  if (error) throw new Error(`Storefront lookup failed: ${error.message}`);
  return data as Storefront | null;
});
