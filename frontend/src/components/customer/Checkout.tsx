import { useState } from "react";
import { checkoutCart, type CheckoutOrder } from "../../services/orderService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";
import type { CartItem } from "../../types";

type Props = {
  userId: string;
  cartItems: CartItem[];
  onBack: () => void;
  onSuccess: () => void;
};

type Step = "address" | "payment";

/** Le serveur est l'unique autorité pour la commande, le stock et les montants. */
export default function Checkout({ cartItems, onBack, onSuccess }: Props) {
  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [createdOrder, setCreatedOrder] = useState<CheckoutOrder | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function continueToPayment() {
    setError(null);
    if (cartItems.length === 0) {
      setError("Le panier est vide.");
      return;
    }
    if (!address.trim()) {
      setError("Veuillez saisir votre adresse, quartier ou point de repère.");
      return;
    }
    setStep("payment");
  }

  async function confirmServerOrder() {
    setProcessing(true);
    setError(null);
    const result = await checkoutCart(address, phone, notes);
    setProcessing(false);
    if (!result.success || !result.order) {
      setError(result.error ?? "Impossible de créer la commande.");
      return;
    }
    setCreatedOrder(result.order);
  }

  async function handlePay() {
    if (!createdOrder) {
      await confirmServerOrder();
      return;
    }

    setProcessing(true);
    setError(null);
    const payment = await createFeexPayPayment(createdOrder.id, paymentNetwork);
    setProcessing(false);
    if (!payment.success) {
      setError(payment.error ?? "Impossible d'initier le paiement FeexPay. Vous pouvez réessayer.");
      return;
    }
    onSuccess();
  }

  return (
    <div>
      <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={onBack}>← Retour au panier</button>
      <h1 className="ac-page-title">{step === "address" ? "Adresse de livraison" : "Paiement"}</h1>

      {error && <div className="ac-alert ac-alert--danger">{error}</div>}

      {step === "address" && (
        <div className="ac-card ac-card--pad">
          <div className="ac-field">
            <label className="ac-label">Adresse / quartier / point de repère</label>
            <input className="ac-input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ex : Cocody Angré, non loin de la pharmacie" />
          </div>
          <div className="ac-field">
            <label className="ac-label">Téléphone de livraison</label>
            <input className="ac-input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" />
          </div>
          <div className="ac-field">
            <label className="ac-label">Note pour la livraison (optionnel)</label>
            <textarea className="ac-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Point de repère ou instruction utile" />
          </div>
          <div className="ac-alert ac-alert--info">
            Les frais et le total final seront calculés et vérifiés par le serveur au moment de la validation.
          </div>
          <button className="ac-btn ac-btn--primary" onClick={continueToPayment}>Continuer</button>
        </div>
      )}

      {step === "payment" && (
        <div className="ac-card ac-card--pad">
          {!createdOrder ? (
            <>
              <p className="ac-text-sm ac-mb-8">Validez d’abord votre panier. Le serveur vérifiera le stock et retournera le montant exact de la commande.</p>
              <button className="ac-btn ac-btn--primary" disabled={processing} onClick={handlePay}>
                {processing ? "Validation sécurisée…" : "Vérifier la commande"}
              </button>
            </>
          ) : (
            <>
              <div className="ac-flex ac-justify-between ac-mb-8">
                <span className="ac-text-sm">Total produits</span>
                <strong>{formatFCFA(createdOrder.subtotal)}</strong>
              </div>
              <div className="ac-flex ac-justify-between ac-mb-8">
                <span className="ac-text-sm">Livraison</span>
                <strong>{formatFCFA(createdOrder.delivery_fee)}</strong>
              </div>
              <div className="ac-flex ac-justify-between ac-mb-8">
                <span>Total à payer</span>
                <strong>{formatFCFA(createdOrder.total_amount)}</strong>
              </div>
              <p className="ac-text-sm ac-mb-8">Commande #{createdOrder.id.slice(0, 8).toUpperCase()} enregistrée en attente de paiement.</p>
              <div className="ac-field ac-mb-8">
                <label className="ac-label" htmlFor="payment-network">Opérateur Mobile Money</label>
                <select
                  id="payment-network"
                  className="ac-input"
                  value={paymentNetwork}
                  onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)}
                  disabled={processing}
                >
                  {FEEXPAY_NETWORKS.map((network) => (
                    <option key={network.value} value={network.value}>{network.label}</option>
                  ))}
                </select>
                <span className="ac-help-text">
                  {FEEXPAY_NETWORKS.find((network) => network.value === paymentNetwork)?.hint}. Le numéro doit correspondre à cet opérateur.
                </span>
              </div>
              <div className="ac-alert ac-alert--info ac-mb-8">
                La demande FeexPay est envoyée de façon sécurisée. Le statut final sera confirmé par le serveur via FeexPay.
              </div>
              <button className="ac-btn ac-btn--primary" disabled={processing} onClick={handlePay}>
                {processing ? "Initialisation sécurisée…" : `Initier le paiement FeexPay — ${formatFCFA(createdOrder.total_amount)}`}
              </button>
              <button className="ac-btn ac-btn--ghost ac-mt-8" disabled={processing} onClick={onSuccess}>Voir mes commandes</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
