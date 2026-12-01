import { useCallback, useEffect, useState } from "react";
import { listAdminReferralRateRules, type ReferralRateRule } from "../../services/referralService";

const CATEGORY_LABELS: Record<string, string> = {
  courier: "Coursier",
  digital_seller: "Vendeur digital",
  ordinary_customer: "Client ordinaire",
  physical_shop: "Boutique physique",
};
const BASIS_LABELS: Record<string, string> = {
  eligible_paid_delivery_amount: "Montant de livraison éligible et payé",
  eligible_digital_platform_share: "Part plateforme éligible sur vente digitale",
  eligible_customer_purchase_amount: "Montant d’achat client éligible",
  fixed_5_percent_shop_commission: "Commission boutique contractuelle de 5 %",
};
const FUNDING_LABELS: Record<string, string> = {
  platform_commission: "Commission plateforme",
  platform_marketing_budget: "Budget marketing plateforme",
};

export default function AdminReferrals() {
  const [rules, setRules] = useState<ReferralRateRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentRules = await listAdminReferralRateRules();
      setRules(currentRules);
      setUpdatedAt(new Date().toISOString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger les règles Supabase.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <section>
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <p className="ac-eyebrow">Source de vérité : Supabase</p>
          <h2 className="ac-section-title">Règles de parrainage</h2>
          <p className="ac-text-sm">Taux, bases de calcul et financement lus en direct depuis la configuration serveur. Aucun taux n’est recopié ou recalculé dans l’interface.</p>
        </div>
        <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>
          {loading ? "Actualisation…" : "Actualiser les règles"}
        </button>
      </div>

      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {updatedAt && <p className="ac-text-sm ac-mb-8">Dernière lecture serveur : {new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Abidjan" }).format(new Date(updatedAt))} (heure d’Abidjan).</p>}

      <div className="ac-card ac-card--pad">
        <div className="ac-flex ac-justify-between ac-items-center ac-mb-8" style={{ gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 className="ac-section-title">Paramètres actifs par catégorie</h3>
            <p className="ac-text-sm">Les règles financières sont appliquées par les fonctions Supabase. Cette vue est volontairement en lecture seule.</p>
          </div>
          <span className="ac-badge ac-badge--neutral">{rules.length} catégorie(s)</span>
        </div>

        {loading ? <div className="ac-skeleton" style={{ height: 160 }} /> : rules.length === 0 ? (
          <p className="ac-text-sm">Aucune règle disponible. Ne lancez pas de promotion tant que la configuration serveur n’est pas vérifiée.</p>
        ) : (
          <div className="ac-table-wrap">
            <table className="ac-table">
              <thead><tr><th>Catégorie</th><th>Taux direct</th><th>Taux indirect</th><th>Base de calcul</th><th>Source de financement</th><th>État</th></tr></thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.category}>
                    <td><strong>{CATEGORY_LABELS[rule.category] ?? rule.category}</strong><br /><span className="ac-text-sm">{rule.source_document}</span></td>
                    <td>{Number(rule.direct_rate).toLocaleString("fr-FR", { maximumFractionDigits: 3 })}%</td>
                    <td>{Number(rule.indirect_rate).toLocaleString("fr-FR", { maximumFractionDigits: 3 })}%</td>
                    <td>{BASIS_LABELS[rule.calculation_basis] ?? rule.calculation_basis}</td>
                    <td>{FUNDING_LABELS[rule.funding_source] ?? rule.funding_source}</td>
                    <td><span className={`ac-badge ${rule.active ? "ac-badge--success" : "ac-badge--neutral"}`}>{rule.active ? "active" : "inactive"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
