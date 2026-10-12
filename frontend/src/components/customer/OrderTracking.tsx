import { useEffect, useState } from "react";
import { listCustomerOrders, getCustomerOrder } from "../../services/orderService";
import { getDeliveryByOrder } from "../../services/deliveryService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { ORDER_STATUS_LABELS, DELIVERY_STATUS_LABELS } from "../../lib/constants";
import type { Order, Delivery } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import LiveTracking from "../tracking/LiveTracking";

type Props = { userId: string };

function getDeliveryVisual(status: string) {
  if (status === "delivered") return brandVisuals.deliveryCompleted;
  if (["assigned", "accepted", "picked_up", "in_progress"].includes(status)) return brandVisuals.deliveryInProgress;
  return brandVisuals.orderProcessing;
}

export default function OrderTracking({ userId }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Order | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null | undefined>(undefined);
  const [orderId, setOrderId] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    listCustomerOrders(userId).then((data) => {
      setOrders(data);
      setLoading(false);
    });
  }, [userId]);

  async function openOrder(order: Order) {
    setSelected(order);
    setDelivery(undefined);
    setDelivery(await getDeliveryByOrder(order.id));
  }

  async function handleSearchOrder() {
    setSearchError(null);
    const value = orderId.trim();
    if (!value) return;
    // L’interface affiche volontairement les 8 premiers caractères de l’UUID
    // (ex. #EBFD5ACD). Résoudre d’abord cet identifiant dans la liste chargée
    // évite d’envoyer un UUID tronqué à Supabase.
    const normalized = value.replace(/^#/, "").replace(/\s/g, "").toLowerCase();
    const shortMatch = orders.find((candidate) => candidate.id.replace(/-/g, "").toLowerCase().startsWith(normalized));
    const order = shortMatch ?? (normalized.length >= 32 ? await getCustomerOrder(userId, value.replace(/^#/, "")) : null);
    if (!order) {
      setSearchError("Aucune commande trouvée. Utilisez l’identifiant affiché, par exemple #EBFD5ACD, ou l’UUID complet.");
      return;
    }
    openOrder(order);
  }

  if (selected) {
    return (
      <div>
        <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={() => setSelected(null)}>← Retour</button>
        <h1 className="ac-page-title">Commande #{selected.id.slice(0, 8).toUpperCase()}</h1>
        <div className="ac-card ac-card--pad ac-mb-8">
          <div className="ac-flex ac-justify-between ac-mb-8">
            <span className="ac-text-sm">Statut</span>
            <span className="ac-badge ac-badge--brand">{ORDER_STATUS_LABELS[selected.status]}</span>
          </div>
          <div className="ac-flex ac-justify-between ac-mb-8">
            <span className="ac-text-sm">Adresse</span>
            <span>{selected.delivery_address}</span>
          </div>
          <div className="ac-flex ac-justify-between ac-mb-8">
            <span className="ac-text-sm">Sous-total</span>
            <span>{formatFCFA(selected.subtotal)}</span>
          </div>
          <div className="ac-flex ac-justify-between ac-mb-8">
            <span className="ac-text-sm">Livraison</span>
            <span>{formatFCFA(selected.delivery_fee)}</span>
          </div>
          <div className="ac-flex ac-justify-between ac-mb-8">
            <span className="ac-text-sm">Total</span>
            <strong>{formatFCFA(selected.total_amount)}</strong>
          </div>
          <div className="ac-flex ac-justify-between">
            <span className="ac-text-sm">Passée le</span>
            <span>{formatDateShort(selected.created_at)}</span>
          </div>
        </div>

        {delivery === undefined && <div className="ac-skeleton" style={{ height: 100 }} />}
        {delivery === null && (
          <div className="ac-card ac-card--pad ac-text-center">
            <p className="ac-text-sm">Aucune livraison n'est encore créée pour cette commande.</p>
          </div>
        )}
        {delivery && (
          <>
            <img
              className="ac-visual-kit ac-visual-kit--status"
              src={getDeliveryVisual(delivery.status)}
              alt={`Illustration du statut de livraison : ${DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}`}
              loading="lazy"
              decoding="async"
            />
            <p className="ac-section-title">Livraison — {DELIVERY_STATUS_LABELS[delivery.status]}</p>
            <LiveTracking delivery={delivery} />
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1 className="ac-page-title">Suivi commande</h1>
      <p className="ac-page-subtitle">Retrouvez vos commandes. Recherchez avec l’identifiant affiché, par exemple #EBFD5ACD, ou avec l’UUID complet.</p>

      <div className="ac-card ac-card--pad ac-mb-8">
        <div className="ac-input-group">
          <input className="ac-input" placeholder="#EBFD5ACD ou UUID complet" value={orderId} onChange={(e) => setOrderId(e.target.value)} />
          <button className="ac-btn ac-btn--dark" style={{ width: "auto" }} onClick={handleSearchOrder}>Rechercher</button>
        </div>
        {searchError && <p className="ac-text-sm" style={{ color: "var(--danger)" }}>{searchError}</p>}
      </div>

      {loading && <div className="ac-skeleton" style={{ height: 120 }} />}
      {!loading && orders.length === 0 && (
        <div className="ac-empty">
          <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noOrders} alt="Illustration d’absence de commande" loading="lazy" decoding="async" />
          <div className="ac-empty__title">Aucune commande pour le moment</div>
        </div>
      )}

      <div className="ac-list">
        {orders.map((order) => (
          <button key={order.id} className="ac-row" style={{ width: "100%", border: "1px solid var(--line)" }} onClick={() => openOrder(order)}>
            <div className="ac-row__main">
              <span className="ac-row__title">Commande #{order.id.slice(0, 8).toUpperCase()}</span>
              <span className="ac-row__meta">{formatDateShort(order.created_at)} · {formatFCFA(order.total_amount)}</span>
            </div>
            <span className="ac-badge ac-badge--neutral">{ORDER_STATUS_LABELS[order.status]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
