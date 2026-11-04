import { useMemo, useState } from "react";
import type { AdminConfirmedOrderPayment } from "../../services/adminControlService";
import type { LogisticsQueueItem, Order } from "../../types";
import { formatFCFA } from "../../utils/format";

type TimeRange = "today" | "week" | "month";

const STATUS_LABELS: Record<string, string> = {
  pending: "En attente",
  payment_pending: "Paiement en attente",
  paid: "Payées",
  preparing: "En préparation",
  in_delivery: "En livraison",
  delivered: "Livrées",
  completed: "Terminées",
  cancelled: "Annulées",
};

function countByStatus(orders: Order[]) {
  return orders.reduce<Record<string, number>>((result, order) => {
    result[order.status] = (result[order.status] ?? 0) + 1;
    return result;
  }, {});
}

function getPeriodStart(now: Date, range: TimeRange) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range === "today") return start;
  if (range === "week") {
    const day = start.getDay();
    const mondayOffset = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - mondayOffset);
    return start;
  }
  start.setDate(1);
  return start;
}

function buildActivity(orders: Order[], start: Date, end: Date, points = 7) {
  const periodStart = start.getTime();
  const periodEnd = end.getTime();
  const span = Math.max(periodEnd - periodStart, 24 * 60 * 60 * 1000);
  const bucketSize = span / points;
  return Array.from({ length: points }, (_, index) => {
    const lower = periodStart + index * bucketSize;
    const upper = index === points - 1 ? periodEnd + 1 : periodStart + (index + 1) * bucketSize;
    return orders.filter((order) => {
      const created = new Date(order.created_at).getTime();
      return created >= lower && created < upper;
    }).length;
  });
}

