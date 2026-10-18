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
  const incompatiblePendingRole = target === "seller" ? "courier_pending" : "seller_pending";
  if (roles.includes(activeRole)) {
    return { success: false, target, status: "approved", error: `Votre compte possède déjà le rôle ${target === "seller" ? "vendeur" : "coursier"}.` };
  }
  if (roles.includes(incompatibleRole) || roles.includes(incompatiblePendingRole)) {
    return { success: false, target, error: "Les rôles vendeur et coursier sont incompatibles pour la V1." };
  }

  const [modernResult, legacyResult] = await Promise.all([
    supabase.from("kyc_cases").select("status").eq("user_id", userId).eq("requested_role", target).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("kyc_documents").select("status").eq("user_id", userId).eq("requested_role", target).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (modernResult.error || legacyResult.error) {
    const message = modernResult.error?.message ?? legacyResult.error?.message;
    return { success: false, error: `Impossible de vérifier votre demande KYC : ${message}` };
  }

  const modernStatus = modernResult.data?.status as string | undefined;
  const legacyStatus = legacyResult.data?.status as string | undefined;
  if (legacyStatus === "pending") return { success: false, target, status: "pending", error: "Un dossier historique est déjà en cours d’examen. N’envoyez pas de nouvelle demande." };
  if (modernStatus === "approved" || legacyStatus === "approved") {
    return { success: false, target, status: "approved", error: "Un dossier KYC est marqué approuvé, mais le rôle correspondant n’est pas actif. Contactez l’administration pour réconciliation." };
  }
  if (modernStatus === "submitted" || modernStatus === "under_review" || modernStatus === "needs_correction" || legacyStatus === "pending") {
    return { success: true, target, status: "pending" };
  }
  if (modernStatus === "rejected" || legacyStatus === "rejected") return { success: true, target, status: "rejected" };
  // Un statut moderne inconnu n’autorise pas l’ouverture d’une seconde demande.
  if (modernStatus && modernStatus !== "draft") return { success: true, target, status: "pending" };
  return { success: true, target, status: "none" };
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

export async function updateAvatar(userId: string, avatarUrl: string): Promise<{ success: boolean; error?: string }> {
  if (!avatarUrl.trim()) return { success: false, error: "Le chemin de la photo est vide." };
  const { error } = await supabase
    .from("profiles")
    .update({ avatar_url: avatarUrl })
    .eq("id", userId);
  if (error) return { success: false, error: error.message };
  return { success: true };
}
