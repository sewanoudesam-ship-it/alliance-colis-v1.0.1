import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import {
  getAdminFinancialOverview,
  listAdminCourierPresence,
  listAdminFinancialEvents,
  type CourierPresenceOverview,
  type FinancialEvent,
  type FinancialOverview,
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
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (mode === "courier_presence") {
        setPresence(await listAdminCourierPresence());
      } else {
        const [summary, page] = await Promise.all([
          getAdminFinancialOverview(),
          listAdminFinancialEvents(mode === "reconciliation" ? offset : 0),
        ]);
        setOverview(summary);
        setEvents(page);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger le contrôle administrateur.");
    } finally {
      setLoading(false);
    }
  }, [mode, offset]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const copy = modeCopy[mode];
  return (
    <section className="ac-control-center">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16">
        <div><h2 className="ac-section-title">{copy.title}</h2><p className="ac-text-sm">{copy.subtitle}</p></div>
        <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>
      </div>
      {error && <div className="ac-alert ac-alert--danger"><strong>Contrôle indisponible :</strong> {error}</div>}
      {loading && <div className="ac-skeleton" style={{ height: 180 }} />}
      {!loading && !error && mode !== "courier_presence" && overview && <FinancialSummary overview={overview} events={mode === "reconciliation" ? events : []} reconciliation={mode === "reconciliation"} offset={offset} onPage={(next) => setOffset(Math.max(0, next))} />}
      {!loading && !error && mode === "courier_presence" && <CourierPresenceTable rows={presence} />}
    </section>
  );
}

function FinancialSummary({ overview, events, reconciliation, offset, onPage }: { overview: FinancialOverview; events: FinancialEvent[]; reconciliation: boolean; offset: number; onPage: (offset: number) => void }) {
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
      <SummaryCard title="Répartition livraison"><SummaryLines rows={[["Frais facturés", formatFCFA(overview.delivery_split.delivery_fee)], ["Part coursiers", formatFCFA(overview.delivery_split.courier_amount)], ["Part Alliance", formatFCFA(overview.delivery_split.alliance_amount)]]} /></SummaryCard>
      <SummaryCard title="Retraits"><SummaryLines rows={overview.withdrawals.map((item) => [`${item.status} · ${item.request_count}`, formatFCFA(item.amount_total)])} /></SummaryCard>
      <SummaryCard title="Contrôles P0"><SummaryLines rows={[["Payés sans paid_at", String(overview.anomalies.paid_without_paid_at)], ["En attente > 24 h", String(overview.anomalies.pending_over_24h)], ["Payés sans commission", String(overview.anomalies.paid_without_commission)], ["Répartition incomplète", String(overview.anomalies.delivery_split_missing)]]} /></SummaryCard>
    </div>
    {reconciliation && <div className="ac-card ac-card--pad">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><h3 className="ac-section-title">Événements financiers</h3><p className="ac-text-sm">Lecture serveur, 50 lignes par page. Aucun solde n’est modifiable ici.</p></div><span className="ac-badge ac-badge--accent">Page {Math.floor(offset / 50) + 1}</span></div>
      <div className="ac-list">{events.length === 0 && <div className="ac-empty"><div className="ac-empty__title">Aucun événement sur la période</div></div>}{events.map((event, index) => <div className="ac-row" key={`${event.event_type}-${event.reference_id ?? "none"}-${event.event_time}-${index}`}><div className="ac-row__main"><span className="ac-row__title">{event.description ?? event.event_type}</span><span className="ac-row__meta">{formatDateShort(event.event_time)} · {event.reference_type ?? "sans référence"} · {event.reference_id?.slice(0, 8) ?? "—"}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className="ac-badge ac-badge--neutral">{event.status ?? "—"}</span><strong>{formatFCFA(event.amount)}</strong></div></div>)}</div>
      <div className="ac-flex ac-justify-between ac-mt-16"><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={offset === 0 || events.length === 0} onClick={() => onPage(offset - 50)}>Précédent</button><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={events.length < 50} onClick={() => onPage(offset + 50)}>Suivant</button></div>
    </div>}
  </>;
}

function CourierPresenceTable({ rows }: { rows: CourierPresenceOverview[] }) {
  const counts = rows.reduce<Record<string, number>>((acc, row) => { acc[row.presence_state] = (acc[row.presence_state] ?? 0) + 1; return acc; }, {});
  return <>
    <div className="ac-stat-grid ac-mb-16"><Metric label="Coursiers" value={String(rows.length)} /><Metric label="Disponibles" value={String(counts.available ?? 0)} tone="success" /><Metric label="Occupés" value={String(counts.busy ?? 0)} /><Metric label="GPS obsolète" value={String(counts.stale ?? 0)} tone={(counts.stale ?? 0) > 0 ? "warning" : "success"} /></div>
    <div className="ac-card ac-card--pad"><div className="ac-list">{rows.length === 0 && <div className="ac-empty"><div className="ac-empty__title">Aucun profil coursier trouvé</div></div>}{rows.map((row) => <div className="ac-row" key={row.courier_id}><div className="ac-row__main"><span className="ac-row__title">{row.full_name}</span><span className="ac-row__meta">{row.last_seen_at ? `Dernière présence : ${formatDateShort(row.last_seen_at)}` : "Aucune présence enregistrée"}{row.active_delivery_id ? ` · Mission #${row.active_delivery_id.slice(0, 8).toUpperCase()}` : ""}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${row.presence_state === "available" ? "ac-badge--success" : row.presence_state === "stale" ? "ac-badge--warning" : "ac-badge--neutral"}`}>{row.presence_state}</span><span className="ac-text-sm">{formatFCFA(row.wallet_balance)}</span></div></div>)}</div></div>
  </>;
}

function SummaryCard({ title, children }: { title: string; children: ReactNode }) { return <div className="ac-card ac-card--pad"><h3 className="ac-section-title ac-mb-8">{title}</h3>{children}</div>; }
function SummaryLines({ rows }: { rows: Array<[string, string]> }) { return <div className="ac-list">{rows.length === 0 && <span className="ac-text-sm">Aucune donnée</span>}{rows.map(([label, value]) => <div className="ac-row" key={label}><span className="ac-row__main"><span className="ac-row__title">{label}</span></span><strong>{value}</strong></div>)}</div>; }
function Metric({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "success" | "warning" }) { return <div className="ac-stat-card"><div className={`ac-stat-card__value ${tone === "warning" ? "ac-text-warning" : tone === "success" ? "ac-text-success" : ""}`}>{value}</div><div className="ac-stat-card__label">{label}</div></div>; }
