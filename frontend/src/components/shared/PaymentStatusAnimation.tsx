import { useEffect, useMemo, useState } from "react";
import type { Payment, PaymentStatus } from "../../types";
import { getPaymentForDeliveryRequest, getPaymentForOrder } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";

type Props = {
  orderId?: string;
  deliveryRequestId?: string;
  amount: number;
  initialStatus?: string | null;
  initialReference?: string | null;
  onContinue: () => void;
  onRetry?: () => void;
  continueLabel?: string;
};

const TERMINAL_STATUSES = new Set<PaymentStatus>(["paid", "failed", "cancelled", "refunded"]);
const FAILURE_STATUSES = new Set<PaymentStatus>(["failed", "cancelled", "refunded"]);

function isPaymentStatus(value: string | null | undefined): value is PaymentStatus {
  return value === "pending" || value === "processing" || value === "reconciliation_pending" || TERMINAL_STATUSES.has(value as PaymentStatus);
}

export default function PaymentStatusAnimation({
  orderId,
  deliveryRequestId,
  amount,
  initialStatus,
  initialReference,
  onContinue,
  onRetry,
  continueLabel = "Continuer",
}: Props) {
  const [payment, setPayment] = useState<Payment | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      const current = orderId
        ? await getPaymentForOrder(orderId)
        : deliveryRequestId
          ? await getPaymentForDeliveryRequest(deliveryRequestId)
          : null;
      if (!active) return;
      setPayment(current);
      setAttempt((value) => value + 1);
    }
    void load();
    return () => { active = false; };
  }, [orderId, deliveryRequestId]);

  useEffect(() => {
    const currentStatus = payment?.status ?? (isPaymentStatus(initialStatus) ? initialStatus : undefined);
    if (TERMINAL_STATUSES.has(currentStatus as PaymentStatus) || attempt >= 15) return;
    const timer = window.setTimeout(async () => {
      const current = orderId
        ? await getPaymentForOrder(orderId)
        : deliveryRequestId
          ? await getPaymentForDeliveryRequest(deliveryRequestId)
          : null;
      setPayment(current);
      setAttempt((value) => value + 1);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [attempt, deliveryRequestId, initialStatus, orderId, payment]);

  const status = payment?.status ?? (isPaymentStatus(initialStatus) ? initialStatus : undefined);
  const reference = payment?.transaction_reference ?? initialReference ?? undefined;
  const confirmedFromDatabase = payment?.status === "paid";
  const isFailure = FAILURE_STATUSES.has(status as PaymentStatus);
  const phase = confirmedFromDatabase ? "success" : isFailure ? "failure" : "pending";
  const title = phase === "success" ? "Bravo !" : phase === "failure" ? "Paiement refusé" : "Validation en cours";
  const message = phase === "success"
    ? "La transaction a été réalisée avec succès."
    : phase === "failure"
      ? payment?.status === "cancelled"
        ? "La transaction a été annulée et n’a pas été validée."
        : payment?.status === "refunded"
          ? "La transaction a été remboursée."
          : "La transaction n’a pas été validée par le prestataire de paiement."
      : payment === null && attempt >= 15
        ? "Le statut serveur n’a pas pu être confirmé. Ne relancez pas le paiement sans vérifier votre suivi."
        : "Nous attendons la confirmation sécurisée du webhook. Ne fermez pas la page et ne relancez pas le paiement.";
  const statusLabel = status === "reconciliation_pending"
    ? "Rapprochement sécurisé"
    : status === "pending" || status === "processing"
      ? "En attente du webhook"
      : status === "paid"
        ? "Confirmé par le serveur"
        : status
          ? "Refusé par le serveur"
          : "Statut serveur en cours de lecture";

  const ariaLabel = useMemo(() => `${title}. ${message}`, [message, title]);

  return (
    <section className={`ac-payment-status ac-payment-status--${phase}`} role="status" aria-live="polite" aria-label={ariaLabel}>
      <div className="ac-payment-status__seal" aria-hidden="true">
        {phase === "success" && <><span className="ac-payment-status__ring" /><span className="ac-payment-status__icon">✓</span></>}
        {phase === "failure" && <><span className="ac-payment-status__ring" /><span className="ac-payment-status__icon">×</span></>}
        {phase === "pending" && <span className="ac-payment-status__spinner" />}
      </div>
      <span className="ac-eyebrow ac-payment-status__eyebrow">{phase === "success" ? "Validation sécurisée" : phase === "failure" ? "Décision du webhook" : "Confirmation sécurisée"}</span>
      <h2>{title}</h2>
      <p className="ac-payment-status__lead">{message}</p>
      <div className="ac-payment-status__summary">
        <div><span>Montant</span><strong>{formatFCFA(payment?.amount ?? amount)}</strong></div>
        <div><span>Statut serveur</span><strong>{statusLabel}</strong></div>
        {reference && <div><span>Référence</span><strong>{reference.slice(0, 12)}…</strong></div>}
      </div>
      <div className="ac-flex ac-gap-8 ac-justify-center ac-flex-wrap">
        <button type="button" className="ac-btn ac-btn--primary" onClick={onContinue}>{continueLabel}</button>
        {isFailure && onRetry && <button type="button" className="ac-btn ac-btn--outline" onClick={onRetry}>Réessayer le paiement</button>}
      </div>
    </section>
  );
}
