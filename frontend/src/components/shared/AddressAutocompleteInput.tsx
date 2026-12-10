import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { geocodeDeliveryAddress, type GeocodedAddress } from "../../services/orderService";
import { isSelectableAddress } from "./addressSelection";

type Props = { label: string; value: string; onChange: (value: string) => void; onSelect: (result: GeocodedAddress) => void; placeholder?: string; disabled?: boolean; proximity?: { latitude: number; longitude: number }; purpose?: "customer_delivery" | "pickup" | "dropoff" };
const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 400;
const REQUEST_TIMEOUT_MS = 12000;
type Proximity = { latitude: number; longitude: number };
function isValidProximity(value: Proximity | undefined): value is Proximity { return value !== undefined && Number.isFinite(value.latitude) && value.latitude >= -90 && value.latitude <= 90 && Number.isFinite(value.longitude) && value.longitude >= -180 && value.longitude <= 180 && !(value.latitude === 0 && value.longitude === 0); }
function featureLabel(result: GeocodedAddress) { const category = result.category?.toLowerCase() ?? ""; if (category.includes("pharmacy")) return "Pharmacie"; if (category.includes("hotel")) return "Hôtel"; const labels: Record<string, string> = { address: "Adresse précise", poi: "Point de repère", street: "Rue", neighborhood: "Quartier", locality: "Secteur", place: "Ville / commune" }; return result.feature_type ? labels[result.feature_type] ?? "Lieu" : "Lieu"; }
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> { let timer: number | undefined; const timeout = new Promise<T>((_, reject) => { timer = window.setTimeout(() => reject(new Error("geocode_timeout")), timeoutMs); }); return Promise.race([promise, timeout]).finally(() => { if (timer !== undefined) window.clearTimeout(timer); }); }

