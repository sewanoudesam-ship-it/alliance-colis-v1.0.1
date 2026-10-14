import { useEffect, useState } from "react";
import {
  listCourierMissions,
  listCourierHistory,
  listCourierDispatchOffers,
  respondToDispatchOffer,
  updateCourierPresence,
  updateDeliveryStatus,
} from "../../services/deliveryService";
import { getWallet, listWalletTransactions } from "../../services/walletService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { DELIVERY_STATUS_LABELS } from "../../lib/constants";
import { brandVisuals } from "../../lib/brandVisuals";
import type { Delivery, DeliveryStatus, DispatchOffer, Wallet } from "../../types";

type Props = { userId: string };
type Tab = "active" | "history" | "wallet";

const NEXT_STATUS: Record<string, DeliveryStatus | null> = {
  assigned: "accepted",
  accepted: "picked_up",
  picked_up: "in_progress",
  in_progress: "delivered",
  delivered: null,
};

const NEXT_LABEL: Record<string, string> = {
  assigned: "Accepter la mission",
  accepted: "Marquer colis récupéré",
  picked_up: "Marquer en cours de livraison",
  in_progress: "Marquer livré",
};

/**
 * Le coursier ne choisit plus ses missions : l'administrateur les lui
 * assigne directement (voir AdminDashboard, onglet "Dispatch"). Ce tableau
 * de bord n'affiche donc que "Mes missions" (déjà assignées), l'historique
 * et le portefeuille — plus d'onglet "Disponibles" en libre-service.
 */
