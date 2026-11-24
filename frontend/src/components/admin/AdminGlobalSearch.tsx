import { useEffect, useRef, useState } from "react";
import { navigateWithParams } from "../../lib/navigation";
import { searchAdminResources, type AdminSearchResult } from "../../services/adminSearchService";

const KIND_LABELS: Record<AdminSearchResult["kind"], string> = {
  user: "Utilisateur",
  order: "Commande",
  delivery: "Livraison",
  shop: "Boutique",
  product: "Produit",
  digital_product: "Produit digital",
  payment: "Paiement",
  wallet: "Portefeuille",
  incident: "Incident",
  kyc: "KYC",
};

export default function AdminGlobalSearch() {
  const [value, setValue] = useState("");
  const [results, setResults] = useState<AdminSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) {
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const next = await searchAdminResources(query);
        if (id === requestId.current) setResults(next);
      } catch (cause) {
        if (id === requestId.current) setError(cause instanceof Error ? cause.message : "La recherche administrative est indisponible.");
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [value]);

  function openResult(result: AdminSearchResult) {
    navigateWithParams({ tab: result.tab, order_id: result.orderId });
    setOpen(false);
    setValue("");
  }

  return (
    <div className="ac-admin-global-search">
      <label className="ac-admin-global-search__field">
        <span className="ac-admin-global-search__icon" aria-hidden="true">⌕</span>
        <input value={value} onFocus={() => setOpen(true)} onChange={(event) => { setValue(event.target.value); setResults([]); setError(null); setOpen(true); }} placeholder="Rechercher un utilisateur, une commande…" aria-label="Recherche administrative globale" />
        {loading && <span className="ac-admin-global-search__status" aria-label="Recherche en cours">…</span>}
      </label>
      {open && value.trim().length >= 2 && (
        <div className="ac-admin-global-search__results" role="listbox" aria-label="Résultats de recherche">
          {error && <p className="ac-admin-global-search__message is-error">{error}</p>}
          {!loading && !error && results.length === 0 && <p className="ac-admin-global-search__message">Aucun résultat autorisé pour cette recherche.</p>}
          {results.map((result) => <button key={`${result.kind}-${result.identifier}-${result.orderId ?? ""}`} type="button" className="ac-admin-global-search__result" onClick={() => openResult(result)}>
            <span className="ac-admin-global-search__result-icon" aria-hidden="true">{result.kind === "order" ? "▣" : result.kind === "user" ? "◉" : result.kind === "delivery" ? "⇢" : "•"}</span>
            <span><strong>{result.label}</strong><small>{KIND_LABELS[result.kind]} · {result.identifier}{result.secondary ? ` · ${result.secondary}` : ""}</small></span>
            <em>{result.status ?? "—"}</em>
          </button>)}
        </div>
      )}
    </div>
  );
}
