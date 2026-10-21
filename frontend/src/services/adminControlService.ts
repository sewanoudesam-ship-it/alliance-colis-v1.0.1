import { supabase } from "../lib/supabase";

export type FinancialOverview = {
  period: { from: string; to: string };
  wallets: Array<{ wallet_type: string; wallet_count: number; balance_total: number }>;
  wallet_transactions: { credits: number; debits: number; count: number };
  payments: Array<{ status: string; payment_count: number; amount_total: number }>;
  commissions: { count: number; amount: number };
  delivery_split: { delivery_fee: number; courier_amount: number; alliance_amount: number };
  withdrawals: Array<{ status: string; request_count: number; amount_total: number }>;
  scheduled_payouts: Array<{ status: string; payout_count: number; amount_total: number }>;
  anomalies: {
    negative_wallets: number;
    paid_without_paid_at: number;
    pending_over_24h: number;
    paid_without_commission: number;
    delivery_split_missing: number;
  };
};

export type FinancialEvent = {
  event_time: string;
  event_type: string;
  reference_type: string | null;
  reference_id: string | null;
  amount: number;
  status: string | null;
  description: string | null;
  network: string | null;
  provider_reference: string | null;
};

export type CourierPresenceOverview = {
  courier_id: string;
  full_name: string;
  is_active: boolean;
  is_online: boolean;
  is_available: boolean;
  last_seen_at: string | null;
  presence_state: "offline" | "stale" | "available" | "busy";
  gps_fresh: boolean;
  active_delivery_id: string | null;
  wallet_balance: number;
};

export async function getAdminFinancialOverview(): Promise<FinancialOverview> {
  const { data, error } = await supabase.rpc("admin_financial_overview", { p_from: null, p_to: null });
  if (error) throw error;
  return data as FinancialOverview;
}

export async function listAdminFinancialEvents(offset = 0): Promise<FinancialEvent[]> {
  const { data, error } = await supabase.rpc("admin_financial_events", {
    p_from: null,
    p_to: null,
    p_limit: 50,
    p_offset: offset,
  });
  if (error) throw error;
  return (data ?? []) as FinancialEvent[];
}

export async function listAdminCourierPresence(): Promise<CourierPresenceOverview[]> {
  const { data, error } = await supabase.rpc("admin_courier_presence_overview");
  if (error) throw error;
  return (data ?? []) as CourierPresenceOverview[];
}
