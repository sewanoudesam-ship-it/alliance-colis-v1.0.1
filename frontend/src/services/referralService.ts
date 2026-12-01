import { supabase } from "../lib/supabase";

export type ReferralCampaign = {
  id: string;
  code: string;
  name: string;
  status: "draft" | "active" | "closed";
  bonus_rate: number;
  max_direct_referrals: number;
  starts_at: string | null;
  closes_at: string | null;
  created_at: string;
  updated_at: string;
};
export type ReferralCampaignWindow = {
  campaign_id: string;
  campaign_name: string;
  starts_at: string;
  closes_at: string;
  server_now: string;
  is_open: boolean;
};
export type ReferralInvite = { campaign_id: string; code: string; status: string };
export type ReferralRelationship = { id: string; campaign_id: string; referrer_id: string; referred_user_id: string; status: string; created_at: string };
export type ReferralBonus = { id: string; campaign_id: string; referred_user_id: string; source_commission_amount: number; bonus_rate: number; bonus_amount: number; compensated_amount: number; receivable_amount: number; status: string; calculated_at: string; paid_at: string | null };
export type ReferralOverview = { campaigns: number; active_campaigns: number; relationships: number; active_relationships: number; calculated_bonus: number; payable_bonus: number; open_anomalies: number; open_receivables: number };

function message(error: { message?: string } | null, fallback: string) { return error?.message ?? fallback; }

export async function getPublicReferralCampaignWindow(): Promise<ReferralCampaignWindow | null> {
  const { data, error } = await supabase.rpc("get_public_referral_campaign_window");
  if (error) throw new Error(message(error, "Impossible de vérifier la disponibilité du parrainage."));
  const row = (Array.isArray(data) ? data[0] : data) as Partial<ReferralCampaignWindow> | null;
  if (!row || typeof row.campaign_id !== "string" || typeof row.campaign_name !== "string" || row.is_open !== true) return null;
  if (typeof row.starts_at !== "string" || typeof row.closes_at !== "string" || typeof row.server_now !== "string") return null;
  if (![row.starts_at, row.closes_at, row.server_now].every((value) => Number.isFinite(Date.parse(value)))) return null;
  return row as ReferralCampaignWindow;
}

export async function getReferralCampaignWindow(): Promise<ReferralCampaignWindow | null> {
  const { data, error } = await supabase.rpc("get_referral_campaign_window");
  if (error) throw new Error(message(error, "Impossible de vérifier la période du parrainage."));
  const row = (Array.isArray(data) ? data[0] : data) as Partial<ReferralCampaignWindow> | null;
  if (!row || typeof row.campaign_id !== "string" || typeof row.campaign_name !== "string" || typeof row.is_open !== "boolean") return null;
  if (typeof row.starts_at !== "string" || typeof row.closes_at !== "string" || typeof row.server_now !== "string") return null;
  if (![row.starts_at, row.closes_at, row.server_now].every((value) => Number.isFinite(Date.parse(value)))) return null;
  return {
    campaign_id: row.campaign_id,
    campaign_name: row.campaign_name,
    starts_at: row.starts_at,
    closes_at: row.closes_at,
    server_now: row.server_now,
    is_open: row.is_open,
  };
}

export async function listActiveReferralCampaigns(): Promise<ReferralCampaign[]> {
  const { data, error } = await supabase.rpc("list_current_referral_campaigns");
  if (error) throw new Error(message(error, "Impossible de charger la campagne de parrainage."));
  return (data ?? []) as ReferralCampaign[];
}
export async function getOrCreateReferralInvite(campaignId: string): Promise<ReferralInvite> {
  const { data, error } = await supabase.rpc("get_or_create_referral_invite_code", { p_campaign_id: campaignId });
  if (error) throw new Error(message(error, "Impossible de créer votre code de parrainage."));
  return (Array.isArray(data) ? data[0] : data) as ReferralInvite;
}
export async function updateReferralInviteCode(campaignId: string, code: string): Promise<ReferralInvite> {
  const { data, error } = await supabase.rpc("update_referral_invite_code", { p_campaign_id: campaignId, p_code: code.trim() });
  if (error) throw new Error(message(error, "Impossible de modifier votre code de parrainage."));
  return (Array.isArray(data) ? data[0] : data) as ReferralInvite;
}
export async function registerReferralByCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc("register_referral_by_code", { p_code: code.trim().toUpperCase() });
  if (error) throw new Error(message(error, "Code de parrainage invalide ou déjà utilisé."));
  return data as string;
}
export async function listMyReferralRelationships(): Promise<ReferralRelationship[]> {
  const { data, error } = await supabase.from("referral_relationships").select("id,campaign_id,referrer_id,referred_user_id,status,created_at").order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(message(error, "Impossible de charger vos relations de parrainage."));
  return (data ?? []) as ReferralRelationship[];
}
export async function listMyReferralBonuses(): Promise<ReferralBonus[]> {
  const { data, error } = await supabase.from("referral_bonus_ledger").select("id,campaign_id,referred_user_id,source_commission_amount,bonus_rate,bonus_amount,compensated_amount,receivable_amount,status,calculated_at,paid_at").order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(message(error, "Impossible de charger vos bonus."));
  return (data ?? []) as ReferralBonus[];
}
export async function listAdminReferralCampaigns(): Promise<ReferralCampaign[]> {
  const { data, error } = await supabase.from("referral_campaigns").select("id,code,name,status,bonus_rate,max_direct_referrals,starts_at,closes_at,created_at,updated_at").order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(message(error, "Impossible de charger les campagnes."));
  return (data ?? []) as ReferralCampaign[];
}
export async function getAdminReferralOverview(): Promise<ReferralOverview> {
  const { data, error } = await supabase.rpc("admin_referral_overview");
  if (error) throw new Error(message(error, "Impossible de charger les indicateurs de parrainage."));
  return data as ReferralOverview;
}
export async function saveAdminReferralCampaign(input: { id?: string; code: string; name: string; status: ReferralCampaign["status"]; startsAt?: string | null; closesAt?: string | null }): Promise<string> {
  const { data, error } = await supabase.rpc("admin_upsert_referral_campaign", { p_campaign_id: input.id ?? null, p_code: input.code, p_name: input.name, p_status: input.status, p_starts_at: input.startsAt ?? null, p_closes_at: input.closesAt ?? null });
  if (error) throw new Error(message(error, "Impossible d’enregistrer la campagne."));
  return data as string;
}
export async function activateAdminReferralCampaign(id: string): Promise<string> {
  const { data, error } = await supabase.rpc("admin_activate_referral_campaign", { p_campaign_id: id });
  if (error) throw new Error(message(error, "Impossible d’activer la campagne."));
  return data as string;
}
export async function closeAdminReferralCampaign(id: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("close_referral_campaign", { p_campaign_id: id, p_reason: "Clôture décidée par l’administration." });
  if (error) throw new Error(message(error, "Impossible de clôturer la campagne."));
  if (data !== true) throw new Error("campaign_close_not_applied");
  return true;
}


