import { supabase } from "../lib/supabase";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type ReferralAnomaly = {
  id: string;
  campaign_id: string | null;
  bonus_id: string | null;
  anomaly_type: string;
  severity: string;
  status: string;
  details: Record<string, unknown>;
  reviewed_by: string | null;
  reviewed_at: string | null;
  resolution_note: string | null;
  created_at: string;
};

export type ReferralReceivable = {
  id: string;
  bonus_id: string;
  referrer_id: string;
  amount: number;
  recovered_amount: number;
  status: string;
  due_at: string | null;
  reason: string;
  created_at: string;
  updated_at: string;
};

export type ArchivedReferralCampaign = {
  id: string;
  code: string;
  name: string;
  status: string;
  starts_at: string | null;
  closes_at: string | null;
  created_at: string;
  updated_at: string;
};

export async function listReferralAnomalies(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralAnomaly>> {
  const { data, error, count } = await supabase
    .from("referral_anomalies")
    .select("id,campaign_id,bonus_id,anomaly_type,severity,status,details,reviewed_by,reviewed_at,resolution_note,created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture des anomalies non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralAnomaly[], offset, limit, count);
}

export async function listReferralReceivables(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralReceivable>> {
  const { data, error, count } = await supabase
    .from("referral_receivables")
    .select("id,bonus_id,referrer_id,amount,recovered_amount,status,due_at,reason,created_at,updated_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture des créances non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralReceivable[], offset, limit, count);
}

export async function listArchivedReferralCampaigns(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ArchivedReferralCampaign>> {
  const { data, error, count } = await supabase
    .from("referral_campaigns")
    .select("id,code,name,status,starts_at,closes_at,created_at,updated_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture de l’archive promotionnelle non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ArchivedReferralCampaign[], offset, limit, count);
}