function linePath(values: number[], width: number, height: number, padding: number) {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? (width - padding * 2) / (values.length - 1) : 0;
  return values.map((value, index) => {
    const x = padding + index * step;
    const y = height - padding - (value / max) * (height - padding * 2);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}

type Props = {
  orders: Order[];
  logisticsQueue: LogisticsQueueItem[];
  confirmedPayments: AdminConfirmedOrderPayment[] | null;
  updatedAt: Date | null;
};

export default function AdminAnalytics({ orders, logisticsQueue, confirmedPayments, updatedAt }: Props) {
  const [range, setRange] = useState<TimeRange>("month");
  const now = useMemo(() => updatedAt ?? new Date(), [updatedAt]);
  const periodStart = useMemo(() => getPeriodStart(now, range), [now, range]);
  const filteredOrders = useMemo(() => orders.filter((order) => {
    const created = new Date(order.created_at).getTime();
    return created >= periodStart.getTime() && created <= now.getTime();
  }), [orders, periodStart, now]);
  const filteredOrderIds = useMemo(() => new Set(filteredOrders.map((order) => order.id)), [filteredOrders]);
  const filteredQueue = logisticsQueue.filter((item) => filteredOrderIds.has(item.order_id));
  const statuses = countByStatus(filteredOrders);
  const periodEnd = new Date(now);
  const activity = buildActivity(filteredOrders, periodStart, periodEnd);
  const confirmedPeriodPayments = confirmedPayments?.filter((payment) => filteredOrderIds.has(payment.order_id)) ?? null;
  const paidOrders = confirmedPeriodPayments?.length ?? null;
  const deliveredOrders = filteredOrders.filter((order) => ["delivered", "completed"].includes(order.status)).length;
  const blockers = filteredQueue.filter((item) => item.blocker_code).length;
  const total = filteredOrders.length;
  const volume = confirmedPeriodPayments?.reduce((sum, payment) => sum + payment.paid_amount, 0) ?? null;
  const conversion = total > 0 && paidOrders !== null ? Math.round((paidOrders / total) * 100) : null;
  const deliveryRate = total > 0 ? Math.round((deliveredOrders / total) * 100) : 0;
  const maxStatusCount = Math.max(1, ...Object.values(statuses));
  const stageCounts = filteredQueue.reduce<Record<string, number>>((result, item) => {
    result[item.stage] = (result[item.stage] ?? 0) + 1;
    return result;
  }, {});
  const stageEntries = Object.entries(stageCounts).slice(0, 5);
  const periodLabel = range === "today" ? "Aujourd’hui" : range === "week" ? "Cette semaine" : "Ce mois";

  return (
    <section className="ac-admin-analytics" aria-label="Analytics opérationnelles">
      <div className="ac-admin-analytics__header">
        <div>
          <p className="ac-eyebrow">Centre de pilotage</p>
          <h2 className="ac-section-title">Performance opérationnelle</h2>
          <p className="ac-text-sm">Données réelles filtrées sur la période sélectionnée.</p>
        </div>
        <div className="ac-admin-analytics__controls">
          <div className="ac-admin-range" role="group" aria-label="Période des analytics">
            {([ ["today", "Aujourd’hui"], ["week", "Cette semaine"], ["month", "Ce mois"] ] as const).map(([value, label]) => <button key={value} type="button" className={range === value ? "is-active" : ""} onClick={() => setRange(value)}>{label}</button>)}
          </div>
          <div className="ac-admin-analytics__refresh" aria-live="polite"><span className="ac-admin-analytics__pulse" />Actualisé {updatedAt ? updatedAt.toLocaleTimeString("fr-FR") : "—"} · automatique 30 s</div>
        </div>
      </div>

      <div className="ac-admin-kpi-grid">
        <div className="ac-admin-kpi"><span>Ventes encaissées</span><strong>{volume === null ? "—" : formatFCFA(volume)}</strong><small>{paidOrders === null ? "État comptable indisponible" : `${paidOrders} paiement(s) confirmé(s) sur ${total} commande(s) chargée(s)`}</small></div>
        <div className="ac-admin-kpi"><span>Conversion paiement</span><strong>{conversion === null ? "—" : `${conversion}%`}</strong><small>{paidOrders === null ? "État comptable indisponible" : `${paidOrders} paiement(s) confirmé(s)`}</small></div>
        <div className="ac-admin-kpi"><span>Taux livré</span><strong>{deliveryRate}%</strong><small>{deliveredOrders} commande(s) terminée(s)</small></div>
        <div className={`ac-admin-kpi ${blockers > 0 ? "is-warning" : "is-positive"}`}><span>Blocages opérationnels</span><strong>{blockers}</strong><small>{blockers > 0 ? "Action administrateur requise" : "Aucun blocage signalé"}</small></div>
      </div>

      <div className="ac-admin-chart-grid">
        <div className="ac-card ac-card--pad ac-admin-chart-card">
          <div className="ac-admin-chart-card__heading"><div><h3>Activité des commandes</h3><p>{periodLabel} · répartition chronologique</p></div><strong>{filteredOrders.length}</strong></div>
          <svg className="ac-admin-line-chart" viewBox="0 0 640 220" role="img" aria-label="Courbe de l'activité des commandes">
            <defs><linearGradient id="ac-activity-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#e4590f" stopOpacity=".28" /><stop offset="100%" stopColor="#e4590f" stopOpacity="0" /></linearGradient></defs>
            {[45, 95, 145, 195].map((y) => <line key={y} x1="28" x2="620" y1={y} y2={y} className="ac-chart-gridline" />)}
            <path d={`${linePath(activity, 640, 220, 28)} L612 196 L28 196 Z`} fill="url(#ac-activity-fill)" />
            <path d={linePath(activity, 640, 220, 28)} className="ac-chart-line" />
            {activity.map((value, index) => {
              const max = Math.max(1, ...activity);
              const x = 28 + index * ((640 - 56) / (activity.length - 1));
              const y = 220 - 28 - (value / max) * (220 - 56);
              return <circle key={`${index}-${value}`} cx={x} cy={y} r="4" className="ac-chart-point"><title>{value} commande(s)</title></circle>;
            })}
          </svg>
          <div className="ac-admin-chart-legend"><span><i className="ac-legend-dot ac-legend-dot--brand" />Commandes créées</span><span>Source : orders</span></div>
        </div>

        <div className="ac-card ac-card--pad ac-admin-chart-card">
          <div className="ac-admin-chart-card__heading"><div><h3>Répartition des statuts</h3><p>{periodLabel} · état du portefeuille</p></div></div>
          <div className="ac-admin-status-bars">
            {Object.entries(statuses).length === 0 && <p className="ac-text-sm">Aucune donnée disponible.</p>}
            {Object.entries(statuses).map(([status, count]) => <div key={status} className="ac-admin-status-row"><div><span>{STATUS_LABELS[status] ?? status}</span><strong>{count}</strong></div><div className="ac-admin-status-track"><span style={{ width: `${(count / maxStatusCount) * 100}%` }} /></div></div>)}
          </div>
          <div className="ac-admin-chart-legend"><span><i className="ac-legend-dot ac-legend-dot--dark" />Statut métier</span><span>Mise à jour live</span></div>
        </div>
      </div>

      <div className="ac-card ac-card--pad ac-admin-funnel-card">
        <div className="ac-admin-chart-card__heading"><div><h3>File logistique</h3><p>{periodLabel} · étapes remontées par le serveur</p></div><strong>{filteredQueue.length}</strong></div>
        <div className="ac-admin-stage-grid">
          {stageEntries.length === 0 && <p className="ac-text-sm">Aucune commande active dans la file.</p>}
          {stageEntries.map(([stage, count]) => <div key={stage} className="ac-admin-stage"><span>{stage.replaceAll("_", " ")}</span><strong>{count}</strong><div className="ac-admin-stage__bar"><span style={{ width: `${Math.min(100, (count / Math.max(1, filteredQueue.length)) * 100)}%` }} /></div></div>)}
        </div>
      </div>
    </section>
  );
}
