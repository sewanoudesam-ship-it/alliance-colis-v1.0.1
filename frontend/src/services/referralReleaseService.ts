import { supabase } from "../lib/supabase";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type ReferralReleaseQueueRow = {
  id: string;
  ledger_id: string;
  eligible_at: string;
  status: string;
  released_at: string | null;
  hold_reason: string | null;
  created_at: string;
  updated_at: string;
};

export async function listReferralReleaseQueue(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralReleaseQueueRow>> {
  const { data, error, count } = await supabase
    .from("referral_release_queue")
    .select("id,ledger_id,eligible_at,status,released_at,hold_reason,created_at,updated_at", { count: "exact" })
    .order("eligible_at", { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture de la file de libération non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralReleaseQueueRow[], offset, limit, count);
}
