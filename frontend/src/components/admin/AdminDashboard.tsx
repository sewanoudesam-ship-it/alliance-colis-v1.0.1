import { lazy, Suspense, useEffect, useState } from "react";
import { getKycSignedUrl, listKycCases, reviewAdminKyc, reviewKycDocument, reviewKycEmergencyContact, type AdminKycItem } from "../../services/kycService";
import { listShops, setShopStatus } from "../../services/shopService";
import { listPendingProducts, approveProduct, rejectProduct } from "../../services/productService";
import { listAdminUsers, listProfiles } from "../../services/profileService";
import { getAdminOrderById, getAdminOrderPayments, listAllOrders, validateOrderForDelivery } from "../../services/orderService";
import { assignDeliveryCourier, autoDispatchDelivery, getAdminDispatchOfferSeconds, listAdminCourierAssignmentOptions, listAdminDispatchProposals, listAllActiveDeliveries, listLogisticsQueue, setAdminDispatchOfferSeconds, type AdminCourierAssignmentOption, type AdminDispatchProposal } from "../../services/deliveryService";
import { listDeliveryIncidents, resolveDeliveryIncident } from "../../services/incidentService";
import { formatFCFA, formatDateShort, formatOrderReference } from "../../utils/format";
import { ORDER_STATUS_LABELS, DELIVERY_STATUS_LABELS } from "../../lib/constants";
import Toast from "../shared/Toast";
import { navigateWithParams, subscribeToNavigation } from "../../lib/navigation";
import type { AdminUser, Shop, Product, Profile, Delivery, Order, Payment, LogisticsQueueItem, DeliveryIncident, KycCaseDocument } from "../../types";
import { supabase } from "../../lib/supabase";
import { listAdminDeliveryRequests } from "../../services/serviceHistoryService";
import type { AdminDeliveryRequest } from "../../types";
import { listAdminConfirmedOrderPayments, type AdminConfirmedOrderPayment } from "../../services/adminControlService";

const WarehouseSettings = lazy(() => import("./WarehouseSettings"));
const AdminAnalytics = lazy(() => import("./AdminAnalytics"));
const AdminWithdrawals = lazy(() => import("./AdminWithdrawals"));
const LiveTracking = lazy(() => import("../tracking/LiveTracking"));
const AdminControlCenter = lazy(() => import("./AdminControlCenter"));
const AdminSupport = lazy(() => import("./AdminSupport"));
const AdminReferrals = lazy(() => import("./AdminReferrals"));
const AdminDigitalProducts = lazy(() => import("./AdminDigitalProducts"));
const AdminDeliveryTransfers = lazy(() => import("./AdminDeliveryTransfers"));
const AdminOrderShares = lazy(() => import("./AdminOrderShares"));

export type AdminTab = "overview" | "finance" | "reconciliation" | "courier_presence" | "kyc" | "shops" | "products" | "digital_products" | "users" | "deliveries" | "external_deliveries" | "transfers" | "orders" | "warehouse" | "incidents" | "withdrawals" | "support" | "referrals" | "order_shares";
type ToastState = { type: "success" | "danger"; text: string } | null;
type DispatchFilter = "all" | "automatic" | "manual" | "pending" | "rejected" | "expired" | "accepted" | "no_courier";
function matchesDispatchFilter(row: AdminDispatchProposal, filter: DispatchFilter): boolean {
  if (filter === "all") return true;
  if (filter === "no_courier") return row.offer_id === null && row.delivery_status === "waiting";
  if (filter === "automatic" || filter === "manual") return row.offer_source === filter;
  return row.offer_status === filter;
}

type Props = { tab: AdminTab };

