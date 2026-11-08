import { useEffect, useId, useRef, useState } from "react";
import { geocodeDeliveryAddress, type GeocodedAddress } from "../../services/orderService";
import { isSelectableAddress } from "./addressSelection";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (result: GeocodedAddress) => void;
  placeholder?: string;
  disabled?: boolean;
  proximity?: { latitude: number; longitude: number };
  purpose?: "customer_delivery" | "pickup" | "dropoff";
};

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 400;
const REQUEST_TIMEOUT_MS = 12000;
type Proximity = { latitude: number; longitude: number };

function isValidProximity(value: Proximity | undefined): value is Proximity {
  return value !== undefined
    && Number.isFinite(value.latitude) && value.latitude >= -90 && value.latitude <= 90
    && Number.isFinite(value.longitude) && value.longitude >= -180 && value.longitude <= 180
    && !(value.latitude === 0 && value.longitude === 0);
}

function featureLabel(result: GeocodedAddress) {
  if (result.category?.toLowerCase().includes("pharmacy")) return "Pharmacie";
  if (result.category?.toLowerCase().includes("hotel")) return "Hôtel";
  const labels: Record<string, string> = {
    address: "Adresse précise",
    poi: "Point de repère",
    street: "Rue",
    neighborhood: "Quartier",
    locality: "Secteur",
    place: "Ville / commune",
  };
  return result.feature_type ? labels[result.feature_type] ?? "Lieu" : "Lieu";
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("geocode_timeout")), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });
}

export default function AddressAutocompleteInput({
  label,
  value,
  onChange,
  onSelect,
  placeholder,
  disabled = false,
  proximity,
  purpose = "customer_delivery",
}: Props) {
  const inputId = useId();
  const listId = `${inputId}-suggestions`;
  const requestSequence = useRef(0);
  const selectedValue = useRef<string | null>(null);
  const lastProximity = useRef<Proximity | undefined>(undefined);
  const [results, setResults] = useState<GeocodedAddress[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState("");

  const query = value.trim();
  const proximityLatitude = proximity?.latitude;
  const proximityLongitude = proximity?.longitude;

  useEffect(() => {
    const nextProximity = proximityLatitude !== undefined && proximityLongitude !== undefined
      ? { latitude: proximityLatitude, longitude: proximityLongitude }
      : undefined;
    if (isValidProximity(nextProximity)) lastProximity.current = nextProximity;
  }, [proximityLatitude, proximityLongitude]);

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
      void withTimeout(geocodeDeliveryAddress(query, lastProximity.current, purpose), REQUEST_TIMEOUT_MS).then((response) => {
        if (requestSequence.current !== sequence) return;
        setResults(response.success ? response.results : []);
        setError(response.success ? null : response.error ?? "La recherche de lieu est indisponible.");
        setWarning(response.success && response.noConfidentMatch && response.results.length > 0
          ? "Le lieu n’a pas pu être confirmé automatiquement. Vérifiez les coordonnées avant de continuer."
          : null);
      }).catch(() => {
        if (requestSequence.current !== sequence) return;
        setResults([]);
        setError("La recherche d’adresse prend trop de temps. Vérifiez votre connexion et réessayez.");
        setWarning(null);
      }).finally(() => {
        if (requestSequence.current === sequence) setLoading(false);
      });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      if (requestSequence.current === sequence) requestSequence.current += 1;
    };
  }, [query, proximityLatitude, proximityLongitude, purpose]);

  function handleChange(nextValue: string) {
    requestSequence.current += 1;
    selectedValue.current = null;
    if (isValidProximity(proximity)) lastProximity.current = proximity;
    if (!nextValue.trim() && !isValidProximity(proximity)) lastProximity.current = undefined;
    setResults([]);
    setError(null);
    setWarning(null);
    setSearchedQuery("");
    setLoading(false);
    onChange(nextValue);
  }

  function handleSelect(result: GeocodedAddress) {
    if (!isSelectableAddress(result)) return;
    requestSequence.current += 1;
    selectedValue.current = result.place_name.trim();
    lastProximity.current = { latitude: result.latitude, longitude: result.longitude };
    setResults([]);
    setError(null);
    setWarning(null);
    setSearchedQuery("");
    setLoading(false);
    onSelect(result);
  }

  const showNoResults = !loading && !error && query.length >= MIN_QUERY_LENGTH && searchedQuery === query && results.length === 0;
  const hasSelectableResult = results.some(isSelectableAddress);
  const allResultsAreUnselectable = results.length > 0 && !hasSelectableResult;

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
        <span className="ac-help-text">Saisissez au moins {MIN_QUERY_LENGTH} caractères pour rechercher une adresse.</span>
      )}
      {loading && <span className="ac-help-text" role="status">Recherche d’adresse en cours…</span>}
      {error && <div className="ac-text-sm" role="alert">{error}</div>}
      {warning && <div className="ac-text-sm" role="status">{warning}</div>}
      {allResultsAreUnselectable && <div className="ac-text-sm" role="status">Ces résultats désignent une zone trop générale. Précisez l’adresse ou déplacez le repère sur la carte pour continuer.</div>}
      {showNoResults && <div className="ac-text-sm" role="status">Aucun lieu trouvé pour cette recherche.</div>}
      {results.length > 0 && (
        <ul id={listId} className="ac-card ac-card--pad ac-mb-8" role="listbox" aria-label="Résultats de recherche d’adresse">
          {results.map((result) => (
            <li key={`${result.id ?? result.place_name}-${result.latitude}`} role="option" aria-selected="false" aria-disabled={!isSelectableAddress(result)}>
              <button
                type="button"
                className="ac-btn ac-btn--ghost ac-mt-4"
                style={{ width: "100%", textAlign: "left" }}
                onClick={() => handleSelect(result)}
                disabled={disabled || !isSelectableAddress(result)}
                aria-disabled={disabled || !isSelectableAddress(result)}
              >
        <span>{result.provider_title ?? result.place_name} <small className="ac-badge ac-badge--neutral" style={{ marginLeft: 6 }}>{featureLabel(result)}</small></span>
        {result.provider_title && result.provider_title !== result.place_name && <small className="ac-help-text" style={{ display: "block" }}>{result.place_name}</small>}
        {result.match_confidence && <small className="ac-help-text" style={{ display: "block", color: result.match_confidence === "low" ? "#b42318" : undefined }}>
          {result.match_confidence === "high" ? "Point précis" : result.match_confidence === "medium" ? "À confirmer sur la carte" : "Zone trop générale — déplacez le repère"}
        </small>}
        <small className="ac-help-text" style={{ display: "block" }}>
          {result.latitude.toFixed(6)}, {result.longitude.toFixed(6)}
          {result.distance_meters != null ? ` · ${result.distance_meters >= 1000 ? `${(result.distance_meters / 1000).toFixed(1)} km` : `${Math.round(result.distance_meters)} m`} du point de référence` : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
