import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { cancelUnpaidOrder, listCustomerOrders, getCustomerOrder } from "../../services/orderService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, getPaymentForOrder, type FeexPayNetwork } from "../../services/paymentService";
import { getDeliveryByOrder } from "../../services/deliveryService";
import { getCustomerDeliveryRequest, getDeliveryByRequest, listCustomerServiceHistory } from "../../services/serviceHistoryService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { ORDER_STATUS_LABELS, DELIVERY_STATUS_LABELS, PAYMENT_STATUS_LABELS } from "../../lib/constants";
import type { Order, Delivery, Payment, CustomerServiceHistoryItem, DeliveryRequest } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import DeliveryConfirmation from "./DeliveryConfirmation";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import { createDigitalDownloadUrl, listCustomerDigitalPurchases, type DigitalPurchase } from "../../services/digitalProductService";

const LiveTracking = lazy(() => import("../tracking/LiveTracking"));

type Props = { userId: string; initialOrderId?: string };

function getDeliveryVisual(status: string) {
  if (status === "delivered") return brandVisuals.deliveryCompleted;
  if (["assigned", "accepted", "picked_up", "in_progress"].includes(status)) return brandVisuals.deliveryInProgress;
  return brandVisuals.orderProcessing;
}

export default function OrderTracking({ userId, initialOrderId }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [serviceHistory, setServiceHistory] = useState<CustomerServiceHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Order | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null | undefined>(undefined);
  const [selectedRequest, setSelectedRequest] = useState<DeliveryRequest | null>(null);
  const [orderId, setOrderId] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [paymentSuccessVisible, setPaymentSuccessVisible] = useState(false);
  const [digitalPurchases, setDigitalPurchases] = useState<DigitalPurchase[]>([]);
  const [digitalDownloadBusy, setDigitalDownloadBusy] = useState<string | null>(null);
  const [digitalDownloadError, setDigitalDownloadError] = useState<string | null>(null);
  const actionBusyRef = useRef(false);

  async function openOrder(order: Order) {
    setSelected(order);
    setSelectedRequest(null);
    setSelectedPayment(null);
    setActionError(null);
    setActionNotice(null);
    setPaymentSuccessVisible(false);
    setDelivery(undefined);
    const [currentPayment, currentDelivery] = await Promise.all([getPaymentForOrder(order.id), getDeliveryByOrder(order.id)]);
    setSelectedPayment(currentPayment);
    setDelivery(currentDelivery);
    if (currentPayment) setPaymentSuccessVisible(true);
  }

  async function openDeliveryRequest(item: CustomerServiceHistoryItem) {
    setSelected(null);
    setSelectedRequest(null);
    setDelivery(undefined);
    const [request, currentDelivery] = await Promise.all([
      getCustomerDeliveryRequest(item.service_id),
      getDeliveryByRequest(item.service_id),
    ]);
    setSelectedRequest(request);
    setDelivery(currentDelivery);
  }

  async function refreshSelectedRequest() {
    if (!selectedRequest) return;
    const [request, currentDelivery] = await Promise.all([
      getCustomerDeliveryRequest(selectedRequest.id),
      getDeliveryByRequest(selectedRequest.id),
    ]);
    setSelectedRequest(request);
    setDelivery(currentDelivery);
  }

  useEffect(() => {
    let mounted = true;
    async function loadOrders() {
      const [data, history, purchases] = await Promise.all([listCustomerOrders(userId), listCustomerServiceHistory(), listCustomerDigitalPurchases()]);
      if (!mounted) return;
      setOrders(data);
      setServiceHistory(history);
      setDigitalPurchases(purchases);
      setLoading(false);
      if (!initialOrderId) return;
      const initialOrder = data.find((order) => order.id === initialOrderId)
        ?? await getCustomerOrder(userId, initialOrderId);
      if (mounted && initialOrder) await openOrder(initialOrder);
    }
    void loadOrders();
    return () => { mounted = false; };
  }, [userId, initialOrderId]);

  async function downloadDigitalFile(purchase: DigitalPurchase, fileId: string) {
    const key = `${purchase.id}:${fileId}`;
    setDigitalDownloadBusy(key); setDigitalDownloadError(null);
    const result = await createDigitalDownloadUrl(purchase.id, fileId);
    setDigitalDownloadBusy(null);
    if (!result.signedUrl) { setDigitalDownloadError(result.error ?? "Le téléchargement n’est pas disponible."); return; }
    window.open(result.signedUrl, "_blank", "noopener,noreferrer");
  }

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
    if (payment && payment.status !== selectedPayment?.status) setPaymentSuccessVisible(true);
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

  if (selectedRequest) {
    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => { setSelectedRequest(null); setDelivery(undefined); }}>← Retour</button>
        <h1 className="ac-page-title">Course {selectedRequest.delivery_mode} #{selectedRequest.id.slice(0, 8).toUpperCase()}</h1>
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Service</span><span className="ac-badge ac-badge--brand">Course sans achat</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Statut</span><span className="ac-badge ac-badge--neutral">{selectedRequest.status}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Départ</span><span>{selectedRequest.pickup_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Destination</span><span>{selectedRequest.delivery_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Montant course</span><strong>{formatFCFA(Number(selectedRequest.delivery_fee ?? 0))}</strong></div>
          <div className="ac-flex ac-justify-between"><span className="ac-text-sm">Demandée le</span><span>{formatDateShort(selectedRequest.created_at)}</span></div>
        </div>
        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && <div className="ac-card ac-card--pad ac-text-center"><p className="ac-text-sm">La course est enregistrée. La livraison sera créée après confirmation du paiement.</p></div>}
        {delivery && <><p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}</p><DeliveryConfirmation delivery={delivery} onConfirmed={refreshSelectedRequest} /><p className="ac-section-title">Suivi live de la course</p><Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la carte…</div>}><LiveTracking delivery={delivery} /></Suspense></>}
      </div>
    );
  }

  if (selected) {
    const paymentInProgress = ["pending", "processing", "reconciliation_pending"].includes(selectedPayment?.status ?? "");
    const canShowPayment = ["payment_pending", "pending"].includes(selected.status) && selectedPayment?.status !== "paid" && !paymentInProgress;
    // L’annulation est volontairement masquée dès qu’un enregistrement de paiement
    // existe. Le RPC reste l’autorité finale en cas d’état obsolète ou ambigu.
    const canShowCancel = ["payment_pending", "pending"].includes(selected.status) && !selectedPayment;

    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => setSelected(null)} disabled={actionBusy}>← Retour</button>
        <h1 className="ac-page-title">Commande #{selected.id.slice(0, 8).toUpperCase()}</h1>
        {paymentSuccessVisible && selectedPayment && <PaymentStatusAnimation orderId={selected.id} amount={selected.total_amount} initialStatus={selectedPayment.status} initialReference={selectedPayment.transaction_reference} onContinue={() => setPaymentSuccessVisible(false)} onRetry={() => { setPaymentSuccessVisible(false); void resumePayment(); }} continueLabel="Continuer vers le suivi" />}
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
        {selectedPayment?.status === "failed" && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">Cette tentative est marquée en échec. Une nouvelle tentative ne sera proposée qu’après vérification du statut fournisseur.</div>}

        {(canShowPayment || canShowCancel) && (
          <div className="ac-card ac-card--pad ac-mb-8">
            <h3 className="ac-mb-8">Actions sur la commande</h3>
            <p className="ac-text-sm ac-mb-8">Votre commande est enregistrée. Les actions disponibles s’adaptent à son état.</p>
            {canShowPayment && (
              <>
                <div className="ac-field ac-mb-8"><label className="ac-label" htmlFor="tracking-payment-network">Opérateur Mobile Money</label><select id="tracking-payment-network" className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={actionBusy}>{FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}</select></div>
                <PaymentProtectionNotice />
                <button className="ac-btn ac-btn--primary" disabled={actionBusy} onClick={() => void resumePayment()}>{actionBusy ? "Préparation du paiement…" : `Payer maintenant — ${formatFCFA(selected.total_amount)}`}</button>
              </>
            )}
            {canShowCancel && <button className="ac-btn ac-btn--danger ac-mt-8" disabled={actionBusy} onClick={() => void cancelSelectedOrder()}>Annuler ma commande</button>}
          </div>
        )}

        {paymentInProgress && <div className="ac-alert ac-alert--info ac-mb-8" role="status">{selectedPayment?.status === "reconciliation_pending" ? "Le résultat FeexPay n’est pas confirmé. Ne relancez pas le paiement; le suivi reste bloqué jusqu’au rapprochement." : "Votre paiement est en cours de confirmation. Merci de patienter et de ne pas relancer le paiement."}</div>}

        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && <div className="ac-card ac-card--pad ac-text-center"><p className="ac-text-sm">Aucune livraison n'est encore créée pour cette commande.</p></div>}
        {delivery && <><img className="ac-visual-kit ac-visual-kit--status" src={getDeliveryVisual(delivery.status)} alt={`Illustration du statut de livraison : ${DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}`} loading="lazy" decoding="async" /><p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status]}</p><DeliveryConfirmation delivery={delivery} onConfirmed={refreshSelected} /><Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la carte…</div>}><LiveTracking delivery={delivery} /></Suspense></>}
      </div>
    );
  }

  return (
    <div>
      <h1 className="ac-page-title">Suivi de vos services</h1>
      <p className="ac-page-subtitle">Retrouvez vos commandes Marketplace et toutes vos courses externes, avec leur statut et leur suivi.</p>
      {digitalPurchases.length > 0 && <section className="ac-card ac-card--pad ac-mb-16" aria-labelledby="digital-purchases-title">
        <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Bibliothèque personnelle</p><h2 id="digital-purchases-title" className="ac-section-title">Mes achats digitaux</h2></div><span className="ac-badge ac-badge--success">Accès sécurisé</span></div>
        {digitalDownloadError && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{digitalDownloadError}</div>}
        <div className="ac-list ac-mt-8">{digitalPurchases.map((purchase) => { const files = purchase.digital_product_files?.filter((file) => file.is_current) ?? []; const item = purchase.digital_order_items; return <article className="ac-row" key={purchase.id}><div className="ac-row__main"><span className="ac-row__title">{item?.product_name ?? "Produit digital"}</span><span className="ac-row__meta">Acheté le {formatDateShort(purchase.granted_at)} · {purchase.status === "active" ? "accès actif" : "accès suspendu"}</span></div><div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}>{purchase.status === "active" && files.map((file) => { const key = `${purchase.id}:${file.id}`; return <button className="ac-btn ac-btn--primary ac-btn--sm" key={file.id} onClick={() => void downloadDigitalFile(purchase, file.id)} disabled={digitalDownloadBusy === key}>{digitalDownloadBusy === key ? "Préparation…" : `Télécharger ${file.original_file_name}`}</button>; })}</div></article>; })}</div>
      </section>}
      <div className="ac-card ac-card--pad ac-mb-8"><div className="ac-input-group"><input className="ac-input" placeholder="#EBFD5ACD ou UUID complet" value={orderId} onChange={(e) => setOrderId(e.target.value)} /><button className="ac-btn ac-btn--dark" style={{ width: "auto" }} onClick={() => void handleSearchOrder()}>Rechercher</button></div>{searchError && <p className="ac-text-sm" style={{ color: "var(--danger)" }}>{searchError}</p>}</div>
      {loading && <div className="ac-skeleton" style={{ height: 120 }} />}
      {!loading && serviceHistory.length === 0 && <div className="ac-empty"><img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noOrders} alt="Illustration d’absence de service" loading="lazy" decoding="async" /><div className="ac-empty__title">Aucun service pour le moment</div></div>}
      <div className="ac-list">{serviceHistory.map((item) => item.service_type === "order" ? <button key={`order-${item.service_id}`} className="ac-row" style={{ width: "100%", border: "1px solid var(--line)" }} onClick={() => { const order = orders.find((candidate) => candidate.id === item.service_id); if (order) void openOrder(order); }}><div className="ac-row__main"><span className="ac-row__title">Commande Marketplace #{item.service_id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta">{formatDateShort(item.created_at)} · {formatFCFA(item.amount)}</span></div><span className="ac-badge ac-badge--neutral">{ORDER_STATUS_LABELS[item.status as keyof typeof ORDER_STATUS_LABELS] ?? item.status}</span></button> : <button key={`course-${item.service_id}`} className="ac-row" style={{ width: "100%", border: "1px solid var(--line)" }} onClick={() => void openDeliveryRequest(item)}><div className="ac-row__main"><span className="ac-row__title">Course {item.delivery_mode} #{item.service_id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta">{formatDateShort(item.created_at)} · {item.pickup_address} → {item.delivery_address} · {formatFCFA(item.amount)}</span></div><span className="ac-badge ac-badge--brand">{item.status}</span></button>)}</div>
    </div>
  );
}
