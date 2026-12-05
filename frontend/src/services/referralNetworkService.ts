import { supabase } from "../lib/supabase";
import type { Profile, UserRole } from "../types";
import { makeReferralPage, referralError, REFERRAL_PAGE_SIZE, type ReferralPage } from "./referralTypes";

export type PermanentReferralChain = {
  direct_referrer_id: string | null;
  indirect_referrer_id: string | null;
  attributed_at: string | null;
};

export type PermanentReferralCode = {
  id: string;
  user_id: string;
  code: string;
  created_at: string;
};

export type PermanentReferralNetworkRow = {
  id: string;
  referrer_id: string;
  referred_user_id: string;
  source_code_id: string;
  attributed_at: string;
};

export type ReferralMember = PermanentReferralCode & {
  profile: Pick<Profile, "id" | "full_name" | "roles" | "is_active"> | null;
};

function asChain(data: unknown): PermanentReferralChain | null {
  const row = Array.isArray(data) ? data[0] : data;
  return row ? row as PermanentReferralChain : null;
}

export async function getOrCreatePermanentReferralCode(): Promise<string> {
  const { data, error } = await supabase.rpc("get_or_create_referral_code");
  if (error) throw referralError(error, "Impossible de charger votre code permanent.");
  if (typeof data !== "string" || !data.trim()) throw new Error("referral_code_unavailable");
  return data;
}

export async function attachPermanentReferralCode(code: string): Promise<string> {
  const normalized = code.trim();
  if (!normalized) throw new Error("referral_code_required");
  const { data, error } = await supabase.rpc("attach_referral_code", { p_code: normalized });
  if (error) throw referralError(error, "Code permanent invalide ou déjà utilisé.");
  if (typeof data !== "string" || !data) throw new Error("referral_attribution_not_confirmed");
  return data;
}

export async function getMyPermanentReferralChain(): Promise<PermanentReferralChain | null> {
  const { data, error } = await supabase.rpc("get_my_referral_chain");
  if (error) throw referralError(error, "Impossible de charger votre rattachement permanent.");
  return asChain(data);
}

export async function listMyPermanentReferrals(userId: string, offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<PermanentReferralNetworkRow>> {
  const { data, error, count } = await supabase
    .from("referral_network")
    .select("id,referrer_id,referred_user_id,source_code_id,attributed_at", { count: "exact" })
    .eq("referrer_id", userId)
    .order("attributed_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Impossible de charger vos filleuls permanents.");
  return makeReferralPage((data ?? []) as PermanentReferralNetworkRow[], offset, limit, count);
}

export async function listAdminMemberCodes(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<ReferralMember>> {
  const { data, error, count } = await supabase
    .from("referral_member_codes")
    .select("id,user_id,code,created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture des codes membres non autorisée par le backend.");

  const codes = (data ?? []) as PermanentReferralCode[];
  const ids = codes.map((item) => item.user_id);
  if (ids.length === 0) return makeReferralPage([], offset, limit, count);

  const { data: profiles, error: profilesError } = await supabase
    .from("profiles")
    .select("id,full_name,roles,is_active")
    .in("id", ids)
    .limit(limit);
  if (profilesError) throw referralError(profilesError, "Les profils membres ne sont pas lisibles par le backend.");
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile as Pick<Profile, "id" | "full_name" | "roles" | "is_active">]));
  return makeReferralPage(codes.map((item) => ({ ...item, profile: profileById.get(item.user_id) ?? null })), offset, limit, count);
}

export async function listAdminPermanentNetwork(offset = 0, limit = REFERRAL_PAGE_SIZE): Promise<ReferralPage<PermanentReferralNetworkRow>> {
  const { data, error, count } = await supabase
    .from("referral_network")
    .select("id,referrer_id,referred_user_id,source_code_id,attributed_at", { count: "exact" })
    .order("attributed_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw referralError(error, "Lecture du réseau permanent non autorisée par le backend.");
  return makeReferralPage((data ?? []) as PermanentReferralNetworkRow[], offset, limit, count);
}

export const REFERRAL_PARTICIPANT_ROLES: UserRole[] = ["customer", "seller", "courier"];
