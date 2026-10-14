import { useRef, useState } from "react";
import { cancelUnpaidOrder, checkoutCart, type CheckoutOrder } from "../../services/orderService";
import { clearCart } from "../../services/cartService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";
import type { CartItem } from "../../types";
import PaymentSuccessCard from "../shared/PaymentSuccessCard";

type Props = {
  userId: string;
  cartItems: CartItem[];
  onBack: () => void;
  onSuccess: () => void;
  onPaymentConfirmed?: (orderId: string) => void;
};

type Step = "address" | "order";

/** Le serveur est l'unique autorité pour la commande, le stock et les montants. */
export default function Checkout({ userId, cartItems, onBack, onSuccess, onPaymentConfirmed }: Props) {
  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [createdOrder, setCreatedOrder] = useState<CheckoutOrder | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paymentLocked, setPaymentLocked] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [paymentReference, setPaymentReference] = useState<string | undefined>();
  const busyRef = useRef(false);

  function continueToOrder() {
    setError(null);
    setNotice(null);
    if (cartItems.length === 0) {
      setError("Le panier est vide.");
      return;
    }
    if (!address.trim()) {
      setError("Veuillez saisir votre adresse, quartier ou point de repère.");
      return;
    }
    setStep("order");
  }

  async function handleCreateOrder() {
    if (busyRef.current || createdOrder) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await checkoutCart(address, phone, notes);
      if (!result.success || !result.order) {
        setError(result.error ?? "Impossible de créer la commande.");
        return;
      }
      setCreatedOrder(result.order);
      setNotice("Commande créée. Vous pouvez maintenant payer ou l’annuler si nécessaire.");
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  async function handlePay() {
    if (busyRef.current || !createdOrder) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const payment = await createFeexPayPayment(createdOrder.id, paymentNetwork);
      if (!payment.success) {
        setError(payment.error ?? "Impossible d'initier le paiement FeexPay. Actualisez le suivi avant de réessayer.");
        return;
      }
      setPaymentReference(payment.reference);
      setPaymentLocked(true);
      if (payment.status === "paid") {
        setCreatedOrder((current) => current ? { ...current, status: "paid" } : current);
        await clearCart(userId);
        onPaymentConfirmed?.(createdOrder.id);
        setPaymentSuccess(true);
      } else {
        setNotice("La demande de paiement est en cours de vérification. Pour éviter un double paiement, cette commande est temporairement verrouillée. Consultez le suivi pour connaître son statut.");
      }
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  async function handleCancel() {
    if (busyRef.current || !createdOrder) return;
    if (!window.confirm("Voulez-vous vraiment annuler cette commande ? Les articles seront remis dans votre panier.")) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await cancelUnpaidOrder(createdOrder.id);
      if (!result.success) {
        setError(result.error ?? "La commande ne peut plus être annulée.");
        return;
      }
      setNotice("Commande annulée. Les articles ont été remis dans votre panier.");
      setCreatedOrder((current) => current ? { ...current, status: "cancelled" } : current);
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  const isCancelled = createdOrder?.status === "cancelled";

  if (paymentSuccess && createdOrder) {
    return (
      <div>
        <h1 className="ac-page-title">Commande confirmée</h1>
        <PaymentSuccessCard
          amount={createdOrder.total_amount}
          orderId={createdOrder.id}
          paymentReference={paymentReference}
          onContinue={onSuccess}
        />
      </div>
    );
  }

  return (
    <div>
      <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={onBack} disabled={processing}>← Retour au panier</button>
      <h1 className="ac-page-title">{step === "address" ? "Adresse de livraison" : "Votre commande"}</h1>

      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {notice && <div className="ac-alert ac-alert--success" role="status">{notice}</div>}

      {step === "address" && (
        <div className="ac-card ac-card--pad">
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-address">Adresse / quartier / point de repère</label>
            <input id="checkout-address" className="ac-input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ex : Cocody Angré, non loin de la pharmacie" disabled={processing} />
          </div>
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-phone">Téléphone de livraison</label>
            <input id="checkout-phone" className="ac-input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" disabled={processing} />
          </div>
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-notes">Note pour la livraison (optionnel)</label>
            <textarea id="checkout-notes" className="ac-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Point de repère ou instruction utile" disabled={processing} />
          </div>
          <div className="ac-alert ac-alert--info">Les frais et le total final seront calculés et vérifiés par le serveur lors de la création.</div>
          <button className="ac-btn ac-btn--primary" disabled={processing} onClick={continueToOrder}>Continuer</button>
        </div>
      )}

      {step === "order" && (
        <div className="ac-card ac-card--pad">
          {!createdOrder ? (
            <>
              <p className="ac-text-sm ac-mb-8">Confirmez votre commande. Le serveur vérifiera le stock, réservera les articles et retournera le montant exact. Aucun paiement ne sera lancé à cette étape.</p>
              <button className="ac-btn ac-btn--primary" disabled={processing} onClick={() => void handleCreateOrder()}>
                {processing ? "Création sécurisée…" : "Confirmer ma commande"}
              </button>
            </>
          ) : (
            <>
              <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Total produits</span><strong>{formatFCFA(createdOrder.subtotal)}</strong></div>
              <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Livraison</span><strong>{formatFCFA(createdOrder.delivery_fee)}</strong></div>
              <div className="ac-flex ac-justify-between ac-mb-8"><span>Total</span><strong>{formatFCFA(createdOrder.total_amount)}</strong></div>
              <p className="ac-text-sm ac-mb-8">Référence : <strong>#{createdOrder.id.slice(0, 8).toUpperCase()}</strong> · État : <strong>{isCancelled ? "Annulée" : "En attente de paiement"}</strong></p>

              {!isCancelled && (
                <>
                  <div className="ac-field ac-mb-8">
                    <label className="ac-label" htmlFor="payment-network">Opérateur Mobile Money</label>
                    <select id="payment-network" className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={processing}>
                      {FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}
                    </select>
                    <span className="ac-help-text">{FEEXPAY_NETWORKS.find((network) => network.value === paymentNetwork)?.hint}. Le numéro doit correspondre à cet opérateur.</span>
                  </div>
                  <div className="ac-alert ac-alert--info ac-mb-8">Choisissez une action. Le statut final du paiement sera confirmé par le serveur.</div>
                  <div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}>
                  {!paymentLocked && <button className="ac-btn ac-btn--primary" disabled={processing} onClick={() => void handlePay()}>{processing ? "Traitement sécurisé…" : `Payer maintenant — ${formatFCFA(createdOrder.total_amount)}`}</button>}
                  {!paymentLocked && <button className="ac-btn ac-btn--danger" disabled={processing} onClick={() => void handleCancel()}>Annuler ma commande</button>}
                </div>
                {paymentLocked && <div className="ac-alert ac-alert--info ac-mt-8" role="status">Cette commande est verrouillée pendant la confirmation du paiement. Aucun nouveau paiement ne sera lancé.</div>}
              </>
              )}
              <button className="ac-btn ac-btn--ghost ac-mt-8" disabled={processing} onClick={onSuccess}>Voir mes commandes</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
