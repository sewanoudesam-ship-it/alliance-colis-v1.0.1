import { supabase } from "../lib/supabase";
import type { KycCase, KycCaseDocument, KycCaseStatus, KycDocument, KycStatus, KycTarget } from "../types";

export type KycOverview = Record<KycTarget, KycCase | null>;
export type AdminKycItem =
  | (KycCase & { source: "case" })
  | (KycCase & { source: "legacy"; legacyDocument: KycDocument });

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
  return (data as KycCase | null) ?? null;
}

export async function createKycDraft(userId: string, target: KycTarget): Promise<KycCase> {
  const existing = await getLatestKycCase(userId, target);
  if (existing) return existing;
  const { data, error } = await supabase.from("kyc_cases").insert({ user_id: userId, requested_role: target, status: "draft" }).select("*").single();
  if (error) throw new Error(error.message);
  return data as KycCase;
}

export async function updateKycCase(caseId: string, fields: Partial<Pick<KycCase, "vehicle_type" | "residence_area" | "emergency_contact_name" | "emergency_contact_relation" | "emergency_contact_phone" | "shop_commune" | "shop_neighborhood" | "shop_address" | "shop_employee_count">>): Promise<boolean> {
  const { error } = await supabase.from("kyc_cases").update(fields).eq("id", caseId);
  return !error;
}

export async function addKycDocument(caseId: string, documentType: string, filePath: string): Promise<boolean> {
  const { data: latest } = await supabase.from("kyc_case_documents").select("version").eq("case_id", caseId).eq("document_type", documentType).order("version", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("kyc_case_documents").insert({ case_id: caseId, document_type: documentType, file_path: filePath, status: "submitted", version: ((latest as { version?: number } | null)?.version ?? 0) + 1 });
  return !error;
}

export async function submitKycCase(caseId: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("submit_kyc_case", { p_case_id: caseId });
  return error ? { success: false, error: error.message } : { success: true };
}

export async function listKycCases(status: KycCaseStatus = "under_review"): Promise<AdminKycItem[]> {
  const statuses = status === "under_review" ? ["under_review", "submitted"] : [status];
  const [{ data: cases, error: casesError }, { data: legacy, error: legacyError }] = await Promise.all([
    supabase.from("kyc_cases").select("*, documents:kyc_case_documents(*)").in("status", statuses).order("created_at", { ascending: true }).limit(100),
    status === "under_review"
      ? supabase.from("kyc_documents").select("*").eq("status", "pending").order("created_at", { ascending: true }).limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (casesError) throw new Error(casesError.message);
  if (legacyError) throw new Error(legacyError.message);

  const modernItems = ((cases ?? []) as KycCase[]).map((item) => ({ ...item, source: "case" as const }));
  const legacyItems = ((legacy ?? []) as KycDocument[]).map((document) => ({
    id: document.id,
    user_id: document.user_id,
    requested_role: document.requested_role,
    status: "under_review" as const,
    revision: 1,
    submitted_at: document.created_at,
    reviewed_by: document.reviewed_by,
    reviewed_at: document.reviewed_at,
    decision_reason: document.rejection_reason,
    created_at: document.created_at,
    updated_at: document.updated_at,
    documents: [],
    source: "legacy" as const,
    legacyDocument: document,
  }));
  return [...modernItems, ...legacyItems].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function reviewKycCase(caseId: string, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("review_kyc_case", { p_case_id: caseId, p_decision: decision, p_reason: reason?.trim() || null });
  if (error) return { success: false, error: error.message };
  // L'enregistrement de la décision reste acquis même si Resend est temporairement indisponible.
  // Le worker reprend alors les lignes pending lors de sa prochaine exécution.
  const { error: dispatchError } = await supabase.functions.invoke("send-kyc-status-email", { body: { source: "admin_review" } });
  if (dispatchError) console.warn("reviewKycCase: email worker deferred", dispatchError.message);
  return { success: true };
}

export async function reviewAdminKyc(item: AdminKycItem, decision: "approved" | "needs_correction" | "rejected", reason?: string): Promise<{ success: boolean; error?: string }> {
  if (item.source === "case") return reviewKycCase(item.id, decision, reason);
  if (decision === "approved") return approveKyc(item.legacyDocument);
  return rejectKyc(item.legacyDocument, reason ?? "Document non conforme.");
}

// Compatibilité avec les anciens composants administratifs pendant la migration.
export async function getLatestKyc(userId: string, target: KycTarget): Promise<KycDocument | null> {
  const { data, error } = await supabase.from("kyc_documents").select("*").eq("user_id", userId).eq("requested_role", target).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return null;
  return (data as KycDocument | null) ?? null;
}

export async function submitKyc(payload: { user_id: string; target: KycTarget; document_type: string; document_url: string }): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from("kyc_documents").insert({ user_id: payload.user_id, requested_role: payload.target, document_type: payload.document_type, document_url: payload.document_url, status: "pending" });
  return error ? { success: false, error: error.message } : { success: true };
}

export async function listKyc(status: KycStatus = "pending"): Promise<KycDocument[]> {
  const { data, error } = await supabase.from("kyc_documents").select("*").eq("status", status).order("created_at", { ascending: true }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as KycDocument[];
}

export async function approveKyc(doc: KycDocument): Promise<{ success: boolean; error?: string }> {
  const { data: authData } = await supabase.auth.getUser();
  const { error } = await supabase.from("kyc_documents").update({ status: "approved", reviewed_by: authData.user?.id ?? null, reviewed_at: new Date().toISOString() }).eq("id", doc.id).eq("status", "pending");
  return error ? { success: false, error: error.message } : { success: true };
}

export async function rejectKyc(doc: KycDocument, comment: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke("reject-kyc-and-notify", { body: { document_id: doc.id, reason: comment.trim() } });
  if (error || !data?.success) return { success: false, error: error?.message ?? "Le refus n'a pas été enregistré." };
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
