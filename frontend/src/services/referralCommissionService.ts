import { supabase } from "../lib/supabase";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type ReferralCalculationLedgerRow = {
  id: string;
  source_type: string;
  source_id: string;
  referred_user_id: string;
  beneficiary_user_id: string;
  referral_level: number;
  category: string;
  base_amount: number;
  rate_applied: number;
  calculated_amount: number;
  funding_source: string;
  calculation_status: string;
  source_event_at: string | null;
  calculated_at: string;
  metadata: Record<string, unknown>;
};

export async function listReferralCalculationLedger(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralCalculationLedgerRow>> {
  const { data, error, count } = await supabase
    .from("referral_calculation_ledger")
    .select("id,source_type,source_id,referred_user_id,beneficiary_user_id,referral_level,category,base_amount,rate_applied,calculated_amount,funding_source,calculation_status,source_event_at,calculated_at,metadata", { count: "exact" })
    .order("calculated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture du ledger permanent non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralCalculationLedgerRow[], offset, limit, count);
}