export default function CourierDashboard({ userId }: Props) {
  const [tab, setTab] = useState<Tab>("active");
  const [active, setActive] = useState<Delivery[]>([]);
  const [history, setHistory] = useState<Delivery[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<Awaited<ReturnType<typeof listWalletTransactions>>>([]);
  const [offers, setOffers] = useState<DispatchOffer[]>([]);
  const [online, setOnline] = useState(false);
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(true);

  async function syncPresence(nextOnline = online, nextAvailable = available) {
    if (!nextOnline) {
      await updateCourierPresence({ isOnline: false, isAvailable: false });
      return;
    }
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void updateCourierPresence({
          isOnline: true,
          isAvailable: nextAvailable,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        });
      },
      () => { void updateCourierPresence({ isOnline: true, isAvailable: false }); },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 10000 },
    );
  }

  async function refresh() {
    setLoading(true);
    setOffers(await listCourierDispatchOffers());
    if (tab === "active") setActive(await listCourierMissions(userId));
    if (tab === "history") setHistory(await listCourierHistory(userId));
    if (tab === "wallet") {
      const currentWallet = await getWallet(userId);
      setWallet(currentWallet);
      if (currentWallet?.id) setTransactions(await listWalletTransactions(currentWallet.id));
    }
    setLoading(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (!online) return;
    void syncPresence(true, available);
    const timer = window.setInterval(() => void syncPresence(true, available), 30000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, available]);

  async function handleAdvance(delivery: Delivery) {
    const next = NEXT_STATUS[delivery.status];
    if (!next) return;


    await updateDeliveryStatus(delivery.id, next);
    refresh();
  }

  return (
    <div>
      <h1 className="ac-page-title">Espace coursier</h1>
      <p className="ac-page-subtitle">Vos missions assignées par Alliance Colis.</p>

      <div className="ac-card ac-card--pad ac-mb-8">
        <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
          <div><strong>Disponibilité coursier</strong><p className="ac-text-sm">La position est actualisée toutes les 30 secondes lorsque vous êtes en ligne.</p></div>
          <div className="ac-flex ac-gap-8">
            <button className={`ac-btn ac-btn--sm ${online ? "ac-btn--primary" : "ac-btn--outline"}`} onClick={() => { const next = !online; setOnline(next); if (!next) void syncPresence(false, false); }}>{online ? "En ligne" : "Hors ligne"}</button>
            {online && <button className={`ac-btn ac-btn--sm ${available ? "ac-btn--dark" : "ac-btn--outline"}`} onClick={() => setAvailable((value) => !value)}>{available ? "Disponible" : "Indisponible"}</button>}
          </div>
        </div>
      </div>

      {offers.length > 0 && <div className="ac-card ac-card--pad ac-mb-8"><strong>Nouvelle proposition de course</strong>{offers.map((offer) => <div key={offer.id} className="ac-row ac-mt-8"><div className="ac-row__main"><span className="ac-row__title">À environ {offer.distance_km ?? "?"} km</span><span className="ac-row__meta">{offer.delivery_address} · expire à {new Date(offer.expires_at).toLocaleTimeString("fr-FR")}</span></div><div className="ac-flex ac-gap-8"><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={async () => { await respondToDispatchOffer(offer.id, false); void refresh(); }}>Refuser</button><button className="ac-btn ac-btn--primary ac-btn--sm" onClick={async () => { await respondToDispatchOffer(offer.id, true); void refresh(); }}>Accepter</button></div></div>)}</div>}

      <div className="ac-tabs">
        <button className={`ac-tab ${tab === "active" ? "active" : ""}`} onClick={() => setTab("active")}>Mes missions</button>
        <button className={`ac-tab ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>Historique</button>
        <button className={`ac-tab ${tab === "wallet" ? "active" : ""}`} onClick={() => setTab("wallet")}>Portefeuille</button>
      </div>

      {loading && <div className="ac-skeleton" style={{ height: 160 }} />}

      {!loading && tab === "active" && (
        <div className="ac-list">
          {active.length === 0 && (
            <div className="ac-empty">
              <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.courierMarketing} alt="Illustration de l’espace coursier Alliance Colis" loading="lazy" decoding="async" />
              <div className="ac-empty__title">Aucune mission pour le moment</div>
              <div className="ac-empty__text">L'administrateur vous assigne une mission dès qu'une commande est prête.</div>
            </div>
          )}
          {active.map((d) => (
            <div key={d.id} className="ac-card ac-card--pad">
              <div className="ac-flex ac-justify-between ac-mb-8">
                <span className="ac-row__title">Commande #{d.order_id.slice(0, 8).toUpperCase()}</span>
                <span className="ac-badge ac-badge--brand">{DELIVERY_STATUS_LABELS[d.status]}</span>
              </div>
              <p className="ac-text-sm ac-mb-8">{d.delivery_address}</p>
              <p className="ac-text-sm ac-mb-8">Frais de livraison : {formatFCFA(d.delivery_fee)}</p>
              {NEXT_STATUS[d.status] && (
                <button className="ac-btn ac-btn--dark" onClick={() => handleAdvance(d)}>{NEXT_LABEL[d.status]}</button>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && tab === "history" && (
        <div className="ac-list">
          {history.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">📜</div><div className="ac-empty__title">Aucun historique</div></div>}
          {history.map((d) => (
            <div key={d.id} className="ac-row">
              <div className="ac-row__main">
                <span className="ac-row__title">Commande #{d.order_id.slice(0, 8).toUpperCase()}</span>
                <span className="ac-row__meta">{d.delivered_at ? formatDateShort(d.delivered_at) : ""}</span>
              </div>
              <span className="ac-badge ac-badge--neutral">{DELIVERY_STATUS_LABELS[d.status]}</span>
            </div>
          ))}
        </div>
      )}

      {!loading && tab === "wallet" && wallet && (
        <>
          <div className="ac-stat-grid ac-mb-8">
            <div className="ac-stat-card">
              <div className="ac-stat-card__value">{formatFCFA(wallet.balance)}</div>
              <div className="ac-stat-card__label">Solde disponible</div>
            </div>
              <div className="ac-stat-card">
                <div className="ac-stat-card__value">Serveur</div>
                <div className="ac-stat-card__label">Montants calculés selon les règles V1</div>
              </div>
          </div>

          <p className="ac-section-title">Mouvements wallet</p>
          <div className="ac-list">
            {transactions.length === 0 && <p className="ac-text-sm">Aucun mouvement pour le moment.</p>}
            {transactions.map((transaction) => (
              <div key={transaction.id} className="ac-row">
                <div className="ac-row__main">
                  <span className="ac-row__title">Mouvement financier</span>
                  <span className="ac-row__meta">{formatDateShort(transaction.created_at)}</span>
                </div>
                <strong style={{ color: "var(--success)" }}>+{formatFCFA(transaction.amount)}</strong>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
