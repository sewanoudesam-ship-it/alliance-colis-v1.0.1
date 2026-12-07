import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Payment, PaymentStatus } from "../../types";
import { getPaymentById, getPaymentForDeliveryRequest, getPaymentForDigitalOrder, getPaymentForOrder, openPaymentCheckout } from "../../services/paymentService";
import { supabase } from "../../lib/supabase";
import { formatFCFA } from "../../utils/format";

type Props = {
  orderId?: string;
  digitalOrderId?: string;
  deliveryRequestId?: string;
  paymentId?: string;
  paymentUrl?: string;
  amount: number;
  initialStatus?: string | null;
  initialReference?: string | null;
  onContinue: (serverStatus: PaymentStatus | undefined) => void;
  onRetry?: () => void;
  continueLabel?: string;
};

const TERMINAL_STATUSES = new Set<PaymentStatus>(["paid", "failed", "cancelled", "refunded"]);
const FAILURE_STATUSES = new Set<PaymentStatus>(["failed", "cancelled", "refunded"]);
const MAX_AUTO_POLL_MS = 10 * 60 * 1000;
type ServerReadState = "loading" | "available" | "not_found" | "unavailable";

function pollingDelay(elapsedMs: number): number {
  if (elapsedMs < 30_000) return 2_000;
  if (elapsedMs < 120_000) return 5_000;
  return 15_000;
}

