import { useEffect, useId, useRef, useState } from "react";
import { geocodeDeliveryAddress, type GeocodedAddress } from "../../services/orderService";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (result: GeocodedAddress) => void;
  placeholder?: string;
  disabled?: boolean;
  proximity?: { latitude: number; longitude: number };
};

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 400;

export default function AddressAutocompleteInput({
  label,
  value,
  onChange,
  onSelect,
  placeholder,
  disabled = false,
  proximity,
}: Props) {
  const inputId = useId();
  const listId = `${inputId}-suggestions`;
  const requestSequence = useRef(0);
  const selectedValue = useRef<string | null>(null);
  const [results, setResults] = useState<GeocodedAddress[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");

  const query = value.trim();
  const proximityLatitude = proximity?.latitude;
  const proximityLongitude = proximity?.longitude;

  useEffect(() => {
    if (selectedValue.current === query) {
      selectedValue.current = null;
      return undefined;
    }
    if (query.length < MIN_QUERY_LENGTH) return undefined;

    const sequence = ++requestSequence.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      setWarning(null);
      setSearchedQuery(query);
      void geocodeDeliveryAddress(
        query,
        Number.isFinite(proximityLatitude) && Number.isFinite(proximityLongitude)
          ? { latitude: proximityLatitude!, longitude: proximityLongitude! }
          : undefined,
      ).then((response) => {
        if (requestSequence.current !== sequence) return;
        setResults(response.success ? response.results : []);
        setError(response.success ? null : response.error ?? "La recherche de lieu est indisponible.");
        setWarning(response.success && response.noConfidentMatch
          ? "Aucun candidat n’est suffisamment fiable. Vérifiez le lieu avant de confirmer le point GPS."
          : null);
      }).catch(() => {
        if (requestSequence.current !== sequence) return;
        setResults([]);
        setError("La recherche de lieu est momentanément indisponible. Réessayez.");
        setWarning(null);
      }).finally(() => {
        if (requestSequence.current === sequence) setLoading(false);
      });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      if (requestSequence.current === sequence) requestSequence.current += 1;
    };
  }, [query, proximityLatitude, proximityLongitude]);

  function handleChange(nextValue: string) {
    requestSequence.current += 1;
    selectedValue.current = null;
    setResults([]);
    setError(null);
    setWarning(null);
    setSearchedQuery("");
    setLoading(false);
    onChange(nextValue);
  }

  function handleSelect(result: GeocodedAddress) {
    requestSequence.current += 1;
    selectedValue.current = result.place_name.trim();
    setResults([]);
    setError(null);
    setWarning(null);
    setSearchedQuery("");
    setLoading(false);
    onSelect(result);
  }

  const showNoResults = !loading && !error && query.length >= MIN_QUERY_LENGTH && searchedQuery === query && results.length === 0;

  return (
    <div className="ac-field">
      <label className="ac-label" htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        className="ac-input"
        value={value}
        onChange={(event) => handleChange(event.target.value)}
        placeholder={placeholder}
        maxLength={180}
        autoComplete="street-address"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={results.length > 0}
        disabled={disabled}
      />
      {query.length > 0 && query.length < MIN_QUERY_LENGTH && (
        <span className="ac-help-text">Saisissez au moins {MIN_QUERY_LENGTH} caractères pour voir les suggestions en Côte d’Ivoire.</span>
      )}
      {loading && <span className="ac-help-text" role="status">Recherche de lieux en Côte d’Ivoire…</span>}
      {error && <div className="ac-text-sm" role="alert">{error}</div>}
      {warning && <div className="ac-text-sm" role="status">{warning}</div>}
      {showNoResults && <div className="ac-text-sm" role="status">Aucune suggestion trouvée. Précisez le quartier ou le repère.</div>}
      {results.length > 0 && (
        <ul id={listId} className="ac-card ac-card--pad ac-mb-8" role="listbox" aria-label="Suggestions d’adresse en Côte d’Ivoire">
          {results.map((result) => (
            <li key={`${result.id ?? result.place_name}-${result.latitude}`} role="option" aria-selected="false">
              <button
                type="button"
                className="ac-btn ac-btn--ghost ac-mt-4"
                style={{ width: "100%", textAlign: "left" }}
                onClick={() => handleSelect(result)}
                disabled={disabled}
              >
                <span>{result.place_name}</span>
                {result.match_confidence && <small className="ac-help-text"> · correspondance estimée : {result.match_confidence === "high" ? "élevée" : result.match_confidence === "medium" ? "moyenne" : "faible"}</small>}
                <small className="ac-help-text" style={{ display: "block" }}>
                  {result.latitude.toFixed(6)}, {result.longitude.toFixed(6)}
                  {result.match_reason ? ` · ${result.match_reason}` : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
