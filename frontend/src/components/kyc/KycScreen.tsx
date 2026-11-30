import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createKycDraft, addKycDocument, getKycSignedUrl, getLatestKycCase, latestDocuments, submitKycCase, updateKycCase } from "../../services/kycService";
import type { KycCase, KycTarget } from "../../types";
import FileUploader from "../shared/FileUploader";

type Props = { userId: string; target: KycTarget; onSubmitted?: () => void; onClose?: () => void };
type FormState = Record<string, string | number>;

type Requirement = { type: string; label: string; help: string; required: boolean };

const COURIER_DOCS: Requirement[] = [
  { type: "identity_front", label: "CNI recto", help: "Document complet, net et bien éclairé.", required: true },
  { type: "identity_back", label: "CNI verso", help: "Le verso complet doit être visible.", required: true },
  { type: "selfie", label: "Selfie", help: "Visage dégagé, sans filtre ni lunettes teintées.", required: true },
  { type: "driver_license", label: "Permis de conduire", help: "Requis si le véhicule utilisé nécessite un permis.", required: false },
  { type: "vehicle_registration", label: "Carte grise", help: "Requise pour une moto ou un véhicule immatriculé.", required: false },
];
const SELLER_DOCS: Requirement[] = [
  { type: "identity_front", label: "CNI recto", help: "Document complet, net et bien éclairé.", required: true },
  { type: "identity_back", label: "CNI verso", help: "Le verso complet doit être visible.", required: true },
  { type: "selfie", label: "Selfie", help: "Visage dégagé, sans filtre ni lunettes teintées.", required: true },
  { type: "shop_photo", label: "Photo de la boutique", help: "Photo réelle de la boutique ou de l'espace de vente.", required: true },
  { type: "rccm", label: "RCCM", help: "Facultatif dans le parcours standard V1.", required: false },
];

