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

export type CourierGpsLocation = {
  courier_id: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  last_seen_at: string | null;
  gps_fresh: boolean;
};

export type ShopAccountingRow = {
  shop_id: string;
  shop_name: string;
  shop_status: string;
  owner_id: string;
  owner_name: string;
  commission_rate: number;
  paid_order_count: number;
  gross_sales: number;
  commission_amount: number;
  seller_net: number;
  wallet_available: number;
  wallet_pending: number;
  failed_payout_amount: number;
  wallet_credits: number;
  wallet_debits: number;
  withdrawals_pending: number;
  withdrawals_paid: number;
  withdrawal_count: number;
  last_transaction_at: string | null;
};

export type ShopAccountingAnalytics = {
  period: { from: string; to: string };
  totals: {
    shop_count: number;
    approved_shop_count: number;
    gross_sales: number;
    commission_amount: number;
    seller_net: number;
    wallet_available: number;
    wallet_pending: number;
    withdrawals_pending: number;
    withdrawals_paid: number;
    failed_payout_amount: number;
  };
  shops: ShopAccountingRow[];
  daily: Array<{ day: string; gross_sales: number; paid_orders: number; commissions: number }>;
};

export type AdminConfirmedOrderPayment = { order_id: string; paid_amount: number };

export async function listAdminConfirmedOrderPayments(orderIds: string[]): Promise<AdminConfirmedOrderPayment[]> {
  if (orderIds.length === 0) return [];
  const { data, error } = await supabase.rpc("admin_confirmed_order_payments", { p_order_ids: orderIds });
  if (error) throw error;
  return (data ?? []).map((row: { order_id: string; paid_amount: number | string }) => ({
    order_id: row.order_id,
    paid_amount: Number(row.paid_amount),
  }));
}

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

export async function getAdminShopAccountingAnalytics(offset = 0): Promise<ShopAccountingAnalytics> {
  const { data, error } = await supabase.rpc("admin_shop_accounting_analytics", {
    p_from: null,
    p_to: null,
    p_limit: 100,
    p_offset: offset,
  });
  if (error) throw error;
  const result = data as ShopAccountingAnalytics;
  return {
    ...result,
    totals: Object.fromEntries(Object.entries(result.totals).map(([key, value]) => [key, Number(value)])) as ShopAccountingAnalytics["totals"],
    shops: (result.shops ?? []).map((shop) => Object.fromEntries(Object.entries(shop).map(([key, value]) => [key, ["shop_id", "shop_name", "shop_status", "owner_id", "owner_name", "last_transaction_at"].includes(key) ? value : Number(value)])) as ShopAccountingRow),
    daily: (result.daily ?? []).map((row) => ({ ...row, gross_sales: Number(row.gross_sales), paid_orders: Number(row.paid_orders), commissions: Number(row.commissions) })),
  };
}

export async function listAdminCourierPresence(): Promise<CourierPresenceOverview[]> {
  const { data, error } = await supabase.rpc("admin_courier_presence_overview");
  if (error) throw error;
  return (data ?? []) as CourierPresenceOverview[];
}

export async function listAdminCourierGpsLocations(): Promise<CourierGpsLocation[]> {
  const { data, error } = await supabase.rpc("admin_courier_gps_locations");
  if (error) throw error;
  return (data ?? []) as CourierGpsLocation[];
}
