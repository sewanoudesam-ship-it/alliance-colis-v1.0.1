import { supabase } from "../lib/supabase";
import type { Profile, UserRole } from "../types";

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.error("getProfile:", error.message);
    return null;
  }
  return data as Profile | null;
}

/**
 * Une demande partenaire ne modifie pas directement les rôles : ceux-ci sont
 * contrôlés par le flux KYC/admin. Cette fonction reste un garde-fou explicite
 * pour les anciens consommateurs qui tentaient d'écrire profiles.role.
 */
export async function requestRoleUpgrade(
  _userId: string,
  target: "seller" | "courier"
): Promise<{ success: boolean; error?: string }> {
  return {
    success: false,
    error: `Une validation KYC est requise avant l'activation du rôle ${target}.`,
  };
}

export async function listProfiles(role?: UserRole): Promise<Profile[]> {
  let query = supabase.from("profiles").select("*").order("created_at", { ascending: false });
  if (role) query = query.contains("roles", [role]);
  const { data, error } = await query;
  if (error) {
    console.error("listProfiles:", error.message);
    return [];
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

export async function updateAvatar(userId: string, avatarUrl: string): Promise<boolean> {
  const { error } = await supabase.from("profiles").update({ avatar_url: avatarUrl }).eq("id", userId);
  return !error;
}
