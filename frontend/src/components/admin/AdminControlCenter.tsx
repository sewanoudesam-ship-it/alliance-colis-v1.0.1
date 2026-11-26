import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { supabase } from "../../lib/supabase";
import AdminCourierPresenceMap from "./AdminCourierPresenceMap";
import {
  getAdminFinancialOverview,
  getAdminShopAccountingAnalytics,
  listAdminCourierGpsLocations,
  listAdminCourierPresence,
  listAdminFinancialEvents,
  type CourierPresenceOverview,
  type CourierGpsLocation,
  type FinancialEvent,
  type FinancialOverview,
  type ShopAccountingAnalytics,
} from "../../services/adminControlService";

type Mode = "finance" | "reconciliation" | "courier_presence";
type Props = { mode: Mode };

const modeCopy: Record<Mode, { title: string; subtitle: string }> = {
  finance: { title: "Finance & Wallets", subtitle: "Soldes, écritures, commissions, livraisons et retraits consolidés côté serveur." },
  reconciliation: { title: "Paiements & rapprochement", subtitle: "Événements financiers paginés et anomalies de rapprochement à traiter." },
  courier_presence: { title: "Coursiers & présence", subtitle: "Disponibilité réelle, fraîcheur GPS et mission active des coursiers." },
};

export default function AdminControlCenter({ mode }: Props) {
  const [overview, setOverview] = useState<FinancialOverview | null>(null);
  const [events, setEvents] = useState<FinancialEvent[]>([]);
  const [presence, setPresence] = useState<CourierPresenceOverview[]>([]);
  const [locations, setLocations] = useState<CourierGpsLocation[]>([]);
  const [shopAccounting, setShopAccounting] = useState<ShopAccountingAnalytics | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(null); }
    try {
      if (mode === "courier_presence") {
        const [rows, gps] = await Promise.all([listAdminCourierPresence(), listAdminCourierGpsLocations()]);
        setPresence(rows);
        setLocations(gps);
      } else {
        const [summary, page, shops] = await Promise.all([
          getAdminFinancialOverview(),
          listAdminFinancialEvents(mode === "reconciliation" ? offset : 0),
          mode === "finance" ? getAdminShopAccountingAnalytics() : Promise.resolve(null),
        ]);
        setOverview(summary); setEvents(page); setShopAccounting(shops);
      }
    } catch (cause) {
      if (!silent) setError(cause instanceof Error ? cause.message : "Impossible de charger le contrôle administrateur.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [mode, offset]);

  useEffect(() => {
    if (mode !== "courier_presence") {
      const timer = window.setTimeout(() => { void load(); }, 0);
      return () => window.clearTimeout(timer);
    }
    let refreshTimer: number | undefined;
    const refresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void load(true); }, 350);
    };
    const initialLoad = window.setTimeout(() => { void load(); }, 0);
    const channel = supabase.channel("admin-courier-presence-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "courier_presence" }, refresh)
      .subscribe();
    const poll = window.setInterval(refresh, 15000);
    return () => {
      window.clearTimeout(initialLoad);
      window.clearInterval(poll);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      void supabase.removeChannel(channel);
    };
  }, [load, mode]);

  const copy = modeCopy[mode];
  return (
    <section className="ac-control-center">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16">
        <div><h2 className="ac-section-title">{copy.title}</h2><p className="ac-text-sm">{copy.subtitle}</p></div>
        <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>
      </div>
      {error && <div className="ac-alert ac-alert--danger"><strong>Contrôle indisponible :</strong> {error}</div>}
      {loading && <div className="ac-skeleton" style={{ height: 180 }} />}
      {!loading && !error && mode === "finance" && overview && shopAccounting && <FinancialSummary overview={overview} shopAccounting={shopAccounting} events={events} reconciliation={false} offset={offset} onPage={(next) => setOffset(Math.max(0, next))} />}
      {!loading && !error && mode === "reconciliation" && overview && <FinancialSummary overview={overview} shopAccounting={null} events={events} reconciliation offset={offset} onPage={(next) => setOffset(Math.max(0, next))} />}
      {!loading && !error && mode === "courier_presence" && <><AdminCourierPresenceMap couriers={presence} locations={locations} /><CourierPresenceTable rows={presence} locations={locations} /></>}
    </section>
  );
}

