import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { cancelUnpaidOrder, listCustomerOrders, getCustomerOrder, findCustomerOrderByReference } from "../../services/orderService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, getPaymentForDeliveryRequest, getPaymentForOrder, type FeexPayNetwork } from "../../services/paymentService";
import { getDeliveryByOrder } from "../../services/deliveryService";
import { getCustomerDeliveryRequest, getDeliveryByRequest, listCustomerServiceHistory } from "../../services/serviceHistoryService";
import { listDigitalPurchaseHistory, type DigitalPurchaseHistoryItem } from "../../services/digitalProductService";
import { formatFCFA, formatDateShort, formatOrderReference } from "../../utils/format";
import { ORDER_STATUS_LABELS, DELIVERY_STATUS_LABELS, PAYMENT_STATUS_LABELS } from "../../lib/constants";
import type { Order, Delivery, Payment, CustomerServiceHistoryItem, DeliveryRequest } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import { supabase } from "../../lib/supabase";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import DeliveryConfirmation from "./DeliveryConfirmation";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import PaymentMethodPicker from "../shared/PaymentMethodPicker";
import OrderShareManager from "./OrderShareManager";
import { navigateWithParams } from "../../lib/navigation";

const LiveTracking = lazy(() => import("../tracking/LiveTracking"));

type Props = { userId: string; initialOrderId?: string };

function getDeliveryVisual(status: string) {
  if (status === "delivered") return brandVisuals.deliveryCompleted;
  if (["assigned", "accepted", "picked_up", "in_progress"].includes(status)) return brandVisuals.deliveryInProgress;
  return brandVisuals.orderProcessing;
}

function paymentNetworkLabel(value?: string | null) {
  const network = FEEXPAY_NETWORKS.find((item) => item.value === value);
  return network?.label ?? (value ? "Opérateur non reconnu" : "Non renseigné");
}

function deliveryModeLabel(value?: string | null) {
  if (value === "L2") return "Course personnalisée";
  if (value === "L3") return "Depuis une boutique";
  if (value === "L1") return "Livraison de commande";
  return "Course";
}

function serviceStatusLabel(status: string, serviceType: CustomerServiceHistoryItem["service_type"]) {
  // payment_pending is an internal workflow state, not a customer payment status.
  if (status === "payment_pending") return serviceType === "order" ? "Commande enregistrée" : "Course enregistrée";
  return serviceType === "order"
    ? ORDER_STATUS_LABELS[status] ?? "En cours"
    : DELIVERY_STATUS_LABELS[status] ?? "En cours";
}

function paymentStatusLabel(status?: string | null) {
  return status ? PAYMENT_STATUS_LABELS[status] ?? "Statut à vérifier" : "Non renseigné";
}

function paymentStatusDisplay(payment: Payment | null | undefined, readError = false) {
  if (readError) return "Lecture indisponible";
  return payment ? paymentStatusLabel(payment.status) : "Aucun paiement enregistré";
}

