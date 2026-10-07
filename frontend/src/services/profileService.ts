import { supabase } from "../lib/supabase";
import type { KycTarget, Profile, UserRole } from "../types";

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.error("getProfile:", error.message);
    throw new Error(error.message);
  }
  return data as Profile | null;
}

export type RoleUpgradeResult = {
  success: boolean;
  target?: KycTarget;
  status?: "none" | "pending" | "approved" | "rejected";
  error?: string;
};

/**
 * Vérifie l'état de la demande avant d'ouvrir le formulaire.
 * Cette fonction ne modifie jamais le rôle : l'approbation backend/KYC reste
 * l'autorité de production.
 */
export async function requestRoleUpgrade(userId: string, target: KycTarget): Promise<RoleUpgradeResult> {
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("roles")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) return { success: false, error: `Impossible de vérifier votre profil : ${profileError.message}` };

  const roles = (profile?.roles ?? []) as UserRole[];
  const activeRole = target === "seller" ? "seller" : "courier";
  const incompatibleRole = target === "seller" ? "courier" : "seller";
  if (roles.includes(activeRole)) {
    return { success: false, target, status: "approved", error: `Votre compte possède déjà le rôle ${target === "seller" ? "vendeur" : "coursier"}.` };
  }
  if (roles.includes(incompatibleRole)) {
    return { success: false, target, error: "Les rôles vendeur et coursier sont incompatibles pour la V1." };
  }

  const { data: existing, error } = await supabase
    .from("kyc_documents")
    .select("status")
    .eq("user_id", userId)
    .eq("requested_role", target)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { success: false, error: `Impossible de vérifier votre demande KYC : ${error.message}` };
  if (!existing) return { success: true, target, status: "none" };

  const status = existing.status as RoleUpgradeResult["status"];
  if (status === "pending") return { success: true, target, status: "pending" };
  if (status === "approved") return { success: true, target, status: "approved" };
  return { success: true, target, status: "rejected" };
}

export async function listProfiles(role?: UserRole): Promise<Profile[]> {
  let query = supabase.from("profiles").select("*").order("created_at", { ascending: false });
  if (role) query = query.contains("roles", [role]);
  const { data, error } = await query;
  if (error) {
    console.error("listProfiles:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Profile[];
}

/** Admin : remplace l'ensemble des rôles par un tableau conforme au contrat. */
export async function adminSetRole(userId: string, role: UserRole): Promise<boolean> {
  const roles: UserRole[] = role === "customer" ? ["customer"] : ["customer", role];
  const { error } = await supabase.from("profiles").update({ roles }).eq("id", userId);
  if (error) {
    console.error("adminSetRole:", error.message);
    return false;
  }
  return true;
}

export async function updateAvatar(userId: string, avatarUrl: string): Promise<{ success: boolean; error?: string }> {
  if (!avatarUrl.trim()) return { success: false, error: "Le chemin de la photo est vide." };
  const { error } = await supabase
    .from("profiles")
    .update({ avatar_url: avatarUrl })
    .eq("id", userId);
  if (error) return { success: false, error: error.message };
  return { success: true };
}