function FinancialSummary({ overview, shopAccounting, events, reconciliation, offset, onPage }: { overview: FinancialOverview; shopAccounting: ShopAccountingAnalytics | null; events: FinancialEvent[]; reconciliation: boolean; offset: number; onPage: (offset: number) => void }) {
  const walletBalance = overview.wallets.reduce((sum, item) => sum + Number(item.balance_total), 0);
  const anomalies = Object.values(overview.anomalies).reduce((sum, count) => sum + Number(count), 0);
  return <>
    <div className="ac-stat-grid ac-mb-16">
      <Metric label="Solde wallets" value={formatFCFA(walletBalance)} />
      <Metric label="Crédits période" value={formatFCFA(overview.wallet_transactions.credits)} />
      <Metric label="Débits période" value={formatFCFA(overview.wallet_transactions.debits)} />
      <Metric label="Anomalies" value={String(anomalies)} tone={anomalies > 0 ? "warning" : "success"} />
    </div>
    <div className="ac-grid-2 ac-mb-16">
      <SummaryCard title="Paiements"><SummaryLines rows={overview.payments.map((item) => [`${item.status} · ${item.payment_count}`, formatFCFA(item.amount_total)])} /></SummaryCard>
      <SummaryCard title="Wallets par catégorie"><SummaryLines rows={overview.wallets.map((item) => [`${item.wallet_type} · ${item.wallet_count}`, formatFCFA(item.balance_total)])} /></SummaryCard>
      <SummaryCard title="Répartition livraison"><SummaryLines rows={[["Frais facturés", formatFCFA(overview.delivery_split.delivery_fee)], ["Part coursiers", formatFCFA(overview.delivery_split.courier_amount)], ["Part Alliance", formatFCFA(overview.delivery_split.alliance_amount)]]} /></SummaryCard>
      <SummaryCard title="Commissions"><SummaryLines rows={[["Écritures", String(overview.commissions.count)], ["Montant Alliance", formatFCFA(overview.commissions.amount)]]} /></SummaryCard>
      <SummaryCard title="Retraits"><SummaryLines rows={overview.withdrawals.map((item) => [`${item.status} · ${item.request_count}`, formatFCFA(item.amount_total)])} /></SummaryCard>
      <SummaryCard title="Règlements différés"><SummaryLines rows={overview.scheduled_payouts.map((item) => [`${item.status} · ${item.payout_count}`, formatFCFA(item.amount_total)])} /></SummaryCard>
      <SummaryCard title="Contrôles P0"><SummaryLines rows={[["Payés sans paid_at", String(overview.anomalies.paid_without_paid_at)], ["En attente > 24 h", String(overview.anomalies.pending_over_24h)], ["Payés sans commission", String(overview.anomalies.paid_without_commission)], ["Répartition incomplète", String(overview.anomalies.delivery_split_missing)]]} /></SummaryCard>
    </div>
    {!reconciliation && shopAccounting && <ShopAccountingPanel analytics={shopAccounting} events={events} />}
    {reconciliation && <div className="ac-card ac-card--pad">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Événements financiers</h3><p className="ac-text-sm">Lecture serveur, 50 lignes par page. Aucun solde n’est modifiable ici.</p></div><span className="ac-badge ac-badge--accent">Page {Math.floor(offset / 50) + 1}</span></div>
      <div className="ac-list">{events.length === 0 && <div className="ac-empty"><div className="ac-empty__title">Aucun événement sur la période</div></div>}{events.map((event, index) => <div className="ac-row" key={`${event.event_type}-${event.reference_id ?? "none"}-${event.event_time}-${index}`}><div className="ac-row__main"><span className="ac-row__title">{event.description ?? event.event_type}</span><span className="ac-row__meta">{formatDateShort(event.event_time)} · {event.reference_type ?? "sans référence"} · {event.reference_id?.slice(0, 8) ?? "—"}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className="ac-badge ac-badge--neutral">{event.status ?? "—"}</span><strong>{formatFCFA(event.amount)}</strong></div></div>)}</div>
      <div className="ac-flex ac-justify-between ac-mt-16"><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={offset === 0 || events.length === 0} onClick={() => onPage(offset - 50)}>Précédent</button><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={events.length < 50} onClick={() => onPage(offset + 50)}>Suivant</button></div>
    </div>}
  </>;
}

