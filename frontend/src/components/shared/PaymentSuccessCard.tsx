import { formatFCFA } from "../../utils/format";

type Props = {
  amount: number;
  orderId: string;
  paymentReference?: string;
  onContinue: () => void;
  continueLabel?: string;
};

export default function PaymentSuccessCard({ amount, orderId, paymentReference, onContinue, continueLabel = "Voir le suivi de ma commande" }: Props) {
  return (
    <section className="ac-payment-success" role="status" aria-live="polite" aria-labelledby="payment-success-title">
      <div className="ac-payment-success__seal" aria-hidden="true">
        <span className="ac-payment-success__ring" />
        <span className="ac-payment-success__check">✓</span>
      </div>
      <span className="ac-payment-success__confirmation" aria-hidden="true">✅ Paiement confirmé</span>
      <span className="ac-eyebrow ac-eyebrow--success">Confirmation sécurisée</span>
      <h2 id="payment-success-title">Paiement effectué</h2>
      <p className="ac-payment-success__lead">Alliance Colis a confirmé votre paiement. Votre commande est maintenant prise en compte.</p>
      <div className="ac-payment-success__summary">
        <div><span>Montant confirmé</span><strong>{formatFCFA(amount)}</strong></div>
        <div><span>Commande</span><strong>#{orderId.slice(0, 8).toUpperCase()}</strong></div>
        {paymentReference && <div><span>Référence paiement</span><strong>{paymentReference.slice(0, 12)}…</strong></div>}
      </div>
      <button type="button" className="ac-btn ac-btn--primary" onClick={onContinue}>{continueLabel}</button>
    </section>
  );
}