export type ReferralSnapshot = { members: number; network_relations: number; direct_relations: number; indirect_relations: number; ledger_entries: number; calculated_amount: number; released_amount: number; wallet_balance: number; pending_releases: number; blocked_releases: number; anomalies: number; rules: ReferralRateRule[] };
export type ReferralRateRule = { category: string; direct_rate: number; indirect_rate: number; calculation_basis: string; funding_source: string; active: boolean; source_document: string };
export type ReferralMember = { total_count: number; user_id: string; full_name: string | null; email: string | null; roles: string[]; referral_code: string | null; direct_referrals: number; indirect_referrals: number; wallet_balance: number; created_at: string };
export type ReferralNetworkRow = { total_count: number; relation_id: string; referrer_id: string; referrer_name: string; referred_user_id: string; referred_name: string; source_code_id: string; attributed_at: string };
export type ReferralLedgerRow = { total_count: number; id: string; source_type: string; source_id: string; referred_user_id: string; beneficiary_user_id: string; referral_level: number; category: string; base_amount: number; rate_applied: number; calculated_amount: number; funding_source: string; calculation_status: string; source_event_at: string | null; calculated_at: string };
export type ReferralWallet = { total_count: number; wallet_id: string; user_id: string; full_name: string | null; available_balance: number; lifetime_credited: number; lifetime_reversed: number; recovery_balance: number; updated_at: string };
export type ReferralRelease = { total_count: number; id: string; ledger_id: string; eligible_at: string; status: string; released_at: string | null; hold_reason: string | null; created_at: string };
export type ReferralAnomaly = { total_count: number; id: string; campaign_id: string | null; bonus_id: string | null; anomaly_type: string; severity: string; status: string; details: Record<string, unknown>; reviewed_by: string | null; reviewed_at: string | null; resolution_note: string | null; created_at: string };
export type ReferralAudit = { total_count: number; id: string; actor_id: string | null; action: string; entity_type: string; entity_id: string | null; old_data: unknown; new_data: unknown; created_at: string };

async function referralRpc<T>(name: string, args: Record<string, unknown> | undefined, fallback: string): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(message(error, fallback));
  return data as T;
}
const referralRows = <T,>(data: T[] | null) => data ?? [];
export async function getReferralControlSnapshot() { return referralRpc<ReferralSnapshot>("admin_referral_control_snapshot", undefined, "Impossible de charger le centre de contrôle."); }
export async function listReferralMembers(search: string) { return referralRows(await referralRpc<ReferralMember[]>("admin_list_referral_members", { p_search: search || null, p_limit: 50, p_offset: 0 }, "Impossible de charger les membres du programme.")); }
export async function listReferralNetwork(search: string) { return referralRows(await referralRpc<ReferralNetworkRow[]>("admin_list_referral_network", { p_search: search || null, p_limit: 100, p_offset: 0 }, "Impossible de charger le réseau de parrainage.")); }
export async function listReferralLedger(status?: string, category?: string) { return referralRows(await referralRpc<ReferralLedgerRow[]>("admin_list_referral_ledger", { p_status: status || null, p_category: category || null, p_limit: 100, p_offset: 0 }, "Impossible de charger le registre financier.")); }
export async function listReferralWallets() { return referralRows(await referralRpc<ReferralWallet[]>("admin_list_referral_wallets", { p_limit: 100, p_offset: 0 }, "Impossible de charger les portefeuilles.")); }
export async function listReferralReleases(status?: string) { return referralRows(await referralRpc<ReferralRelease[]>("admin_list_referral_releases", { p_status: status || null, p_limit: 100, p_offset: 0 }, "Impossible de charger les échéances.")); }
export async function listReferralAnomalies(status?: string) { return referralRows(await referralRpc<ReferralAnomaly[]>("admin_list_referral_anomalies", { p_status: status || null, p_limit: 100, p_offset: 0 }, "Impossible de charger les anomalies.")); }
export async function listReferralAudit() { return referralRows(await referralRpc<ReferralAudit[]>("admin_list_referral_audit", { p_limit: 100, p_offset: 0 }, "Impossible de charger le journal administratif.")); }
export async function resolveReferralAnomaly(id: string, status: string, note: string) { return referralRpc<boolean>("admin_resolve_referral_anomaly", { p_anomaly_id: id, p_status: status, p_resolution_note: note }, "Impossible d’enregistrer le traitement de l’anomalie."); }