export default function KycScreen({ userId, target, onSubmitted, onClose }: Props) {
  const [caseData, setCaseData] = useState<KycCase | null>(null);
  const [form, setForm] = useState<FormState>({ shop_employee_count: 0 });
  const [step, setStep] = useState(1);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const persistedFormRef = useRef<string | null>(null);
  const saveInFlightRef = useRef<Promise<boolean> | null>(null);

  const requirements = target === "seller" ? SELLER_DOCS : COURIER_DOCS;
  const roleLabel = target === "seller" ? "vendeur" : "coursier";
  const latest = useMemo(() => latestDocuments(caseData), [caseData]);
  const docs = useMemo(() => new Map(latest.map((doc) => [doc.document_type, doc])), [latest]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await getLatestKycCase(userId, target);
      const current = loaded ?? await createKycDraft(userId, target);
      setCaseData(current);
      const loadedForm = {
        residence_area: current.residence_area ?? "",
        emergency_contact_name: current.emergency_contact_name ?? "",
        emergency_contact_relation: current.emergency_contact_relation ?? "",
        emergency_contact_phone: current.emergency_contact_phone ?? "",
        vehicle_type: current.vehicle_type ?? "",
        shop_commune: current.shop_commune ?? "",
        shop_neighborhood: current.shop_neighborhood ?? "",
        shop_address: current.shop_address ?? "",
        shop_employee_count: current.shop_employee_count ?? 0,
      };
      persistedFormRef.current = JSON.stringify(loadedForm);
      setForm(loadedForm);
      const signed = await Promise.all(latestDocuments(current).map(async (doc) => [doc.document_type, await getKycSignedUrl(doc.file_path)] as const));
      setPreviews(Object.fromEntries(signed.filter((entry): entry is [string, string] => Boolean(entry[1]))));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger votre dossier KYC."); }
    finally { setLoading(false); }
  }, [target, userId]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  function setField(name: string, value: string | number) { setForm((current) => ({ ...current, [name]: value })); }
  const persistForm = useCallback(async (caseId: string, snapshot: FormState) => {
    while (saveInFlightRef.current) await saveInFlightRef.current;
    const request = updateKycCase(caseId, snapshot as Parameters<typeof updateKycCase>[1]).catch(() => false);
    saveInFlightRef.current = request;
    const ok = await request;
    if (saveInFlightRef.current === request) saveInFlightRef.current = null;
    if (ok) persistedFormRef.current = JSON.stringify(snapshot);
    return ok;
  }, []);
  const saveFields = useCallback(async () => {
    if (!caseData) return false;
    const ok = await persistForm(caseData.id, form);
    if (!ok) { setError("Impossible d'enregistrer les informations du dossier."); return false; }
    return true;
  }, [caseData, form, persistForm]);
  const handleClose = useCallback(async () => {
    if (caseData && ["draft", "needs_correction"].includes(caseData.status) && !(await saveFields())) return;
    onClose?.();
  }, [caseData, onClose, saveFields]);

  useEffect(() => {
    if (!caseData || !["draft", "needs_correction"].includes(caseData.status) || loading || submitting) return;
    const snapshot = { ...form };
    const serialized = JSON.stringify(snapshot);
    if (serialized === persistedFormRef.current) return;
    const timer = window.setTimeout(() => { void persistForm(caseData.id, snapshot); }, 700);
    return () => window.clearTimeout(timer);
  }, [caseData, form, loading, persistForm, submitting]);

  useEffect(() => {
    const onAndroidBack = () => { void handleClose(); };
    window.addEventListener("alliance-colis:kyc-back", onAndroidBack);
    return () => window.removeEventListener("alliance-colis:kyc-back", onAndroidBack);
  }, [handleClose]);

  useEffect(() => {
    if (!caseData || !["draft", "needs_correction"].includes(caseData.status) || loading || submitting) return;
    const persistBeforeSuspend = () => { void persistForm(caseData.id, { ...form }); };
    const onVisibilityChange = () => { if (document.visibilityState === "hidden") persistBeforeSuspend(); };
    window.addEventListener("pagehide", persistBeforeSuspend);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", persistBeforeSuspend);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [caseData, form, loading, persistForm, submitting]);
  async function handleUpload(type: string, path: string, url: string) {
    if (!caseData) return;
    setUploading(type); setError(null);
    const ok = await addKycDocument(caseData.id, type, path);
    if (!ok) { setError("Le fichier est envoyé mais n'a pas pu être associé au dossier."); setUploading(null); return; }
    setPreviews((current) => ({ ...current, [type]: url }));
    setCaseData(await getLatestKycCase(userId, target));
    setUploading(null);
  }
  async function handleSubmit() {
    setError(null);
    if (!caseData) return;
    const requiredFields = target === "courier"
      ? ["residence_area", "vehicle_type", "emergency_contact_name", "emergency_contact_relation", "emergency_contact_phone"]
      : ["shop_commune", "shop_neighborhood", "shop_address"];
    const missingFields = requiredFields.filter((field) => !String(form[field] ?? "").trim());
    if (target === "seller" && (form.shop_employee_count === undefined || form.shop_employee_count === null || Number(form.shop_employee_count) < 0)) missingFields.push("shop_employee_count");
    if (missingFields.length) { setError("Tous les champs obligatoires doivent être renseignés avant l'envoi."); setStep(1); return; }
    const missing = requirements.filter((requirement) => requirement.required && !docs.has(requirement.type));
    if (missing.length) { setError(`Pièces obligatoires manquantes : ${missing.map((item) => item.label).join(", ")}.`); setStep(2); return; }
    if (!(await saveFields())) return;
    setSubmitting(true);
    const result = await submitKycCase(caseData.id);
    setSubmitting(false);
    if (!result.success) { setError(result.error ?? "La soumission a échoué."); return; }
    await load(); onSubmitted?.();
  }

  if (loading) return <div className="ac-skeleton" style={{ height: 260 }} />;
  if (!caseData) return <div className="ac-alert ac-alert--danger">{error ?? "Dossier indisponible."}</div>;
  if (["under_review", "submitted"].includes(caseData.status)) return <StatusCard title="Dossier en cours de vérification" onClose={handleClose}>Votre dossier {roleLabel} est bien reçu. L'activation du rôle dépend d'une validation administrative.</StatusCard>;
  if (caseData.status === "approved") return <StatusCard title={`Dossier ${roleLabel} approuvé`} onClose={handleClose}>Votre dossier a été validé par l'administration. Le rôle est activé côté serveur.</StatusCard>;

  const correction = caseData.status === "needs_correction";
  return <div className="ac-card ac-card--pad">
    <div className="ac-kyc-head"><div><span className="ac-eyebrow">Vérification partenaire</span><h3>{correction ? "Corriger mon dossier" : `Devenir ${roleLabel}`}</h3></div><span className={`ac-badge ${correction ? "ac-badge--danger" : "ac-badge--brand"}`}>{correction ? "Correction demandée" : `Étape ${step}/3`}</span></div>
    {correction && <div className="ac-alert ac-alert--danger ac-mb-8"><strong>Action requise.</strong> {caseData.decision_reason ?? "L'administration demande une correction de votre dossier."}</div>}
    {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}</div>}
    {step === 1 && <section><h4>1. Vos informations</h4><p className="ac-text-sm">Les informations de votre profil sont réutilisées. Complétez uniquement ce qui manque.</p>{target === "courier" ? <><Field label="Zone de résidence" value={String(form.residence_area ?? "")} onChange={(value) => setField("residence_area", value)} /><Field label="Type de véhicule utilisé" value={String(form.vehicle_type ?? "")} onChange={(value) => setField("vehicle_type", value)} placeholder="Moto, voiture, vélo…" /><div className="ac-form-grid"><Field label="Nom du contact d'urgence" value={String(form.emergency_contact_name ?? "")} onChange={(value) => setField("emergency_contact_name", value)} /><Field label="Lien" value={String(form.emergency_contact_relation ?? "")} onChange={(value) => setField("emergency_contact_relation", value)} /><Field label="Téléphone d'urgence" value={String(form.emergency_contact_phone ?? "")} onChange={(value) => setField("emergency_contact_phone", value)} /></div></> : <><div className="ac-form-grid"><Field label="Commune" value={String(form.shop_commune ?? "")} onChange={(value) => setField("shop_commune", value)} /><Field label="Quartier" value={String(form.shop_neighborhood ?? "")} onChange={(value) => setField("shop_neighborhood", value)} /></div><Field label="Adresse ou repère de la boutique" value={String(form.shop_address ?? "")} onChange={(value) => setField("shop_address", value)} /><Field label="Nombre d'employés" type="number" value={String(form.shop_employee_count ?? 0)} onChange={(value) => setField("shop_employee_count", Math.max(0, Number(value) || 0))} /></>}</section>}
    {step === 2 && <section><h4>2. Vos documents</h4><p className="ac-text-sm">Les pièces refusées ou à corriger peuvent être remplacées sans reprendre tout le dossier.</p>{requirements.map((requirement) => { const existing = docs.get(requirement.type); return <div className="ac-kyc-document" key={requirement.type}><div><strong>{requirement.label} {requirement.required && <span className="ac-required">Obligatoire</span>}</strong><p className="ac-text-sm">{requirement.help}</p>{existing?.status === "needs_correction" && <p className="ac-text-sm ac-text-danger">Correction : {existing.correction_reason ?? caseData.decision_reason}</p>}</div><FileUploader bucket="kyc" userId={userId} label="" accept="image/*,application/pdf" currentUrl={previews[requirement.type]} onUploaded={() => undefined} onUploadedPath={(path, url) => handleUpload(requirement.type, path, url)} /><span className="ac-badge ac-badge--neutral">{uploading === requirement.type ? "Envoi…" : existing ? "Ajouté" : requirement.required ? "À fournir" : "Facultatif"}</span></div>; })}</section>}
    {step === 3 && <section><h4>3. Vérification et envoi</h4><div className="ac-summary"><p><strong>Parcours :</strong> {roleLabel}</p><p><strong>Documents :</strong> {latest.length} ajoutés sur {requirements.length}</p><p><strong>Statut :</strong> {correction ? "Correction à resoumettre" : "Brouillon"}</p></div><p className="ac-text-sm">En envoyant ce dossier, vous confirmez que les informations sont exactes. La décision appartient exclusivement à l'administration Alliance Colis.</p></section>}
    <div className="ac-flex ac-gap-8 ac-mt-16">{onClose && <button type="button" className="ac-btn ac-btn--outline" onClick={() => { void handleClose(); }}>Retour</button>}{step > 1 && <button type="button" className="ac-btn ac-btn--outline" onClick={() => setStep((value) => value - 1)}>Précédent</button>}{step < 3 ? <button type="button" className="ac-btn ac-btn--primary" onClick={async () => { if (step === 1 && !(await saveFields())) return; setStep((value) => value + 1); }}>{step === 1 ? "Continuer" : "Vérifier mon dossier"}</button> : <button type="button" className="ac-btn ac-btn--primary" disabled={submitting || uploading !== null} onClick={handleSubmit}>{submitting ? "Envoi…" : correction ? "Resoumettre mon KYC" : "Envoyer mon dossier"}</button>}</div>
  </div>;
}

function Field({ label, value, onChange, placeholder, type = "text", required = true }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string; required?: boolean }) { return <label className="ac-field"><span className="ac-label">{label} {required && <span className="ac-required">Obligatoire</span>}</span><input className="ac-input" required={required} type={type} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /></label>; }
function StatusCard({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) { return <div className="ac-card ac-card--pad ac-text-center"><h3>{title}</h3><p className="ac-text-sm ac-mb-8">{children}</p>{onClose && <button type="button" className="ac-btn ac-btn--outline" onClick={onClose}>Retour à l'accueil</button>}</div>; }
