import { supabase } from "../lib/supabase";
import type { KycDocument, KycStatus, KycTarget } from "../types";

export type KycOverview = Record<KycTarget, KycDocument | null>;

/** État canonique des deux parcours KYC pour le compte connecté. */
export async function getKycOverview(userId: string): Promise<KycOverview> {
  const { data, error } = await supabase
    .from("kyc_documents")
    .select("*")
    .eq("user_id", userId)
    .in("requested_role", ["seller", "courier"])
    .order("created_at", { ascending: false });

  if (error) {
    console.error("getKycOverview:", error.message);
    throw new Error(error.message);
  }

  const overview: KycOverview = { seller: null, courier: null };
  for (const row of (data ?? []) as KycDocument[]) {
    if (!overview[row.requested_role]) overview[row.requested_role] = row;
  }
  return overview;
}

export async function getLatestKyc(userId: string, target: KycTarget): Promise<KycDocument | null> {
  const { data, error } = await supabase
    .from("kyc_documents")
    .select("*")
    .eq("user_id", userId)
    .eq("requested_role", target)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("getLatestKyc:", error.message);
    return null;
  }
  return (data as KycDocument | null) ?? null;
}

export async function submitKyc(payload: {
  user_id: string;
  target: KycTarget;
  document_type: string;
  document_url: string;
}): Promise<{ success: boolean; error?: string }> {
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("roles")
    .eq("id", payload.user_id)
    .maybeSingle();
  if (profileError) return { success: false, error: profileError.message };

  const roles = (profile?.roles ?? []) as string[];
  const incompatible = payload.target === "seller" ? "courier" : "seller";
  if (roles.includes(incompatible)) {
    return { success: false, error: "Les rôles vendeur et coursier sont incompatibles pour la V1." };
  }
  if (roles.includes(payload.target)) {
    return { success: false, error: `Le rôle ${payload.target === "seller" ? "vendeur" : "coursier"} est déjà actif.` };
  }

  const existing = await getLatestKyc(payload.user_id, payload.target);
  if (existing?.status === "pending") {
    return { success: false, error: "Une demande KYC est déjà en cours d'examen." };
  }
  if (existing?.status === "approved") {
    return { success: false, error: "Cette demande KYC est déjà approuvée." };
  }

  const incompatibleRequest = await getLatestKyc(payload.user_id, incompatible as KycTarget);
  if (incompatibleRequest) {
    return {
      success: false,
      error: `Une demande KYC ${incompatible === "seller" ? "vendeur" : "coursier"} existe déjà. Vous devez poursuivre uniquement ce parcours.`,
    };
  }

  const { error } = await supabase.from("kyc_documents").insert({
    user_id: payload.user_id,
    requested_role: payload.target,
    document_type: payload.document_type,
    document_url: payload.document_url,
    status: "pending",
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}

/** Admin : liste les demandes KYC dans le statut demandé. */
export async function listKyc(status: KycStatus = "pending"): Promise<KycDocument[]> {
  const { data, error } = await supabase
    .from("kyc_documents")
    .select("*")
    .eq("status", status)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("listKyc:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as KycDocument[];
}

/**
 * Admin : le trigger activate_role_after_kyc() active le rôle après approbation.
 * Le frontend ne modifie donc jamais profiles.roles directement.
 */
export async function approveKyc(doc: KycDocument, adminId?: string): Promise<{ success: boolean; error?: string }> {
  const { data: authData } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("kyc_documents")
    .update({ status: "approved", reviewed_by: adminId ?? authData.user?.id ?? null, reviewed_at: new Date().toISOString() })
    .eq("id", doc.id)
    .eq("status", "pending");
  if (error) return { success: false, error: error.message };
  return { success: true };
}

/** Admin : refuse une demande KYC et conserve le motif en base. */
export async function rejectKyc(
  doc: KycDocument,
  comment: string,
  adminId?: string,
): Promise<{ success: boolean; error?: string }> {
  const reason = comment.trim();
  if (!reason) return { success: false, error: "Le motif du refus est obligatoire pour informer l'utilisateur par email." };

  const { data, error } = await supabase.functions.invoke("reject-kyc-and-notify", {
    body: { document_id: doc.id, reason, admin_id: adminId },
  });
  if (error) {
    console.error("rejectKyc:", error.message);
    return { success: false, error: "Le refus n'a pas été enregistré : l'email obligatoire n'a pas pu être envoyé." };
  }
  if (!data?.success || data.email_sent !== true) {
    return { success: false, error: "Le refus n'a pas été enregistré : confirmation d'envoi email absente." };
  }
  return { success: true };
}
