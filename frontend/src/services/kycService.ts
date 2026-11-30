import { supabase } from "../lib/supabase";
import type { KycCase, KycCaseDocument, KycCaseStatus, KycTarget } from "../types";

export type KycOverview = Record<KycTarget, KycCase | null>;
export type AdminKycItem = KycCase & { source: "case" };

export async function getKycOverview(userId: string): Promise<KycOverview> {
  const { data, error } = await supabase.from("kyc_cases").select("*, documents:kyc_case_documents(*)").eq("user_id", userId).in("requested_role", ["seller", "courier"]).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const overview: KycOverview = { seller: null, courier: null };
  for (const row of (data ?? []) as KycCase[]) if (!overview[row.requested_role]) overview[row.requested_role] = row;
  return overview;
}

export async function getLatestKycCase(userId: string, target: KycTarget): Promise<KycCase | null> {
  const { data, error } = await supabase.from("kyc_cases").select("*, documents:kyc_case_documents(*)").eq("user_id", userId).eq("requested_role", target).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const latest = (data as KycCase | null) ?? null;
  return latest?.status === "rejected" ? null : latest;
}

export async function createKycDraft(_userId: string, target: KycTarget): Promise<KycCase> {
  const { data, error } = await supabase.rpc("create_kyc_case_draft", { p_requested_role: target });
  if (error) {
    if (error.message.includes("KYC_EMAIL_NOT_VERIFIED")) throw new Error("Confirmez votre adresse email avant de commencer le parcours partenaire.");
    if (error.message.includes("KYC_PROFESSIONAL_CHOICE_LOCKED")) throw new Error("Votre choix vendeur/coursier est verrouillé après la première soumission KYC.");
    throw new Error(error.message);
  }
  if (!data) throw new Error("KYC_DRAFT_NOT_CONFIRMED");
  return data as KycCase;
}

export async function updateKycCase(caseId: string, fields: Partial<Pick<KycCase, "vehicle_type" | "residence_area" | "emergency_contact_name" | "emergency_contact_relation" | "emergency_contact_phone" | "shop_commune" | "shop_neighborhood" | "shop_address" | "shop_employee_count">>): Promise<boolean> {
  const { data, error } = await supabase.from("kyc_cases").update(fields).eq("id", caseId).select("id").maybeSingle();
  return !error && Boolean(data?.id);
}

export async function addKycDocument(caseId: string, documentType: string, filePath: string): Promise<boolean> {
  const { data: latest } = await supabase.from("kyc_case_documents").select("version").eq("case_id", caseId).eq("document_type", documentType).order("version", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("kyc_case_documents").insert({ case_id: caseId, document_type: documentType, file_path: filePath, version: ((latest as { version?: number } | null)?.version ?? 0) + 1 });
  return !error;
}

export async function submitKycCase(caseId: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("submit_kyc_case", { p_case_id: caseId });
  if (!error) return { success: true };
  if (error.message.includes("KYC_REQUIRED_FIELDS")) return { success: false, error: "Tous les champs et pièces obligatoires doivent être complétés avant la soumission." };
  if (error.message.includes("KYC_EMAIL_NOT_VERIFIED")) return { success: false, error: "Confirmez votre adresse email avant de soumettre le dossier." };
  if (error.message.includes("KYC_PROFESSIONAL_CHOICE_LOCKED")) return { success: false, error: "Votre choix professionnel est verrouillé après une première soumission." };
  return { success: false, error: error.message };
}

export async function listKycCases(status: KycCaseStatus = "under_review"): Promise<AdminKycItem[]> {
  const statuses = status === "under_review" ? ["under_review", "submitted"] : [status];
  const { data: cases, error: casesError } = await supabase
    .from("kyc_cases")
    .select("*, documents:kyc_case_documents(*), applicant:profiles!kyc_cases_user_id_fkey(full_name, email, phone)")
    .in("status", statuses)
    .order("created_at", { ascending: true })
    .limit(100);
  if (casesError) throw new Error(casesError.message);
  return ((cases ?? []) as KycCase[])
    .map((item) => ({
      ...item,
      // signup_phone est le snapshot utile du numéro saisi à l'inscription.
      // Le fallback couvre les anciens dossiers dont le snapshot est absent.
      signup_phone: item.signup_phone ?? item.applicant?.phone ?? null,
      applicant: item.applicant
        ? { ...item.applicant, phone: item.applicant.phone ?? item.signup_phone ?? null }
        : item.applicant,
      source: "case" as const,
    }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function reviewKycCase(caseId: string, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("review_kyc_case", { p_case_id: caseId, p_decision: decision, p_reason: reason?.trim() || null });
  if (error) return { success: false, error: error.message };
  // L'enregistrement de la décision reste acquis même si Resend est temporairement indisponible.
  // Le worker reprend alors les lignes pending lors de sa prochaine exécution.
  await dispatchKycStatusEmail();
  return { success: true };
}

async function dispatchKycStatusEmail() {
  const { error } = await supabase.functions.invoke("send-kyc-status-email", { body: { source: "admin_review" } });
  if (error) console.warn("dispatchKycStatusEmail: worker deferred", error.message);
}

export async function reviewAdminKyc(item: AdminKycItem, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  return reviewKycCase(item.id, decision, reason);
}

export async function reviewKycDocument(documentId: string, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  if (decision !== "approved" && !reason?.trim()) return { success: false, error: "Un motif est obligatoire pour une pièce incorrecte." };
  const { error } = await supabase.rpc("review_kyc_document", {
    p_document_id: documentId,
    p_decision: decision,
    p_reason: reason?.trim() || null,
  });
  if (error) return { success: false, error: error.message };
  if (decision !== "approved") await dispatchKycStatusEmail();
  return { success: true };
}

export async function reviewKycEmergencyContact(caseId: string, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  if (decision !== "approved" && !reason?.trim()) return { success: false, error: "Un motif est obligatoire pour une correction du contact d’urgence." };
  const { error } = await supabase.rpc("review_kyc_emergency_contact", {
    p_case_id: caseId,
    p_decision: decision,
    p_reason: reason?.trim() || null,
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}

export function latestDocuments(caseData: KycCase | null): KycCaseDocument[] {
  const latest = new Map<string, KycCaseDocument>();
  for (const doc of caseData?.documents ?? []) if (!latest.has(doc.document_type) || latest.get(doc.document_type)!.version < doc.version) latest.set(doc.document_type, doc);
  return [...latest.values()];
}

export async function getKycSignedUrl(filePath: string): Promise<string | undefined> {
  const { data, error } = await supabase.storage.from("kyc").createSignedUrl(filePath, 60 * 60);
  return error ? undefined : data?.signedUrl;
}