function ShopAccountingPanel({ analytics, events }: { analytics: ShopAccountingAnalytics; events: FinancialEvent[] }) {
  const totals = analytics.totals;
  const daily = analytics.daily ?? [];
  const maxSales = Math.max(1, ...daily.map((row) => Number(row.gross_sales)));
  const chartPoints = daily.map((row, index) => {
    const x = daily.length <= 1 ? 320 : 24 + (index / (daily.length - 1)) * 592;
    const y = 184 - (Number(row.gross_sales) / maxSales) * 150;
    return `${x},${y}`;
  }).join(" ");
  return <>
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-8" style={{ flexWrap: "wrap" }}>
      <div><h3 className="ac-section-title">Comptabilité des boutiques</h3><p className="ac-text-sm">Période glissante de 30 jours · lecture serveur sécurisée · détail par propriétaire.</p></div>
      <span className="ac-badge ac-badge--accent">{totals.approved_shop_count} boutique(s) active(s)</span>
    </div>
    <div className="ac-stat-grid ac-mb-16">
      <Metric label="Ventes boutiques" value={formatFCFA(totals.gross_sales)} tone="success" />
      <Metric label="Commissions Alliance" value={formatFCFA(totals.commission_amount)} />
      <Metric label="Net vendeurs" value={formatFCFA(totals.seller_net)} />
      <Metric label="Disponible vendeurs" value={formatFCFA(totals.wallet_available)} tone="success" />
      <Metric label="En cours de règlement" value={formatFCFA(totals.wallet_pending)} tone="warning" />
      <Metric label="Retraits payés" value={formatFCFA(totals.withdrawals_paid)} />
    </div>
    <div className="ac-grid-2 ac-mb-16">
      <div className="ac-card ac-card--pad">
        <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Volume des ventes</h3><p className="ac-text-sm">Évolution journalière des commandes réglées.</p></div><strong>{formatFCFA(maxSales)}<span className="ac-text-sm"> max/jour</span></strong></div>
        <svg className="ac-admin-line-chart" viewBox="0 0 640 220" role="img" aria-label="Évolution journalière des ventes boutiques">
          {[34, 84, 134, 184].map((y) => <line key={y} x1="24" x2="616" y1={y} y2={y} className="ac-chart-gridline" />)}
          {chartPoints && <polyline points={chartPoints} fill="none" className="ac-chart-line" />}
          {daily.map((row, index) => { const x = daily.length <= 1 ? 320 : 24 + (index / (daily.length - 1)) * 592; const y = 184 - (Number(row.gross_sales) / maxSales) * 150; return <circle key={row.day} cx={x} cy={y} r="3" className="ac-chart-point" />; })}
        </svg>
      </div>
      <div className="ac-card ac-card--pad"><h3 className="ac-section-title ac-mb-8">Position financière vendeur</h3><SummaryLines rows={[ ["Disponible immédiatement", formatFCFA(totals.wallet_available)], ["Règlements différés", formatFCFA(totals.wallet_pending)], ["Retraits en attente", formatFCFA(totals.withdrawals_pending)], ["Échecs de règlement", formatFCFA(totals.failed_payout_amount)], ["Retraits déjà payés", formatFCFA(totals.withdrawals_paid)] ]} /></div>
    </div>
    <div className="ac-card ac-card--pad">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Grand livre par boutique</h3><p className="ac-text-sm">Ventes brutes, commission CTO 80/20 selon la configuration serveur, net vendeur, soldes et retraits.</p></div><span className="ac-badge ac-badge--neutral">{analytics.shops.length} ligne(s)</span></div>
      <div className="ac-table-wrap"><table className="ac-table"><thead><tr><th>Boutique / propriétaire</th><th>Ventes</th><th>Commission</th><th>Net vendeur</th><th>Disponible</th><th>En cours</th><th>Retraits</th></tr></thead><tbody>{analytics.shops.length === 0 ? <tr><td colSpan={7}>Aucune comptabilité boutique sur la période.</td></tr> : analytics.shops.map((shop) => <tr key={shop.shop_id}><td><strong>{shop.shop_name}</strong><br /><span className="ac-text-sm">{shop.owner_name} · {Number(shop.commission_rate).toFixed(2)}% · {shop.paid_order_count} commande(s)</span></td><td>{formatFCFA(shop.gross_sales)}</td><td>{formatFCFA(shop.commission_amount)}</td><td><strong>{formatFCFA(shop.seller_net)}</strong></td><td>{formatFCFA(shop.wallet_available)}</td><td>{formatFCFA(shop.wallet_pending)}</td><td>{formatFCFA(shop.withdrawals_paid)}<br /><span className="ac-text-sm">{formatFCFA(shop.withdrawals_pending)} en attente</span></td></tr>)}</tbody></table></div>
    </div>
    <CommissionLedger events={events} />
  </>;
}

