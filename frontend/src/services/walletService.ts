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
  reference_type?: string | null;
  reference_id?: string | null;
  created_at: string;
};

export type WithdrawalAuditEvent = {
  from_status?: string | null;
  to_status: string;
  actor_type?: string | null;
  reason?: string | null;
  provider_reference?: string | null;
  created_at: string;
};

export type WalletWithdrawalHistory = {
  request_id: string;
  amount: number;
  status: string;
  network: string;
  phone: string;
  provider_reference?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
  processed_at?: string | null;
  payout_attempt_id?: string | null;
  payout_status?: string | null;
  payout_reference?: string | null;
  payout_last_error?: string | null;
  payout_created_at?: string | null;
  audit_events: WithdrawalAuditEvent[];
};

export type WalletSummary = {
  wallet_id: string;
  available_balance: number;
  pending_balance: number;
  updated_at: string;
  pin_configured: boolean;
};

export type WithdrawalAccount = {
  id: string;
  slot: number;
  network: "moov" | "mtn" | "orange" | "wave";
  phone: string;
  label?: string | null;
  is_active: boolean;
  created_at?: string;
};

export type WithdrawalRequest = {
  request_id: string;
  status: string;
  amount: number;
  network: string;
  phone: string;
  existing?: boolean;
  payout_status?: string;
};

type WalletRpcResult = {
  ok?: boolean;
  error_code?: string;
  id?: string;
  request_id?: string;
  status?: string;
  amount?: number | string;
  network?: string;
  phone?: string;
  existing?: boolean;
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
    wallet_type: row.wallet_type as Wallet["wallet_type"],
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
    reference_type: row.reference_type ?? null,
    reference_id: row.reference_id ?? null,
    created_at: row.created_at,
  })) as WalletTransaction[];
}

export async function listWalletWithdrawalHistory(): Promise<WalletWithdrawalHistory[]> {
  const { data, error } = await supabase.rpc("list_my_wallet_withdrawal_history");
  if (error) {
    console.error("listWalletWithdrawalHistory:", error.message);
    return [];
  }
  return (data ?? []).map((row) => ({
    request_id: row.request_id,
    amount: Number(row.amount ?? 0),
    status: row.status,
    network: row.network,
    phone: row.phone,
    provider_reference: row.provider_reference ?? null,
    rejection_reason: row.rejection_reason ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    processed_at: row.processed_at ?? null,
    payout_attempt_id: row.payout_attempt_id ?? null,
    payout_status: row.payout_status ?? null,
    payout_reference: row.payout_reference ?? null,
    payout_last_error: row.payout_last_error ?? null,
    payout_created_at: row.payout_created_at ?? null,
    audit_events: Array.isArray(row.audit_events) ? row.audit_events : [],
  })) as WalletWithdrawalHistory[];
}

export async function getWalletSummary(): Promise<WalletSummary | null> {
  const { data, error } = await supabase.rpc("get_wallet_financial_summary");
  if (error) { console.error("getWalletSummary:", error.message); return null; }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { wallet_id: row.wallet_id, available_balance: Number(row.available_balance ?? 0), pending_balance: Number(row.pending_balance ?? 0), updated_at: row.updated_at, pin_configured: Boolean(row.pin_configured) } : null;
}

export async function listWithdrawalAccounts(): Promise<WithdrawalAccount[]> {
  const { data, error } = await supabase.rpc("list_wallet_withdrawal_accounts");
  if (error) { console.error("listWithdrawalAccounts:", error.message); return []; }
  return (data ?? []) as WithdrawalAccount[];
}

export async function setWalletPin(pin: string, currentPin?: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("set_wallet_pin", { p_pin: pin, p_current_pin: currentPin || null });
  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return row?.configured === true ? { ok: true } : { ok: false, error: "pin_configuration_unconfirmed" };
}

export async function getWalletPinStatus(): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("get_wallet_pin_status");
  if (error) { console.error("getWalletPinStatus:", error.message); return null; }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? Boolean(row.configured) : false;
}

export async function launchWalletWithdrawalPayout(
  requestId: string,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionError || !accessToken) {
    return { ok: false, error: "authentication_required" };
  }
  const { data, error } = await supabase.functions.invoke("feexpay-create-payout", {
    body: { request_id: requestId, mode: "automatic" },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (error || data?.success !== true) {
    return { ok: false, error: "payout_launch_unconfirmed" };
  }
  return {
    ok: true,
    status: typeof data.status === "string" ? data.status : "processing",
  };
}

export async function saveWithdrawalAccount(slot: number, network: string, phone: string, label: string, pin: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("upsert_wallet_withdrawal_account_v2", { p_slot: slot, p_network: network, p_phone: phone, p_label: label || null, p_pin: pin });
  if (error) return { ok: false, error: error.message };
  const row = data as WalletRpcResult | null;
  if (row?.ok !== true || typeof row.id !== "string") return { ok: false, error: row?.error_code ?? "wallet_account_save_unconfirmed" };
  return { ok: true };
}

export async function requestWalletWithdrawal(accountId: string, amount: number, pin: string, idempotencyKey: string): Promise<{ data: WithdrawalRequest | null; error?: string }> {
  // Do not fall back to create_wallet_withdrawal: the live RPC does not accept
  // an idempotency key, so an uncertain retry could create another withdrawal.
  const { data, error } = await supabase.rpc("create_wallet_withdrawal_v2", { p_account_id: accountId, p_amount: amount, p_pin: pin, p_idempotency_key: idempotencyKey });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "PGRST202" || code === "42883") return { data: null, error: "withdrawal_backend_idempotency_contract_missing" };
    return { data: null, error: error.message };
  }
  const row = data as WalletRpcResult | null;
  if (!row) return { data: null, error: "withdrawal_response_unconfirmed" };
  const result = row.request_id ? {
    request_id: row.request_id,
    status: row.status ?? "pending",
    amount: Number(row.amount ?? 0),
    network: row.network ?? "",
    phone: row.phone ?? "",
    existing: Boolean(row.existing),
  } : null;
  if (row.ok !== true) return { data: result, error: row.error_code ?? "withdrawal_request_failed" };
  if (!result) return { data: null, error: "withdrawal_response_unconfirmed" };
  if (result.status !== "pending" && result.status !== "processing") {
    return { data: result };
  }
  const payout = await launchWalletWithdrawalPayout(result.request_id);
  if (!payout.ok) {
    return { data: result, error: payout.error ?? "payout_launch_unconfirmed" };
  }
  return { data: { ...result, payout_status: payout.status } };
}