export default function PaymentStatusAnimation({
  orderId,
  digitalOrderId,
  deliveryRequestId,
  paymentId,
  paymentUrl,
  amount,
  initialReference,
  onContinue,
  onRetry,
  continueLabel = "Continuer",
}: Props) {
  const [payment, setPayment] = useState<Payment | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [realtimeConnected, setRealtimeConnected] = useState<boolean | null>(null);
  const [checkingNow, setCheckingNow] = useState(false);
  const [serverReadState, setServerReadState] = useState<ServerReadState>("loading");
  const readSequence = useRef(0);
  const pollingStartedAt = useRef(0);

  const loadLatestPayment = useCallback(async (countAttempt = false): Promise<PaymentStatus | undefined> => {
    const sequence = ++readSequence.current;
    let current: Payment | null = null;
    let readFailed = false;
    try {
      current = paymentId
        ? await getPaymentById(paymentId)
        : digitalOrderId
          ? await getPaymentForDigitalOrder(digitalOrderId)
        : orderId
          ? await getPaymentForOrder(orderId)
          : deliveryRequestId
            ? await getPaymentForDeliveryRequest(deliveryRequestId)
            : null;
    } catch (error) {
      readFailed = true;
      console.warn("Payment status read failed; automatic retry remains active.", error);
    }
    if (sequence !== readSequence.current) return undefined;

    setServerReadState(readFailed ? "unavailable" : current ? "available" : "not_found");
    setPayment((previous) => {
      // A transient read failure must not replace a known payment with stale initial state.
      if (readFailed || !current) return previous ?? null;
      // Ignore a stale pending read that completes after the same payment was confirmed.
      if (previous?.id === current.id && previous.status === "paid" && current.status !== "refunded") {
        return previous;
      }
      return current;
    });
    if (countAttempt) setAttempt((value) => value + 1);
    return current?.status;
  }, [deliveryRequestId, digitalOrderId, orderId, paymentId]);

  const status = payment?.status;
  const databaseTerminal = payment != null && TERMINAL_STATUSES.has(payment.status);

  useEffect(() => {
    pollingStartedAt.current = Date.now();
    if (!paymentId && !orderId && !digitalOrderId && !deliveryRequestId) return;

    let active = true;
    const filter = paymentId
      ? `id=eq.${paymentId}`
      : digitalOrderId
        ? `digital_order_id=eq.${digitalOrderId}`
      : orderId
        ? `order_id=eq.${orderId}`
        : `delivery_request_id=eq.${deliveryRequestId}`;
    const scope = paymentId
      ? `payment-${paymentId}`
      : digitalOrderId
        ? `digital-order-${digitalOrderId}`
      : orderId
        ? `order-${orderId}`
        : `delivery-${deliveryRequestId}`;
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
      .subscribe((channelStatus) => {
        if (!active) return;
        if (channelStatus === "SUBSCRIBED") {
          setRealtimeConnected(true);
          // Re-read after joining so a status change between the first SELECT and SUBSCRIBED is not missed.
          void loadLatestPayment();
        } else if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT" || channelStatus === "CLOSED") {
          setRealtimeConnected(false);
          console.warn("Payment status Realtime unavailable; automatic and manual refresh remain active.");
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
  }, [deliveryRequestId, digitalOrderId, loadLatestPayment, orderId, paymentId]);

  useEffect(() => {
    if (databaseTerminal) return;
    const elapsedMs = Date.now() - pollingStartedAt.current;
    if (elapsedMs >= MAX_AUTO_POLL_MS) return;
    const timer = window.setTimeout(() => { void loadLatestPayment(true); }, pollingDelay(elapsedMs));
    return () => window.clearTimeout(timer);
  }, [attempt, databaseTerminal, loadLatestPayment, status]);

  useEffect(() => {
    if (databaseTerminal) return;
    const refreshWhenActive = () => {
      if (document.visibilityState === "visible") void loadLatestPayment();
    };
    window.addEventListener("focus", refreshWhenActive);
    window.addEventListener("online", refreshWhenActive);
    document.addEventListener("visibilitychange", refreshWhenActive);
    return () => {
      window.removeEventListener("focus", refreshWhenActive);
      window.removeEventListener("online", refreshWhenActive);
      document.removeEventListener("visibilitychange", refreshWhenActive);
    };
  }, [databaseTerminal, loadLatestPayment, status]);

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
      : "Nous vérifions la confirmation sécurisée. Ne relancez pas le paiement; le suivi continue automatiquement.";
  const statusLabel = !payment
    ? serverReadState === "unavailable"
      ? "Lecture du serveur indisponible"
      : serverReadState === "not_found"
        ? "Paiement introuvable côté serveur"
        : "Lecture du statut serveur"
    : status === "reconciliation_pending"
    ? "Rapprochement sécurisé"
    : status === "pending" || status === "processing"
      ? "En attente du webhook"
      : status === "paid" && !confirmedFromDatabase
        ? "Confirmation reçue, synchronisation en cours"
        : status === "paid"
          ? "Confirmé par le serveur"
          : status
            ? "Refusé par le serveur"
            : "Statut serveur en cours de lecture";
  const reference = payment?.transaction_reference ?? initialReference ?? undefined;

  async function handleOpenPayment() {
    if (paymentUrl) await openPaymentCheckout(paymentUrl);
  }

  async function handlePrimaryAction() {
    if (phase !== "pending") {
      onContinue(payment?.status);
      return;
    }
    if (checkingNow) return;
    setCheckingNow(true);
    try {
      const latestStatus = await loadLatestPayment(true);
      // A refresh is not a payment decision. Stay on this screen until the
      // server has returned a terminal status for the persisted payment row.
      if (latestStatus && TERMINAL_STATUSES.has(latestStatus)) onContinue(latestStatus);
    } finally {
      setCheckingNow(false);
    }
  }

  const ariaLabel = useMemo(() => `${title}. ${message}`, [message, title]);
  const realtimeMessage = realtimeConnected === true
    ? "Suivi en temps réel connecté."
    : realtimeConnected === false
      ? "Le suivi en direct est indisponible; les vérifications automatiques restent actives."
      : "Connexion au suivi en temps réel en cours.";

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
      {phase === "pending" && <p className="ac-text-sm ac-text-center" aria-live="polite">{realtimeMessage}</p>}
      <div className="ac-payment-status__summary">
        <div><span>Montant</span><strong>{formatFCFA(payment?.amount ?? amount)}</strong></div>
        <div><span>Statut serveur</span><strong>{statusLabel}</strong></div>
        {reference && <div><span>Référence</span><strong>{reference.slice(0, 12)}…</strong></div>}
      </div>
      <div className="ac-flex ac-gap-8 ac-justify-center ac-flex-wrap">
        {phase === "pending" && paymentUrl && <button type="button" className="ac-btn ac-btn--outline" onClick={() => void handleOpenPayment()}>Ouvrir Wave</button>}
        <button type="button" className="ac-btn ac-btn--primary" onClick={() => void handlePrimaryAction()} disabled={checkingNow}>
          {checkingNow ? "Vérification…" : phase === "pending" ? "Vérifier le statut" : continueLabel}
        </button>
        {isFailure && onRetry && <button type="button" className="ac-btn ac-btn--outline" onClick={onRetry}>Réessayer le paiement</button>}
      </div>
    </section>
  );
}
