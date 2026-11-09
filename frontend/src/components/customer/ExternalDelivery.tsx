import { useEffect, useRef, useState } from "react";
import { confirmLocation, resolveLocation, reverseGeocodeDeliveryLocation, type GeocodeMetadata, type GeocodedAddress } from "../../services/orderService";
import { createDeliveryRequestDraft, quoteDeliveryRequest, setDeliveryRequestPayerPhone, type DeliveryRequestMode } from "../../services/deliveryRequestService";
import { listDeliveryOriginShops } from "../../services/shopService";
import { formatFCFA } from "../../utils/format";
import type { Shop } from "../../types";
import { createFeexPayDeliveryPayment, FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import AddressAutocompleteInput from "../shared/AddressAutocompleteInput";
import DeliveryLocationMap from "../shared/DeliveryLocationMap";

type Point = { address: string; latitude: string; longitude: string; confirmed: boolean; resolutionId: string | null; source: "gps" | "manual_confirmation" | "geocoded_address"; accuracyM: number | null; geocode: GeocodeMetadata | null };
function emptyPoint(): Point { return { address: "", latitude: "", longitude: "", confirmed: false, resolutionId: null, source: "manual_confirmation", accuracyM: null, geocode: null }; }
function validCoordinates(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    && !(latitude === 0 && longitude === 0);
}
function validPoint(point: Point): boolean {
  const latitude = Number(point.latitude); const longitude = Number(point.longitude);
  return Boolean(point.address.trim()) && validCoordinates(latitude, longitude) && point.confirmed;
}

export default function ExternalDelivery() {
  const [mode, setMode] = useState<DeliveryRequestMode>("L2");
  const [shops, setShops] = useState<Shop[]>([]);
  const [originShopId, setOriginShopId] = useState("");
  const [pickup, setPickup] = useState<Point>(emptyPoint);
  const [destination, setDestination] = useState<Point>(emptyPoint);
  const [pickupContactPhone, setPickupContactPhone] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [payerPhone, setPayerPhone] = useState("");
  const [instructions, setInstructions] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ distanceKm?: number; durationSeconds?: number; deliveryFee?: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState<string | null>(null);
  const [fulfillmentPending, setFulfillmentPending] = useState(false);
  const mapAddressRequestRef = useRef<Record<"pickup" | "destination", number>>({ pickup: 0, destination: 0 });

  useEffect(() => { if (mode === "L3") void listDeliveryOriginShops().then(setShops); }, [mode]);

  async function locatePoint(kind: "pickup" | "destination") {
    if (!navigator.geolocation) { setError("La géolocalisation n’est pas disponible sur cet appareil."); return; }
    setError(null);
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const reverse = await reverseGeocodeDeliveryLocation(coords.latitude, coords.longitude);
      const next: Point = { address: reverse.address ?? "Position GPS actuelle", latitude: coords.latitude.toFixed(7), longitude: coords.longitude.toFixed(7), confirmed: false, resolutionId: null, source: "gps", accuracyM: Number.isFinite(coords.accuracy) ? Math.round(coords.accuracy) : null, geocode: null };
      const resolution = await resolveLocation({ purpose: kind === "pickup" ? "pickup" : "dropoff", source: "gps", latitude: coords.latitude, longitude: coords.longitude, accuracyM: next.accuracyM, addressLabel: next.address });
      if (resolution.success) next.resolutionId = resolution.resolutionId ?? null;
      else { setError(resolution.error ?? "La position GPS n’a pas pu être sécurisée côté serveur."); return; }
      updatePoint(kind, next);
      setNotice("Position GPS récupérée. Vérifiez le lieu puis confirmez-le.");
    }, () => setError("Position GPS indisponible. Autorisez la localisation ou saisissez les coordonnées manuellement."), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }

  async function submit() {
    setError(null); setNotice(null); setQuote(null);
    if (mode === "L3" && !originShopId) { setError("Sélectionnez une boutique d’origine pour une course L3."); return; }
    if (!validPoint(pickup) || !validPoint(destination)) { setError("Les deux points doivent avoir une adresse, des coordonnées valides et une confirmation GPS."); return; }
    if (mode === "L2" && !pickupContactPhone.trim()) { setError("Saisissez le numéro de la personne à appeler au point de récupération."); return; }
    if (!payerPhone.trim()) { setError("Saisissez le numéro Mobile Money qui sera débité pour cette course."); return; }
    setBusy(true);
    const draft = await createDeliveryRequestDraft({ deliveryMode: mode, pickupAddress: pickup.address, pickupLatitude: Number(pickup.latitude), pickupLongitude: Number(pickup.longitude), deliveryAddress: destination.address, deliveryLatitude: Number(destination.latitude), deliveryLongitude: Number(destination.longitude), pickupContactPhone: mode === "L2" ? pickupContactPhone : undefined, recipientPhone, instructions, originShopId: mode === "L3" ? originShopId : undefined });
    if (!draft.success || !draft.requestId) { setBusy(false); setError(draft.error ?? "La demande n’a pas pu être créée."); return; }
    const payer = await setDeliveryRequestPayerPhone(draft.requestId, payerPhone);
    if (!payer.success) { setBusy(false); setError(payer.error ?? "Le numéro Mobile Money du payeur n’a pas pu être enregistré."); return; }
    const priced = await quoteDeliveryRequest(draft.requestId, {
      pickupResolutionId: pickup.resolutionId,
      deliveryResolutionId: destination.resolutionId,
      pickupLocationSource: pickup.source,
      pickupAccuracyM: pickup.accuracyM,
      pickupGeocode: pickup.geocode,
      deliveryLocationSource: destination.source,
      deliveryAccuracyM: destination.accuracyM,
      deliveryGeocode: destination.geocode,
    });
    setBusy(false);
    if (!priced.success) { setRequestId(draft.requestId); setError(priced.error ?? "Le devis serveur est indisponible."); return; }
    setRequestId(draft.requestId); setQuote(priced); setNotice("Devis serveur obtenu. Aucun dispatch n’est déclenché à cette étape.");
  }

  async function pay() {
    if (!requestId || !quote || busy) return;
    setBusy(true); setError(null); setNotice(null);
    const result = await createFeexPayDeliveryPayment(requestId, paymentNetwork);
    setBusy(false);
    setFulfillmentPending(Boolean(result.fulfillmentPending));
    if (result.status) setPaymentStatus(result.status);
    setPaymentReference(result.reference ?? null);
    if (!result.success) { setError(result.error ?? "Le paiement n’a pas pu être lancé."); return; }
    setPaymentStatus(result.status ?? "pending");
    setNotice(result.status === "paid"
      ? result.fulfillmentPending
        ? "Paiement confirmé, mais la création de la course est en reprise technique. Ne payez pas à nouveau; réessayez le suivi ou contactez le support."
        : "Paiement confirmé. La demande est transmise au traitement opérationnel sécurisé."
      : result.status === "reconciliation_pending"
        ? result.error ?? "Le résultat FeexPay n’est pas confirmé. Ne relancez pas le paiement et consultez le suivi."
        : "Paiement initié. Validez la demande sur votre téléphone puis consultez le suivi.");
  }

  function updatePoint(kind: "pickup" | "destination", patch: Partial<Point>) {
    const addressEdited = Object.prototype.hasOwnProperty.call(patch, "address")
      && !Object.prototype.hasOwnProperty.call(patch, "latitude")
      && !Object.prototype.hasOwnProperty.call(patch, "longitude");
    const nextPoint = (current: Point): Point => ({
      ...current,
      ...patch,
      ...(addressEdited ? { latitude: "", longitude: "", geocode: null, accuracyM: null, resolutionId: null, source: "manual_confirmation" as const } : {}),
      confirmed: Object.prototype.hasOwnProperty.call(patch, "confirmed") ? Boolean(patch.confirmed) : false,
    });
    if (kind === "pickup") setPickup(nextPoint); else setDestination(nextPoint);
    setQuote(null);
    setRequestId(null);
    setError(null);
    setNotice(null);
  }

  async function handleMapPointChange(kind: "pickup" | "destination", nextLatitude: number, nextLongitude: number) {
    const requestId = ++mapAddressRequestRef.current[kind];
    updatePoint(kind, {
      address: `Position GPS ${nextLatitude.toFixed(6)}, ${nextLongitude.toFixed(6)}`,
      latitude: nextLatitude.toFixed(7),
      longitude: nextLongitude.toFixed(7),
      resolutionId: null,
      source: "manual_confirmation",
      accuracyM: null,
      geocode: null,
      confirmed: false,
    });
    setNotice("Point GPS sélectionné. Identification de l’adresse en cours…");
    const reverseGeocode = await reverseGeocodeDeliveryLocation(nextLatitude, nextLongitude);
    if (requestId !== mapAddressRequestRef.current[kind]) return;
    if (reverseGeocode.success && reverseGeocode.address) {
      updatePoint(kind, {
        address: reverseGeocode.address,
        latitude: nextLatitude.toFixed(7),
        longitude: nextLongitude.toFixed(7),
      });
      setNotice("Adresse synchronisée avec le point GPS. Confirmez le point pour continuer.");
    } else {
      setNotice("Point GPS sélectionné. Vérifiez ou complétez l’adresse avant de confirmer.");
    }
  }

  async function confirmPoint(kind: "pickup" | "destination", checked: boolean) {
    if (!checked) { updatePoint(kind, { confirmed: false }); return; }
    const point = kind === "pickup" ? pickup : destination;
    const latitude = Number(point.latitude); const longitude = Number(point.longitude);
    if (!validCoordinates(latitude, longitude)) { setError("Saisissez une position GPS réelle avant de confirmer le point."); return; }
    const resolution = await resolveLocation({ purpose: kind === "pickup" ? "pickup" : "dropoff", source: "manual_pin", latitude, longitude, addressLabel: point.address });
    if (!resolution.success || !resolution.resolutionId) { setError(resolution.error ?? "Le serveur n’a pas pu préparer ce point GPS."); return; }
    const confirmed = await confirmLocation({ resolutionId: resolution.resolutionId, latitude, longitude, method: "manual_pin" });
    if (!confirmed.success) { setError(confirmed.error ?? "Le serveur a refusé la confirmation de ce point GPS."); return; }
    updatePoint(kind, { confirmed: true, resolutionId: confirmed.location?.resolutionId ?? resolution.resolutionId, source: "manual_confirmation" });
    setNotice("Point GPS confirmé par le serveur.");
  }

  async function selectShop(shopId: string) {
    const shop = shops.find((item) => item.id === shopId);
    setOriginShopId(shopId);
    if (!shopId) {
      updatePoint("pickup", emptyPoint());
      return;
    }
    if (shop?.shop_lat != null && shop.shop_lng != null) {
      const latitude = Number(shop.shop_lat); const longitude = Number(shop.shop_lng);
      if (!validCoordinates(latitude, longitude)) {
        updatePoint("pickup", emptyPoint());
        setError("Cette boutique n’a pas de point GPS exploitable. Sélectionnez une autre boutique.");
        return;
      }
      const resolution = await resolveLocation({ purpose: "pickup", source: "manual_pin", latitude, longitude, addressLabel: shop.address?.trim() || shop.name.trim() });
      if (!resolution.success || !resolution.resolutionId) { updatePoint("pickup", emptyPoint()); setError(resolution.error ?? "L’origine boutique n’a pas pu être sécurisée côté serveur."); return; }
      const confirmed = await confirmLocation({ resolutionId: resolution.resolutionId, latitude, longitude, method: "manual_pin" });
      if (!confirmed.success) { updatePoint("pickup", emptyPoint()); setError(confirmed.error ?? "L’origine boutique n’a pas pu être confirmée côté serveur."); return; }
      updatePoint("pickup", { address: shop.address?.trim() || shop.name.trim(), latitude: String(shop.shop_lat), longitude: String(shop.shop_lng), confirmed: true, resolutionId: confirmed.location?.resolutionId ?? resolution.resolutionId, source: "manual_confirmation", accuracyM: null, geocode: null });
    } else {
      updatePoint("pickup", emptyPoint());
      setError("Cette boutique n’a pas de point GPS exploitable. Sélectionnez une autre boutique.");
    }
  }

  function changeMode(nextMode: DeliveryRequestMode) {
    if (nextMode === mode || busy || requestId || paymentStatus) return;
    setMode(nextMode);
    setOriginShopId("");
    updatePoint("pickup", emptyPoint());
  }

  return <div>
    <h1 className="ac-page-title">Course externe</h1>
    <p className="ac-page-subtitle">Déplacez un colis d’un point A à un point B, sans passer par la Marketplace.</p>
    <div className="ac-card ac-card--pad ac-mb-8">
      <div className="ac-tabs"><button className={`ac-tab ${mode === "L2" ? "active" : ""}`} onClick={() => changeMode("L2")} disabled={busy || Boolean(requestId) || Boolean(paymentStatus)}>Course A → B</button><button className={`ac-tab ${mode === "L3" ? "active" : ""}`} onClick={() => changeMode("L3")} disabled={busy || Boolean(requestId) || Boolean(paymentStatus)}>Boutique → client</button></div>
      <p className="ac-text-sm ac-mt-8">{mode === "L2" ? "Indiquez librement le point de récupération et le point de livraison." : "Sélectionnez une boutique approuvée et géolocalisée comme origine."}</p>
      {requestId && !paymentStatus && <button type="button" className="ac-btn ac-btn--outline ac-mt-8" onClick={() => { setRequestId(null); setQuote(null); setError(null); setNotice("Vous pouvez modifier les informations; un nouveau devis sera requis."); }}>Modifier les informations de la demande</button>}
      {mode === "L3" && <label className="ac-field ac-mt-8"><span className="ac-label">Boutique d’origine</span><select className="ac-input" value={originShopId} onChange={(event) => selectShop(event.target.value)} disabled={busy || Boolean(requestId) || Boolean(paymentStatus)}><option value="">Sélectionner une boutique</option>{shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}{shop.address ? ` · ${shop.address}` : ""}</option>)}</select></label>}
      <PointForm label="Point de récupération" point={pickup} locked={mode === "L3" || Boolean(requestId) || Boolean(paymentStatus)} busy={busy} onChange={(patch) => updatePoint("pickup", patch)} onConfirm={(checked) => void confirmPoint("pickup", checked)} onCurrent={() => void locatePoint("pickup")} onMapPointChange={(latitude, longitude) => { void handleMapPointChange("pickup", latitude, longitude); }} />
      <PointForm label="Point de livraison" point={destination} locked={Boolean(requestId) || Boolean(paymentStatus)} busy={busy} onChange={(patch) => updatePoint("destination", patch)} onConfirm={(checked) => void confirmPoint("destination", checked)} onCurrent={() => void locatePoint("destination")} onMapPointChange={(latitude, longitude) => { void handleMapPointChange("destination", latitude, longitude); }} />
      <div className="ac-form-grid">{mode === "L2" && <label className="ac-field"><span className="ac-label">Téléphone au point de récupération</span><input className="ac-input" type="tel" value={pickupContactPhone} onChange={(event) => setPickupContactPhone(event.target.value)} placeholder="07 XX XX XX XX" required disabled={busy || Boolean(requestId) || Boolean(paymentStatus)} /><small className="ac-help">Le coursier appellera cette personne pour vous identifier au point A.</small></label>}<label className="ac-field"><span className="ac-label">Téléphone du destinataire</span><input className="ac-input" type="tel" value={recipientPhone} onChange={(event) => setRecipientPhone(event.target.value)} placeholder="07 XX XX XX XX" disabled={busy || Boolean(requestId) || Boolean(paymentStatus)} /><small className="ac-help">Contact à appeler pour remettre le colis. Ce numéro ne sera pas débité.</small></label><label className="ac-field"><span className="ac-label">Numéro Mobile Money à débiter</span><input className="ac-input" value={payerPhone} onChange={(event) => setPayerPhone(event.target.value)} placeholder="07 XX XX XX XX" required disabled={busy || Boolean(requestId) || Boolean(paymentStatus)} /><small className="ac-help">Numéro du compte qui paie la course, selon l’opérateur choisi.</small></label></div><label className="ac-field ac-mt-8"><span className="ac-label">Instructions</span><input className="ac-input" value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Repère, étage, consigne…" disabled={busy || Boolean(requestId) || Boolean(paymentStatus)} /></label>
      {error && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</div>}
      {notice && <div className="ac-alert ac-alert--info ac-mt-8" role="status">{notice}</div>}
      <button className="ac-btn ac-btn--primary ac-mt-8" disabled={busy || Boolean(requestId) || (mode === "L3" && !originShopId)} onClick={() => void submit()}>{busy ? "Calcul du devis…" : "Obtenir le devis serveur"}</button>
      {quote && <div className="ac-card ac-card--pad ac-mt-8"><h2 className="ac-section-title">Devis de la course</h2><p className="ac-text-sm">Distance : {quote.distanceKm?.toFixed(2)} km · Durée estimée : {Math.ceil((quote.durationSeconds ?? 0) / 60)} min</p><p className="ac-stat-card__value">{formatFCFA(quote.deliveryFee ?? 0)}</p><p className="ac-text-sm">Référence technique : {requestId?.slice(0, 8).toUpperCase()}</p><label className="ac-field ac-mt-8"><span className="ac-label">Opérateur Mobile Money</span><select className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={busy || Boolean(paymentStatus)}>{FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}</select></label>{!paymentStatus && <button className="ac-btn ac-btn--primary ac-mt-8" disabled={busy} onClick={() => void pay()}>{busy ? "Préparation du paiement…" : `Payer la course — ${formatFCFA(quote.deliveryFee ?? 0)}`}</button>}{paymentStatus && requestId && <PaymentStatusAnimation deliveryRequestId={requestId} amount={quote.deliveryFee ?? 0} initialStatus={paymentStatus} initialReference={paymentReference} onContinue={() => setNotice(fulfillmentPending ? "Paiement confirmé; la livraison reste en reprise technique. Ne payez pas à nouveau. Le dispatch demeure exclusivement administrateur." : "Le statut du paiement est confirmé par le serveur. Le dispatch reste exclusivement administrateur.")} onRetry={() => { setPaymentStatus(null); setPaymentReference(null); setFulfillmentPending(false); setNotice(null); window.setTimeout(() => void pay(), 0); }} continueLabel="Continuer" />}</div>}
      {fulfillmentPending && paymentStatus === "paid" && <button type="button" className="ac-btn ac-btn--outline ac-mt-8" disabled={busy} onClick={() => void pay()}>{busy ? "Reprise en cours…" : "Réessayer la création de la course (sans nouveau paiement)"}</button>}
    </div>
  </div>;
}