function CommissionLedger({ events }: { events: FinancialEvent[] }) {
  const rows = events.filter((event) => event.event_type === "shop_commission");
  return <div className="ac-card ac-card--pad ac-mt-16"><div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Journal des commissions boutique</h3><p className="ac-text-sm">Une ligne par vente confirmée, avec commande de référence et montant réellement enregistré.</p></div><span className="ac-badge ac-badge--success">{rows.length} écriture(s) récente(s)</span></div><div className="ac-table-wrap"><table className="ac-table"><thead><tr><th>Date</th><th>Écriture</th><th>Commande</th><th>Statut</th><th>Commission Alliance</th></tr></thead><tbody>{rows.length === 0 ? <tr><td colSpan={5}>Aucune écriture récente. La commission apparaît après la confirmation serveur de la livraison.</td></tr> : rows.map((event, index) => <tr key={`${event.reference_id}-${event.event_time}-${index}`}><td>{formatDateShort(event.event_time)}</td><td>{event.description ?? "Commission vente boutique"}</td><td>{event.reference_id?.slice(0, 8).toUpperCase() ?? "—"}</td><td><span className="ac-badge ac-badge--success">{event.status ?? "recorded"}</span></td><td><strong>{formatFCFA(event.amount)}</strong></td></tr>)}</tbody></table></div></div>;
}

function CourierPresenceTable({ rows, locations }: { rows: CourierPresenceOverview[]; locations: CourierGpsLocation[] }) {
  const counts = rows.reduce<Record<string, number>>((acc, row) => { acc[row.presence_state] = (acc[row.presence_state] ?? 0) + 1; return acc; }, {});
  const locationsByCourier = new Map(locations.map((location) => [location.courier_id, location]));
  const gpsFresh = rows.filter((row) => locationsByCourier.get(row.courier_id)?.gps_fresh === true).length;
  const online = rows.filter((row) => row.is_online).length;
  return <>
    <div className="ac-stat-grid ac-mb-16"><Metric label="Coursiers suivis" value={String(rows.length)} /><Metric label="En ligne" value={String(online)} tone="success" /><Metric label="Disponibles" value={String(counts.available ?? 0)} tone="success" /><Metric label="En livraison" value={String(counts.busy ?? 0)} /><Metric label="GPS récent (< 2 min)" value={`${gpsFresh} / ${rows.length}`} tone={gpsFresh === rows.length ? "success" : "warning"} /></div>
    <div className="ac-card ac-card--pad"><div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Tous les coursiers</h3><p className="ac-text-sm">Présence, dernière position connue et mission en cours.</p></div><span className="ac-badge ac-badge--accent">{rows.length} profil(s)</span></div><div className="ac-list">{rows.length === 0 && <div className="ac-empty"><div className="ac-empty__title">Aucun profil coursier trouvé</div></div>}{rows.map((row) => {
      const location = locationsByCourier.get(row.courier_id);
      const hasCoordinates = typeof location?.latitude === "number" && typeof location.longitude === "number";
      const fresh = location?.gps_fresh === true;
      return <div className="ac-row" key={row.courier_id}><div className="ac-row__main"><span className="ac-row__title">{row.full_name}</span><span className="ac-row__meta">{hasCoordinates ? `Position : ${location.latitude!.toFixed(5)}, ${location.longitude!.toFixed(5)}${location.accuracy_m !== null ? ` · précision ±${Math.round(location.accuracy_m)} m` : ""}` : "Aucune coordonnée GPS connue"}{row.last_seen_at ? ` · Dernier signal : ${formatDateShort(row.last_seen_at)}` : " · Jamais connecté"}{row.active_delivery_id ? ` · Mission #${row.active_delivery_id.slice(0, 8).toUpperCase()}` : ""}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${row.presence_state === "available" ? "ac-badge--success" : row.presence_state === "stale" ? "ac-badge--warning" : "ac-badge--neutral"}`}>{row.presence_state}</span>{!row.is_active && <span className="ac-badge ac-badge--neutral">Inactif</span>}<span className={`ac-badge ${fresh ? "ac-badge--success" : "ac-badge--warning"}`}>{fresh ? "GPS récent" : "GPS périmé"}</span><span className="ac-text-sm">{formatFCFA(row.wallet_balance)}</span></div></div>;
    })}</div></div>
  </>;
}

function SummaryCard({ title, children }: { title: string; children: ReactNode }) { return <div className="ac-card ac-card--pad"><h3 className="ac-section-title ac-mb-8">{title}</h3>{children}</div>; }
function SummaryLines({ rows }: { rows: Array<[string, string]> }) { return <div className="ac-list">{rows.length === 0 && <span className="ac-text-sm">Aucune donnée</span>}{rows.map(([label, value]) => <div className="ac-row" key={label}><span className="ac-row__main"><span className="ac-row__title">{label}</span></span><strong>{value}</strong></div>)}</div>; }
function Metric({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "success" | "warning" }) { return <div className="ac-stat-card"><div className={`ac-stat-card__value ${tone === "warning" ? "ac-text-warning" : tone === "success" ? "ac-text-success" : ""}`}>{value}</div><div className="ac-stat-card__label">{label}</div></div>; }