export default function AdminDashboard({ tab }: Props) {
  const [kyc, setKyc] = useState<AdminKycItem[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderPayments, setSelectedOrderPayments] = useState<{ orderId: string; payments: Payment[] } | null>(null);
  const [confirmedOrderPayments, setConfirmedOrderPayments] = useState<AdminConfirmedOrderPayment[] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [couriers, setCouriers] = useState<AdminCourierAssignmentOption[]>([]);
  const [dispatchProposals, setDispatchProposals] = useState<AdminDispatchProposal[]>([]);
  const [dispatchOffset, setDispatchOffset] = useState(0);
  const [dispatchHasMore, setDispatchHasMore] = useState(false);
  const [dispatchNow, setDispatchNow] = useState(() => Date.now());
  const [dispatchServerOffset, setDispatchServerOffset] = useState(0);
  const [dispatchOfferSeconds, setDispatchOfferSeconds] = useState(180);
  const [dispatchSecondsInput, setDispatchSecondsInput] = useState("180");
  const [dispatchFilter, setDispatchFilter] = useState<DispatchFilter>("all");
  const [logisticsQueue, setLogisticsQueue] = useState<LogisticsQueueItem[]>([]);
  const [incidents, setIncidents] = useState<DeliveryIncident[]>([]);
  const [externalDeliveries, setExternalDeliveries] = useState<AdminDeliveryRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectComment, setRejectComment] = useState("");
  const [rejectingProductId, setRejectingProductId] = useState<string | null>(null);
  const [rejectProductComment, setRejectProductComment] = useState("");
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("order_id"));
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [incidentNoteId, setIncidentNoteId] = useState<string | null>(null);
  const [incidentNote, setIncidentNote] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [expandedKycId, setExpandedKycId] = useState<string | null>(null);

  useEffect(() => subscribeToNavigation(() => {
    setSelectedOrderId(new URLSearchParams(window.location.search).get("order_id"));
  }), []);

  useEffect(() => {
    if (tab !== "orders" || !selectedOrderId) return undefined;
    let active = true;
    void getAdminOrderPayments(selectedOrderId).then((payments) => {
      if (active) setSelectedOrderPayments({ orderId: selectedOrderId, payments });
    });
    return () => { active = false; };
  }, [tab, selectedOrderId]);

  function flashSuccess(text: string) {
    setToast({ type: "success", text });
    setTimeout(() => setToast(null), 4000);
  }
  function flashError(text: string) {
    setToast({ type: "danger", text });
  }

  async function refresh() {
    setLoading(true);
    setError(null);
    if (tab === "overview") setConfirmedOrderPayments(null);
    try {
      const request = (async () => {
        if (tab === "overview") {
          const [o, s, p, users, queue] = await Promise.all([listAllOrders(), listShops(), listPendingProducts(), listProfiles(), listLogisticsQueue()]);
          const confirmedPayments = await listAdminConfirmedOrderPayments(o.map((order) => order.id));
          setOrders(o); setShops(s); setProducts(p); setProfiles(users);
          setConfirmedOrderPayments(confirmedPayments);
          setLogisticsQueue(queue);
        }
        if (tab === "kyc") setKyc(await listKycCases("under_review"));
        if (tab === "shops") setShops(await listShops());
        if (tab === "products") setProducts(await listPendingProducts());
        if (tab === "users") setAdminUsers(await listAdminUsers());
        if (tab === "deliveries") {
          const [activeDeliveries, eligibleCouriers, proposals, offerSeconds] = await Promise.all([
            listAllActiveDeliveries(), listAdminCourierAssignmentOptions(), listAdminDispatchProposals(200, 0), getAdminDispatchOfferSeconds(),
          ]);
          setDeliveries(activeDeliveries);
          setCouriers(eligibleCouriers);
          setDispatchProposals(proposals);
          const serverNow = Date.parse(proposals[0]?.server_now ?? "");
          setDispatchServerOffset(Number.isFinite(serverNow) ? serverNow - Date.now() : 0);
          setDispatchOffset(0);
          setDispatchHasMore(proposals.length === 200);
          setDispatchOfferSeconds(offerSeconds);
          setDispatchSecondsInput(String(offerSeconds));
        }
        if (tab === "external_deliveries") setExternalDeliveries(await listAdminDeliveryRequests());
        if (tab === "orders") {
          const [adminOrders, adminShops, adminProfiles] = await Promise.all([listAllOrders(), listShops(), listProfiles()]);
          const requestedOrder = selectedOrderId && !adminOrders.some((order) => order.id === selectedOrderId)
            ? await getAdminOrderById(selectedOrderId)
            : null;
          setOrders(requestedOrder ? [requestedOrder, ...adminOrders] : adminOrders);
          setShops(adminShops);
          setProfiles(adminProfiles);
        }
        if (tab === "incidents") setIncidents(await listDeliveryIncidents("open"));
        if (tab === "referrals") return;
          })();
          await Promise.race([
        request,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("La requête Admin a dépassé le délai de 15 secondes.")), 15000)),
          ]);
          setUpdatedAt(new Date());
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Impossible de charger les données administratives.";
      console.error("AdminDashboard.refresh:", message);
      if (tab === "overview") setConfirmedOrderPayments(null);
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedOrderId]);

  useEffect(() => {
    if (tab !== "deliveries") return undefined;
    const timer = window.setInterval(() => setDispatchNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    if (tab !== "deliveries") return undefined;
    let disposed = false;
    async function syncDispatchBoard() {
      try {
        const [proposals, activeDeliveries] = await Promise.all([listAdminDispatchProposals(200, 0), listAllActiveDeliveries()]);
        if (disposed) return;
        const serverNow = Date.parse(proposals[0]?.server_now ?? "");
        setDispatchServerOffset(Number.isFinite(serverNow) ? serverNow - Date.now() : 0);
        setDispatchProposals(proposals);
        setDispatchOffset(0);
        setDispatchHasMore(proposals.length === 200);
        setDeliveries(activeDeliveries);
      } catch (cause) {
        if (!disposed) console.warn("Admin dispatch board refresh failed", cause);
      }
    }
    const channel = supabase.channel("admin-dispatch-proposals")
      .on("postgres_changes", { event: "*", schema: "public", table: "delivery_dispatch_offers" }, () => { void syncDispatchBoard(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "deliveries" }, () => { void syncDispatchBoard(); })
      .subscribe();
    const timer = window.setInterval(() => { void syncDispatchBoard(); }, 15000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== "overview") return undefined;
    const interval = window.setInterval(() => { void refresh(); }, 30000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== "deliveries") return undefined;
    const interval = window.setInterval(() => { void refresh(); }, 30000);
    const channel = supabase
      .channel("admin-deliveries-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "deliveries" }, () => { void refresh(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "deliveries" }, () => { void refresh(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "courier_presence" }, () => { void refresh(); })
      .subscribe();
    return () => { window.clearInterval(interval); void supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function handleApproveKyc(doc: AdminKycItem) {
    const documents = doc.documents ?? [];
    if (documents.length === 0 || !documents.every((item) => item.status === "approved")) {
      flashError("Validez chaque pièce individuellement avant de valider le dossier.");
      setExpandedKycId(doc.id);
      return;
    }
    if (doc.requested_role === "courier" && doc.emergency_contact_review_status !== "approved") {
      flashError("Validez le contact d’urgence avant de valider le dossier.");
      setExpandedKycId(doc.id);
      return;
    }
    setBusyId(doc.id);
    const result = await reviewAdminKyc(doc, "approved");
    setBusyId(null);
    if (!result.success) { flashError(result.error ?? "Échec de la validation KYC."); return; }
    flashSuccess(`Dossier ${doc.requested_role === "seller" ? "vendeur" : "coursier"} validé avec succès.`);
    refresh();
  }

  async function handleRejectKyc(doc: AdminKycItem) {
    if (!rejectComment.trim()) {
      flashError("Le motif du refus est obligatoire : la notification email sera mise en file après l’enregistrement.");
      return;
    }
    setBusyId(doc.id);
    const result = await reviewAdminKyc(doc, "needs_correction", rejectComment);
    setBusyId(null);
    setRejectingId(null);
    setRejectComment("");
    if (!result.success) { flashError(result.error ?? "Échec du refus."); return; }
    flashSuccess(`Correction demandée pour le dossier ${doc.requested_role === "seller" ? "vendeur" : "coursier"}. La notification email est mise en file.`);
    refresh();
  }

  async function handleShopStatus(shop: Shop, status: Shop["status"]) {
    const reason = status === "rejected" || status === "suspended"
      ? window.prompt(status === "rejected" ? "Motif obligatoire du rejet de la boutique :" : "Motif obligatoire de la suspension de la boutique :")?.trim()
      : undefined;
    if ((status === "rejected" || status === "suspended") && !reason) return;
    setBusyId(shop.id);
    const result = await setShopStatus(shop.id, shop.status, status, reason);
    setBusyId(null);
    if (!result.success) { flashError(result.error ?? `Échec de la mise à jour du statut de "${shop.name}".`); refresh(); return; }
    flashSuccess(`Statut de "${shop.name}" mis à jour.`);
    refresh();
  }

  async function handleApproveProduct(product: Product) {
    setBusyId(product.id);
    const ok = await approveProduct(product.id);
    setBusyId(null);
    if (!ok) { flashError(`Échec de la validation de "${product.name}".`); return; }
    flashSuccess(`"${product.name}" validé et visible sur la marketplace.`);
    refresh();
  }

  async function handleRejectProduct(product: Product) {
    if (!rejectProductComment.trim()) {
      flashError("La note du rejet produit est obligatoire : elle sera envoyée au propriétaire par email.");
      return;
    }
    setBusyId(product.id);
    const result = await rejectProduct(product.id, rejectProductComment);
    setBusyId(null);
    setRejectingProductId(null);
    setRejectProductComment("");
    if (!result.success) { flashError(result.error ?? "Échec du rejet produit."); return; }
    if (result.emailSent) flashSuccess("Produit refusé et email transmis au propriétaire.");
    else flashError("Produit refusé, mais l’email n’est pas confirmé. Contactez le propriétaire par la procédure manuelle.");
    refresh();
  }

  async function handleAssignCourier(delivery: Delivery, courierId: string) {
    if (!courierId) return;
    setBusyId(delivery.id);
    const ok = await assignDeliveryCourier(delivery.id, courierId);
    setBusyId(null);
    if (!ok) {
      flashError("La proposition n’a pas pu être envoyée. Vérifiez la disponibilité du coursier et l’état de la course.");
      return;
    }
    flashSuccess("Proposition manuelle envoyée. Le coursier doit l’accepter avant toute affectation.");
    refresh();
  }

  async function handleNearestAssignment(delivery: Delivery) {
    setBusyId(delivery.id);
    const result = await autoDispatchDelivery(delivery.id);
    setBusyId(null);
    if (!result.success) {
      flashError(result.error === "pickup_coordinates_missing" ? "Auto-dispatch impossible : coordonnées du point de collecte manquantes." : "Aucun coursier disponible pour le moment. Le système réessaiera automatiquement.");
      return;
    }
    flashSuccess(`Proposition envoyée au coursier disponible le plus proche. Délai configuré : ${dispatchOfferSeconds} s.`);
    refresh();
  }

  async function handleValidateOrderForDelivery(order: Order) {
    const fulfillments = order.order_item_fulfillment ?? [];
    const orderItems = order.order_items ?? [];
    const allItemsServed = orderItems.length > 0 && orderItems.every((item) => {
      const fulfillment = fulfillments.find((candidate) => candidate.order_item_id === item.id);
      return fulfillment?.status === "served" && fulfillment.quantity_served === item.quantity;
    });
    const delivery = order.deliveries?.[0];
    if (delivery || !allItemsServed || ["delivered", "completed", "cancelled", "refunded"].includes(order.status)) {
      flashError("Cette commande n’est pas éligible à une validation de regroupement.");
      return;
    }
    setBusyId(`order-group:${order.id}`);
    const result = await validateOrderForDelivery(order.id);
    setBusyId(null);
    if (!result.success) {
      const errorMessages: Record<string, string> = {
        admin_required: "Votre session administrative n’est plus valide.",
        all_order_items_must_be_served: "Le regroupement reste bloqué : tous les articles doivent être servis.",
        no_active_warehouse: "Aucun entrepôt actif n’est configuré pour créer la livraison.",
      };
      const code = Object.keys(errorMessages).find((key) => result.error?.includes(key));
      flashError(code ? errorMessages[code] : "Le regroupement n’a pas pu être validé. Vérifiez la file opérationnelle.");
      return;
    }
    flashSuccess(`Commande regroupée. Livraison créée${result.deliveryId ? ` #${result.deliveryId.slice(0, 8).toUpperCase()}` : ""} et transmise au workflow de dispatch.`);
    await refresh();
  }

  async function handleSaveDispatchSeconds() {
    const seconds = Number(dispatchSecondsInput);
    if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600) {
      flashError("La durée doit être un nombre entier de 30 à 600 secondes.");
      return;
    }
    setBusyId("dispatch-duration");
    const result = await setAdminDispatchOfferSeconds(seconds);
    setBusyId(null);
    if (!result.success) { flashError("La durée n’a pas été enregistrée côté serveur."); return; }
    setDispatchOfferSeconds(seconds);
    flashSuccess("Durée serveur enregistrée. Les nouvelles propositions utiliseront ce délai.");
  }

  async function handleLoadMoreDispatchProposals() {
    if (!dispatchHasMore || busyId === "dispatch-history") return;
    setBusyId("dispatch-history");
    const nextOffset = dispatchOffset + 200;
    try {
      const page = await listAdminDispatchProposals(200, nextOffset);
      setDispatchProposals((current) => [...current, ...page]);
      setDispatchOffset(nextOffset);
      setDispatchHasMore(page.length === 200);
    } catch {
      flashError("L’historique complémentaire n’a pas pu être chargé.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolveIncident(incident: DeliveryIncident, status: "resolved" | "ignored_with_reason") {
    if (status === "ignored_with_reason" && !incidentNote.trim()) {
      flashError("Une justification est obligatoire pour ignorer un incident.");
      return;
    }
    setBusyId(incident.id);
    const result = await resolveDeliveryIncident(incident.id, status, incidentNote);
    setBusyId(null);
    if (!result.success) {
      flashError(result.error ?? "Impossible de mettre à jour l’incident.");
      return;
    }
    setIncidentNoteId(null);
    setIncidentNote("");
    flashSuccess(status === "resolved" ? "Incident marqué comme résolu." : "Incident ignoré avec justification.");
    refresh();
  }

  return (
    <Suspense fallback={<div className="ac-skeleton" style={{ height: 200 }} role="status" aria-label="Chargement de la section administrateur" />}>
    <div className="ac-admin-dashboard">
      <h1 className="ac-page-title">Administration</h1>
      <p className="ac-page-subtitle">Gestion V1 des utilisateurs, boutiques, produits, commandes, livraisons et KYC.</p>
      <Toast toast={toast} />

      {error && <div className="ac-alert ac-alert--danger"><strong>Erreur de chargement :</strong> {error}<button className="ac-btn ac-btn--outline ac-btn--sm" style={{ marginLeft: 12 }} onClick={() => void refresh()}>Réessayer</button></div>}

      {loading && <div className="ac-skeleton" style={{ height: 160 }} />}

      {!loading && tab === "overview" && (
        <>
        <AdminAnalytics orders={orders} logisticsQueue={logisticsQueue} confirmedPayments={confirmedOrderPayments} updatedAt={updatedAt} />
        <div className="ac-stat-grid ac-mb-8">
          <div className="ac-stat-card"><div className="ac-stat-card__value">{profiles.length}</div><div className="ac-stat-card__label">Utilisateurs</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{shops.filter((s) => s.status === "approved").length}</div><div className="ac-stat-card__label">Boutiques approuvées</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{orders.length}</div><div className="ac-stat-card__label">Commandes</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{confirmedOrderPayments === null ? "—" : formatFCFA(confirmedOrderPayments.reduce((sum, payment) => sum + payment.paid_amount, 0))}</div><div className="ac-stat-card__label">Ventes encaissées · commandes affichées</div></div>
        </div>
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h2 className="ac-section-title">File opérationnelle</h2><p className="ac-text-sm">Étape réelle de chaque commande active.</p></div><span className="ac-badge ac-badge--warning">{logisticsQueue.filter((item) => item.blocker_code).length} blocage(s)</span></div>
          <div className="ac-list">{logisticsQueue.slice(0, 8).map((item) => <div key={item.order_id} className="ac-row"><div className="ac-row__main"><span className="ac-row__title">Commande #{item.order_id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta">{item.stage} · préparations {item.ready_preparation_count}/{item.preparation_count}</span></div><span className={`ac-badge ${item.blocker_code ? "ac-badge--warning" : "ac-badge--success"}`}>{item.blocker_code ?? "Aucune anomalie"}</span></div>)}</div>
        </div>
        </>
      )}

      {!loading && tab === "finance" && <AdminControlCenter mode="finance" />}
      {!loading && tab === "reconciliation" && <AdminControlCenter mode="reconciliation" />}
      {!loading && tab === "courier_presence" && <AdminControlCenter mode="courier_presence" />}
      {!loading && tab === "transfers" && <AdminDeliveryTransfers />}
      {!loading && tab === "order_shares" && <AdminOrderShares />}

      {!loading && tab === "kyc" && (
        <div className="ac-list">
          {kyc.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">🪪</div><div className="ac-empty__title">Aucune demande en attente</div></div>}
          {kyc.map((doc) => (
              <div key={`case-${doc.id}`} className={`ac-card ac-card--pad ac-kyc-case ${expandedKycId === doc.id ? "is-expanded" : ""}`}>
              <div className="ac-flex ac-justify-between ac-items-center ac-mb-8" style={{ gap: 12, flexWrap: "wrap" }}><div><span className="ac-row__title">Dossier #{doc.id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta ac-block">{doc.requested_role === "seller" ? "Validation vendeur" : "Validation coursier"} · {formatDateShort(doc.submitted_at ?? doc.created_at)}</span></div><div className="ac-flex ac-gap-8"><span className="ac-badge ac-badge--brand">{doc.requested_role === "seller" ? "Vendeur" : "Coursier"}</span><span className="ac-badge ac-badge--warning">{(doc.documents ?? []).filter((item) => item.status === "approved").length}/{doc.documents?.length ?? 0} pièce(s) validée(s)</span></div></div>
              <p className="ac-text-sm ac-mb-8"><strong>{doc.applicant?.full_name ?? "Demandeur non identifié"}</strong> · {doc.signup_phone ?? doc.applicant?.phone ?? "Téléphone non renseigné"} · {doc.applicant?.email ?? "Email non renseigné"}</p>
              <div className="ac-detail-grid ac-mb-8">
                <div><span className="ac-detail-label">Nom complet</span><strong>{doc.applicant?.full_name ?? "Non renseigné"}</strong></div>
                <div><span className="ac-detail-label">Téléphone utilisé à l’inscription</span><strong>{doc.signup_phone ?? doc.applicant?.phone ?? "Non renseigné"}</strong></div>
                <div><span className="ac-detail-label">Email d’inscription</span><strong>{doc.applicant?.email ?? "Non renseigné"}</strong></div>
                <div><span className="ac-detail-label">Zone de résidence</span><strong>{doc.residence_area ?? "Non renseignée"}</strong></div>
                <div><span className="ac-detail-label">Type de véhicule</span><strong>{doc.vehicle_type ?? "Non renseigné"}</strong></div>
                <div><span className="ac-detail-label">Commune boutique</span><strong>{doc.shop_commune ?? "Non renseignée"}</strong></div>
                <div><span className="ac-detail-label">Quartier boutique</span><strong>{doc.shop_neighborhood ?? "Non renseigné"}</strong></div>
                <div><span className="ac-detail-label">Adresse boutique</span><strong>{doc.shop_address ?? "Non renseignée"}</strong></div>
                <div><span className="ac-detail-label">Nombre d’employés</span><strong>{doc.shop_employee_count ?? "Non renseigné"}</strong></div>
                {doc.requested_role === "courier" && <>
                  <div><span className="ac-detail-label">Contact d’urgence</span><strong>{doc.emergency_contact_name ?? "Non renseigné"}</strong></div>
                  <div><span className="ac-detail-label">Lien du contact</span><strong>{doc.emergency_contact_relation ?? "Non renseigné"}</strong></div>
                  <div><span className="ac-detail-label">Téléphone d’urgence</span><strong>{doc.emergency_contact_phone ?? "Non renseigné"}</strong></div>
                  <div><span className="ac-detail-label">Validation du contact</span><strong>{doc.emergency_contact_review_status === "approved" ? "Validé" : doc.emergency_contact_review_status === "needs_correction" ? "Correction demandée" : doc.emergency_contact_review_status === "rejected" ? "Refusé" : "À examiner"}</strong></div>
                  {doc.emergency_contact_review_reason && <div><span className="ac-detail-label">Motif contact</span><strong>{doc.emergency_contact_review_reason}</strong></div>}
                </>}
                <div><span className="ac-detail-label">Soumis le</span><strong>{formatDateShort(doc.submitted_at ?? doc.created_at)}</strong></div>
              </div>
              <button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mb-8" onClick={() => setExpandedKycId(expandedKycId === doc.id ? null : doc.id)} aria-expanded={expandedKycId === doc.id}>{expandedKycId === doc.id ? "Réduire la revue" : "Ouvrir la revue documentaire"}</button>
              {expandedKycId === doc.id && <><KycContactReviewPanel caseData={doc} onChanged={() => void refresh()} /><KycDocumentReviewPanel documents={doc.documents ?? []} onChanged={() => void refresh()} /></>}
              {rejectingId === doc.id ? (
                <div className="ac-mt-16"><textarea className="ac-input ac-mb-8" rows={3} required placeholder="Motif obligatoire : la notification email sera mise en file" value={rejectComment} onChange={(e) => setRejectComment(e.target.value)} /><div className="ac-flex ac-gap-8"><button className="ac-btn ac-btn--outline" onClick={() => setRejectingId(null)}>Annuler</button><button className="ac-btn ac-btn--danger" disabled={busyId === doc.id || !rejectComment.trim()} onClick={() => handleRejectKyc(doc)}>Enregistrer le refus</button></div></div>
              ) : (
                <div className="ac-flex ac-gap-8 ac-mt-16"><button className="ac-btn ac-btn--outline" disabled={busyId === doc.id} onClick={() => setRejectingId(doc.id)}>Décision globale / correction</button><button className="ac-btn ac-btn--primary" disabled={busyId === doc.id || !(doc.documents ?? []).length || !(doc.documents ?? []).every((item) => item.status === "approved") || (doc.requested_role === "courier" && doc.emergency_contact_review_status !== "approved")} onClick={() => handleApproveKyc(doc)}>Valider le dossier</button></div>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && tab === "shops" && <div className="ac-list">{shops.map((shop) => <div key={shop.id} className="ac-row"><div className="ac-row__main"><span className="ac-row__title">{shop.name}</span><span className="ac-row__meta">{formatDateShort(shop.created_at)}</span></div><select className="ac-select" value={shop.status} disabled={busyId === shop.id} onChange={(e) => handleShopStatus(shop, e.target.value as Shop["status"])}><option value="pending">En attente</option><option value="approved">Approuvée</option><option value="rejected">Rejetée</option><option value="suspended">Suspendue</option></select></div>)}</div>}

      {!loading && tab === "products" && <div className="ac-list">
        {products.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">📦</div><div className="ac-empty__title">Aucun produit en attente</div></div>}
        {products.map((product) => {
          const expanded = expandedProductId === product.id;
          const available = Math.max(0, Number(product.stock_quantity ?? 0) - Number(product.reserved_quantity ?? 0));
          const attributes = product.attributes && Object.entries(product.attributes).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "");
          return <article key={product.id} className="ac-card ac-card--pad">
            <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
              <div className="ac-row__main"><span className="ac-row__title">{product.name}</span><span className="ac-row__meta">{formatFCFA(product.price)} · {product.shops?.name ?? "Boutique non renseignée"}</span></div>
              <div className="ac-flex ac-gap-8 ac-items-center">
                <span className="ac-badge ac-badge--warning">À contrôler</span>
                <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" aria-expanded={expanded} onClick={() => setExpandedProductId(expanded ? null : product.id)}>{expanded ? "Masquer la fiche" : "Vérifier le produit"}</button>
              </div>
            </div>
            {expanded && <div className="ac-product-detail ac-mt-16">
              <div className="ac-product-detail__photo">{product.image_url ? <img src={product.image_url} alt={`Aperçu de ${product.name}`} loading="lazy" decoding="async" /> : "📦"}</div>
              <div>
                <span className="ac-product-card__shop">{product.shops?.name ?? "Boutique non renseignée"}</span>
                <h2 className="ac-mt-8">{product.name}</h2>
                <p className="ac-product-card__price ac-mt-8">{formatFCFA(product.price)}</p>
                <p className="ac-text-sm ac-mt-8">{product.description?.trim() || "Aucune description fournie par la boutique."}</p>
                <div className="ac-detail-grid">
                  <div><span className="ac-detail-label">Catégorie</span><strong>{product.categories?.name ?? product.category ?? "Non renseignée"}</strong></div>
                  <div><span className="ac-detail-label">Stock disponible</span><strong>{available} · {product.reserved_quantity ?? 0} réservé(s)</strong></div>
                  <div><span className="ac-detail-label">Soumis le</span><strong>{formatDateShort(product.created_at)}</strong></div>
                </div>
                {attributes && attributes.length > 0 && <div className="ac-mt-16"><span className="ac-detail-label">Attributs déclarés</span><div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">{attributes.map(([key, value]) => <span className="ac-badge ac-badge--neutral" key={key}>{key} : {typeof value === "object" ? JSON.stringify(value) : String(value)}</span>)}</div></div>}
              </div>
            </div>}
            {expanded && rejectingProductId !== product.id && <div className="ac-flex ac-gap-8 ac-mt-16"><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === product.id} onClick={() => setRejectingProductId(product.id)}>Refuser</button><button className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === product.id} onClick={() => handleApproveProduct(product)}>Valider ce produit</button></div>}
            {rejectingProductId === product.id && <div className="ac-mt-16"><textarea className="ac-input ac-mb-8" rows={3} required placeholder="Motif obligatoire et précis : il sera envoyé au propriétaire par email" value={rejectProductComment} onChange={(e) => setRejectProductComment(e.target.value)} /><div className="ac-flex ac-gap-8"><button className="ac-btn ac-btn--outline" onClick={() => { setRejectingProductId(null); setRejectProductComment(""); }}>Annuler</button><button className="ac-btn ac-btn--danger" disabled={busyId === product.id || !rejectProductComment.trim()} onClick={() => handleRejectProduct(product)}>Refuser et envoyer l’email</button></div></div>}
          </article>;
        })}
      </div>}

      {!loading && tab === "digital_products" && <AdminDigitalProducts />}

      {!loading && tab === "users" && <div className="ac-list">
        <div className="ac-alert ac-alert--info">Les rôles vendeur et coursier sont attribués exclusivement par la décision KYC enregistrée.</div>
        {adminUsers.map((user) => <article key={user.id} className="ac-card ac-card--pad">
          <button type="button" className="ac-flex ac-justify-between ac-items-center" style={{ width: "100%", border: 0, background: "transparent", padding: 0, textAlign: "left", cursor: "pointer" }} onClick={() => setSelectedUserId(selectedUserId === user.id ? null : user.id)} aria-expanded={selectedUserId === user.id}>
            <span className="ac-row__main"><span className="ac-row__title">{user.full_name || "Utilisateur sans nom"}</span><span className="ac-row__meta">{user.email || "Email non renseigné"} · {user.phone || "Téléphone non renseigné"}</span></span>
            <span className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${user.email_confirmed ? "ac-badge--success" : "ac-badge--warning"}`}>{user.email_confirmed ? "Email confirmé" : "Email non confirmé"}</span><span className={`ac-badge ${user.is_active && user.email_confirmed ? "ac-badge--success" : "ac-badge--neutral"}`}>{user.is_active && user.email_confirmed ? "Actif et confirmé" : user.is_active ? "Créé · confirmation requise" : "Désactivé"}</span></span>
          </button>
          {selectedUserId === user.id && <div className="ac-detail-grid ac-mt-16"><div><span className="ac-detail-label">Nom et prénom</span><strong>{user.full_name || "Non renseigné"}</strong></div><div><span className="ac-detail-label">Téléphone</span><strong>{user.phone || "Non renseigné"}</strong></div><div><span className="ac-detail-label">Adresse email</span><strong>{user.email || "Non renseignée"}</strong></div><div><span className="ac-detail-label">Rôle(s)</span><strong>{user.roles.join(", ") || "Aucun rôle"}</strong></div><div><span className="ac-detail-label">Adresse</span><strong>{user.address || "Non renseignée"}</strong></div><div><span className="ac-detail-label">Créé le</span><strong>{formatDateShort(user.created_at)}</strong></div></div>}
        </article>)}
      </div>}

      {!loading && tab === "deliveries" && <div className="ac-list">
        <section className="ac-card ac-card--pad">
          <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
            <div><h2 className="ac-section-title">Dispatch et historique des propositions</h2><p className="ac-text-sm">Le dispatch automatique et l’envoi manuel créent une offre identique. Une course n’est affectée qu’après acceptation du coursier.</p></div>
            <div className="ac-flex ac-gap-8 ac-items-center">
              <label className="ac-text-sm" htmlFor="dispatch-offer-seconds">Délai de réponse (secondes)</label>
              <input id="dispatch-offer-seconds" className="ac-input" type="number" min={30} max={600} step={1} value={dispatchSecondsInput} onChange={(event) => setDispatchSecondsInput(event.target.value)} style={{ width: 110 }} />
              <button className="ac-btn ac-btn--primary ac-btn--sm" type="button" disabled={busyId === "dispatch-duration"} onClick={() => void handleSaveDispatchSeconds()}>{busyId === "dispatch-duration" ? "Enregistrement…" : "Enregistrer"}</button>
            </div>
          </div>
          <p className="ac-help-text">Valeur serveur actuelle : {dispatchOfferSeconds} secondes. Les offres déjà émises gardent leur échéance; le réglage ne concerne que les nouvelles offres.</p>
          <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8" role="group" aria-label="Filtrer l’historique du dispatch">
            {(["all", "automatic", "manual", "pending", "rejected", "expired", "accepted", "no_courier"] as DispatchFilter[]).map((filter) => {
              const label: Record<DispatchFilter, string> = { all: "Tout", automatic: "Automatique", manual: "Manuel", pending: "En attente", rejected: "Refusées", expired: "Expirées", accepted: "Acceptées", no_courier: "Sans coursier" };
              const count = dispatchProposals.filter((proposal) => matchesDispatchFilter(proposal, filter)).length;
              return <button key={filter} type="button" className={`ac-btn ac-btn--sm ${dispatchFilter === filter ? "ac-btn--primary" : "ac-btn--outline"}`} aria-pressed={dispatchFilter === filter} onClick={() => setDispatchFilter(filter)}>{label[filter]} ({count})</button>;
            })}
          </div>
          <div className="ac-list ac-mt-8">
            {dispatchProposals.filter((proposal) => matchesDispatchFilter(proposal, dispatchFilter)).map((proposal) => {
              const remaining = proposal.expires_at && proposal.offer_status === "pending"
                ? Math.max(0, Math.ceil((Date.parse(proposal.expires_at) - (dispatchNow + dispatchServerOffset)) / 1000))
                : null;
              const liveDelivery = deliveries.find((delivery) => delivery.id === proposal.delivery_id);
              return <article key={`${proposal.delivery_id}:${proposal.offer_id ?? "none"}`} className="ac-card ac-card--pad">
                <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
                  <div className="ac-row__main"><span className="ac-row__title">Course #{proposal.delivery_id.slice(0, 8).toUpperCase()} · {proposal.delivery_mode ?? "mode non précisé"}</span><span className="ac-row__meta">{proposal.pickup_address} → {proposal.delivery_address}</span></div>
                  <div className="ac-flex ac-gap-8 ac-items-center ac-flex-wrap">
                    <span className="ac-badge ac-badge--neutral">{proposal.offer_source === "manual" ? "Proposition manuelle" : proposal.offer_source === "automatic" ? "Dispatch automatique" : "Sans proposition"}</span>
                    <span className={`ac-badge ${proposal.offer_status === "accepted" ? "ac-badge--success" : proposal.offer_status === "rejected" || proposal.offer_status === "expired" ? "ac-badge--warning" : "ac-badge--brand"}`}>{proposal.offer_status ?? (proposal.delivery_status === "waiting" ? "Sans coursier" : proposal.delivery_status)}</span>
                    {remaining !== null && <span className="ac-badge ac-badge--warning">{remaining > 0 ? `Échéance dans ${remaining} s` : "Échéance atteinte · resynchronisation"}</span>}
                    {liveDelivery && proposal.delivery_status === "waiting" && proposal.offer_status !== "pending" && <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === liveDelivery.id} onClick={() => void handleNearestAssignment(liveDelivery)}>Reproposer au plus proche</button>}
                  </div>
                </div>
                <div className="ac-detail-grid ac-mt-8">
                  <div><span className="ac-detail-label">Coursier sollicité</span><strong>{proposal.courier_name ?? "Aucun"}</strong></div>
                  <div><span className="ac-detail-label">Gain coursier</span><strong>{proposal.courier_amount == null ? "Non communiqué" : formatFCFA(proposal.courier_amount)}</strong></div>
                  <div><span className="ac-detail-label">Distance / durée</span><strong>{proposal.route_distance_km == null ? "Distance non disponible" : `${proposal.route_distance_km.toFixed(1)} km`} · {proposal.route_duration_seconds == null ? "durée non disponible" : `${Math.round(proposal.route_duration_seconds / 60)} min`}</strong></div>
                  <div><span className="ac-detail-label">Proposé / échéance</span><strong>{proposal.offered_at ? formatDateShort(proposal.offered_at) : "Pas encore proposé"}{proposal.expires_at ? ` · ${new Date(proposal.expires_at).toLocaleTimeString("fr-FR")}` : ""}</strong></div>
                  <div><span className="ac-detail-label">Réponse</span><strong>{proposal.responded_at ? formatDateShort(proposal.responded_at) : "En attente"}</strong></div>
                  <div><span className="ac-detail-label">Colis</span><strong>{proposal.package_description || "Description non renseignée"}</strong></div>
                </div>
                {proposal.response_reason && <p className="ac-text-sm ac-mt-8"><strong>Motif / événement :</strong> {proposal.response_reason}</p>}
                {proposal.customer_instructions && <p className="ac-text-sm"><strong>Précisions client :</strong> {proposal.customer_instructions}</p>}
                {proposal.incident_id && <p className="ac-alert ac-alert--danger ac-mt-8">Incident colis suspect enregistré · #{proposal.incident_id.slice(0, 8).toUpperCase()}</p>}
              </article>;
            })}
          </div>
          {dispatchHasMore && <button className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" type="button" disabled={busyId === "dispatch-history"} onClick={() => void handleLoadMoreDispatchProposals()}>{busyId === "dispatch-history" ? "Chargement…" : "Charger l’historique suivant"}</button>}
        </section>
        {deliveries.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">🚚</div><div className="ac-empty__title">Aucune livraison active</div></div>}
        {deliveries.map((delivery) => <div key={delivery.id} className="ac-card ac-card--pad">
          <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
            <div className="ac-row__main"><span className="ac-row__title">{delivery.order_id ? `Commande #${delivery.order_id.slice(0, 8).toUpperCase()}` : `Course ${delivery.delivery_mode ?? "externe"}`}</span><span className="ac-row__meta">{delivery.delivery_address}</span></div>
            <div className="ac-flex ac-gap-8 ac-items-center"><span className="ac-badge ac-badge--brand">{DELIVERY_STATUS_LABELS[delivery.status]}</span>{delivery.status === "waiting" && <><button className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === delivery.id} onClick={() => void handleNearestAssignment(delivery)}>Proposer au plus proche</button><select className="ac-select" defaultValue="" disabled={busyId === delivery.id} onChange={(event) => void handleAssignCourier(delivery, event.target.value)}><option value="" disabled>Proposer manuellement</option>{couriers.map((courier) => <option key={courier.courier_id} value={courier.courier_id} disabled={!courier.assignable}>{courier.courier_name}{courier.is_busy ? " — OCCUPÉ" : courier.assignable ? " — DISPONIBLE" : " — HORS LIGNE"}</option>)}</select></>}</div>
          </div>
          {delivery.courier_id && ["assigned", "accepted", "picked_up", "in_progress"].includes(delivery.status) && <LiveTracking delivery={delivery} />}
        </div>)}
      </div>}

      {!loading && tab === "external_deliveries" && <div className="ac-list">
        <div className="ac-card ac-card--pad">
          <h2 className="ac-section-title">Courses externes L2/L3</h2>
          <p className="ac-text-sm">Cette file est séparée des commandes Marketplace. Elle répertorie chaque déplacement A → B, son paiement, son dispatch et son coursier.</p>
        </div>
        {externalDeliveries.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">↗</div><div className="ac-empty__title">Aucune course externe</div></div>}
        {externalDeliveries.map((course) => <div key={course.request_id} className="ac-card ac-card--pad">
          <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
            <div className="ac-row__main"><span className="ac-row__title">Course {course.delivery_mode} #{course.request_id.slice(0, 8).toUpperCase()}</span><span className="ac-row__meta">Client #{course.customer_id.slice(0, 8).toUpperCase()} · {formatDateShort(course.created_at)}</span></div>
            <div className="ac-flex ac-gap-8"><span className="ac-badge ac-badge--brand">{course.delivery_mode}</span><span className="ac-badge ac-badge--neutral">{course.status}</span></div>
          </div>
          <p className="ac-text-sm ac-mt-8"><strong>Départ :</strong> {course.pickup_address}</p>
          <p className="ac-text-sm"><strong>Destination :</strong> {course.delivery_address}</p>
          <p className="ac-text-sm"><strong>Tarif serveur :</strong> {formatFCFA(course.amount)}{course.route_distance_km != null ? ` · ${course.route_distance_km.toFixed(2)} km` : ""} · <strong>Paiement :</strong> {course.payment_status ?? "non créé"}</p>
          <p className="ac-text-sm"><strong>Destinataire :</strong> {course.recipient_phone ?? "non renseigné"} · <strong>Payeur :</strong> {course.payer_phone ?? "non renseigné"}</p>
          <p className="ac-help-text">{course.delivery_id ? `Livraison créée #${course.delivery_id.slice(0, 8).toUpperCase()}${course.courier_id ? ` · Coursier #${course.courier_id.slice(0, 8).toUpperCase()}` : " · En attente d’assignation"}` : "Aucune ligne deliveries créée pour le moment"}</p>
        </div>)}
      </div>}

      {!loading && tab === "orders" && (
        <div className="ac-list">
          {selectedOrderId && !orders.some((order) => order.id === selectedOrderId) && <div className="ac-alert ac-alert--warning">La commande demandée n’a pas été trouvée, y compris par son identifiant direct. Vérifiez la référence et l’accès administrateur ; aucune donnée de commande n’a été créée ou reconstituée.</div>}
          {orders.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">🧾</div><div className="ac-empty__title">Aucune commande</div></div>}
          {orders.map((order) => {
            const expanded = selectedOrderId === order.id;
            const fulfillments = order.order_item_fulfillment ?? [];
            const preparations = order.shop_preparations ?? [];
            const delivery = order.deliveries?.[0];
            const isClosed = ["delivered", "completed", "cancelled", "refunded"].includes(order.status) || delivery?.status === "delivered";
            const orderItems = order.order_items ?? [];
            const payments = selectedOrderPayments?.orderId === order.id ? selectedOrderPayments.payments : [];
            const customerProfile = profiles.find((profile) => profile.id === order.customer_id);
            const allItemsServed = orderItems.length > 0 && orderItems.every((item) => {
              const fulfillment = fulfillments.find((candidate) => candidate.order_item_id === item.id);
              return fulfillment?.status === "served" && fulfillment.quantity_served === item.quantity;
            });
            const shopGroups = new Map<string, { shop: Shop | undefined; items: typeof order.order_items; preparation: (typeof preparations)[number] | undefined }>();
            for (const item of order.order_items ?? []) {
              const key = item.shop_id ?? `unassigned-${item.id}`;
              const group = shopGroups.get(key) ?? { shop: shops.find((candidate) => candidate.id === item.shop_id), items: [], preparation: item.shop_id ? preparations.find((candidate) => candidate.shop_id === item.shop_id) : undefined };
              group.items = [...(group.items ?? []), item];
              shopGroups.set(key, group);
            }
            return <div key={order.id} className="ac-card ac-card--pad">
              <button className="ac-flex ac-justify-between ac-items-center" style={{ width: "100%", border: 0, background: "transparent", padding: 0, textAlign: "left", cursor: "pointer" }} onClick={() => navigateWithParams({ tab: "orders", order_id: expanded ? undefined : order.id })}>
                <span className="ac-row__title">Commande {formatOrderReference(order)}</span>
                <span className="ac-badge ac-badge--neutral">{ORDER_STATUS_LABELS[order.status]} · {expanded ? "Masquer" : "Voir le détail"}</span>
              </button>
              <p className="ac-text-sm">{formatDateShort(order.created_at)} · {formatFCFA(order.total_amount)} · {order.delivery_address}</p>
              {expanded && <div className="ac-list ac-mt-8">
                <div className="ac-detail-grid">
                  <div><span className="ac-detail-label">Référence / identifiant</span><strong>{formatOrderReference(order)} · #{order.id.slice(0, 8).toUpperCase()}</strong></div>
                  <div><span className="ac-detail-label">Client</span><strong>{customerProfile?.full_name || `Compte #${order.customer_id.slice(0, 8).toUpperCase()}`}</strong></div>
                  <div><span className="ac-detail-label">Téléphone client</span><strong>{order.customer_phone || customerProfile?.phone || "Non renseigné"}</strong></div>
                  <div><span className="ac-detail-label">Sous-total articles</span><strong>{formatFCFA(order.subtotal)}</strong></div>
                  <div><span className="ac-detail-label">Frais de livraison</span><strong>{formatFCFA(order.delivery_fee)}</strong></div>
                  <div><span className="ac-detail-label">Total commande</span><strong>{formatFCFA(order.total_amount)}</strong></div>
                  <div><span className="ac-detail-label">Adresse de livraison</span><strong>{order.delivery_address || "Non renseignée"}</strong></div>
                </div>
                <section className="ac-card ac-card--soft ac-card--pad">
                  <strong>Paiement</strong>
                  {payments.length ? payments.map((payment) => <div key={payment.id} className="ac-detail-grid ac-mt-8">
                    <div><span className="ac-detail-label">Réseau / moyen</span><strong>{payment.payment_method || payment.provider || "Non renseigné"}</strong></div>
                    <div><span className="ac-detail-label">État</span><strong>{payment.status}</strong></div>
                    <div><span className="ac-detail-label">Montant</span><strong>{formatFCFA(payment.amount)}</strong></div>
                    <div><span className="ac-detail-label">Référence transaction</span><strong>{payment.transaction_reference || "Non renseignée"}</strong></div>
                  </div>) : <p className="ac-help-text ac-mt-8">Aucune ligne de paiement n’est liée à cette commande dans les données disponibles.</p>}
                </section>
                {order.notes && <p className="ac-text-sm"><strong>Instructions client :</strong> {order.notes}</p>}
                {orderItems.length === 0 && <div className="ac-alert ac-alert--warning"><strong>Détails des articles indisponibles :</strong> aucune ligne d’article n’est enregistrée pour cette commande. Les noms, quantités et prix unitaires ne peuvent pas être reconstitués depuis les données existantes ; ils ne sont pas inventés.</div>}
                {isClosed ? (
                  <div className="ac-alert ac-alert--success">Historique : cette commande est déjà livrée ou clôturée. Aucun regroupement ni relance boutique ne s’applique.</div>
                ) : (
                  <div className="ac-alert ac-alert--info">File opérationnelle : cette commande n’est pas encore clôturée. Contactez uniquement les boutiques dont les articles restent à servir.</div>
                )}
                {!isClosed && delivery && <div className="ac-alert ac-alert--info">Livraison créée : {DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}. Le regroupement est déjà effectué ; utilisez l’onglet Livraisons pour le dispatch.</div>}
                {!isClosed && !delivery && allItemsServed && <div className="ac-card ac-card--soft ac-card--pad">
                  <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
                    <div><strong>Regroupement prêt à valider</strong><p className="ac-help-text">Toutes les quantités sont servies, mais aucune livraison n’a encore été créée.</p></div>
                    <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === `order-group:${order.id}`} onClick={() => void handleValidateOrderForDelivery(order)}>{busyId === `order-group:${order.id}` ? "Validation…" : "Valider le regroupement"}</button>
                  </div>
                </div>}
                {[...shopGroups.entries()].map(([shopKey, group]) => {
                  const owner = group.shop ? profiles.find((profile) => profile.id === group.shop?.owner_id) : undefined;
                  const served = group.items?.reduce((sum, item) => sum + (fulfillments.find((candidate) => candidate.order_item_id === item.id)?.quantity_served ?? 0), 0) ?? 0;
                  const ordered = group.items?.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
                  const ready = group.preparation?.status === "ready";
                  return <section key={shopKey} className="ac-card ac-card--pad">
                    <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
                      <div className="ac-row__main"><span className="ac-row__title">{group.shop?.name ?? "Boutique non renseignée"}</span><span className="ac-row__meta">{served}/{ordered} quantité(s) servie(s) · dernière préparation : {group.preparation?.updated_at ? formatDateShort(group.preparation.updated_at) : "non renseignée"}</span></div>
                      <span className={`ac-badge ${ready ? "ac-badge--success" : "ac-badge--warning"}`}>{ready ? "Produits servis" : group.preparation?.status === "cancelled" ? "Préparation annulée" : "À relancer"}</span>
                    </div>
                    <div className="ac-detail-grid ac-mt-8">
                      <div><span className="ac-detail-label">Gérant</span><strong>{owner?.full_name || "Non renseigné"}</strong></div>
                      <div><span className="ac-detail-label">Téléphone boutique</span><strong>{group.shop?.phone || owner?.phone || "Non renseigné"}</strong></div>
                      <div><span className="ac-detail-label">Adresse de la boutique</span><strong>{group.shop?.address || "Non renseignée"}</strong></div>
                      <div><span className="ac-detail-label">État de préparation</span><strong>{group.preparation?.status ?? "Non initialisé"}</strong></div>
                    </div>
                    {(!group.shop?.phone?.trim() || !group.shop?.address?.trim()) && <div className="ac-alert ac-alert--warning ac-mt-8">Coordonnées boutique incomplètes : le téléphone et l’adresse doivent être renseignés pour permettre la prise en charge et le suivi de cette commande.</div>}
                    <div className="ac-list ac-mt-8">
                      {group.items?.map((item) => {
                        const fulfillment = fulfillments.find((candidate) => candidate.order_item_id === item.id);
                        const itemServed = fulfillment?.quantity_served ?? 0;
                        return <div key={item.id} className="ac-row">
                          <div className="ac-row__main"><span className="ac-row__title">{item.product_name}</span><span className="ac-row__meta">{itemServed}/{item.quantity} servi(s) · {formatFCFA(item.unit_price)} × {item.quantity} · sous-total {formatFCFA(item.subtotal)}</span></div>
                          <span className={`ac-badge ${itemServed === item.quantity ? "ac-badge--success" : "ac-badge--warning"}`}>{fulfillment?.status === "unavailable" ? `Indisponible : ${fulfillment.unavailable_reason}` : fulfillment?.status === "cancelled" ? "Annulé" : itemServed === item.quantity ? "Servi" : "En attente"}</span>
                        </div>;
                      })}
                    </div>
                    {!ready && (group.shop?.phone || owner?.phone) && <a className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" href={`tel:${group.shop?.phone || owner?.phone}`}>Appeler la boutique</a>}
                  </section>;
                })}
              </div>}
            </div>;
          })}
        </div>
      )}

      {!loading && tab === "incidents" && (
        <div className="ac-list">
          <div className="ac-card ac-card--pad">
            <div className="ac-flex ac-justify-between ac-items-center">
              <div><h2 className="ac-section-title">Incidents logistiques ouverts</h2><p className="ac-text-sm">Les anomalies sont isolées sans modifier automatiquement la commande ou le tarif.</p></div>
              <span className="ac-badge ac-badge--warning">{incidents.length} ouvert(s)</span>
            </div>
          </div>
          {incidents.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">✓</div><div className="ac-empty__title">Aucun incident ouvert</div></div>}
          {incidents.map((incident) => {
            const delivery = incident.deliveries;
            const writingNote = incidentNoteId === incident.id;
            return <div key={incident.id} className="ac-card ac-card--pad">
              <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
                <div><span className="ac-row__title">{incidentLabel(incident.code)}</span><span className="ac-row__meta">Livraison #{incident.delivery_id.slice(0, 8).toUpperCase()} · {formatDateShort(incident.created_at)}</span></div>
                <span className="ac-badge ac-badge--danger">{incident.severity === "critical" ? "Critique" : "Bloquant"}</span>
              </div>
              <p className="ac-text-sm ac-mb-8">{delivery?.delivery_address ?? "Adresse indisponible"} · {delivery?.delivery_mode ?? "Mode inconnu"} · {delivery ? DELIVERY_STATUS_LABELS[delivery.status] : "Livraison introuvable"}</p>
              <p className="ac-text-sm ac-mb-8"><strong>Code :</strong> <code>{incident.code}</code></p>
              {Object.keys(incident.details ?? {}).length > 0 && <p className="ac-text-sm ac-mb-8"><strong>Détails :</strong> {JSON.stringify(incident.details)}</p>}
              {writingNote && <textarea className="ac-input ac-mb-8" rows={3} placeholder="Justification obligatoire pour ignorer l’incident" value={incidentNote} onChange={(event) => setIncidentNote(event.target.value)} />}
              <div className="ac-flex ac-gap-8 ac-flex-wrap">
                <button className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === incident.id} onClick={() => void handleResolveIncident(incident, "resolved")}>Marquer résolu</button>
                {writingNote ? <><button className="ac-btn ac-btn--danger ac-btn--sm" disabled={busyId === incident.id || !incidentNote.trim()} onClick={() => void handleResolveIncident(incident, "ignored_with_reason")}>Confirmer l’ignorance</button><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => { setIncidentNoteId(null); setIncidentNote(""); }}>Annuler</button></> : <button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === incident.id} onClick={() => setIncidentNoteId(incident.id)}>Ignorer avec justification</button>}
              </div>
            </div>;
          })}
        </div>
      )}

      {!loading && tab === "warehouse" && <WarehouseSettings />}
      {!loading && tab === "withdrawals" && <AdminWithdrawals />}
      {!loading && tab === "support" && <AdminSupport />}
      {!loading && tab === "referrals" && <AdminReferrals />}
    </div>
    </Suspense>
  );
}

const KYC_DOCUMENT_LABELS: Record<string, string> = {
  identity_front: "Pièce d’identité — recto",
  identity_back: "Pièce d’identité — verso",
  selfie: "Selfie de vérification",
  shop_photo: "Photo de la boutique",
  business_registration: "Document d’enregistrement commercial",
  driver_license: "Permis de conduire",
  vehicle_registration: "Carte grise / document du véhicule",
};

function kycDocumentLabel(type: string) {
  return KYC_DOCUMENT_LABELS[type] ?? type.replaceAll("_", " ");
}

function KycContactReviewPanel({ caseData, onChanged }: { caseData: AdminKycItem; onChanged: () => void }) {
  const [reason, setReason] = useState(caseData.emergency_contact_review_reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (caseData.requested_role !== "courier") return null;
  const status = caseData.emergency_contact_review_status ?? "pending";
  const statusLabel = status === "approved" ? "Validé" : status === "needs_correction" ? "Correction demandée" : status === "rejected" ? "Incorrect" : "À examiner";
  async function decide(decision: "approved" | "needs_correction" | "rejected") {
    if (decision !== "approved" && !reason.trim()) return;
    setError(null);
    setSaving(true);
    const result = await reviewKycEmergencyContact(caseData.id, decision, reason);
    setSaving(false);
    if (!result.success) { setError(result.error ?? "La validation du contact d’urgence a échoué."); return; }
    onChanged();
  }
  return <section className={`ac-card ac-card--pad ac-mb-16 ${status === "approved" ? "ac-kyc-contact--approved" : ""}`} aria-label="Validation du contact d’urgence">
    <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}>
      <div><span className="ac-eyebrow">Informations à vérifier</span><h3 className="ac-section-title">Contact d’urgence</h3><p className="ac-text-sm">Ces coordonnées font partie du dossier soumis et doivent être validées avant l’approbation globale.</p></div>
      <span className={`ac-badge ${status === "approved" ? "ac-badge--success" : status === "needs_correction" || status === "rejected" ? "ac-badge--danger" : "ac-badge--warning"}`}>{statusLabel}</span>
    </div>
    <div className="ac-detail-grid ac-mt-12"><div><span className="ac-detail-label">Nom du contact</span><strong>{caseData.emergency_contact_name || "Non renseigné"}</strong></div><div><span className="ac-detail-label">Lien avec le demandeur</span><strong>{caseData.emergency_contact_relation || "Non renseigné"}</strong></div><div><span className="ac-detail-label">Téléphone du contact</span><strong>{caseData.emergency_contact_phone || "Non renseigné"}</strong></div><div><span className="ac-detail-label">Dernière revue</span><strong>{caseData.emergency_contact_reviewed_at ? formatDateShort(caseData.emergency_contact_reviewed_at) : "Pas encore revue"}</strong></div></div>
    {caseData.emergency_contact_review_reason && <p className="ac-kyc-document__reason ac-mt-12">Motif conservé : {caseData.emergency_contact_review_reason}</p>}
    {error && <p className="ac-kyc-document__reason ac-mt-12" role="alert">{error}</p>}
    <label className="ac-field ac-mt-12"><span className="ac-label">Motif si correction ou refus</span><textarea className="ac-input" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex. numéro injoignable ou lien familial incohérent." /></label>
    <div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}><button type="button" className="ac-btn ac-btn--primary" disabled={saving} onClick={() => void decide("approved")}>Valider le contact</button><button type="button" className="ac-btn ac-btn--outline" disabled={saving || !reason.trim()} onClick={() => void decide("needs_correction")}>Demander une correction</button><button type="button" className="ac-btn ac-btn--danger" disabled={saving || !reason.trim()} onClick={() => void decide("rejected")}>Refuser le contact</button></div>
  </section>;
}

function KycDocumentReviewPanel({ documents, onChanged }: { documents: KycCaseDocument[]; onChanged: () => void }) {
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [loadingDocumentId, setLoadingDocumentId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const activeDocument = documents.find((document) => document.id === activeDocumentId) ?? null;

  async function openDocument(document: KycCaseDocument) {
    setLoadingDocumentId(document.id);
    const url = await getKycSignedUrl(document.file_path);
    setLoadingDocumentId(null);
    if (!url) return;
    setActiveDocumentId(document.id);
    setActiveUrl(url);
    setZoom(1);
    setRotation(0);
    setReason(document.correction_reason ?? "");
  }

  async function decide(decision: "approved" | "needs_correction" | "rejected") {
    if (!activeDocument) return;
    if (decision !== "approved" && !reason.trim()) return;
    setSaving(true);
    const result = await reviewKycDocument(activeDocument.id, decision, reason);
    setSaving(false);
    if (!result.success) return;
    setActiveDocumentId(null);
    setActiveUrl(null);
    setReason("");
    onChanged();
  }

  return <div className="ac-kyc-review ac-mt-16">
    <div className="ac-kyc-review__header"><div><span className="ac-eyebrow">Contrôle documentaire</span><h3 className="ac-section-title">Vérifiez chaque pièce avant décision</h3><p className="ac-text-sm">Ouvrez la pièce, contrôlez sa lisibilité et conservez un motif précis pour toute correction.</p></div><span className="ac-badge ac-badge--neutral">Accès sécurisé · lien temporaire</span></div>
    <div className="ac-kyc-document-grid">{documents.map((document) => <article className={`ac-kyc-document ${document.status === "approved" ? "is-approved" : document.status === "needs_correction" || document.status === "rejected" ? "is-attention" : ""}`} key={document.id}>
      <div className="ac-kyc-document__top"><div className="ac-kyc-document__icon">{document.document_type.includes("selfie") ? "◉" : "▣"}</div><div><strong>{kycDocumentLabel(document.document_type)}</strong><span className="ac-text-xs ac-block">Type attendu · version {document.version}</span></div></div>
      <div className="ac-flex ac-justify-between ac-items-center ac-mt-12"><span className={`ac-badge ${document.status === "approved" ? "ac-badge--success" : document.status === "needs_correction" || document.status === "rejected" ? "ac-badge--danger" : "ac-badge--warning"}`}>{document.status === "approved" ? "Validée" : document.status === "needs_correction" ? "Correction demandée" : document.status === "rejected" ? "Incorrecte" : "À examiner"}</span><button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void openDocument(document)} disabled={loadingDocumentId === document.id}>{loadingDocumentId === document.id ? "Ouverture…" : "Ouvrir la pièce"}</button></div>
      {document.correction_reason && <p className="ac-kyc-document__reason">Motif conservé : {document.correction_reason}</p>}
    </article>)}</div>
    {activeDocument && activeUrl && <div className="ac-kyc-lightbox" role="dialog" aria-modal="true" aria-label={`Revue de ${kycDocumentLabel(activeDocument.document_type)}`} onClick={(event) => { if (event.target === event.currentTarget) { setActiveDocumentId(null); setActiveUrl(null); } }}>
      <div className="ac-kyc-lightbox__panel"><div className="ac-kyc-lightbox__bar"><div><span className="ac-eyebrow">Type attendu</span><h3>{kycDocumentLabel(activeDocument.document_type)}</h3></div><button type="button" className="ac-btn ac-btn--ghost" onClick={() => { setActiveDocumentId(null); setActiveUrl(null); }}>Fermer ×</button></div>
        <div className="ac-kyc-viewer"><img src={activeUrl} alt={kycDocumentLabel(activeDocument.document_type)} style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }} /></div>
        <div className="ac-kyc-lightbox__tools"><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setZoom((value) => Math.max(.6, value - .2))}>− Zoom</button><span className="ac-text-xs">{Math.round(zoom * 100)}%</span><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setZoom((value) => Math.min(3, value + .2))}>+ Zoom</button><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setRotation((value) => value + 90)}>Pivoter ↻</button><button className="ac-btn ac-btn--ghost ac-btn--sm" onClick={() => { setZoom(1); setRotation(0); }}>Réinitialiser</button></div>
        <label className="ac-field ac-mt-12"><span className="ac-label">Motif de correction ciblée <span className="ac-required">obligatoire si incorrecte</span></span><textarea className="ac-input" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex. Le recto est flou, le nom est illisible ou le document ne correspond pas au type attendu." /></label>
        <div className="ac-flex ac-gap-8 ac-mt-12" style={{ flexWrap: "wrap" }}><button className="ac-btn ac-btn--primary" disabled={saving} onClick={() => void decide("approved")}>Valider cette pièce</button><button className="ac-btn ac-btn--outline" disabled={saving || !reason.trim()} onClick={() => void decide("needs_correction")}>Demander une correction</button><button className="ac-btn ac-btn--danger" disabled={saving || !reason.trim()} onClick={() => void decide("rejected")}>Marquer incorrecte</button></div>
      </div>
    </div>}
  </div>;
}

function incidentLabel(code: DeliveryIncident["code"]): string {
  const labels: Record<DeliveryIncident["code"], string> = {
    missing_delivery_mode: "Mode de livraison manquant",
    missing_origin_coordinates: "Coordonnées d’origine manquantes",
    missing_destination_coordinates: "Coordonnées de destination manquantes",
    invalid_origin_coordinates: "Coordonnées d’origine invalides",
    invalid_destination_coordinates: "Coordonnées de destination invalides",
    courier_position_invalid: "Position du coursier invalide",
    courier_position_stale: "Position du coursier obsolète",
    route_provider_unavailable: "Fournisseur d’itinéraire indisponible",
    suspected_package: "Colis signalé comme suspect",
  };
  return labels[code];
}
