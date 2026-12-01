import { useEffect, useState } from "react";
import { getCustomerOrder, listCustomerOrders } from "../../services/orderService";
import { getPaymentForOrder } from "../../services/paymentService";
import { ORDER_STATUS_LABELS } from "../../lib/constants";
import { formatOrderReference } from "../../utils/format";
import type { Order, Payment } from "../../types";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";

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
      <PaymentStatusAnimation
        orderId={orderId}
        amount={order?.total_amount ?? 0}
        initialStatus="cancelled"
        onContinue={onDone}
        onRetry={onDone}
        continueLabel="Consulter le suivi"
      />
    );
  }

  if (order === undefined) return <div className="ac-skeleton" style={{ height: 200 }} />;

  return (
    <div>
      <PaymentStatusAnimation
        orderId={order?.id ?? orderId}
        paymentId={payment?.id}
        amount={order?.total_amount ?? 0}
        initialStatus={payment?.status}
        initialReference={payment?.transaction_reference}
        onContinue={onDone}
        onRetry={onDone}
        continueLabel="Voir le suivi de ma commande"
      />
      {order && <p className="ac-text-sm ac-text-center">Commande {formatOrderReference(order)} · <span className="ac-badge ac-badge--brand">{ORDER_STATUS_LABELS[order.status]}</span></p>}
    </div>
  );
}
