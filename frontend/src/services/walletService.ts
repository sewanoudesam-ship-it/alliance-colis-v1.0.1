import { supabase } from "../lib/supabase";
import type { Wallet } from "../types";

export type WalletTransaction = {
  id: string;
  wallet_id: string;
  amount: number;
  gross_amount?: number | null;
  commission_amount?: number | null;
  commission_rate?: number | null;
  transaction_type?: string | null;
  reason?: string | null;
  created_at: string;
};

export async function getWallet(userId: string): Promise<Wallet | null> {
  const { data, error } = await supabase
    .from("wallets")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("getWallet:", error.message);
    return null;
  }
  return data as Wallet | null;
}

export async function listWalletTransactions(walletId: string): Promise<WalletTransaction[]> {
  if (!walletId) return [];
  const { data, error } = await supabase
    .from("wallet_transactions")
    .select("*")
    .eq("wallet_id", walletId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("listWalletTransactions:", error.message);
    return [];
  }
  return (data ?? []) as WalletTransaction[];
}
