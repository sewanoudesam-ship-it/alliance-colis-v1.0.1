import { useState } from "react";
import { FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import { createDigitalOrder, createDigitalPayment, type PublishedDigitalProduct } from "../../services/digitalProductService";
import { formatFCFA } from "../../utils/format";

type Props = { product: PublishedDigitalProduct; userId?: string; onRequestAuth?: () => void; onPurchased?: () => void };

export default function DigitalProductPurchase({ product, userId, onRequestAuth, onPurchased }: Props) {
  const [network, setNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function purchase() {
    if (busy) return;
    if (!userId) { onRequestAuth?.(); return; }
    setBusy(true); setError(null); setMessage(null);
    const order = await createDigitalOrder(product.id);
    if (!order.orderId) { setError(order.error ?? "La commande n’a pas pu être préparée."); setBusy(false); return; }
    const payment = await createDigitalPayment(order.orderId, network);
    setBusy(false);
    if (!payment.success) { setError(payment.error ?? "Le paiement n’a pas pu être confirmé. Consultez le suivi avant de réessayer."); return; }
    if (payment.status === "paid") {
      setMessage("Paiement confirmé. Votre fichier est disponible dans Suivi → Achats digitaux.");
      onPurchased?.();
    } else {
      setMessage("Demande envoyée. Validez le paiement sur votre téléphone, puis ouvrez Suivi pour récupérer le fichier.");
    }
  }

  return <div className="ac-digital-purchase">
    <div className="ac-flex ac-justify-between ac-items-center ac-gap-8"><strong>{formatFCFA(product.price)}</strong><span className="ac-badge ac-badge--neutral">{product.file_kind.toUpperCase()}</span></div>
    <label className="ac-field ac-mt-8"><span className="ac-label">Opérateur Mobile Money</span><select className="ac-select" value={network} onChange={(event) => setNetwork(event.target.value as FeexPayNetwork)} disabled={busy}>{FEEXPAY_NETWORKS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
    <button type="button" className="ac-btn ac-btn--primary ac-mt-8" onClick={() => void purchase()} disabled={busy}>{busy ? "Préparation sécurisée…" : "Acheter et télécharger"}</button>
    {message && <p className="ac-text-sm ac-text-success ac-mt-8" role="status">{message}</p>}
    {error && <p className="ac-text-sm ac-text-danger ac-mt-8" role="alert">{error}</p>}
  </div>;
}