export default function AddressAutocompleteInput({ label, value, onChange, onSelect, placeholder, disabled = false, proximity, purpose = "customer_delivery" }: Props) {
  const inputId = useId();
  const listId = `${inputId}-suggestions`;
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const requestSequence = useRef(0);
  const selectedValue = useRef<string | null>(null);
  const lastProximity = useRef<Proximity | undefined>(undefined);
  const [results, setResults] = useState<GeocodedAddress[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const query = value.trim();
  const proximityLatitude = proximity?.latitude;
  const proximityLongitude = proximity?.longitude;

  useEffect(() => { const next = proximityLatitude !== undefined && proximityLongitude !== undefined ? { latitude: proximityLatitude, longitude: proximityLongitude } : undefined; if (isValidProximity(next)) lastProximity.current = next; }, [proximityLatitude, proximityLongitude]);
  useEffect(() => {
    if (selectedValue.current === query) { selectedValue.current = null; return undefined; }
    if (query.length < MIN_QUERY_LENGTH) return undefined;
    const sequence = ++requestSequence.current;
    const timer = window.setTimeout(() => {
      setLoading(true); setError(null); setWarning(null); setSearchedQuery(query); setActiveIndex(-1);
      void withTimeout(geocodeDeliveryAddress(query, lastProximity.current, purpose), REQUEST_TIMEOUT_MS).then((response) => {
        if (requestSequence.current !== sequence) return;
        setResults(response.success ? response.results : []);
        setError(response.success ? null : response.error ?? "La recherche de lieu est indisponible.");
        setWarning(response.success && response.noConfidentMatch && response.results.length > 0 ? "Le lieu n’a pas pu être confirmé automatiquement. Vérifiez le repère sur la carte avant de continuer." : null);
      }).catch(() => { if (requestSequence.current === sequence) { setResults([]); setError("La recherche d’adresse prend trop de temps. Vérifiez votre connexion et réessayez."); setWarning(null); } }).finally(() => { if (requestSequence.current === sequence) setLoading(false); });
    }, DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); if (requestSequence.current === sequence) requestSequence.current += 1; };
  }, [query, proximityLatitude, proximityLongitude, purpose]);
  useEffect(() => { const close = (event: MouseEvent | TouchEvent) => { if (fieldRef.current && !fieldRef.current.contains(event.target as Node)) { setResults([]); setActiveIndex(-1); } }; document.addEventListener("mousedown", close); document.addEventListener("touchstart", close); return () => { document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close); }; }, []);

  function handleChange(nextValue: string) { requestSequence.current += 1; selectedValue.current = null; if (isValidProximity(proximity)) lastProximity.current = proximity; if (!nextValue.trim() && !isValidProximity(proximity)) lastProximity.current = undefined; setResults([]); setError(null); setWarning(null); setSearchedQuery(""); setActiveIndex(-1); setLoading(false); onChange(nextValue); }
  function handleSelect(result: GeocodedAddress) { if (!isSelectableAddress(result)) return; requestSequence.current += 1; selectedValue.current = result.place_name.trim(); lastProximity.current = { latitude: result.latitude, longitude: result.longitude }; setResults([]); setError(null); setWarning(null); setSearchedQuery(""); setActiveIndex(-1); setLoading(false); onSelect(result); }
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) { const indexes = results.map((result, index) => isSelectableAddress(result) ? index : -1).filter((index) => index >= 0); if (!indexes.length) return; if (event.key === "ArrowDown") { event.preventDefault(); const current = indexes.indexOf(activeIndex); setActiveIndex(indexes[(current + 1) % indexes.length]); } else if (event.key === "ArrowUp") { event.preventDefault(); const current = indexes.indexOf(activeIndex); setActiveIndex(indexes[(current - 1 + indexes.length) % indexes.length]); } else if (event.key === "Enter" && activeIndex >= 0) { event.preventDefault(); handleSelect(results[activeIndex]); } else if (event.key === "Escape") { setResults([]); setActiveIndex(-1); } }

  const showNoResults = !loading && !error && query.length >= MIN_QUERY_LENGTH && searchedQuery === query && results.length === 0;
  const allResultsAreUnselectable = results.length > 0 && !results.some(isSelectableAddress);
  const showPanel = loading || results.length > 0 || Boolean(error) || showNoResults;
  return <div ref={fieldRef} className="ac-field ac-autocomplete-field">
    <label className="ac-label" htmlFor={inputId}>{label}</label>
    <input id={inputId} className="ac-input" value={value} onChange={(event) => handleChange(event.target.value)} onKeyDown={handleKeyDown} placeholder={placeholder} maxLength={180} autoComplete="off" aria-autocomplete="list" aria-controls={listId} aria-expanded={showPanel} aria-activedescendant={activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined} disabled={disabled} />
    {query.length > 0 && query.length < MIN_QUERY_LENGTH && <span className="ac-help-text">Saisissez au moins {MIN_QUERY_LENGTH} caractères pour rechercher un lieu.</span>}
    {showPanel && <div className="ac-autocomplete-panel" role="region" aria-live="polite">
      {loading && <div className="ac-autocomplete-status" role="status"><span className="ac-autocomplete-spinner" aria-hidden="true" /> Recherche des rues, quartiers et repères…</div>}
      {error && <div className="ac-autocomplete-status ac-autocomplete-status--error" role="alert">{error}</div>}
      {warning && <div className="ac-autocomplete-status" role="status">{warning}</div>}
      {allResultsAreUnselectable && <div className="ac-autocomplete-status" role="status">Ces résultats désignent une zone trop générale. Précisez l’adresse ou déplacez le repère sur la carte pour continuer.</div>}
      {showNoResults && <div className="ac-autocomplete-status" role="status">Aucun lieu trouvé. Essayez un quartier, une rue, une école, une église ou un carrefour proche.</div>}
      {results.length > 0 && <ul id={listId} className="ac-autocomplete-list" role="listbox" aria-label="Résultats de recherche d’adresse">
        {results.map((result, index) => <li id={`${listId}-option-${index}`} key={`${result.id ?? result.place_name}-${result.latitude}`} role="option" aria-selected={index === activeIndex} aria-disabled={!isSelectableAddress(result)}>
          <button type="button" className={`ac-autocomplete-option${index === activeIndex ? " is-active" : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={() => handleSelect(result)} disabled={disabled || !isSelectableAddress(result)} aria-disabled={disabled || !isSelectableAddress(result)}>
            <span className="ac-autocomplete-option__title">{result.provider_title ?? result.place_name} <small className="ac-badge ac-badge--neutral">{featureLabel(result)}</small></span>
            {result.provider_title && result.provider_title !== result.place_name && <small className="ac-autocomplete-option__address">{result.place_name}</small>}
            <small className="ac-autocomplete-option__meta">{result.match_confidence === "high" ? "Point précis" : result.match_confidence === "medium" ? "À confirmer sur la carte" : "Zone générale — déplacez le repère"}{result.distance_meters != null ? ` · ${result.distance_meters >= 1000 ? `${(result.distance_meters / 1000).toFixed(1)} km` : `${Math.round(result.distance_meters)} m`} du point de référence` : ""}</small>
          </button>
        </li>)}
      </ul>}
    </div>}
  </div>;
}
