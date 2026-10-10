import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getLatestKyc, submitKyc } from "../../services/kycService";
import type { KycDocument, KycTarget } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import FileUploader from "../shared/FileUploader";

type Props = {
  userId: string;
  target: KycTarget;
  onSubmitted?: () => void;
  onClose?: () => void;
};

export default function KycScreen({ userId, target, onSubmitted, onClose }: Props) {
  const [existing, setExisting] = useState<KycDocument | null | undefined>(undefined);
  const [documentType, setDocumentType] = useState(target === "seller" ? "rccm" : "cni");
  const [documentUrl, setDocumentUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadExisting = useCallback(async () => {
    setExisting(await getLatestKyc(userId, target));
  }, [userId, target]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadExisting(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadExisting]);

  async function handleSubmit() {
    setError(null);
    if (!documentUrl) {
      setError("Veuillez importer le justificatif requis avant d'envoyer votre demande.");
      return;
    }

    setSubmitting(true);
    const result = await submitKyc({ user_id: userId, target, document_type: documentType, document_url: documentUrl });
    if (!result.success) {
      setSubmitting(false);
      setError(result.error ?? "Erreur lors de l'envoi de votre dossier KYC.");
      return;
    }

    await loadExisting();
    setSubmitting(false);
    onSubmitted?.();
  }

  if (existing === undefined) return <div className="ac-skeleton" style={{ height: 220 }} />;

  const label = target === "seller" ? "vendeur" : "coursier";
  const roleTitle = target === "seller" ? "Vendeur" : "Coursier";

  if (existing?.status === "pending") {
    return (
      <StatusCard title="Dossier KYC en cours d'examen" onClose={onClose}>
        Votre demande {label} a bien été enregistrée. L'activation du rôle dépend de la validation administrative. Vous serez notifié après décision.
      </StatusCard>
    );
  }

  if (existing?.status === "approved") {
    return (
      <StatusCard title={`Demande ${roleTitle.toLowerCase()} approuvée`} onClose={onClose}>
        Votre dossier est approuvé. Le rôle est activé par le backend Supabase ; cette interface ne modifie jamais directement les rôles.
      </StatusCard>
    );
  }

  return (
    <div className="ac-card ac-card--pad">
      {existing?.status === "rejected" && (
        <div className="ac-alert ac-alert--danger ac-mb-8">
          Votre précédente demande a été refusée{existing.rejection_reason ? ` : ${existing.rejection_reason}` : "."} Vous pouvez corriger le justificatif et soumettre une nouvelle demande.
        </div>
      )}
      <h3 className="ac-mb-8">Demande KYC {roleTitle.toLowerCase()}</h3>
      <p className="ac-text-sm ac-mb-8">
        Votre compte reste client pendant l'examen. L'approbation administrative et les règles Supabase restent obligatoires avant toute activation.
      </p>
      {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}</div>}

      <div className="ac-field">
        <label className="ac-label">Type de justificatif</label>
        <select className="ac-select ac-full-width" value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
          {target === "seller" ? (
            <>
              <option value="rccm">RCCM / registre de commerce</option>
              <option value="cni">CNI du responsable</option>
              <option value="photo_boutique">Photo de la boutique</option>
            </>
          ) : (
            <>
              <option value="cni">CNI</option>
              <option value="permis">Permis de conduire</option>
              <option value="photo">Photo du coursier</option>
            </>
          )}
        </select>
      </div>

      <FileUploader
        bucket="kyc"
        userId={userId}
        label="Justificatif (photo, scan ou PDF)"
        accept="image/*,application/pdf"
        currentUrl={documentUrl || undefined}
        onUploaded={setDocumentUrl}
      />

      <div className="ac-flex ac-gap-8">
        {onClose && <button type="button" className="ac-btn ac-btn--outline" onClick={onClose}>Retour</button>}
        <button type="button" className="ac-btn ac-btn--primary" disabled={submitting || !documentUrl} onClick={handleSubmit}>
          {submitting ? "Envoi…" : "Envoyer ma demande KYC"}
        </button>
      </div>
    </div>
  );
}

function StatusCard({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  return (
    <div className="ac-card ac-card--pad ac-text-center">
      <img className="ac-visual-kit ac-visual-kit--status" src={brandVisuals.kycVerification} alt="Illustration de vérification d’un dossier KYC" loading="lazy" decoding="async" />
      <h3 className="ac-mb-8">{title}</h3>
      <p className="ac-text-sm ac-mb-8">{children}</p>
      {onClose && <button type="button" className="ac-btn ac-btn--outline" onClick={onClose}>Retour à l'accueil</button>}
    </div>
  );
}
