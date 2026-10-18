import { useEffect, useState } from "react";
import { getCustomerOrder, listCustomerOrders } from "../../services/orderService";
import { getPaymentForOrder } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";
import { ORDER_STATUS_LABELS } from "../../lib/constants";
import { brandVisuals } from "../../lib/brandVisuals";
import type { Order, Payment } from "../../types";

type Props = { userId: string; cancelled: boolean; orderId?: string; onDone: () => void };

/**
 * Cet écran ne déduit jamais un succès depuis l'URL de retour. La confirmation
 * exige la cohérence de l'état serveur de la commande et du paiement.
 */
export default function PaymentReturn({ userId, cancelled, orderId, onDone }: Props) {
  const [order, setOrder] = useState<Order | null | undefined>(undefined);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    let cancelledRequest = false;
    const poll = async () => {
      const current = orderId
        ? await getCustomerOrder(userId, orderId)
        : (await listCustomerOrders(userId))[0] ?? null;
      if (cancelledRequest) return;
      setOrder(current);
      if (current) setPayment(await getPaymentForOrder(current.id));
      setAttempts((value) => value + 1);
    };
    poll();
    return () => { cancelledRequest = true; };
  }, [userId, orderId]);

  useEffect(() => {
    if (cancelled || !order || attempts >= 6) return;
    const isTerminal = ["paid", "failed", "cancelled", "refunded"].includes(order.status) ||
      ["paid", "failed", "cancelled", "refunded", "expired"].includes(payment?.status ?? "");
    if (isTerminal) return;
    const timer = window.setTimeout(async () => {
      const current = orderId
        ? await getCustomerOrder(userId, orderId)
        : (await listCustomerOrders(userId))[0] ?? null;
      setOrder(current);
      if (current) setPayment(await getPaymentForOrder(current.id));
      setAttempts((value) => value + 1);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [attempts, cancelled, order, orderId, payment, userId]);

  if (cancelled) {
    return (
      <div className="ac-card ac-card--pad ac-text-center">
        <img className="ac-visual-kit ac-visual-kit--status" src={brandVisuals.paymentFailed} alt="Illustration d’un paiement annulé" loading="lazy" decoding="async" />
        <h3 className="ac-mb-8">Paiement annulé</h3>
        <p className="ac-text-sm ac-mb-8">Ce retour ne confirme pas l’absence de débit. Consultez le suivi de la commande avant toute nouvelle tentative.</p>
        <button className="ac-btn ac-btn--primary" onClick={onDone}>Continuer</button>
      </div>
    );
  }

  if (order === undefined) return <div className="ac-skeleton" style={{ height: 200 }} />;

  const isPaid = order?.status === "paid" && payment?.status === "paid";
  const isReconciliationPending = payment?.status === "reconciliation_pending";
  const isFailed = ["failed", "cancelled", "refunded", "expired"].includes(payment?.status ?? "") ||
    ["cancelled", "refunded"].includes(order?.status ?? "");
  const isServerSyncPending = payment?.status === "paid" && order?.status !== "paid";

  const paymentVisual = isPaid ? brandVisuals.paymentSuccess : isFailed ? brandVisuals.paymentFailed : brandVisuals.orderProcessing;
  const paymentVisualAlt = isPaid ? "Illustration d’un paiement confirmé" : isFailed ? "Illustration d’un paiement non abouti" : "Illustration d’un paiement en cours de vérification";

  return (
    <div className="ac-card ac-card--pad ac-text-center">
      <img className="ac-visual-kit ac-visual-kit--status" src={paymentVisual} alt={paymentVisualAlt} loading="lazy" decoding="async" />
      <h3 className="ac-mb-8">
        {isPaid ? "Paiement confirmé" : isFailed ? "Échec du paiement" : isReconciliationPending ? "Vérification du paiement requise" : isServerSyncPending ? "Mise à jour en cours" : "Paiement en cours de confirmation…"}
      </h3>
      {order ? (
        <p className="ac-text-sm ac-mb-8">
          Commande #{order.id.slice(0, 8).toUpperCase()} · {formatFCFA(order.total_amount)} ·{" "}
          <span className="ac-badge ac-badge--brand">{ORDER_STATUS_LABELS[order.status]}</span>
        </p>
      ) : (
        <p className="ac-text-sm ac-mb-8">Aucune commande correspondante n'a été trouvée dans votre compte.</p>
      )}
      <p className="ac-text-sm ac-mb-8">
        {isPaid
          ? "La commande peut maintenant suivre le traitement normal de livraison."
          : isFailed
            ? "Le paiement a échoué. Vous pouvez revenir au suivi pour réessayer sans recréer votre commande."
            : isReconciliationPending
              ? "Le résultat FeexPay n’est pas confirmé. Aucun nouveau paiement ne sera lancé automatiquement. Consultez le suivi et attendez le rapprochement avant toute nouvelle tentative."
          : "Nous finalisons la confirmation de votre paiement. Cela peut prendre quelques secondes."}
      </p>
      <button className="ac-btn ac-btn--primary" onClick={onDone}>Continuer</button>
    </div>
  );
}
