import { useEffect, useState } from "react";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import { getDigitalOrderStatus } from "../../services/digitalProductService";

type Props = {
  digitalOrderId?: string;
  cancelled: boolean;
  onDone: () => void;
};

export default function DigitalPaymentReturn({ digitalOrderId, cancelled, onDone }: Props) {
  const [amount, setAmount] = useState(0);

  useEffect(() => {
    if (!digitalOrderId) return;
    void getDigitalOrderStatus(digitalOrderId).then(({ order }) => {
      if (order) setAmount(Number(order.total_amount ?? 0));
    });
  }, [digitalOrderId]);

  if (!digitalOrderId) {
    return <div className="ac-card ac-card--pad ac-alert ac-alert--danger" role="alert">La commande Digital associée au retour FeexPay est introuvable.</div>;
  }

  return (
    <section className="ac-card ac-card--pad" aria-labelledby="digital-payment-return-title">
      <span className="ac-eyebrow">Retour paiement Digital</span>
      <h1 id="digital-payment-return-title" className="ac-page-title">{cancelled ? "Paiement Digital annulé" : "Vérification du paiement Digital"}</h1>
      <p className="ac-text-sm">Alliance Colis relit le statut serveur et la confirmation FeexPay. La redirection seule ne valide jamais un paiement.</p>
      <PaymentStatusAnimation
        digitalOrderId={digitalOrderId}
        amount={amount}
        onContinue={() => {
          onDone();
        }}
        continueLabel="Voir mes achats Digital"
      />
    </section>
  );
}
