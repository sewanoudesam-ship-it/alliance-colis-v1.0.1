import { useCallback, useEffect, useRef, useState } from "react";
import { Camera } from "@capacitor/camera";
import { Capacitor } from "@capacitor/core";
import { QRCodeSVG } from "qrcode.react";
import type { DeliveryTransferQr as TransferQrPayload } from "../../types";
import { confirmTransferHandover, confirmTransferReceipt, getCourierTransferQr } from "../../services/deliveryService";
import type { IScannerControls } from "@zxing/browser";
import allianceColisLogo from "../../assets/logo.png";

type Props = {
  transferId: string;
  mode: "outgoing" | "incoming";
  onChanged?: () => Promise<unknown> | void;
};

function scannerErrorMessage(cause: unknown) {
  const errorName = cause && typeof cause === "object" && "name" in cause ? String(cause.name) : "";
  if (!Capacitor.isNativePlatform() && !window.isSecureContext) return "L’accès caméra nécessite une connexion sécurisée. Ouvrez Alliance Colis depuis l’application ou en HTTPS.";
  if (errorName === "NotAllowedError" || errorName === "PermissionDeniedError") return "Accès caméra refusé. Autorisez la caméra pour Alliance Colis dans les paramètres Android, puis réessayez.";
  if (errorName === "NotFoundError" || errorName === "DevicesNotFoundError") return "Aucune caméra disponible sur cet appareil.";
  if (errorName === "NotReadableError" || errorName === "TrackStartError") return "La caméra est déjà utilisée ou indisponible. Fermez les autres applications qui l’utilisent, puis réessayez.";
  return "Impossible de démarrer le scanner. Vérifiez l’autorisation caméra et réessayez.";
}