function PointForm({ label, point, locked = false, busy = false, onChange, onConfirm, onCurrent, onMapPointChange }: { label: string; point: Point; locked?: boolean; busy?: boolean; onChange: (patch: Partial<Point>) => void; onConfirm: (checked: boolean) => void; onCurrent: () => void; onMapPointChange: (latitude: number, longitude: number) => void }) {
  const confirmationId = `confirm-gps-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  const coordinatesValid = Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
    && !(latitude === 0 && longitude === 0);
  const searchProximity = coordinatesValid ? { latitude, longitude } : undefined;
  return <div className="ac-card ac-card--pad ac-mt-8">
    <h2 className="ac-section-title">{label}</h2>
    <AddressAutocompleteInput label="Adresse ou repère" value={point.address} disabled={locked || busy} purpose={label.includes("récupération") ? "pickup" : "dropoff"} onChange={(address) => onChange({ address })} onSelect={(result: GeocodedAddress) => onChange({ address: result.place_name, latitude: result.latitude.toFixed(7), longitude: result.longitude.toFixed(7), confirmed: false, resolutionId: result.resolution_id ?? null, source: "geocoded_address", accuracyM: null, geocode: { provider: result.provider ?? "here", result_id: result.id, feature_type: result.feature_type, relevance: result.relevance, query: result.matched_query, match_confidence: result.match_confidence, match_reason: result.match_reason } })} placeholder="Commune, quartier, repère…" proximity={searchProximity} />
    <small className="ac-help-text">Les coordonnées saisies servent de point de référence pour la recherche. Si elles sont vides, le point de référence par défaut est Abidjan.</small>
    {!locked && <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8"><button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={onCurrent} disabled={busy}>Utiliser ma position</button></div>}
    <div className="ac-form-grid ac-mt-8">
      <label className="ac-field"><span className="ac-label">Latitude</span><input className="ac-input" inputMode="decimal" value={point.latitude} disabled={locked || busy} onChange={(event) => onChange({ latitude: event.target.value })} /></label>
      <label className="ac-field"><span className="ac-label">Longitude</span><input className="ac-input" inputMode="decimal" value={point.longitude} disabled={locked || busy} onChange={(event) => onChange({ longitude: event.target.value })} /></label>
    </div>
    <DeliveryLocationMap purpose={label.includes("récupération") ? "pickup" : "dropoff"} latitude={coordinatesValid ? latitude : 5.36} longitude={coordinatesValid ? longitude : -4.0} label={point.address} disabled={locked || busy} onChange={(nextLatitude, nextLongitude) => { onMapPointChange(nextLatitude, nextLongitude); }} />
    <div className="ac-checkbox ac-mt-8"><input id={confirmationId} className="ac-checkbox__input" type="checkbox" checked={point.confirmed} disabled={locked || busy} onChange={(event) => onConfirm(event.target.checked)} /><label className="ac-checkbox__label" htmlFor={confirmationId}>Je confirme précisément ce point GPS.</label></div>
  </div>;
}
