import { supabase } from "../lib/supabase";

export type PermanentReferralChain = {
  direct_referrer_id: string | null;
  indirect_referrer_id: string | null;
  attributed_at: string | null;
};

export type ReferralRateRule = {
  category: string;
  direct_rate: number;
  indirect_rate: number;
  calculation_basis: string;
  funding_source: string;
  active: boolean;
  source_document: string;
};

function message(error: { message?: string } | null, fallback: string) {
  return error?.message ?? fallback;
}

/** Code et rattachement du réseau permanent, sans accès au moteur legacy. */
export async function getOrCreatePermanentReferralCode(): Promise<string> {
  const { data, error } = await supabase.rpc("get_or_create_referral_code");
  if (error) throw new Error(message(error, "Impossible de créer votre code de parrainage."));
  if (typeof data !== "string" || !data.trim()) throw new Error("referral_code_unavailable");
  return data;
}

export async function updatePermanentReferralCode(digits: string): Promise<string> {
  const normalized = digits.replace(/\D/g, "").slice(0, 4);
  if (!/^\d{4}$/.test(normalized)) throw new Error("Le code doit se terminer par exactement quatre chiffres.");
  const { data, error } = await supabase.rpc("update_referral_code", { p_digits: normalized });
  if (error) throw new Error(message(error, "Impossible de modifier les quatre chiffres du code."));
  if (typeof data !== "string" || !data.trim()) throw new Error("referral_code_update_failed");
  return data;
}

export async function attachPermanentReferralCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc("attach_referral_code", { p_code: code.trim() });
  if (error) throw new Error(message(error, "Code de parrainage invalide ou déjà utilisé."));
  return data as string;
}

export type ReferralProgramStatus = {
  is_active: boolean;
  campaign_id: string | null;
  starts_at: string | null;
  closes_at: string | null;
};

export async function getReferralProgramStatus(): Promise<ReferralProgramStatus> {
  const { data, error } = await supabase.rpc("get_referral_program_status");
  if (error) throw new Error(message(error, "Impossible de vérifier le programme de parrainage."));
  const row = (Array.isArray(data) ? data[0] : data) as ReferralProgramStatus | null;
  return row ?? { is_active: false, campaign_id: null, starts_at: null, closes_at: null };
}

/** Compatibilité de nom pour les parcours d’auth existants, sans fallback legacy. */
export async function registerReferralByCode(code: string): Promise<string> {
  return attachPermanentReferralCode(code);
}

export async function getMyPermanentReferralChain(): Promise<PermanentReferralChain | null> {
  const { data, error } = await supabase.rpc("get_my_referral_chain");
  if (error) throw new Error(message(error, "Impossible de charger votre réseau de parrainage."));
  const row = (Array.isArray(data) ? data[0] : data) as PermanentReferralChain | null;
  return row ?? null;
}

/** RPC SECURITY DEFINER protégée par is_admin_user(); aucun SELECT de table côté navigateur. */
export async function listAdminReferralRateRules(): Promise<ReferralRateRule[]> {
  const { data, error } = await supabase.rpc("admin_list_referral_rate_rules");
  if (error) throw new Error(message(error, "Impossible de charger les règles de parrainage."));
  return (data ?? []) as ReferralRateRule[];
}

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
export async function listAdminReferralCampaigns(): Promise<ReferralCampaign[]> {
  const { data, error } = await supabase.rpc("admin_list_referral_campaigns");
  if (error) throw new Error(message(error, "Impossible de charger les campagnes."));
  return (data ?? []) as ReferralCampaign[];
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
