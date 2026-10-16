import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { cancelUnpaidOrder, listCustomerOrders, getCustomerOrder } from "../../services/orderService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, getPaymentForOrder, type FeexPayNetwork } from "../../services/paymentService";
import { confirmDeliveryReceived, getDeliveryByOrder } from "../../services/deliveryService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { ORDER_STATUS_LABELS, DELIVERY_STATUS_LABELS, PAYMENT_STATUS_LABELS } from "../../lib/constants";
import type { Order, Delivery, Payment } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import PaymentSuccessCard from "../shared/PaymentSuccessCard";

const LiveTracking = lazy(() => import("../tracking/LiveTracking"));

type Props = { userId: string; initialOrderId?: string };

function getDeliveryVisual(status: string) {
  if (status === "delivered") return brandVisuals.deliveryCompleted;
  if (["assigned", "accepted", "picked_up", "in_progress"].includes(status)) return brandVisuals.deliveryInProgress;
  return brandVisuals.orderProcessing;
}

export default function OrderTracking({ userId, initialOrderId }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Order | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null | undefined>(undefined);
  const [orderId, setOrderId] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [paymentSuccessVisible, setPaymentSuccessVisible] = useState(false);
  const [confirmationBusy, setConfirmationBusy] = useState(false);
  const actionBusyRef = useRef(false);

  async function openOrder(order: Order) {
    setSelected(order);
    setSelectedPayment(null);
    setActionError(null);
    setActionNotice(null);
    setPaymentSuccessVisible(false);
    setDelivery(undefined);
    const [currentPayment, currentDelivery] = await Promise.all([getPaymentForOrder(order.id), getDeliveryByOrder(order.id)]);
    setSelectedPayment(currentPayment);
    setDelivery(currentDelivery);
    if (currentPayment?.status === "paid") setPaymentSuccessVisible(true);
  }

  useEffect(() => {
    let mounted = true;
    async function loadOrders() {
      const data = await listCustomerOrders(userId);
      if (!mounted) return;
      setOrders(data);
      setLoading(false);
      if (!initialOrderId) return;
      const initialOrder = data.find((order) => order.id === initialOrderId)
        ?? await getCustomerOrder(userId, initialOrderId);
      if (mounted && initialOrder) await openOrder(initialOrder);
    }
    void loadOrders();
    return () => { mounted = false; };
  }, [userId, initialOrderId]);

  async function refreshSelected() {
    if (!selected) return;
    const [refreshed, payment, currentDelivery] = await Promise.all([
      getCustomerOrder(userId, selected.id),
      getPaymentForOrder(selected.id),
      getDeliveryByOrder(selected.id),
    ]);
    if (refreshed) {
      setSelected(refreshed);
      setOrders((current) => current.map((order) => order.id === refreshed.id ? refreshed : order));
    }
    if (payment?.status === "paid" && selectedPayment?.status !== "paid") setPaymentSuccessVisible(true);
    setSelectedPayment(payment);
    setDelivery(currentDelivery);
    return refreshed;
  }

  async function resumePayment() {
    if (actionBusyRef.current || !selected) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const result = await createFeexPayPayment(selected.id, paymentNetwork);
      if (!result.success) {
        setActionError(result.error ?? "Impossible d'initier le paiement. Actualisez la commande avant de réessayer.");
        await refreshSelected();
        return;
      }
      await refreshSelected();
      if (result.status === "paid") setPaymentSuccessVisible(true);
      setActionNotice(result.status === "paid"
        ? "Alliance Colis a confirmé votre paiement."
        : "Votre demande de paiement est prête. Validez-la sur votre téléphone, puis consultez votre suivi.");
    } finally {
      setActionBusy(false);
      actionBusyRef.current = false;
    }
  }

  async function cancelSelectedOrder() {
    if (actionBusyRef.current || !selected) return;
    if (!window.confirm("Voulez-vous vraiment annuler cette commande ? Les articles seront remis dans votre panier.")) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const result = await cancelUnpaidOrder(selected.id);
      if (!result.success) {
        setActionError(result.error ?? "La commande ne peut plus être annulée.");
        await refreshSelected();
        return;
      }
      await refreshSelected();
      setActionNotice("Commande annulée. Les articles ont été remis dans votre panier.");
    } finally {
      setActionBusy(false);
      actionBusyRef.current = false;
    }
  }

  async function confirmReceipt() {
    if (!delivery || confirmationBusy) return;
    setConfirmationBusy(true);
    setActionError(null);
    const result = await confirmDeliveryReceived(delivery.id, "manual");
    if (!result.success) {
      setActionError(result.error?.includes("delivery_not_confirmable")
        ? "Cette livraison ne peut pas encore être confirmée. Attendez que le coursier soit en route."
        : "La confirmation n’a pas abouti. Actualisez puis réessayez.");
    } else {
      setActionNotice("Réception confirmée. Merci d’avoir validé la livraison.");
      await refreshSelected();
    }
    setConfirmationBusy(false);
  }

  async function handleSearchOrder() {
    setSearchError(null);
    const value = orderId.trim();
    if (!value) return;
    const normalized = value.replace(/^#/, "").replace(/\s/g, "").toLowerCase();
    const shortMatch = orders.find((candidate) => candidate.id.replace(/-/g, "").toLowerCase().startsWith(normalized));
    const order = shortMatch ?? (normalized.length >= 32 ? await getCustomerOrder(userId, value.replace(/^#/, "")) : null);
    if (!order) {
      setSearchError("Aucune commande trouvée. Utilisez l’identifiant affiché, par exemple #EBFD5ACD, ou l’UUID complet.");
      return;
    }
    await openOrder(order);
  }

  if (selected) {
    const paymentInProgress = ["pending", "processing"].includes(selectedPayment?.status ?? "");
    const canShowPayment = ["payment_pending", "pending"].includes(selected.status) && selectedPayment?.status !== "paid" && !paymentInProgress;
    // L’annulation est volontairement masquée dès qu’un enregistrement de paiement
    // existe. Le RPC reste l’autorité finale en cas d’état obsolète ou ambigu.
    const canShowCancel = ["payment_pending", "pending"].includes(selected.status) && !selectedPayment;

    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => setSelected(null)} disabled={actionBusy}>← Retour</button>
        <h1 className="ac-page-title">Commande #{selected.id.slice(0, 8).toUpperCase()}</h1>
        {paymentSuccessVisible && <PaymentSuccessCard amount={selected.total_amount} orderId={selected.id} paymentReference={selectedPayment?.transaction_reference ?? undefined} onContinue={() => setPaymentSuccessVisible(false)} continueLabel="Continuer vers le suivi" />}
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Statut</span><span className="ac-badge ac-badge--brand">{ORDER_STATUS_LABELS[selected.status]}</span></div>
          {selectedPayment && <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Paiement</span><span className="ac-badge ac-badge--neutral">{PAYMENT_STATUS_LABELS[selectedPayment.status] ?? "En cours"}</span></div>}
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Adresse</span><span>{selected.delivery_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Sous-total</span><span>{formatFCFA(selected.subtotal)}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Livraison</span><span>{formatFCFA(selected.delivery_fee)}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span>Total</span><strong>{formatFCFA(selected.total_amount)}</strong></div>
          <div className="ac-flex ac-justify-between"><span className="ac-text-sm">Passée le</span><span>{formatDateShort(selected.created_at)}</span></div>
        </div>

        {actionError && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">{actionError}</div>}
        {actionNotice && <div className="ac-alert ac-alert--success ac-mb-8" role="status">{actionNotice}</div>}
        {selectedPayment?.status === "failed" && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">Échec du paiement. Vous pouvez réessayer depuis cette commande.</div>}

        {(canShowPayment || canShowCancel) && (
          <div className="ac-card ac-card--pad ac-mb-8">
            <h3 className="ac-mb-8">Actions sur la commande</h3>
            <p className="ac-text-sm ac-mb-8">Votre commande est enregistrée. Les actions disponibles s’adaptent à son état.</p>
            {canShowPayment && (
              <>
                <div className="ac-field ac-mb-8"><label className="ac-label" htmlFor="tracking-payment-network">Opérateur Mobile Money</label><select id="tracking-payment-network" className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={actionBusy}>{FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}</select></div>
                <button className="ac-btn ac-btn--primary" disabled={actionBusy} onClick={() => void resumePayment()}>{actionBusy ? "Préparation du paiement…" : `Payer maintenant — ${formatFCFA(selected.total_amount)}`}</button>
              </>
            )}
            {canShowCancel && <button className="ac-btn ac-btn--danger ac-mt-8" disabled={actionBusy} onClick={() => void cancelSelectedOrder()}>Annuler ma commande</button>}
          </div>
        )}

        {paymentInProgress && <div className="ac-alert ac-alert--info ac-mb-8" role="status">Votre paiement est en cours de confirmation. Merci de patienter et de ne pas relancer le paiement.</div>}

        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && <div className="ac-card ac-card--pad ac-text-center"><p className="ac-text-sm">Aucune livraison n'est encore créée pour cette commande.</p></div>}
        {delivery && <><img className="ac-visual-kit ac-visual-kit--status" src={getDeliveryVisual(delivery.status)} alt={`Illustration du statut de livraison : ${DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}`} loading="lazy" decoding="async" /><p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status]}</p><Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la carte…</div>}><LiveTracking delivery={delivery} /></Suspense>{["accepted", "picked_up", "in_progress"].includes(delivery.status) && <div className="ac-card ac-card--pad ac-mt-8"><strong>Vous avez reçu votre colis ?</strong><p className="ac-text-sm ac-mt-8">Vous seul pouvez confirmer la réception. Le coursier ne peut pas clôturer la livraison.</p><button className="ac-btn ac-btn--primary ac-mt-8" type="button" disabled={confirmationBusy} onClick={() => void confirmReceipt()}>{confirmationBusy ? "Confirmation…" : "Colis reçu — confirmer"}</button></div>}</>}
      </div>
    );
  }

  return (
    <div>
      <h1 className="ac-page-title">Suivi commande</h1>
      <p className="ac-page-subtitle">Retrouvez vos commandes. Recherchez avec l’identifiant affiché, par exemple #EBFD5ACD, ou avec l’UUID complet.</p>
      <div className="ac-card ac-card--pad ac-mb-8"><div className="ac-input-group"><input className="ac-input" placeholder="#EBFD5ACD ou UUID complet" value={orderId} onChange={(e) => setOrderId(e.target.value)} /><button className="ac-btn ac-btn--dark" style={{ width: "auto" }} onClick={() => void handleSearchOrder()}>Rechercher</button></div>{searchError && <p className="ac-text-sm" style={{ color: "var(--danger)" }}>{searchError}</p>}</div>
      {loading && <div className="ac-skeleton" style={{ height: 120 }} />}
      {!loading && orders.length === 0 && <div className="ac-empty"><img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noOrders} alt="Illustration d’absence de commande" loading="lazy" decoding="async" /><div className="ac-empty__title">Aucune commande pour le moment</div></div>}
      <div className="ac-list">{orders.map((order) => <button key={order.id} className="ac-row" style={{ width: "100%", border: "1px solid var(--line)" }} onClick={() => void openOrder(order)}><div className="ac-row__main"><span className="ac-row__title">Commande #{order.id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta">{formatDateShort(order.created_at)} · {formatFCFA(order.total_amount)}</span></div><span className="ac-badge ac-badge--neutral">{ORDER_STATUS_LABELS[order.status]}</span></button>)}</div>
    </div>
  );
}
