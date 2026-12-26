import { useCallback, useEffect, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import { activateReferralCampaign, closeReferralCampaign, loadReferralAdminSnapshot, resolveReferralAnomaly, updateReferralRateRule, type ReferralAdminSnapshot } from "../../services/referralAdminService";
import type { ReferralDataset } from "../../services/referralTypes";

const PAGE_SIZE = 50;

function shortId(value: string | null | undefined) { return value ? `#${value.slice(0, 8).toUpperCase()}` : "—"; }
function dateLabel(value: string | null | undefined) { return value ? formatDateShort(value) : "—"; }
function count<T>(data: { available: boolean; total: number | null; items: T[] }) { return data.available ? data.total ?? data.items.length : "—"; }
function statusClass(status: string) { return ["active", "released", "resolved", "recovered"].includes(status) ? "ac-badge--success" : ["open", "pending", "held", "under_review"].includes(status) ? "ac-badge--warning" : "ac-badge--neutral"; }

function DatasetUnavailable({ dataset }: { dataset: { available: boolean; error?: string } }) {
  if (dataset.available) return null;
  return <div className="ac-alert ac-alert--info" role="status"><strong>Fonction backend non disponible.</strong><span className="ac-block ac-text-sm ac-mt-8">{dataset.error ?? "Les données ne sont pas accessibles pour cet espace."}</span></div>;
}

function Pager({ dataset, onPrevious, onNext }: { dataset: ReferralDataset<unknown>; onPrevious: () => void; onNext: () => void }) {
  if (!dataset.available || (dataset.offset === 0 && !dataset.hasMore)) return null;
  const first = dataset.total === 0 ? 0 : dataset.offset + 1;
  const last = dataset.offset + dataset.items.length;
  return <div className="ac-flex ac-justify-between ac-items-center ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}><span className="ac-text-sm">Affichage {first}–{last}{dataset.total != null ? ` sur ${dataset.total}` : ""}</span><div className="ac-flex ac-gap-8"><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={onPrevious} disabled={dataset.offset === 0}>Précédent</button><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={onNext} disabled={!dataset.hasMore}>Suivant</button></div></div>;
}

export default function AdminReferrals() {
  const [snapshot, setSnapshot] = useState<ReferralAdminSnapshot | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const load = useCallback(async (nextPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const offset = nextPage * PAGE_SIZE;
      setSnapshot(await loadReferralAdminSnapshot({
        members: offset,
        network: offset,
        ledger: offset,
        wallets: offset,
        walletTransactions: offset,
        releaseQueue: offset,
        anomalies: offset,
        receivables: offset,
        archive: offset,
      }));
      setPage(nextPage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger les données de parrainage pour le moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleRateUpdate(rule: ReferralAdminSnapshot["rates"]["items"][number]) {
    const direct = Number(window.prompt(`Nouveau taux direct pour ${rule.category} (0 à 100) :`, String(rule.direct_rate)));
    const indirect = Number(window.prompt(`Nouveau taux indirect pour ${rule.category} (total maximum 100) :`, String(rule.indirect_rate)));
    const reason = window.prompt("Motif obligatoire de la modification :")?.trim() ?? "";
    if (!Number.isFinite(direct) || !Number.isFinite(indirect) || direct < 0 || indirect < 0 || direct + indirect > 100 || reason.length < 5) {
      setError("Modification refusée : taux invalides ou motif de moins de 5 caractères.");
      return;
    }
    if (!window.confirm("Confirmez-vous la modification de cette règle ? L’action sera enregistrée dans l’audit.")) return;
    setBusyAction(`rate:${rule.category}`); setError(null); setActionMessage(null);
    const result = await updateReferralRateRule({ category: rule.category, directRate: direct, indirectRate: indirect, calculationBasis: rule.calculation_basis, fundingSource: rule.funding_source, reason });
    setBusyAction(null);
    if (!result.success) { setError(result.error ?? "La règle n’a pas été modifiée."); return; }
    setActionMessage("Règle de taux mise à jour et journalisée.");
    await load(page);
  }

  async function handleCampaignAction(campaign: ReferralAdminSnapshot["campaigns"]["items"][number], action: "activate" | "close") {
    const reason = action === "close" ? window.prompt("Motif obligatoire de clôture :")?.trim() ?? "" : "";
    if (action === "close" && reason.length < 5) { setError("La clôture exige un motif d’au moins 5 caractères."); return; }
    if (!window.confirm(action === "activate" ? `Activer la campagne ${campaign.code} ?` : `Clôturer définitivement la campagne ${campaign.code} ?`)) return;
    setBusyAction(`campaign:${campaign.id}`); setError(null); setActionMessage(null);
    const result = action === "activate" ? await activateReferralCampaign(campaign.id) : await closeReferralCampaign(campaign.id, reason);
    setBusyAction(null);
    if (!result.success) { setError(result.error ?? "L’action sur la campagne a échoué."); return; }
    setActionMessage(action === "activate" ? "Campagne activée et événement journalisé." : "Campagne clôturée et événement journalisé.");
    await load(page);
  }

  async function handleAnomalyAction(anomaly: ReferralAdminSnapshot["anomalies"]["items"][number]) {
    const resolutionNote = window.prompt("Note obligatoire de résolution (minimum 5 caractères) :")?.trim() ?? "";
    if (resolutionNote.length < 5) { setError("La note de résolution est obligatoire."); return; }
    if (!window.confirm("Marquer cette anomalie comme résolue ? L’opération sera auditée.")) return;
    setBusyAction(`anomaly:${anomaly.id}`); setError(null); setActionMessage(null);
    const result = await resolveReferralAnomaly(anomaly.id, "resolved", resolutionNote);
    setBusyAction(null);
    if (!result.success) { setError(result.error ?? "L’anomalie n’a pas été résolue."); return; }
    setActionMessage("Anomalie résolue et décision auditée.");
    await load(page);
  }

  useEffect(() => {
    const task = window.setTimeout(() => { void load(0); }, 0);
    return () => window.clearTimeout(task);
  }, [load]);

  const unavailable = snapshot ? Object.values(snapshot).filter((item) => !item.available).length : 0;
  return <section aria-labelledby="admin-referral-title">
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Supervision · configuration · finances · audit</p><h2 id="admin-referral-title" className="ac-section-title">Centre de contrôle du parrainage</h2><p className="ac-text-sm">Les données sont affichées depuis les services et RPC existants. Aucune écriture financière n’est simulée par l’interface.</p></div><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load(page)} disabled={loading}>Actualiser</button></div>
    {error && <div className="ac-alert ac-alert--danger" role="alert">{error}<button className="ac-btn ac-btn--outline ac-btn--sm" style={{ marginLeft: 12 }} type="button" onClick={() => void load(page)}>Réessayer</button></div>}
    {actionMessage && <div className="ac-alert ac-alert--success" role="status">{actionMessage}</div>}
    {snapshot && unavailable > 0 && <div className="ac-alert ac-alert--info">{unavailable} source(s) backend ne sont pas disponibles. Les valeurs « — » ne représentent pas zéro.</div>}
    {loading ? <div className="ac-skeleton" style={{ height: 240 }} /> : snapshot && <>
      <div className="ac-stat-grid ac-mb-8"><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.members)}</div><div className="ac-stat-card__label">Codes membres</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.network)}</div><div className="ac-stat-card__label">Relations</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.ledger)}</div><div className="ac-stat-card__label">Écritures ledger</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.anomalies)}</div><div className="ac-stat-card__label">Anomalies</div></div></div>

      <section className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Configuration du programme</h3><h4 className="ac-mt-8">Règles de taux</h4><DatasetUnavailable dataset={snapshot.rates} />{snapshot.rates.available && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Catégorie</th><th>Direct</th><th>Indirect</th><th>Base</th><th>Financement</th><th>Statut</th><th>Action</th></tr></thead><tbody>{snapshot.rates.items.map((rule) => <tr key={rule.category}><td><strong>{rule.category}</strong></td><td>{rule.direct_rate}%</td><td>{rule.indirect_rate}%</td><td>{rule.calculation_basis}</td><td>{rule.funding_source}</td><td><span className={`ac-badge ${rule.active ? "ac-badge--success" : "ac-badge--neutral"}`}>{rule.active ? "Active" : "Inactive"}</span></td><td><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" disabled={busyAction !== null} onClick={() => void handleRateUpdate(rule)}>Modifier avec audit</button></td></tr>)}</tbody></table></div>}
        <h4 className="ac-mt-16">Campagnes</h4><DatasetUnavailable dataset={snapshot.campaigns} />{snapshot.campaigns.available && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Code</th><th>Nom</th><th>Statut</th><th>Bonus</th><th>Début</th><th>Clôture</th><th>Action</th></tr></thead><tbody>{snapshot.campaigns.items.map((campaign) => <tr key={campaign.id}><td><strong>{campaign.code}</strong></td><td>{campaign.name}</td><td><span className={`ac-badge ${statusClass(campaign.status)}`}>{campaign.status}</span></td><td>{campaign.bonus_rate}%</td><td>{dateLabel(campaign.starts_at)}</td><td>{dateLabel(campaign.closes_at)}</td><td><div className="ac-flex ac-gap-8">{campaign.status === "draft" && <button className="ac-btn ac-btn--primary ac-btn--sm" type="button" disabled={busyAction !== null} onClick={() => void handleCampaignAction(campaign, "activate")}>Activer</button>}{campaign.status === "active" && <button className="ac-btn ac-btn--danger ac-btn--sm" type="button" disabled={busyAction !== null} onClick={() => void handleCampaignAction(campaign, "close")}>Clôturer</button>}</div></td></tr>)}</tbody></table></div>}
      </section>

      <section className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Réseau de parrainage</h3><p className="ac-text-sm">Membres : {count(snapshot.members)} · relations : {count(snapshot.network)}.</p><DatasetUnavailable dataset={snapshot.members} />{snapshot.members.available && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Code</th><th>Utilisateur</th><th>Rôles</th><th>Statut</th><th>Créé le</th></tr></thead><tbody>{snapshot.members.items.map((member) => <tr key={member.id}><td><strong>{member.code}</strong></td><td>{member.profile?.full_name ?? shortId(member.user_id)}</td><td>{member.profile?.roles?.join(", ") ?? "—"}</td><td>{member.profile ? member.profile.is_active ? "Actif" : "Inactif" : "Non disponible"}</td><td>{dateLabel(member.created_at)}</td></tr>)}</tbody></table></div>}<Pager dataset={snapshot.members} onPrevious={() => void load(Math.max(0, page - 1))} onNext={() => void load(page + 1)} /></section>

      <section className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Ledger et opérations financières</h3><p className="ac-text-sm">Ledger : {count(snapshot.ledger)} · wallets : {count(snapshot.wallets)} · mouvements : {count(snapshot.walletTransactions)} · file de libération : {count(snapshot.releaseQueue)}.</p><DatasetUnavailable dataset={snapshot.ledger} />{snapshot.ledger.available && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Source</th><th>Bénéficiaire</th><th>Niveau</th><th>Catégorie</th><th>Base</th><th>Montant</th><th>Statut</th></tr></thead><tbody>{snapshot.ledger.items.map((row) => <tr key={row.id}><td>{row.source_type} · {shortId(row.source_id)}</td><td>{shortId(row.beneficiary_user_id)}</td><td>{row.referral_level}</td><td>{row.category}</td><td>{formatFCFA(Number(row.base_amount))}</td><td>{formatFCFA(Number(row.calculated_amount))}</td><td><span className={`ac-badge ${statusClass(row.calculation_status)}`}>{row.calculation_status}</span></td></tr>)}</tbody></table></div>}<Pager dataset={snapshot.ledger} onPrevious={() => void load(Math.max(0, page - 1))} onNext={() => void load(page + 1)} /><div className="ac-alert ac-alert--info ac-mt-8">Les opérations de libération, rejet ou correction financière ne sont pas exécutées depuis cet écran. Fonction backend non disponible dans ce parcours visuel.</div></section>

      <section className="ac-card ac-card--pad"><h3 className="ac-section-title">Anomalies, créances et audit</h3><p className="ac-text-sm">Anomalies : {count(snapshot.anomalies)} · créances : {count(snapshot.receivables)} · archive : {count(snapshot.archive)}.</p><DatasetUnavailable dataset={snapshot.anomalies} />{snapshot.anomalies.available && snapshot.anomalies.items.length > 0 && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Anomalie</th><th>Sévérité</th><th>Statut</th><th>Campagne</th><th>Créée le</th><th>Action</th></tr></thead><tbody>{snapshot.anomalies.items.map((anomaly) => <tr key={anomaly.id}><td>{anomaly.anomaly_type}</td><td>{anomaly.severity}</td><td><span className={`ac-badge ${statusClass(anomaly.status)}`}>{anomaly.status}</span></td><td>{shortId(anomaly.campaign_id)}</td><td>{dateLabel(anomaly.created_at)}</td><td>{["open", "under_review"].includes(anomaly.status) && <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" disabled={busyAction !== null} onClick={() => void handleAnomalyAction(anomaly)}>Résoudre</button>}</td></tr>)}</tbody></table></div>}<Pager dataset={snapshot.anomalies} onPrevious={() => void load(Math.max(0, page - 1))} onNext={() => void load(page + 1)} /><div className="ac-alert ac-alert--info ac-mt-8">Chaque modification exige une confirmation et un motif. Les écritures sont déléguées aux RPC protégées et enregistrées dans l’audit.</div></section>
    </>}
  </section>;
}
