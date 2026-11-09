import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Payment, PaymentStatus } from "../../types";
import { getPaymentForDeliveryRequest, getPaymentForOrder } from "../../services/paymentService";
import { supabase } from "../../lib/supabase";
import { formatFCFA } from "../../utils/format";

type Props = {
  orderId?: string;
  deliveryRequestId?: string;
  amount: number;
  initialStatus?: string | null;
  initialReference?: string | null;
  onContinue: (serverStatus: PaymentStatus | undefined) => void;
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
  const readSequence = useRef(0);

  const loadLatestPayment = useCallback(async (countAttempt = false) => {
    const sequence = ++readSequence.current;
    const current = orderId
      ? await getPaymentForOrder(orderId)
      : deliveryRequestId
        ? await getPaymentForDeliveryRequest(deliveryRequestId)
        : null;
    if (sequence !== readSequence.current) return;

    setPayment((previous) => {
      // A transient read failure must not replace a known payment with stale initial state.
      if (!current) return previous ?? null;
      // Ignore a stale pending read that completes after the same payment was confirmed.
      if (previous?.id === current.id && previous.status === "paid" && current.status !== "refunded") {
        return previous;
      }
      return current;
    });
    if (countAttempt) setAttempt((value) => value + 1);
  }, [deliveryRequestId, orderId]);

  useEffect(() => {
    if (!orderId && !deliveryRequestId) return;

    let active = true;
    const filter = orderId
      ? `order_id=eq.${orderId}`
      : `delivery_request_id=eq.${deliveryRequestId}`;
    const scope = orderId ? `order-${orderId}` : `delivery-${deliveryRequestId}`;
    const channel = supabase
      .channel(`payment-status-${scope}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "payments",
        filter,
      }, () => {
        if (active) void loadLatestPayment();
      })
      .subscribe((status) => {
        if (!active) return;
        // Re-read after joining so a status change between the first SELECT and SUBSCRIBED is not missed.
        if (status === "SUBSCRIBED") void loadLatestPayment();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("Payment status Realtime unavailable; polling fallback remains active.");
        }
      });

    async function loadInitialPayment() {
      await loadLatestPayment(true);
    }
    void loadInitialPayment();
    return () => {
      active = false;
      readSequence.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [deliveryRequestId, loadLatestPayment, orderId]);

  useEffect(() => {
    const currentStatus = payment?.status ?? (isPaymentStatus(initialStatus) ? initialStatus : undefined);
    if (TERMINAL_STATUSES.has(currentStatus as PaymentStatus) || attempt >= 15) return;
    const timer = window.setTimeout(() => { void loadLatestPayment(true); }, 2000);
    return () => window.clearTimeout(timer);
  }, [attempt, deliveryRequestId, initialStatus, orderId, payment, loadLatestPayment]);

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
        <button type="button" className="ac-btn ac-btn--primary" onClick={() => onContinue(payment?.status)}>{continueLabel}</button>
        {isFailure && onRetry && <button type="button" className="ac-btn ac-btn--outline" onClick={onRetry}>Réessayer le paiement</button>}
      </div>
    </section>
  );
}
