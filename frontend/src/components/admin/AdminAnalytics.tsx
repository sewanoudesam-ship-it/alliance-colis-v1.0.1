import { useMemo, useState } from "react";
import type { AdminConfirmedOrderPayment } from "../../services/adminControlService";
import type { LogisticsQueueItem, Order } from "../../types";
import { formatFCFA } from "../../utils/format";
import { buildAdminReportData, exportAdminReportExcel, exportAdminReportPdf, exportAdminReportWord } from "../../services/adminReportExportService";

type TimeRange = "7d" | "30d" | "90d" | "year";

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

const STATUS_COLORS = ["#1769e0", "#12a86b", "#e04444", "#f28c28", "#7c5ce6", "#66809c"];

function countByStatus(orders: Order[]) {
  return orders.reduce<Record<string, number>>((result, order) => {
    result[order.status] = (result[order.status] ?? 0) + 1;
    return result;
  }, {});
}

function getPeriodStart(now: Date, range: TimeRange) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range === "year") {
    start.setFullYear(start.getFullYear() - 1);
    return start;
  }
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  start.setDate(start.getDate() - (days - 1));
  return start;
}

function buildActivity(orders: Order[], start: Date, end: Date, points = 8) {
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
  const [range, setRange] = useState<TimeRange>("30d");
  const [reportFrom, setReportFrom] = useState(() => { const date = new Date(); date.setDate(1); return date.toISOString().slice(0, 10); });
  const [reportTo, setReportTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [exporting, setExporting] = useState<"pdf" | "word" | "excel" | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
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
  const statusTotal = Math.max(1, Object.values(statuses).reduce((sum, value) => sum + value, 0));
  const statusGradient = Object.entries(statuses).reduce((parts, [, count], index) => {
    const start = parts.end;
    const end = start + (count / statusTotal) * 100;
    parts.values.push(`${STATUS_COLORS[index % STATUS_COLORS.length]} ${start.toFixed(2)}% ${end.toFixed(2)}%`);
    parts.end = end;
    return parts;
  }, { values: [] as string[], end: 0 });
  const periodLabel = range === "7d" ? "7 derniers jours" : range === "30d" ? "30 derniers jours" : range === "90d" ? "90 derniers jours" : "12 derniers mois";
  const chartPath = linePath(activity, 640, 220, 28);
  const reportData = useMemo(() => buildAdminReportData(orders, confirmedPayments, logisticsQueue, reportFrom, reportTo), [orders, confirmedPayments, logisticsQueue, reportFrom, reportTo]);
  const runExport = async (format: "pdf" | "word" | "excel") => {
    setReportError(null);
    if (reportFrom > reportTo) { setReportError("La date de début doit être antérieure ou égale à la date de fin."); return; }
    setExporting(format);
    try {
      if (format === "pdf") await exportAdminReportPdf(reportData);
      if (format === "excel") await exportAdminReportExcel(reportData);
      if (format === "word") await exportAdminReportWord(reportData);
    } catch (error) {
      setReportError(error instanceof Error ? error.message : "Impossible de générer le rapport.");
    } finally { setExporting(null); }
  };

  return (
    <section className="ac-admin-analytics" aria-label="Analyse réelle de la plateforme">
      <div className="ac-admin-analytics__header">
        <div>
          <p className="ac-eyebrow">Centre de pilotage</p>
          <h2 className="ac-section-title">Performance de la plateforme</h2>
          <p className="ac-text-sm">Données réelles Supabase, filtrées sur la période sélectionnée.</p>
        </div>
        <div className="ac-admin-analytics__controls">
          <div className="ac-admin-range" role="group" aria-label="Période des analytics">
            {([ ["7d", "7j"], ["30d", "30j"], ["90d", "90j"], ["year", "1 an"] ] as const).map(([value, label]) => <button key={value} type="button" className={range === value ? "is-active" : ""} onClick={() => setRange(value)}>{label}</button>)}
          </div>
          <div className="ac-admin-analytics__refresh" aria-live="polite"><span className="ac-admin-analytics__pulse" />Actualisé {updatedAt ? updatedAt.toLocaleTimeString("fr-FR") : "—"} · automatique 30 s</div>
        </div>
      </div>

      <div className="ac-admin-kpi-grid">
        <article className="ac-admin-kpi ac-admin-kpi--revenue"><div className="ac-admin-kpi__top"><span>Ventes encaissées</span><i aria-hidden="true">↗</i></div><strong>{volume === null ? "—" : formatFCFA(volume)}</strong><small>{paidOrders === null ? "État comptable indisponible" : `${paidOrders} paiement(s) confirmé(s)`}</small></article>
        <article className="ac-admin-kpi ac-admin-kpi--orders"><div className="ac-admin-kpi__top"><span>Commandes</span><i aria-hidden="true">▣</i></div><strong>{total}</strong><small>{periodLabel} · source orders</small></article>
        <article className="ac-admin-kpi ac-admin-kpi--delivery"><div className="ac-admin-kpi__top"><span>Taux livré</span><i aria-hidden="true">⇢</i></div><strong>{deliveryRate}%</strong><small>{deliveredOrders} commande(s) livrée(s)</small></article>
        <article className={`ac-admin-kpi ac-admin-kpi--blockers ${blockers > 0 ? "is-warning" : "is-positive"}`}><div className="ac-admin-kpi__top"><span>Blocages opérationnels</span><i aria-hidden="true">!</i></div><strong>{blockers}</strong><small>{blockers > 0 ? "Action administrateur requise" : "Aucun blocage signalé"}</small></article>
      </div>

      <article className="ac-card ac-card--pad ac-admin-report-card">
        <div className="ac-admin-report-card__intro">
          <div><p className="ac-eyebrow">Rapports administratifs</p><h3>Exporter les mouvements de la plateforme</h3><p className="ac-text-sm">Choisissez une période. Les exports utilisent exclusivement les commandes, paiements confirmés et étapes logistiques réellement chargés.</p></div>
          <div className="ac-admin-report-card__brand-mark" aria-hidden="true">AC</div>
        </div>
        <div className="ac-admin-report-card__controls">
          <label><span>Date de début</span><input type="date" value={reportFrom} max={reportTo} onChange={(event) => setReportFrom(event.target.value)} /></label>
          <span className="ac-admin-report-card__arrow" aria-hidden="true">→</span>
          <label><span>Date de fin</span><input type="date" value={reportTo} min={reportFrom} onChange={(event) => setReportTo(event.target.value)} /></label>
          <div className="ac-admin-report-card__count"><strong>{reportData.rows.length}</strong><span>mouvement(s)</span></div>
        </div>
        <div className="ac-admin-report-card__actions">
          <button type="button" className="ac-admin-report-action ac-admin-report-action--pdf" onClick={() => void runExport("pdf")} disabled={exporting !== null}><span aria-hidden="true">PDF</span>{exporting === "pdf" ? "Génération…" : "Télécharger PDF"}</button>
          <button type="button" className="ac-admin-report-action ac-admin-report-action--word" onClick={() => void runExport("word")} disabled={exporting !== null}><span aria-hidden="true">W</span>{exporting === "word" ? "Génération…" : "Télécharger Word"}</button>
          <button type="button" className="ac-admin-report-action ac-admin-report-action--excel" onClick={() => void runExport("excel")} disabled={exporting !== null}><span aria-hidden="true">X</span>{exporting === "excel" ? "Génération…" : "Télécharger Excel"}</button>
        </div>
        {reportError && <p className="ac-admin-report-card__error" role="alert">{reportError}</p>}
      </article>

      <div className="ac-admin-chart-grid">
        <article className="ac-card ac-card--pad ac-admin-chart-card">
          <div className="ac-admin-chart-card__heading"><div><h3>Activité des commandes</h3><p>{periodLabel} · répartition chronologique</p></div><strong>{total}</strong></div>
          <svg className="ac-admin-line-chart" viewBox="0 0 640 220" role="img" aria-label="Courbe de l'activité réelle des commandes">
            <defs><linearGradient id="ac-activity-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#1769e0" stopOpacity=".24" /><stop offset="100%" stopColor="#1769e0" stopOpacity="0" /></linearGradient></defs>
            {[45, 95, 145, 195].map((y) => <line key={y} x1="28" x2="620" y1={y} y2={y} className="ac-chart-gridline" />)}
            <path d={`${chartPath} L612 196 L28 196 Z`} fill="url(#ac-activity-fill)" />
            <path d={chartPath} className="ac-chart-line" />
            {activity.map((value, index) => {
              const max = Math.max(1, ...activity);
              const x = 28 + index * ((640 - 56) / (activity.length - 1));
              const y = 220 - 28 - (value / max) * (220 - 56);
              return <circle key={`${index}-${value}`} cx={x} cy={y} r="4" className="ac-chart-point"><title>{value} commande(s)</title></circle>;
            })}
          </svg>
          <div className="ac-admin-chart-legend"><span><i className="ac-legend-dot ac-legend-dot--blue" />Commandes créées</span><span>Source : orders</span></div>
        </article>

        <article className="ac-card ac-card--pad ac-admin-chart-card ac-admin-status-card">
          <div className="ac-admin-chart-card__heading"><div><h3>Commandes par statut</h3><p>{periodLabel} · état métier réel</p></div><strong>{total}</strong></div>
          <div className="ac-admin-status-layout">
            <div className="ac-admin-donut" style={{ background: statusGradient.values.length ? `conic-gradient(${statusGradient.values.join(", ")})` : "#e8eef6" }}><span>{total}<small>Total</small></span></div>
            <div className="ac-admin-status-bars">{Object.entries(statuses).length === 0 && <p className="ac-text-sm">Aucune donnée disponible.</p>}{Object.entries(statuses).map(([status, count], index) => <div key={status} className="ac-admin-status-row"><div><span><i style={{ background: STATUS_COLORS[index % STATUS_COLORS.length] }} />{STATUS_LABELS[status] ?? status}</span><strong>{count}</strong></div><div className="ac-admin-status-track"><span style={{ width: `${(count / Math.max(1, ...Object.values(statuses))) * 100}%`, background: STATUS_COLORS[index % STATUS_COLORS.length] }} /></div></div>)}</div>
          </div>
          <div className="ac-admin-chart-legend"><span><i className="ac-legend-dot ac-legend-dot--blue" />Statut métier</span><span>Mise à jour réelle</span></div>
        </article>
      </div>

      <article className="ac-card ac-card--pad ac-admin-funnel-card">
        <div className="ac-admin-chart-card__heading"><div><h3>File logistique</h3><p>{periodLabel} · étapes remontées par le serveur</p></div><strong>{filteredQueue.length}</strong></div>
        <div className="ac-admin-stage-grid">{filteredQueue.length === 0 && <p className="ac-text-sm">Aucune commande active dans la file.</p>}{Object.entries(filteredQueue.reduce<Record<string, number>>((result, item) => { result[item.stage] = (result[item.stage] ?? 0) + 1; return result; }, {})).slice(0, 5).map(([stage, count]) => <div key={stage} className="ac-admin-stage"><span>{stage.replaceAll("_", " ")}</span><strong>{count}</strong><div className="ac-admin-stage__bar"><span style={{ width: `${Math.min(100, (count / Math.max(1, filteredQueue.length)) * 100)}%` }} /></div></div>)}</div>
      </article>

      <div className="ac-admin-overview-footer">
        <article className="ac-admin-mini-stat"><span>Commandes chargées</span><strong>{total}</strong><small>Dans la période sélectionnée</small></article>
        <article className="ac-admin-mini-stat"><span>Conversion paiement</span><strong>{conversion === null ? "—" : `${conversion}%`}</strong><small>{paidOrders === null ? "État comptable indisponible" : "Paiements confirmés / commandes"}</small></article>
        <article className="ac-admin-mini-stat"><span>File opérationnelle</span><strong>{logisticsQueue.length}</strong><small>{blockers} blocage(s) signalé(s)</small></article>
      </div>
    </section>
  );
}
