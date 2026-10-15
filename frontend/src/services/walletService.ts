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

export async function getWallet(): Promise<Wallet | null> {
  const { data, error } = await supabase.rpc("get_or_create_role_wallet");
  if (error) {
    console.error("getWallet:", error.message);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? {
    id: row.id,
    user_id: row.user_id,
    balance: Number(row.balance ?? 0),
    total_sales_count: 0,
    updated_at: row.updated_at,
  } : null;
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
  return (data ?? []).map((row) => ({
    id: row.id,
    wallet_id: row.wallet_id,
    amount: Number(row.amount ?? 0),
    transaction_type: row.type ?? null,
    reason: row.description ?? null,
    created_at: row.created_at,
  })) as WalletTransaction[];
}
