import { supabase } from "../lib/supabase";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type ReferralRateRule = {
  category: string;
  direct_rate: number;
  indirect_rate: number;
  calculation_basis: string;
  funding_source: string;
  active: boolean;
  source_document: string;
  created_at: string;
  updated_at: string;
};

export async function listReferralRateRules(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralRateRule>> {
  const { data, error, count } = await supabase
    .from("referral_rate_rules")
    .select("category,direct_rate,indirect_rate,calculation_basis,funding_source,active,source_document,created_at,updated_at", { count: "exact" })
    .order("category", { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture des règles de taux non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralRateRule[], offset, limit, count);
}
