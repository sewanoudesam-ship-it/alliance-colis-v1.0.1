import { supabase } from "../lib/supabase";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type ReferralWallet = {
  id: string;
  user_id: string;
  available_balance: number;
  lifetime_credited: number;
  lifetime_reversed: number;
  recovery_balance: number;
  created_at: string;
  updated_at: string;
};

export type ReferralWalletTransaction = {
  id: string;
  wallet_id: string;
  ledger_id: string;
  transaction_type: string;
  amount: number;
  balance_after: number;
  reversal_of: string | null;
  description: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export async function getMyReferralWallet(userId: string): Promise<ReferralWallet | null> {
  const { data, error } = await supabase
    .from("referral_wallets")
    .select("id,user_id,available_balance,lifetime_credited,lifetime_reversed,recovery_balance,created_at,updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw referralError(error, "Lecture de votre wallet permanent impossible.");
  return data as ReferralWallet | null;
}

export async function listReferralWallets(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralWallet>> {
  const { data, error, count } = await supabase
    .from("referral_wallets")
    .select("id,user_id,available_balance,lifetime_credited,lifetime_reversed,recovery_balance,created_at,updated_at", { count: "exact" })
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture admin des wallets non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralWallet[], offset, limit, count);
}

export async function listReferralWalletTransactions(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralWalletTransaction>> {
  const { data, error, count } = await supabase
    .from("referral_wallet_transactions")
    .select("id,wallet_id,ledger_id,transaction_type,amount,balance_after,reversal_of,description,metadata,created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture admin des mouvements wallet non autorisée par le backend.");
  return makeReferralPage((data ?? []) as ReferralWalletTransaction[], offset, limit, count);
}