function providerResponseText(payment: Payment | null | undefined, key: string) {
  const value = payment?.provider_response?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function paymentNetworkValue(payment: Payment | null | undefined) {
  return payment?.payment_method?.trim() || providerResponseText(payment, "network");
}

function paymentNetworkDisplay(payment: Payment | null | undefined, readError = false) {
  if (readError) return "Lecture indisponible";
  return payment ? paymentNetworkLabel(paymentNetworkValue(payment)) : "Aucun paiement enregistré";
}

export default function OrderTracking({ userId, initialOrderId }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [serviceHistory, setServiceHistory] = useState<CustomerServiceHistoryItem[]>([]);
  const [digitalHistory, setDigitalHistory] = useState<DigitalPurchaseHistoryItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Order | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [selectedPaymentReadError, setSelectedPaymentReadError] = useState(false);
  const [selectedRequestPayment, setSelectedRequestPayment] = useState<Payment | null>(null);
  const [selectedRequestPaymentReadError, setSelectedRequestPaymentReadError] = useState(false);
  const [delivery, setDelivery] = useState<Delivery | null | undefined>(undefined);
  const [selectedRequest, setSelectedRequest] = useState<DeliveryRequest | null>(null);
  const [orderId, setOrderId] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchingOrder, setSearchingOrder] = useState(false);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("wave_ci");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [paymentSuccessVisible, setPaymentSuccessVisible] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(null);
  const [expandedLoadingId, setExpandedLoadingId] = useState<string | null>(null);
  const [expandedPaymentLoading, setExpandedPaymentLoading] = useState(false);
  const [expandedError, setExpandedError] = useState<string | null>(null);
  const [expandedPaymentError, setExpandedPaymentError] = useState(false);
  const [expandedOrder, setExpandedOrder] = useState<Order | null>(null);
  const [expandedRequest, setExpandedRequest] = useState<DeliveryRequest | null>(null);
  const [expandedPayment, setExpandedPayment] = useState<Payment | null>(null);
  const actionBusyRef = useRef(false);
  const expandedRequestRef = useRef(0);
  const historyRequestRef = useRef(0);

  const refreshCustomerHistory = useCallback(async () => {
    const requestId = ++historyRequestRef.current;
    try {
      const [data, history] = await Promise.all([listCustomerOrders(userId), listCustomerServiceHistory()]);
      if (requestId !== historyRequestRef.current) return null;
      setOrders(data);
      if (history === null) {
        setHistoryError("Impossible de charger l’historique pour le moment. Vos services déjà affichés sont conservés.");
      } else {
        setServiceHistory(history);
        setHistoryError(null);
      }
      return { orders: data, history };
    } catch (error) {
      if (requestId === historyRequestRef.current) {
        console.error("refreshCustomerHistory:", error);
        setHistoryError("Impossible de charger l’historique pour le moment. Vos services déjà affichés sont conservés.");
      }
      return null;
    }
  }, [userId]);

  async function handleHistoryRefresh() {
    setHistoryRefreshing(true);
    try {
      await refreshCustomerHistory();
    } finally {
      setHistoryRefreshing(false);
    }
  }

  async function toggleService(item: CustomerServiceHistoryItem) {
    const serviceKey = `${item.service_type}:${item.service_id}`;
    if (expandedServiceId === serviceKey) {
      expandedRequestRef.current += 1;
      setExpandedServiceId(null);
      setExpandedLoadingId(null);
      setExpandedPaymentLoading(false);
      setExpandedError(null);
      setExpandedPaymentError(false);
      setExpandedOrder(null);
      setExpandedRequest(null);
      setExpandedPayment(null);
      return;
    }

    const requestId = ++expandedRequestRef.current;
    const cachedOrder = item.service_type === "order"
      ? orders.find((candidate) => candidate.id === item.service_id) ?? null
      : null;
    setExpandedServiceId(serviceKey);
    setExpandedLoadingId(serviceKey);
    setExpandedPaymentLoading(true);
    setExpandedError(null);
    setExpandedPaymentError(false);
    setExpandedOrder(cachedOrder);
    setExpandedRequest(null);
    setExpandedPayment(null);

    const paymentRequest = item.service_type === "order"
      ? getPaymentForOrder(item.service_id)
      : getPaymentForDeliveryRequest(item.service_id);
    void paymentRequest.then((payment) => {
      if (requestId !== expandedRequestRef.current) return;
      setExpandedPayment(payment);
      setExpandedPaymentLoading(false);
    }).catch(() => {
      if (requestId !== expandedRequestRef.current) return;
      setExpandedPayment(null);
      setExpandedPaymentError(true);
      setExpandedPaymentLoading(false);
    });

    try {
      if (item.service_type === "order") {
        const order = await getCustomerOrder(userId, item.service_id);
        if (requestId !== expandedRequestRef.current) return;
        const resolvedOrder = order ?? cachedOrder;
        setExpandedOrder(resolvedOrder);
        if (!resolvedOrder) setExpandedError("Les détails de cette commande ne sont pas accessibles pour le moment.");
      } else {
        const request = await getCustomerDeliveryRequest(item.service_id);
        if (requestId !== expandedRequestRef.current) return;
        setExpandedRequest(request);
        if (!request) setExpandedError("Les détails supplémentaires de cette course ne sont pas accessibles pour le moment.");
      }
    } catch {
      if (requestId === expandedRequestRef.current) {
        setExpandedError("Impossible de charger les détails du service. Réessayez en touchant à nouveau cette fiche.");
      }
    } finally {
      if (requestId === expandedRequestRef.current) setExpandedLoadingId(null);
    }
  }

  async function openOrder(order: Order) {
    let currentPayment: Payment | null = null;
    let paymentReadError = false;
    try {
      currentPayment = await getPaymentForOrder(order.id);
    } catch (error) {
      console.error("openOrder payment read:", error);
      paymentReadError = true;
    }
    setSelected(order);
    setSelectedRequest(null);
    setDetailsOpen(false);
    setSelectedPayment(null);
    setSelectedPaymentReadError(paymentReadError);
    setActionError(null);
    setActionNotice(null);
    setPaymentSuccessVisible(false);
    setDelivery(undefined);
    const currentDelivery = await getDeliveryByOrder(order.id);
    setSelectedPayment(currentPayment);
    setDelivery(currentDelivery);
  }

  async function openDeliveryRequest(item: CustomerServiceHistoryItem) {
    let currentPayment: Payment | null = null;
    let paymentReadError = false;
    try {
      currentPayment = await getPaymentForDeliveryRequest(item.service_id);
    } catch (error) {
      console.error("openDeliveryRequest payment read:", error);
      paymentReadError = true;
    }
    setSelected(null);
    setSelectedRequest(null);
    setDetailsOpen(false);
    setDelivery(undefined);
    setSelectedRequestPayment(null);
    setSelectedRequestPaymentReadError(paymentReadError);
    setSelectedPayment(null);
    const [request, currentDelivery] = await Promise.all([
      getCustomerDeliveryRequest(item.service_id),
      getDeliveryByRequest(item.service_id),
    ]);
    setSelectedRequest(request);
    setDelivery(currentDelivery);
    setSelectedRequestPayment(currentPayment);
  }

  async function refreshSelectedRequest() {
    if (!selectedRequest) return;
    const [request, currentDelivery] = await Promise.all([
      getCustomerDeliveryRequest(selectedRequest.id),
      getDeliveryByRequest(selectedRequest.id),
    ]);
    let currentPayment: Payment | null = null;
    let paymentReadError = false;
    try {
      currentPayment = await getPaymentForDeliveryRequest(selectedRequest.id);
    } catch (error) {
      console.error("refreshSelectedRequest payment read:", error);
      paymentReadError = true;
    }
    setSelectedRequest(request);
    setDelivery(currentDelivery);
    setSelectedRequestPayment(currentPayment);
    setSelectedRequestPaymentReadError(paymentReadError);
  }

  useEffect(() => {
    let mounted = true;
    async function loadOrders() {
      const result = await refreshCustomerHistory();
      if (!mounted) return;
      setLoading(false);
      if (!initialOrderId) return;
      const initialOrder = result?.orders.find((order) => order.id === initialOrderId)
        ?? await getCustomerOrder(userId, initialOrderId);
      if (mounted && initialOrder) {
        await openOrder(initialOrder);
        return;
      }
      const initialService = result?.history?.find((item) => item.service_id === initialOrderId);
      if (mounted && initialService) await openDeliveryRequest(initialService);
    }
    void loadOrders();
    return () => {
      mounted = false;
      historyRequestRef.current += 1;
    };
  }, [userId, initialOrderId, refreshCustomerHistory]);

  useEffect(() => {
    const refresh = () => { void refreshCustomerHistory(); };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const channel = supabase.channel(`customer-service-history-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `customer_id=eq.${userId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments", filter: `user_id=eq.${userId}` }, refresh)
      .subscribe();

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      historyRequestRef.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [userId, refreshCustomerHistory]);

  useEffect(() => {
    let active = true;
    const refreshDigitalHistory = async () => {
      const history = await listDigitalPurchaseHistory();
      if (active) setDigitalHistory(history);
    };
    void refreshDigitalHistory();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshDigitalHistory();
    }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [userId]);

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
    if (selectedPayment && payment && payment.id === selectedPayment.id && payment.status !== selectedPayment.status) setPaymentSuccessVisible(true);
    setSelectedPayment(payment);
    setDelivery(currentDelivery);
    return refreshed;
  }

  useEffect(() => {
    const currentDeliveryId = delivery?.id;
    const currentOrderId = selected?.id;
    const currentRequestId = selectedRequest?.id;
    if (!currentDeliveryId || (!currentOrderId && !currentRequestId)) return undefined;

    let stopped = false;
    const refreshDelivery = async () => {
      const nextDelivery = currentOrderId
        ? await getDeliveryByOrder(currentOrderId)
        : currentRequestId
          ? await getDeliveryByRequest(currentRequestId)
          : null;
      if (!stopped && nextDelivery) setDelivery(nextDelivery);
    };

    const channel = supabase.channel(`customer-delivery-status-${currentDeliveryId}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "deliveries",
        filter: `id=eq.${currentDeliveryId}`,
      }, (payload) => {
        if (stopped) return;
        setDelivery((current) => current ? { ...current, ...(payload.new as Delivery) } : current);
        void refreshDelivery();
      })
      .subscribe();

    const fallback = window.setInterval(() => void refreshDelivery(), 3_000);
    return () => {
      stopped = true;
      window.clearInterval(fallback);
      void supabase.removeChannel(channel);
    };
  }, [delivery?.id, selected?.id, selectedRequest?.id]);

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
    if (searchingOrder) return;
    setSearchError(null);
    if (!orderId.trim()) {
      setSearchError("Saisissez la référence AC-XXXXX ou l’UUID complet de la commande.");
      return;
    }
    setSearchingOrder(true);
    try {
      const result = await findCustomerOrderByReference(userId, orderId);
      if (!result.order) {
        const messages = {
          invalid_reference: "Identifiant invalide. Saisissez une référence AC-XXXXX ou l’UUID complet.",
          not_found: "Aucune commande ne correspond à cet identifiant dans votre compte.",
          ambiguous: "Plusieurs commandes correspondent à cet identifiant. Saisissez l’UUID complet.",
          unavailable: "La recherche est momentanément indisponible. Vérifiez votre connexion puis réessayez.",
        } as const;
        setSearchError(messages[result.error]);
        return;
      }
      await openOrder(result.order);
    } catch (error) {
      console.error("handleSearchOrder:", error);
      setSearchError("La recherche est momentanément indisponible. Vérifiez votre connexion puis réessayez.");
    } finally {
      setSearchingOrder(false);
    }
  }

  if (selectedRequest) {
    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => { setSelectedRequest(null); setDelivery(undefined); }}>← Retour</button>
        <h1 className="ac-page-title">{deliveryModeLabel(selectedRequest.delivery_mode)} #{selectedRequest.id.slice(0, 8).toUpperCase()}</h1>
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Service</span><span className="ac-badge ac-badge--brand">Course sans achat</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Statut</span><span className="ac-badge ac-badge--neutral">{serviceStatusLabel(selectedRequest.status, "delivery_request")}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Paiement</span><strong>{paymentStatusDisplay(selectedRequestPayment, selectedRequestPaymentReadError)}</strong></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Réseau de paiement</span><strong>{paymentNetworkDisplay(selectedRequestPayment, selectedRequestPaymentReadError)}</strong></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Départ</span><span>{selectedRequest.pickup_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Destination</span><span>{selectedRequest.delivery_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Montant course</span><strong>{formatFCFA(Number(selectedRequest.delivery_fee ?? 0))}</strong></div>
          <div className="ac-flex ac-justify-between"><span className="ac-text-sm">Demandée le</span><span>{formatDateShort(selectedRequest.created_at)}</span></div>
        </div>
        <section className="ac-card ac-card--pad ac-mb-8">
          <button type="button" className="ac-btn ac-btn--ghost" style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
            <span>Détails de la course et du paiement</span><span aria-hidden="true">{detailsOpen ? "⌃" : "⌄"}</span>
          </button>
          {detailsOpen && <div className="ac-mt-8" style={{ display: "grid", gap: 8 }}>
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Service</span><strong>{deliveryModeLabel(selectedRequest.delivery_mode)}</strong></div>
            {selectedRequest.pickup_contact_phone && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Contact collecte</span><strong>{selectedRequest.pickup_contact_phone}</strong></div>}
            {selectedRequest.recipient_phone && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Contact destinataire</span><strong>{selectedRequest.recipient_phone}</strong></div>}
            {selectedRequest.route_distance_km != null && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Distance estimée</span><strong>{Number(selectedRequest.route_distance_km).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} km</strong></div>}
            {selectedRequest.route_duration_seconds != null && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Durée estimée</span><strong>{Math.max(1, Math.round(Number(selectedRequest.route_duration_seconds) / 60))} min</strong></div>}
            {selectedRequest.instructions && <div><span className="ac-text-sm">Instructions</span><p className="ac-text-sm">{selectedRequest.instructions}</p></div>}
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Statut reçu du serveur</span><strong>{paymentStatusDisplay(selectedRequestPayment, selectedRequestPaymentReadError)}</strong></div>
            {providerResponseText(selectedRequestPayment, "status") && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Statut FeexPay</span><strong>{providerResponseText(selectedRequestPayment, "status")}</strong></div>}
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Opérateur utilisé</span><strong>{paymentNetworkDisplay(selectedRequestPayment, selectedRequestPaymentReadError)}</strong></div>
            {selectedRequestPayment && <>
              <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Montant payé</span><strong>{formatFCFA(selectedRequestPayment.amount)}</strong></div>
              {selectedRequestPayment.transaction_reference && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Référence</span><strong>{selectedRequestPayment.transaction_reference}</strong></div>}
              <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Date</span><span>{formatDateShort(selectedRequestPayment.paid_at ?? selectedRequestPayment.created_at)}</span></div>
            </>}
          </div>}
        </section>
        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && <div className="ac-card ac-card--pad ac-text-center"><p className="ac-text-sm">La course est enregistrée. La livraison sera créée après confirmation du paiement.</p></div>}
        {delivery && <><p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status] ?? "En cours"}</p><DeliveryConfirmation delivery={delivery} onConfirmed={refreshSelectedRequest} /><p className="ac-section-title">Suivi live de la course</p><Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la carte…</div>}><LiveTracking delivery={delivery} /></Suspense></>}
        <OrderShareManager
          deliveryRequestId={selectedRequest.id}
          serviceLabel="course"
          isDeliveryCompleted={delivery?.status === "delivered" || ["delivered", "cancelled", "failed"].includes(selectedRequest.status)}
        />
      </div>
    );
  }

  if (selected) {
    // Le module Suivi ne permet aucune action financière : seuls les services
    // déjà confirmés par le RPC et par le paiement `paid` peuvent y entrer.
    const canShowPayment = false;
    const canShowCancel = false;

    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => setSelected(null)} disabled={actionBusy}>← Retour</button>
        <h1 className="ac-page-title">Commande {formatOrderReference(selected)}</h1>
        {paymentSuccessVisible && selectedPayment && <PaymentStatusAnimation orderId={selected.id} amount={selected.total_amount} initialStatus={selectedPayment.status} initialReference={selectedPayment.transaction_reference} onContinue={() => setPaymentSuccessVisible(false)} onRetry={() => { setPaymentSuccessVisible(false); void resumePayment(); }} continueLabel="Continuer vers le suivi" />}
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Statut</span><span className="ac-badge ac-badge--brand">{ORDER_STATUS_LABELS[selected.status]}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Paiement</span><span className="ac-badge ac-badge--neutral">{paymentStatusDisplay(selectedPayment, selectedPaymentReadError)}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Réseau de paiement</span><strong>{paymentNetworkDisplay(selectedPayment, selectedPaymentReadError)}</strong></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Adresse</span><span>{selected.delivery_address}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Sous-total</span><span>{formatFCFA(selected.subtotal)}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Livraison</span><span>{formatFCFA(selected.delivery_fee)}</span></div>
          <div className="ac-flex ac-justify-between ac-mb-8"><span>Total</span><strong>{formatFCFA(selected.total_amount)}</strong></div>
          <div className="ac-flex ac-justify-between"><span className="ac-text-sm">Passée le</span><span>{formatDateShort(selected.created_at)}</span></div>
        </div>
        <section className="ac-card ac-card--pad ac-mb-8">
          <button type="button" className="ac-btn ac-btn--ghost" style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
            <span>Articles, prix et paiement</span><span aria-hidden="true">{detailsOpen ? "⌃" : "⌄"}</span>
          </button>
          {detailsOpen && <div className="ac-mt-8" style={{ display: "grid", gap: 8 }}>
            {selected.order_items?.length ? <div className="ac-list">{selected.order_items.map((item) => <div className="ac-row" key={item.id}>
              <div className="ac-row__main"><strong className="ac-row__title">{item.product_name}</strong><span className="ac-row__meta">{item.quantity} × {formatFCFA(item.unit_price)}</span></div><strong>{formatFCFA(item.subtotal)}</strong>
            </div>)}</div> : <p className="ac-text-sm">Les articles détaillés ne sont pas disponibles pour cette commande.</p>}
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Sous-total articles</span><strong>{formatFCFA(selected.subtotal)}</strong></div>
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Livraison</span><strong>{formatFCFA(selected.delivery_fee)}</strong></div>
            <div className="ac-flex ac-justify-between ac-gap-8"><span>Total</span><strong>{formatFCFA(selected.total_amount)}</strong></div>
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Statut reçu du serveur</span><strong>{paymentStatusDisplay(selectedPayment, selectedPaymentReadError)}</strong></div>
            {providerResponseText(selectedPayment, "status") && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Statut FeexPay</span><strong>{providerResponseText(selectedPayment, "status")}</strong></div>}
            <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Opérateur utilisé</span><strong>{paymentNetworkDisplay(selectedPayment, selectedPaymentReadError)}</strong></div>
            {selectedPayment && <>
              <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Montant payé</span><strong>{formatFCFA(selectedPayment.amount)}</strong></div>
              {selectedPayment.transaction_reference && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Référence</span><strong>{selectedPayment.transaction_reference}</strong></div>}
              <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Date</span><span>{formatDateShort(selectedPayment.paid_at ?? selectedPayment.created_at)}</span></div>
            </>}
            {selected.customer_phone && <div className="ac-flex ac-justify-between ac-gap-8"><span className="ac-text-sm">Téléphone de contact</span><strong>{selected.customer_phone}</strong></div>}
            {selected.notes && <div><span className="ac-text-sm">Instructions</span><p className="ac-text-sm">{selected.notes}</p></div>}
          </div>}
        </section>

        {actionError && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">{actionError}</div>}
        {actionNotice && <div className="ac-alert ac-alert--success ac-mb-8" role="status">{actionNotice}</div>}
        {(canShowPayment || canShowCancel) && (
          <div className="ac-card ac-card--pad ac-mb-8">
            <h3 className="ac-mb-8">Actions sur la commande</h3>
            <p className="ac-text-sm ac-mb-8">Votre commande est enregistrée. Les actions disponibles s’adaptent à son état.</p>
            {canShowPayment && (
              <>
                <div className="ac-field ac-mb-8"><PaymentMethodPicker id="tracking-payment-network" value={paymentNetwork} onChange={setPaymentNetwork} disabled={actionBusy} compact /></div>
                <PaymentProtectionNotice />
                <button className="ac-btn ac-btn--primary" disabled={actionBusy} onClick={() => void resumePayment()}>{actionBusy ? "Préparation du paiement…" : `Payer maintenant — ${formatFCFA(selected.total_amount)}`}</button>
              </>
            )}
            {canShowCancel && <button className="ac-btn ac-btn--danger ac-mt-8" disabled={actionBusy} onClick={() => void cancelSelectedOrder()}>Annuler ma commande</button>}
          </div>
        )}

        <OrderShareManager orderId={selected.id} isDeliveryCompleted={delivery?.status === "delivered"} />

        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && <div className="ac-card ac-card--pad ac-text-center"><p className="ac-text-sm">Aucune livraison n'est encore créée pour cette commande.</p></div>}
        {delivery && <><img className="ac-visual-kit ac-visual-kit--status" src={getDeliveryVisual(delivery.status)} alt={`Illustration du statut de livraison : ${DELIVERY_STATUS_LABELS[delivery.status] ?? "En cours"}`} loading="lazy" decoding="async" /><p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status] ?? "En cours"}</p><DeliveryConfirmation delivery={delivery} onConfirmed={refreshSelected} /><Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la carte…</div>}><LiveTracking delivery={delivery} /></Suspense></>}
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h1 className="ac-page-title">Suivi de vos services</h1>
        <button className="ac-btn ac-btn--ghost" style={{ width: "auto" }} type="button" onClick={() => void handleHistoryRefresh()} disabled={loading || historyRefreshing} aria-label="Actualiser l’historique">
          {historyRefreshing ? "Actualisation…" : "Actualiser"}
        </button>
      </div>
      <p className="ac-page-subtitle">Retrouvez vos commandes Marketplace et toutes vos courses externes, avec leur statut et leur suivi.</p>
      <div className="ac-card ac-card--pad ac-mb-8"><form className="ac-input-group" onSubmit={(event) => { event.preventDefault(); void handleSearchOrder(); }}><input className="ac-input" aria-label="Référence de la commande" placeholder="AC-7F2A1 ou UUID complet" value={orderId} onChange={(e) => setOrderId(e.target.value)} /><button className="ac-btn ac-btn--dark" style={{ width: "auto" }} type="submit" disabled={searchingOrder}>{searchingOrder ? "Recherche…" : "Rechercher"}</button></form>{searchError && <p className="ac-text-sm" style={{ color: "var(--danger)" }} role="alert">{searchError}</p>}</div>
      {historyError && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">{historyError} <button className="ac-btn ac-btn--ghost" style={{ width: "auto", marginLeft: 8 }} type="button" onClick={() => void handleHistoryRefresh()} disabled={historyRefreshing}>Réessayer</button></div>}
      {loading && <div className="ac-skeleton" style={{ height: 120 }} />}
      {!loading && !historyError && serviceHistory.length === 0 && digitalHistory.length === 0 && <div className="ac-empty"><img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noOrders} alt="Illustration d’absence de service" loading="lazy" decoding="async" /><div className="ac-empty__title">Aucun service pour le moment</div></div>}
      <div className="ac-list ac-tracking-accordion-list">
        {serviceHistory.map((item) => {
          const serviceKey = `${item.service_type}:${item.service_id}`;
          const detailsId = `tracking-details-${item.service_type}-${item.service_id}`;
          const expanded = expandedServiceId === serviceKey;
          const orderSummary = item.service_type === "order" ? orders.find((candidate) => candidate.id === item.service_id) : null;
          const title = item.service_type === "order"
            ? `Commande Marketplace ${formatOrderReference(orderSummary?.public_reference ? orderSummary : item.service_id)}`
            : `${deliveryModeLabel(item.delivery_mode)} #${item.service_id.slice(0, 8).toUpperCase()}`;

          return (
            <article key={serviceKey} className={`ac-card ac-tracking-accordion${expanded ? " is-open" : ""}`}>
              <button
                type="button"
                className="ac-tracking-accordion__trigger"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => { void toggleService(item); }}
              >
                <span className="ac-tracking-accordion__main">
                  <strong className="ac-tracking-accordion__title">{title}</strong>
                  <span className="ac-tracking-accordion__meta">
                    {formatDateShort(item.created_at)} · {item.service_type === "order" ? formatFCFA(item.amount) : `${item.pickup_address ?? "Départ"} → ${item.delivery_address} · ${formatFCFA(item.amount)}`}
                  </span>
                </span>
                <span className="ac-tracking-accordion__aside">
                  <span className={`ac-badge ${item.service_type === "order" ? "ac-badge--neutral" : "ac-badge--brand"}`}>
                    {serviceStatusLabel(item.status, item.service_type)}
                  </span>
                  <span className="ac-tracking-accordion__chevron" aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
                </span>
              </button>

              {expanded && (
                <div id={detailsId} className="ac-tracking-accordion__details" role="region" aria-label={`Détails : ${title}`}>
                  {expandedLoadingId === serviceKey && <p className="ac-tracking-accordion__status" role="status">Chargement des détails…</p>}
                  {expandedError && <p className="ac-alert ac-alert--danger" role="alert">{expandedError}</p>}

                  {item.service_type === "order" && expandedOrder && (
                    <>
                      <div className="ac-tracking-accordion__section-title">Articles achetés</div>
                      {expandedOrder.order_items?.length ? (
                        <div className="ac-tracking-accordion__items">
                          {expandedOrder.order_items.map((orderItem) => (
                            <div className="ac-tracking-accordion__item" key={orderItem.id}>
                              <span><strong>{orderItem.product_name}</strong><small>{orderItem.quantity} × {formatFCFA(orderItem.unit_price)}</small></span>
                              <strong>{formatFCFA(orderItem.subtotal)}</strong>
                            </div>
                          ))}
                        </div>
                      ) : <p className="ac-tracking-accordion__status">Les articles détaillés ne sont pas disponibles pour cette commande.</p>}
                      <div className="ac-tracking-accordion__rows">
                        <div><span>Sous-total articles</span><strong>{formatFCFA(expandedOrder.subtotal)}</strong></div>
                        <div><span>Livraison</span><strong>{formatFCFA(expandedOrder.delivery_fee)}</strong></div>
                        <div className="is-total"><span>Total</span><strong>{formatFCFA(expandedOrder.total_amount)}</strong></div>
                        <div><span>Adresse de livraison</span><strong>{expandedOrder.delivery_address}</strong></div>
                        {expandedOrder.customer_phone && <div><span>Contact</span><strong>{expandedOrder.customer_phone}</strong></div>}
                        {expandedOrder.notes && <div className="is-stacked"><span>Instructions</span><strong>{expandedOrder.notes}</strong></div>}
                      </div>
                    </>
                  )}

                  {item.service_type === "delivery_request" && (
                    <>
                      <div className="ac-tracking-accordion__section-title">Détails de la course</div>
                      <div className="ac-tracking-accordion__rows">
                        <div><span>Service</span><strong>{deliveryModeLabel(expandedRequest?.delivery_mode ?? item.delivery_mode)}</strong></div>
                        <div><span>Départ</span><strong>{expandedRequest?.pickup_address ?? item.pickup_address ?? "Non renseigné"}</strong></div>
                        <div><span>Destination</span><strong>{expandedRequest?.delivery_address ?? item.delivery_address}</strong></div>
                        <div><span>Montant de la course</span><strong>{formatFCFA(Number(expandedRequest?.delivery_fee ?? item.amount))}</strong></div>
                        {expandedRequest?.route_distance_km != null && <div><span>Distance estimée</span><strong>{Number(expandedRequest.route_distance_km).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} km</strong></div>}
                        {expandedRequest?.route_duration_seconds != null && <div><span>Durée estimée</span><strong>{Math.max(1, Math.round(Number(expandedRequest.route_duration_seconds) / 60))} min</strong></div>}
                        {expandedRequest?.pickup_contact_phone && <div><span>Contact collecte</span><strong>{expandedRequest.pickup_contact_phone}</strong></div>}
                        {expandedRequest?.recipient_phone && <div><span>Contact destinataire</span><strong>{expandedRequest.recipient_phone}</strong></div>}
                        {expandedRequest?.instructions && <div className="is-stacked"><span>Instructions</span><strong>{expandedRequest.instructions}</strong></div>}
                      </div>
                    </>
                  )}

                  <div className="ac-tracking-accordion__section-title">Paiement</div>
                  <div className="ac-tracking-accordion__rows">
                    <div><span>Statut reçu du serveur</span><strong>{expandedPaymentLoading ? "Vérification…" : paymentStatusLabel(expandedPayment?.status)}</strong></div>
                    {providerResponseText(expandedPayment, "status") && <div><span>Statut FeexPay</span><strong>{providerResponseText(expandedPayment, "status")}</strong></div>}
                    <div><span>Réseau utilisé</span><strong>{paymentNetworkLabel(paymentNetworkValue(expandedPayment))}</strong></div>
                    {expandedPayment && <div><span>Montant payé</span><strong>{formatFCFA(expandedPayment.amount)}</strong></div>}
                    {expandedPayment?.transaction_reference && <div><span>Référence</span><strong>{expandedPayment.transaction_reference}</strong></div>}
                    {expandedPayment && <div><span>Date</span><strong>{formatDateShort(expandedPayment.paid_at ?? expandedPayment.created_at)}</strong></div>}
                  </div>
                  {expandedPaymentError && <p className="ac-tracking-accordion__status" role="status">Les autres détails sont affichés, mais le paiement n’a pas pu être relu. Réessayez en repliant puis en rouvrant cette fiche.</p>}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {digitalHistory.length > 0 && <section className="ac-card ac-card--pad ac-mt-16" aria-labelledby="digital-history-tracking-title"><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12 }}><div><span className="ac-eyebrow">Parcours séparé</span><h2 id="digital-history-tracking-title" className="ac-section-title">Achats Digital</h2></div><button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => navigateWithParams({ workspace: "customer", tab: "digital_market", order_id: undefined })}>Ouvrir Digital</button></div><div className="ac-list ac-mt-8">{digitalHistory.map((item) => <div className="ac-row" key={`digital-${item.order_id}`}><div className="ac-row__main"><span className="ac-row__title">{item.product_name}</span><span className="ac-row__meta">Achat #{item.order_id.slice(0, 8).toUpperCase()} · {formatDateShort(item.order_created_at)} · {formatFCFA(item.order_amount)}</span></div><span className="ac-badge ac-badge--neutral">{item.purchase_status === "active" || item.order_status === "completed" ? "Disponible" : item.payment_status ?? item.order_status}</span></div>)}</div></section>}
    </div>
  );
}
