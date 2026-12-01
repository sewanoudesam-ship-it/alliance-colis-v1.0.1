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

export async function attachPermanentReferralCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc("attach_referral_code", { p_code: code.trim() });
  if (error) throw new Error(message(error, "Code de parrainage invalide ou déjà utilisé."));
  return data as string;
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
