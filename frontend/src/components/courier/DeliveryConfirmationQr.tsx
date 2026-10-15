import { useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Delivery, DeliveryConfirmationQr as DeliveryConfirmationQrPayload } from "../../types";

type Props = {
  delivery: Delivery;
  payload: DeliveryConfirmationQrPayload;
};

export default function DeliveryConfirmationQr({ delivery, payload }: Props) {
  const [expanded, setExpanded] = useState(false);
  const value = useMemo(() => JSON.stringify({ deliveryId: payload.delivery_id, token: payload.token }), [payload.delivery_id, payload.token]);

  return (
    <div className="ac-card ac-card--pad ac-mt-8" style={{ background: "var(--accent-tint)", borderColor: "rgba(10,86,168,0.25)" }}>
      <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
        <div>
          <strong>Code de réception sécurisé</strong>
          <p className="ac-text-sm ac-mt-8">Présentez ce code au client. Seul le client peut confirmer la réception du colis.</p>
        </div>
        <span className="ac-badge ac-badge--brand">Client uniquement</span>
      </div>
      <button
        type="button"
        className="ac-card ac-mt-8"
        style={{ width: "100%", border: "1px solid var(--line)", background: "#fff", padding: 16, cursor: "zoom-in" }}
        onClick={() => setExpanded(true)}
        aria-label="Agrandir le code QR de confirmation"
      >
        <QRCodeSVG value={value} size={196} level="M" includeMargin aria-label="Code QR de confirmation de livraison" />
      </button>
      <p className="ac-text-sm ac-mt-8">Livraison #{delivery.id.slice(0, 8).toUpperCase()} · Le client scanne ce code depuis son suivi.</p>
      {expanded && (
        <div className="ac-overlay" role="presentation" onClick={() => setExpanded(false)}>
          <div className="ac-card ac-card--pad" role="dialog" aria-modal="true" aria-label="Code QR de confirmation" style={{ maxWidth: 360, margin: "12vh auto", textAlign: "center" }} onClick={(event) => event.stopPropagation()}>
            <h2 className="ac-section-title">Scannez pour confirmer</h2>
            <p className="ac-text-sm ac-mb-8">Le client doit utiliser son propre espace Alliance Colis pour confirmer la réception.</p>
            <div style={{ background: "#fff", padding: 18, borderRadius: 16 }}>
              <QRCodeSVG value={value} size={280} level="M" includeMargin aria-label="Code QR agrandi de confirmation de livraison" />
            </div>
            <button type="button" className="ac-btn ac-btn--outline ac-mt-8" onClick={() => setExpanded(false)}>Fermer</button>
          </div>
        </div>
      )}
    </div>
  );
}
