import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Payment, PaymentStatus } from "../../types";
import { checkFeexPayPaymentStatus, getPaymentById, getPaymentForDeliveryRequest, getPaymentForDigitalOrder, getPaymentForOrder, openPaymentCheckout } from "../../services/paymentService";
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
const PROVIDER_CHECK_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];

function pollingDelay(elapsedMs: number): number {
  if (elapsedMs < 30_000) return 2_000;
  if (elapsedMs < 120_000) return 5_000;
  if (elapsedMs < MAX_AUTO_POLL_MS) return 15_000;
  return 300_000;
}

function isPaymentStatus(value: string | null | undefined): value is PaymentStatus {
  return value === "pending" || value === "processing" || value === "reconciliation_pending" || TERMINAL_STATUSES.has(value as PaymentStatus);
}

function isTerminalStatus(status: string | null | undefined): status is PaymentStatus {
  return TERMINAL_STATUSES.has(status as PaymentStatus);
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
  const [providerCheckCount, setProviderCheckCount] = useState(0);
  const [providerCheckAt, setProviderCheckAt] = useState<number | null>(null);
  const [providerCheckNotice, setProviderCheckNotice] = useState<string | null>(null);
  const paymentRecordRef = useRef<Payment | null>(null);
  const providerCheckInFlight = useRef(false);
  const lastProviderCheckAt = useRef(0);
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
    const previous = paymentRecordRef.current;
    // A transient read failure must not replace a known payment with stale initial state.
    // Ignore a stale non-terminal read that completes after any terminal status.
    const next = readFailed || !current
      ? previous
      : previous?.id === current.id && isTerminalStatus(previous.status) && !isTerminalStatus(current.status)
        ? previous
        : current;
    paymentRecordRef.current = next;
    setPayment(next);
    if (countAttempt) setAttempt((value) => value + 1);
    return current?.status;
  }, [deliveryRequestId, digitalOrderId, orderId, paymentId]);

  const status = payment?.status;
  const databaseTerminal = payment != null && TERMINAL_STATUSES.has(payment.status);

  const checkProviderStatus = useCallback(async (manual = false) => {
    if (providerCheckInFlight.current) return;
    const delay = PROVIDER_CHECK_DELAYS_MS[Math.min(providerCheckCount, PROVIDER_CHECK_DELAYS_MS.length - 1)];
    if (!manual && Date.now() - lastProviderCheckAt.current < delay) return;

    providerCheckInFlight.current = true;
    if (manual) setCheckingNow(true);
    try {
      let currentPayment = paymentRecordRef.current;
      if (!currentPayment) {
        currentPayment = paymentId
          ? await getPaymentById(paymentId)
          : digitalOrderId
            ? await getPaymentForDigitalOrder(digitalOrderId)
            : orderId
              ? await getPaymentForOrder(orderId)
              : deliveryRequestId
                ? await getPaymentForDeliveryRequest(deliveryRequestId)
                : null;
      }
      const currentPaymentId = paymentId ?? currentPayment?.id;
      if (!currentPaymentId || !currentPayment) {
        setProviderCheckNotice("La tentative n’a pas encore pu être relue. Aucun nouveau paiement n’a été lancé.");
        return;
      }
      const result = await checkFeexPayPaymentStatus(currentPaymentId);
      const checkedAt = Date.now();
      lastProviderCheckAt.current = checkedAt;
      setProviderCheckAt(checkedAt);
      setProviderCheckCount((value) => value + 1);
      if (result.error) {
        setProviderCheckNotice(result.error);
      } else if (!result.verified) {
        setProviderCheckNotice("FeexPay n’a pas encore fourni de confirmation vérifiable. Ne relancez pas le paiement.");
      } else if (result.providerStatus === "PENDING") {
        setProviderCheckNotice("FeexPay confirme que la transaction est toujours en attente. Ne relancez pas le paiement.");
      } else if (result.status === "reconciliation_pending") {
        setProviderCheckNotice("FeexPay a répondu, mais la confirmation serveur doit encore être rapprochée. Ne relancez pas le paiement.");
      } else {
        setProviderCheckNotice(null);
      }
      await loadLatestPayment(true);
    } catch (error) {
      console.warn("FeexPay status check failed; payment was not retried.", error);
      setProviderCheckNotice("La vérification FeexPay a échoué temporairement. Aucun nouveau paiement n’a été lancé.");
    } finally {
      providerCheckInFlight.current = false;
      if (manual) setCheckingNow(false);
    }
  }, [deliveryRequestId, digitalOrderId, loadLatestPayment, orderId, paymentId, providerCheckCount]);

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
      }, (payload) => {
        if (!active) return;
        // Apply the database event before the follow-up SELECT. This avoids a
        // replica/read race where the SELECT still returns the previous status.
        const nextPayment = payload.new as Payment;
        if (nextPayment?.id && isPaymentStatus(nextPayment.status)) {
          setPayment((previous) => {
            if (previous?.id === nextPayment.id && isTerminalStatus(previous.status) && !isTerminalStatus(nextPayment.status)) {
              return previous;
            }
            return nextPayment;
          });
        }
        void loadLatestPayment();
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
    const timer = window.setTimeout(() => { void loadLatestPayment(true); }, pollingDelay(elapsedMs));
    return () => window.clearTimeout(timer);
  }, [attempt, databaseTerminal, loadLatestPayment, status]);

  useEffect(() => {
    if (databaseTerminal || !payment?.id || !status || !["pending", "processing", "reconciliation_pending"].includes(status)) return;
    const delay = PROVIDER_CHECK_DELAYS_MS[Math.min(providerCheckCount, PROVIDER_CHECK_DELAYS_MS.length - 1)];
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") void checkProviderStatus();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [checkProviderStatus, databaseTerminal, payment?.id, providerCheckCount, status]);

  useEffect(() => {
    if (databaseTerminal) return;
    const refreshWhenActive = () => {
      if (document.visibilityState === "visible") {
        void loadLatestPayment();
        void checkProviderStatus();
      }
    };
    window.addEventListener("focus", refreshWhenActive);
    window.addEventListener("online", refreshWhenActive);
    document.addEventListener("visibilitychange", refreshWhenActive);
    return () => {
      window.removeEventListener("focus", refreshWhenActive);
      window.removeEventListener("online", refreshWhenActive);
      document.removeEventListener("visibilitychange", refreshWhenActive);
    };
  }, [checkProviderStatus, databaseTerminal, loadLatestPayment, status]);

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
          : "FeexPay a confirmé l’échec de cette tentative. Vous pouvez choisir de réessayer; aucun nouveau paiement ne sera lancé automatiquement."
      : "Nous vérifions la confirmation sécurisée auprès de FeexPay. Ne relancez pas le paiement; le suivi continue automatiquement.";
  const statusLabel = !payment
    ? serverReadState === "unavailable"
      ? "Lecture du serveur indisponible"
      : serverReadState === "not_found"
        ? "Paiement introuvable côté serveur"
        : "Lecture du statut serveur"
    : status === "reconciliation_pending"
    ? "Rapprochement sécurisé"
    : status === "pending" || status === "processing"
      ? "En attente de confirmation FeexPay"
      : status === "paid" && !confirmedFromDatabase
        ? "Confirmation reçue, synchronisation en cours"
        : status === "paid"
          ? "Confirmé par le serveur"
          : status
            ? "Refusé par le serveur"
            : "Statut serveur en cours de lecture";
  const reference = payment?.transaction_reference ?? initialReference ?? undefined;
  const canRetry = Boolean(
    payment && (payment.status === "failed" || payment.status === "cancelled") && onRetry,
  );

  async function handleOpenPayment() {
    if (paymentUrl) await openPaymentCheckout(paymentUrl);
  }

  async function handlePrimaryAction() {
    if (phase !== "pending") {
      onContinue(payment?.status);
      return;
    }
    if (checkingNow) return;
    await checkProviderStatus(true);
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
      <span className="ac-eyebrow ac-payment-status__eyebrow">{phase === "success" ? "Validation sécurisée" : phase === "failure" ? "Résultat confirmé" : "Confirmation sécurisée"}</span>
      <h2>{title}</h2>
      <p className="ac-payment-status__lead">{message}</p>
      {phase === "pending" && <>
        <p className="ac-text-sm ac-text-center" aria-live="polite">{realtimeMessage}</p>
        {providerCheckAt !== null && <p className="ac-text-sm ac-text-center" role="status">
          {providerCheckNotice ?? "Le statut FeexPay a été vérifié."} Dernière vérification : {new Date(providerCheckAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.
        </p>}
      </>}
      <div className="ac-payment-status__summary">
        <div><span>Montant</span><strong>{formatFCFA(payment?.amount ?? amount)}</strong></div>
        <div><span>Statut serveur</span><strong>{statusLabel}</strong></div>
        {reference && <div><span>Référence</span><strong>{reference.slice(0, 12)}…</strong></div>}
      </div>
      <div className="ac-flex ac-gap-8 ac-justify-center ac-flex-wrap">
        {phase === "pending" && paymentUrl && <button type="button" className="ac-btn ac-btn--outline" onClick={() => void handleOpenPayment()}>Ouvrir le paiement</button>}
        <button type="button" className="ac-btn ac-btn--primary" onClick={() => void handlePrimaryAction()} disabled={checkingNow}>
          {checkingNow ? "Vérification…" : phase === "pending" ? "Vérifier le statut" : continueLabel}
        </button>
        {canRetry && <button type="button" className="ac-btn ac-btn--outline" onClick={onRetry}>Réessayer le paiement</button>}
      </div>
    </section>
  );
}