export default function DeliveryTransferQr({ transferId, mode, onChanged }: Props) {
  const [payload, setPayload] = useState<TransferQrPayload | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraPermissionBusy, setCameraPermissionBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [financeNotice, setFinanceNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);

  const submit = useCallback(async (raw: string) => {
    let token = raw.trim();
    try {
      const parsed = JSON.parse(token) as { token?: string };
      token = parsed.token?.trim() ?? token;
    } catch { /* QR brut accepté */ }
    if (!token) { setError("QR de transfert vide."); return; }
    setBusy(true); setError(null); setNotice(null);
    const result = await confirmTransferReceipt(transferId, token);
    if (!result.success) {
      setError(result.error?.includes("invalid_transfer_qr") ? "Ce QR est invalide ou déjà utilisé." : "La remise n’a pas pu être confirmée.");
      setBusy(false);
      return;
    }
    setNotice("Réception du colis confirmée. Vous pouvez poursuivre la livraison.");
    setBusy(false);
    await onChanged?.();
  }, [onChanged, transferId]);

  async function toggleScanner() {
    if (scanning) {
      controlsRef.current?.stop();
      controlsRef.current = null;
      setScanning(false);
      return;
    }
    setError(null);
    setCameraPermissionBusy(true);
    try {
      if (Capacitor.isNativePlatform()) {
        let permission = await Camera.checkPermissions();
        if (permission.camera !== "granted") permission = await Camera.requestPermissions({ permissions: ["camera"] });
        if (permission.camera !== "granted") {
          setError("L’autorisation caméra est nécessaire. Activez-la dans les paramètres Android puis relancez le scan.");
          return;
        }
      }
      setScanning(true);
    } catch {
      setError("Impossible de vérifier l’autorisation caméra. Vérifiez l’autorisation de l’application puis réessayez.");
    } finally {
      setCameraPermissionBusy(false);
    }
  }

  useEffect(() => {
    if (mode !== "outgoing") return undefined;
    let cancelled = false;
    void getCourierTransferQr(transferId).then((result) => {
      if (cancelled) return;
      setPayload(result.payload);
      // Avant la confirmation de la remise, le QR n'est volontairement pas
      // disponible. Ce n'est pas une erreur à afficher au coursier sortant.
    });
    return () => { cancelled = true; };
  }, [mode, transferId]);

  useEffect(() => {
    if (!scanning || !videoRef.current) return undefined;
    let active = true;
    void import("@zxing/browser").then(({ BrowserQRCodeReader }) => {
      if (!active || !videoRef.current) return;
      const reader = new BrowserQRCodeReader();
      return reader.decodeFromVideoDevice(undefined, videoRef.current, (result) => {
        if (!active || !result || busy) return;
        active = false;
        controlsRef.current?.stop();
        setScanning(false);
        void submit(result.getText());
      }).then((controls) => {
        if (active) controlsRef.current = controls;
        else controls.stop();
      });
    }).catch((cause: unknown) => {
      if (active) { setScanning(false); setError(scannerErrorMessage(cause)); }
    });
    return () => { active = false; controlsRef.current?.stop(); controlsRef.current = null; };
  }, [scanning, busy, submit]);

  async function confirmOutgoingHandover() {
    setBusy(true);
    setError(null);
    const result = await confirmTransferHandover(transferId);
    if (!result.success) {
      setError("La remise physique n’a pas pu être enregistrée. Vérifiez votre connexion puis réessayez.");
      setBusy(false);
      return;
    }
    const qr = await getCourierTransferQr(transferId);
    setPayload(qr.payload);
    if (qr.error || !qr.payload) setError("Le QR de remise n’a pas pu être généré.");
    else setFinanceNotice(true);
    setBusy(false);
    await onChanged?.();
  }

  if (mode === "outgoing") return <div className="ac-card ac-card--pad ac-mt-8" style={{ borderColor: "rgba(10,86,168,0.3)", background: "var(--accent-tint)" }}>
    <strong>Remise physique du colis</strong>
    <p className="ac-text-sm ac-mt-8">Confirmez d’abord que vous remettez physiquement le colis, puis présentez ce QR au coursier remplaçant.</p>
    {error && <div className="ac-alert ac-alert--danger ac-mt-8">{error}</div>}
    {financeNotice && <div className="ac-alert ac-alert--info ac-mt-8" role="status"><strong>Information financière</strong><p className="ac-text-sm ac-mt-8">Après la confirmation de cette course transférée, 100 % des revenus de livraison seront crédités au compte du coursier entrant. Aucun crédit ne sera versé sur votre compte pour cette course.</p></div>}
    {!payload && <button type="button" className="ac-btn ac-btn--primary ac-mt-8" disabled={busy} onClick={() => void confirmOutgoingHandover()}>{busy ? "Confirmation…" : "Confirmer la remise physique"}</button>}
    {payload && <div className="ac-card ac-mt-8" style={{ background: "#fff", padding: 16, textAlign: "center" }}><QRCodeSVG value={JSON.stringify({ transferId: payload.transfer_id, token: payload.token })} size={220} includeMargin level="M" imageSettings={{ src: allianceColisLogo, width: 28, height: 28, excavate: true }} aria-label="QR de remise du colis avec logo Alliance Colis" /><p className="ac-text-sm ac-mt-8">QR à usage unique · livraison #{payload.delivery_id.slice(0, 8).toUpperCase()}</p></div>}
  </div>;

  return <div className="ac-card ac-card--pad ac-mt-8" style={{ borderColor: "rgba(30,158,99,0.35)" }}>
    <strong>Recevoir le colis du coursier sortant</strong>
    <p className="ac-text-sm ac-mt-8">Scannez le QR affiché par le coursier sortant. Vous ne pourrez pas poursuivre la mission avant cette validation.</p>
    {error && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</div>}
    {notice && <div className="ac-alert ac-alert--success ac-mt-8" role="status">{notice}</div>}
    {scanning && <div className="ac-card ac-mt-8" style={{ overflow: "hidden", background: "#10101a" }}><video ref={videoRef} style={{ width: "100%", display: "block", minHeight: 220 }} muted playsInline /><p style={{ color: "#fff", padding: 12, textAlign: "center" }}>Placez le QR dans le cadre.</p></div>}
    <button type="button" className="ac-btn ac-btn--primary ac-mt-8" disabled={busy || cameraPermissionBusy} onClick={() => void toggleScanner()}>{scanning ? "Fermer le scanner" : cameraPermissionBusy ? "Autorisation caméra…" : busy ? "Validation…" : "Scanner le QR de remise"}</button>
  </div>;
}
