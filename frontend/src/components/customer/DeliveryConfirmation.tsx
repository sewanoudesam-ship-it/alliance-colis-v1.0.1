import { useCallback, useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import type { Delivery } from "../../types";
import { confirmCustomerDelivery } from "../../services/deliveryService";

type Props = {
  delivery: Delivery;
  onConfirmed: () => Promise<unknown> | void;
};

type ScannedPayload = { deliveryId?: string; delivery_id?: string; token?: string };

function readScan(value: string): ScannedPayload {
  const trimmed = value.trim();
  try {
    const parsed = JSON.parse(trimmed) as ScannedPayload;
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // Le QR peut aussi contenir une URL de confirmation.
  }
  try {
    const url = new URL(trimmed);
    return {
      deliveryId: url.searchParams.get("deliveryId") ?? url.searchParams.get("delivery_id") ?? undefined,
      token: url.searchParams.get("token") ?? undefined,
    };
  } catch {
    return { token: trimmed };
  }
}

function errorMessage(error?: string) {
  if (error?.includes("confirmation_token_required")) return "Saisissez le code manuel complet communiqué par le coursier.";
  if (error?.includes("invalid_confirmation_token")) return "Ce code QR est invalide ou a déjà été utilisé.";
  if (error?.includes("authentication_required")) return "Votre session a expiré. Reconnectez-vous puis réessayez.";
  if (error?.includes("delivery_not_confirmable")) return "Cette livraison ne peut plus être confirmée dans son état actuel.";
  if (error?.includes("delivery_not_accessible")) return "Cette livraison n’est pas rattachée à votre compte client.";
  if (error?.includes("confirmation_service_unavailable")) return "Le service de confirmation est momentanément indisponible. Actualisez le suivi puis réessayez.";
  if (error?.includes("confirmation_request_failed")) return "La demande de confirmation n’a pas pu être traitée. Vérifiez votre connexion puis réessayez.";
  if (error?.includes("network_error")) return "La connexion a été interrompue. Vérifiez votre réseau puis réessayez.";
  if (error?.includes("confirmation_not_recorded")) return "Le serveur n’a pas enregistré la réception. Actualisez le suivi puis réessayez.";
  return "La confirmation n’a pas abouti. Actualisez le suivi puis réessayez.";
}

export default function DeliveryConfirmation({ delivery, onConfirmed }: Props) {
  const [scanning, setScanning] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);

  const submitToken = useCallback(async (rawValue: string, method: "qr" | "manual_code") => {
    if (busy) return;
    const payload = readScan(rawValue);
    const token = payload.token?.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      setError("Aucun code de confirmation exploitable n’a été trouvé.");
      return;
    }
    if (payload.deliveryId && payload.deliveryId !== delivery.id) {
      setError("Ce QR code correspond à une autre livraison.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await confirmCustomerDelivery(delivery.id, token, method);
    if (!result.success) {
      setError(errorMessage(result.error));
      setBusy(false);
      return;
    }
    setNotice("Alliance Colis a enregistré votre réception. Merci.");
    setManualToken("");
    setBusy(false);
    await onConfirmed();
  }, [busy, delivery.id, onConfirmed]);

  useEffect(() => {
    if (!scanning || !videoRef.current) return undefined;
    let active = true;
    void import("@zxing/browser").then(({ BrowserQRCodeReader }) => {
      if (!active || !videoRef.current) return;
      const reader = new BrowserQRCodeReader();
      return reader.decodeFromVideoDevice(undefined, videoRef.current, (result) => {
        if (!active || !result) return;
        active = false;
        controlsRef.current?.stop();
        setScanning(false);
        void submitToken(result.getText(), "qr");
      }).then((controls) => {
        if (active) controlsRef.current = controls;
        else controls.stop();
      });
    }).catch(() => {
      if (active) {
        setScanning(false);
        setError("La caméra n’est pas disponible. Autorisez-la ou utilisez la saisie manuelle du code.");
      }
    });

    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [scanning, submitToken]);

  if (delivery.status === "delivered") {
    return <div className="ac-alert ac-alert--success" role="status"><strong>Réception confirmée.</strong><p className="ac-text-sm ac-mt-8">Le colis a été marqué comme reçu par le client.</p></div>;
  }

  if (delivery.status === "assigned") {
    return <div className="ac-alert ac-alert--info" role="status"><strong>Livraison attribuée au coursier.</strong><p className="ac-text-sm ac-mt-8">La confirmation sera disponible après l’acceptation de la course par le coursier.</p></div>;
  }

  if (!["accepted", "picked_up", "in_progress"].includes(delivery.status)) return null;

  async function confirmManually() {
    if (!window.confirm("Confirmez-vous avoir reçu ce colis ? Cette action clôturera la livraison.")) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await confirmCustomerDelivery(delivery.id, null, "manual");
    if (!result.success) {
      setError(errorMessage(result.error));
      setBusy(false);
      return;
    }
    setNotice("Alliance Colis a enregistré votre réception. Merci.");
    setBusy(false);
    await onConfirmed();
  }

  return (
    <div className="ac-card ac-card--pad ac-mb-8" style={{ borderColor: "rgba(30,158,99,0.35)" }}>
      <h2 className="ac-section-title">Confirmer la réception</h2>
      <p className="ac-text-sm ac-mb-8">Seul le client peut clôturer cette livraison. Scannez le QR présenté par le coursier, ou confirmez manuellement si vous avez déjà reçu le colis.</p>
      {error && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">{error}</div>}
      {notice && <div className="ac-alert ac-alert--success ac-mb-8" role="status">{notice}</div>}
      {scanning && <div className="ac-card ac-mb-8" style={{ overflow: "hidden", background: "#10101a" }}><video ref={videoRef} style={{ width: "100%", display: "block", minHeight: 220 }} muted playsInline /><p style={{ color: "#fff", padding: 12, textAlign: "center" }}>Placez le QR dans le cadre.</p></div>}
      <div className="ac-flex ac-gap-8 ac-flex-wrap">
        <button type="button" className="ac-btn ac-btn--primary" disabled={busy} onClick={() => { setError(null); setScanning((value) => !value); }}>
          {scanning ? "Fermer le scanner" : "Scanner le QR du coursier"}
        </button>
        <button type="button" className="ac-btn ac-btn--dark" disabled={busy} onClick={() => void confirmManually()}>{busy ? "Confirmation…" : "J’ai reçu mon colis"}</button>
      </div>
      <details className="ac-mt-8">
        <summary className="ac-text-sm">Saisir le code manuellement</summary>
        <div className="ac-flex ac-gap-8 ac-mt-8" style={{ alignItems: "flex-start" }}>
          <input className="ac-input" value={manualToken} onChange={(event) => setManualToken(event.target.value)} placeholder="Collez le code complet communiqué par le coursier" aria-label="Code manuel de confirmation" autoComplete="off" spellCheck={false} />
          <button type="button" className="ac-btn ac-btn--outline" disabled={busy || !manualToken.trim()} onClick={() => void submitToken(manualToken, "manual_code")}>Valider</button>
        </div>
      </details>
    </div>
  );
}
