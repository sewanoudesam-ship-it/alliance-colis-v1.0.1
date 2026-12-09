import { useRef, useState } from "react";
import { confirmLocation, resolveLocation, reverseGeocodeDeliveryLocation, type GeocodeMetadata, type GeocodedAddress } from "../../services/orderService";
import { GeolocationAcquisitionError, GPS_MAX_AUTO_ACCURACY_M, getPreciseCurrentPosition, geolocationAcquisitionMessage, type BrowserLocationFix } from "../../services/geolocationService";
import { createDeliveryRequestDraft, quoteDeliveryRequest, setDeliveryRequestPayerPhone, type DeliveryRequestMode } from "../../services/deliveryRequestService";
import { listDeliveryOriginShops } from "../../services/shopService";
import { formatFCFA } from "../../utils/format";
import type { Shop } from "../../types";
import { createFeexPayDeliveryPayment, FEEXPAY_NETWORKS, openPaymentCheckout, type FeexPayNetwork } from "../../services/paymentService";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import AddressAutocompleteInput from "../shared/AddressAutocompleteInput";
import DeliveryLocationMap from "../shared/DeliveryLocationMap";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import { navigateWithParams } from "../../lib/navigation";

type Point = {
  address: string;
  latitude: string;
  longitude: string;
  confirmed: boolean;
  resolutionId: string | null;
  source: "gps" | "manual_confirmation" | "geocoded_address";
  accuracyM: number | null;
  geocode: GeocodeMetadata | null;
};

type FlowStep = "mode" | "pickup" | "destination" | "details" | "quote";
const FLOW_LABELS = ["Parcours", "Collecte", "Livraison", "Contact", "Devis"] as const;

function emptyPoint(): Point {
  return {
    address: "",
    latitude: "",
    longitude: "",
    confirmed: false,
    resolutionId: null,
    source: "manual_confirmation",
    accuracyM: null,
    geocode: null,
  };
}

function validCoordinates(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    && !(latitude === 0 && longitude === 0);
}

function pointError(point: Point, label: string): string | null {
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  if (!point.address.trim()) return `Ajoutez l’adresse du point ${label}.`;
  if (!validCoordinates(latitude, longitude)) return `Choisissez un point ${label} valide sur la carte.`;
  if (!point.resolutionId) return `Le point ${label} n’a pas encore reçu de confirmation serveur. Confirmez-le à nouveau sur la carte.`;
  if (!point.confirmed) return `Confirmez le point ${label} sur la carte avant de continuer.`;
  return null;
}

function validPoint(point: Point): boolean {
  return pointError(point, "de course") === null;
}

export default function ExternalDelivery() {
  const [mode, setMode] = useState<DeliveryRequestMode>("L2");
  const [step, setStep] = useState<FlowStep>("mode");
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [originShopId, setOriginShopId] = useState("");
  const [shopSelectionBusy, setShopSelectionBusy] = useState(false);
  const [pickup, setPickup] = useState<Point>(emptyPoint);
  const [destination, setDestination] = useState<Point>(emptyPoint);
  const [locatingPoint, setLocatingPoint] = useState<"pickup" | "destination" | null>(null);
  const [confirmingPoint, setConfirmingPoint] = useState<"pickup" | "destination" | null>(null);
  const [pickupContactPhone, setPickupContactPhone] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [payerPhone, setPayerPhone] = useState("");
  const [instructions, setInstructions] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ distanceKm?: number; durationSeconds?: number; deliveryFee?: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("wave_ci");
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState<string | null>(null);
  const [paymentUrl, setPaymentUrl] = useState<string | undefined>();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const mapAddressRequestRef = useRef<Record<"pickup" | "destination", number>>({ pickup: 0, destination: 0 });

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
    setError(null);
    setNotice(null);
  }

  function chooseMode(nextMode: DeliveryRequestMode) {
    if (nextMode !== mode) {
      setMode(nextMode);
      setOriginShopId("");
      setPickup(emptyPoint());
      setDestination(emptyPoint());
      setPickupContactPhone("");
      setRecipientPhone("");
      setPayerPhone("");
      setInstructions("");
    }
    setError(null);
    setNotice(null);
    if (nextMode === "L3" && shops.length === 0 && !shopsLoading) {
      setShopsLoading(true);
      void listDeliveryOriginShops()
        .then(setShops)
        .catch(() => setError("Les boutiques disponibles n’ont pas pu être chargées. Vérifiez votre connexion et réessayez."))
        .finally(() => setShopsLoading(false));
    }
    setStep("pickup");
  }

  async function locatePoint(kind: "pickup" | "destination") {
    if (!navigator.geolocation) {
      setError("La géolocalisation n’est pas disponible sur cet appareil.");
      return;
    }
    setError(null);
    setNotice("Recherche de votre position GPS précise…");
    setLocatingPoint(kind);
    const applyFixToMap = (fix: BrowserLocationFix) => {
      updatePoint(kind, {
        address: "",
        latitude: fix.latitude.toFixed(7),
        longitude: fix.longitude.toFixed(7),
        confirmed: false,
        resolutionId: null,
        source: "gps",
        accuracyM: Math.round(fix.accuracyM),
        geocode: null,
      });
      setNotice(`Position GPS en cours d’amélioration… précision estimée ±${Math.round(fix.accuracyM)} m.`);
    };

    const applyReverseGeocode = async (fix: BrowserLocationFix) => {
      const reverse = await reverseGeocodeDeliveryLocation(fix.latitude, fix.longitude);
      const address = reverse.success ? reverse.address ?? "" : "";
      updatePoint(kind, {
        address,
        latitude: fix.latitude.toFixed(7),
        longitude: fix.longitude.toFixed(7),
        confirmed: false,
        resolutionId: null,
        source: "gps",
        accuracyM: Math.round(fix.accuracyM),
        geocode: null,
      });
      return address;
    };

    try {
      const fix = await getPreciseCurrentPosition({ onBestFix: applyFixToMap });
      const address = await applyReverseGeocode(fix);
      if (!address) {
        setNotice("Le repère GPS est placé, mais le nom du quartier n’a pas pu être trouvé. Complétez l’adresse avant de continuer.");
      }
      const accuracyM = Math.round(fix.accuracyM);
      const resolution = await resolveLocation({
        purpose: kind === "pickup" ? "pickup" : "dropoff",
        source: "gps",
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyM,
        addressLabel: address || null,
      });
      if (!resolution.success || !resolution.resolutionId) {
        setError(resolution.error ?? "La position GPS n’a pas pu être sécurisée côté serveur.");
        return;
      }
      updatePoint(kind, {
        address,
        latitude: fix.latitude.toFixed(7),
        longitude: fix.longitude.toFixed(7),
        confirmed: false,
        resolutionId: resolution.resolutionId,
        source: "gps",
        accuracyM,
        geocode: null,
      });
      setNotice(address
        ? `Position GPS sécurisée par le serveur (précision estimée ±${accuracyM} m). Vérifiez le repère puis confirmez-le.`
        : "Position GPS sécurisée par le serveur. Ajoutez le nom du quartier puis confirmez ce point.");
    } catch (error) {
      if (error instanceof GeolocationAcquisitionError) {
        if (error.bestFix) {
          try {
            await applyReverseGeocode(error.bestFix);
          } catch {
            // Keep the best coordinates on the map even if reverse geocoding is unavailable.
          }
        }
        setError(geolocationAcquisitionMessage(error));
      } else {
        setError("La position a été détectée, mais son adresse ou sa validation serveur n’a pas abouti. Vérifiez la connexion puis relancez la localisation; ce point n’est pas confirmé.");
      }
    } finally {
      setLocatingPoint(null);
    }
  }

  async function handleMapPointChange(kind: "pickup" | "destination", nextLatitude: number, nextLongitude: number) {
    const requestSequence = ++mapAddressRequestRef.current[kind];
    updatePoint(kind, {
      latitude: nextLatitude.toFixed(7),
      longitude: nextLongitude.toFixed(7),
      resolutionId: null,
      source: "manual_confirmation",
      accuracyM: null,
      geocode: null,
      confirmed: false,
    });
    setNotice("Point sélectionné. Recherche de l’adresse à proximité…");
    const reverseGeocode = await reverseGeocodeDeliveryLocation(nextLatitude, nextLongitude);
    if (requestSequence !== mapAddressRequestRef.current[kind]) return;
    if (reverseGeocode.success && reverseGeocode.address) {
      updatePoint(kind, {
        address: reverseGeocode.address,
        latitude: nextLatitude.toFixed(7),
        longitude: nextLongitude.toFixed(7),
      });
      setNotice("Adresse synchronisée avec le repère. Confirmez ce point pour continuer.");
    } else {
      setNotice("Aucune adresse précise n’a été trouvée. Complétez l’adresse puis confirmez le repère.");
    }
  }

  async function confirmPoint(kind: "pickup" | "destination", checked: boolean) {
    if (!checked) {
      updatePoint(kind, { confirmed: false, resolutionId: null });
      return;
    }
    const point = kind === "pickup" ? pickup : destination;
    const latitude = Number(point.latitude);
    const longitude = Number(point.longitude);
    if (!validCoordinates(latitude, longitude)) {
      setError("Utilisez votre position GPS ou sélectionnez un point sur la carte avant de confirmer.");
      return;
    }
    setError(null);
    setConfirmingPoint(kind);
    try {
      const isGpsPoint = point.source === "gps";
      let confirmedResolutionId: string;
      if (isGpsPoint) {
        const gpsResolutionId = point.resolutionId;
        if (!gpsResolutionId || point.accuracyM === null || point.accuracyM > GPS_MAX_AUTO_ACCURACY_M) {
          setError("La position GPS n’est pas encore suffisamment précise ou sécurisée. Réessayez le GPS précis ou ajustez le repère manuellement.");
          return;
        }
        confirmedResolutionId = gpsResolutionId;
      } else {
        const resolution = await resolveLocation({
          purpose: kind === "pickup" ? "pickup" : "dropoff",
          source: "manual_pin",
          latitude,
          longitude,
          addressLabel: point.address,
        });
        if (!resolution.success || !resolution.resolutionId) {
          setError(resolution.error ?? "Le serveur n’a pas pu préparer ce point GPS.");
          return;
        }
        confirmedResolutionId = resolution.resolutionId;
      }
      const confirmed = await confirmLocation({
        resolutionId: confirmedResolutionId,
        latitude,
        longitude,
        method: isGpsPoint ? "exact_match" : "manual_pin",
      });
      if (!confirmed.success || !confirmed.location?.resolutionId) {
        setError(confirmed.error ?? "Le serveur a refusé la confirmation de ce point GPS.");
        return;
      }
      updatePoint(kind, {
        confirmed: true,
        resolutionId: confirmed.location.resolutionId,
        source: "manual_confirmation",
      });
      setNotice("Point confirmé par le serveur.");
    } catch {
      setError("La confirmation serveur n’a pas abouti. Vérifiez votre connexion puis réessayez.");
    } finally {
      setConfirmingPoint(null);
    }
  }

  async function selectShop(shopId: string) {
    setOriginShopId(shopId);
    updatePoint("pickup", emptyPoint());
    if (!shopId) return;
    const shop = shops.find((item) => item.id === shopId);
    if (!shop || shop.shop_lat == null || shop.shop_lng == null) {
      setError("Cette boutique n’a pas de point GPS exploitable. Sélectionnez une autre boutique.");
      return;
    }
    const latitude = Number(shop.shop_lat);
    const longitude = Number(shop.shop_lng);
    if (!validCoordinates(latitude, longitude)) {
      setError("Cette boutique n’a pas de point GPS exploitable. Sélectionnez une autre boutique.");
      return;
    }
    setShopSelectionBusy(true);
    setError(null);
    try {
      const resolution = await resolveLocation({
        purpose: "pickup",
        source: "manual_pin",
        latitude,
        longitude,
        addressLabel: shop.address?.trim() || shop.name.trim(),
      });
      if (!resolution.success || !resolution.resolutionId) {
        setError(resolution.error ?? "L’origine boutique n’a pas pu être sécurisée côté serveur.");
        return;
      }
      const confirmed = await confirmLocation({
        resolutionId: resolution.resolutionId,
        latitude,
        longitude,
        method: "manual_pin",
      });
      if (!confirmed.success || !confirmed.location?.resolutionId) {
        setError(confirmed.error ?? "L’origine boutique n’a pas pu être confirmée côté serveur.");
        return;
      }
      updatePoint("pickup", {
        address: shop.address?.trim() || shop.name.trim(),
        latitude: String(shop.shop_lat),
        longitude: String(shop.shop_lng),
        confirmed: true,
        resolutionId: confirmed.location.resolutionId,
        source: "manual_confirmation",
        accuracyM: null,
        geocode: null,
      });
      setNotice("Boutique d’origine vérifiée et confirmée par le serveur.");
    } catch {
      setError("La boutique n’a pas pu être vérifiée. Réessayez ou choisissez une autre boutique.");
    } finally {
      setShopSelectionBusy(false);
    }
  }

  function continueFromPickup() {
    const problem = pointError(pickup, mode === "L2" ? "de collecte" : "de la boutique");
    if (problem) { setError(problem); return; }
    setError(null);
    setNotice(null);
    setStep("destination");
  }

  function continueFromDestination() {
    const problem = pointError(destination, "de livraison");
    if (problem) { setError(problem); return; }
    setError(null);
    setNotice(null);
    setStep("details");
  }

  function startOver() {
    setMode("L2");
    setStep("mode");
    setOriginShopId("");
    setPickup(emptyPoint());
    setDestination(emptyPoint());
    setPickupContactPhone("");
    setRecipientPhone("");
    setPayerPhone("");
    setInstructions("");
    setRequestId(null);
    setQuote(null);
    setPaymentStatus(null);
    setPaymentReference(null);
    setPaymentUrl(undefined);
    setPaymentId(null);
    setError(null);
    setNotice("Aucun paiement n’a été lancé. Vous pouvez recommencer le parcours.");
  }

  async function submitQuote() {
    setError(null);
    setNotice(null);
    if (!validPoint(pickup) || !validPoint(destination)) {
      setError("Les deux points doivent avoir une adresse, un repère confirmé par le serveur et une confirmation GPS.");
      setStep(pointError(pickup, "de collecte") ? "pickup" : "destination");
      return;
    }
    if (!pickupContactPhone.trim()) {
      setError("Saisissez le numéro de la personne à appeler au point de collecte.");
      setStep("details");
      return;
    }
    if (!recipientPhone.trim()) {
      setError("Saisissez le numéro de la personne à appeler au point de livraison.");
      setStep("details");
      return;
    }
    if (!payerPhone.trim()) {
      setError("Saisissez le numéro Mobile Money qui sera débité pour cette course.");
      setStep("details");
      return;
    }

    setBusy(true);
    setStep("quote");
    try {
      let activeRequestId = requestId;
      if (!activeRequestId) {
        const draft = await createDeliveryRequestDraft({
          deliveryMode: mode,
          pickupAddress: pickup.address,
          pickupLatitude: Number(pickup.latitude),
          pickupLongitude: Number(pickup.longitude),
          deliveryAddress: destination.address,
          deliveryLatitude: Number(destination.latitude),
          deliveryLongitude: Number(destination.longitude),
          pickupContactPhone,
          recipientPhone,
          instructions,
          originShopId: mode === "L3" ? originShopId : undefined,
        });
        if (!draft.success || !draft.requestId) {
          setStep("details");
          setError(draft.error ?? "La demande n’a pas pu être enregistrée. Vérifiez les informations puis réessayez.");
          return;
        }
        activeRequestId = draft.requestId;
        setRequestId(activeRequestId);
      }

      const payer = await setDeliveryRequestPayerPhone(activeRequestId, payerPhone);
      if (!payer.success) {
        setError(payer.error ?? "Le numéro Mobile Money n’a pas pu être enregistré. Réessayez sans recréer la demande.");
        return;
      }

      const priced = await quoteDeliveryRequest(activeRequestId, {
        pickupResolutionId: pickup.resolutionId,
        deliveryResolutionId: destination.resolutionId,
        pickupLocationSource: pickup.source,
        pickupAccuracyM: pickup.accuracyM,
        pickupGeocode: pickup.geocode,
        deliveryLocationSource: destination.source,
        deliveryAccuracyM: destination.accuracyM,
        deliveryGeocode: destination.geocode,
      });
      if (!priced.success) {
        setError(priced.error ?? "Le devis serveur est indisponible. Vos informations sont conservées; vous pouvez réessayer.");
        return;
      }
      setQuote(priced);
      setNotice("Devis serveur obtenu. Aucun dispatch n’est déclenché à cette étape.");
    } catch {
      setError("Le serveur n’a pas répondu. Vos informations sont conservées; réessayez le devis.");
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!requestId || !quote || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await createFeexPayDeliveryPayment(requestId, paymentNetwork);
      setPaymentId(result.paymentId ?? null);
      setPaymentUrl(result.paymentUrl);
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
      if (result.paymentUrl) {
        const opened = await openPaymentCheckout(result.paymentUrl);
        setNotice(opened
          ? "La page de paiement s’ouvre dans le navigateur sécurisé. Revenez dans Alliance Colis après validation dans Wave."
          : "La page Wave n’a pas pu être ouverte automatiquement. Consultez le suivi pour vérifier le statut du paiement.");
      }
    } catch {
      setError("La demande de paiement n’a pas abouti. Vérifiez son statut avant toute nouvelle tentative.");
    } finally {
      setBusy(false);
    }
  }

  const stepNumber = step === "mode" ? 1 : step === "pickup" ? 2 : step === "destination" ? 3 : step === "details" ? 4 : 5;
  const stepTitle = step === "mode" ? "Choisissez votre parcours"
    : step === "pickup" ? mode === "L2" ? "Point de collecte" : "Boutique de départ"
      : step === "destination" ? "Point de livraison"
        : step === "details" ? "Contact et paiement" : "Devis et paiement";

  return <main className="ac-delivery-wizard">
    <h1 className="ac-page-title">Nouvelle course</h1>
    <p className="ac-page-subtitle">Chaque étape s’affiche séparément. Vérifiez les points sur la carte avant de demander le devis.</p>

    <nav className="ac-wizard-progress" aria-label="Étapes de la course">
      {FLOW_LABELS.map((label, index) => {
        const isCurrent = index === stepNumber - 1;
        const isDone = index < stepNumber - 1;
        return <div className={`ac-wizard-progress__step${isCurrent ? " is-current" : ""}${isDone ? " is-done" : ""}`} key={label} aria-current={isCurrent ? "step" : undefined}>
          <span className="ac-wizard-progress__number">{isDone ? "✓" : index + 1}</span>
          <span className="ac-wizard-progress__label">{label}</span>
        </div>;
      })}
    </nav>

    <section className="ac-card ac-card--pad ac-delivery-wizard__panel" aria-labelledby="delivery-step-title">
      <div className="ac-delivery-wizard__heading">
        <span className="ac-delivery-wizard__step-count">Étape {stepNumber} sur {FLOW_LABELS.length}</span>
        <h2 id="delivery-step-title" className="ac-section-title">{stepTitle}</h2>
      </div>

      {step === "mode" && <div className="ac-delivery-mode-grid">
        <button type="button" className="ac-card ac-delivery-mode" onClick={() => chooseMode("L2")}>
          <span className="ac-delivery-mode__eyebrow">Course personnalisée</span>
          <strong>Point A <span aria-hidden="true">→</span> Point B</strong>
          <span>Vous indiquez le lieu de collecte et l’adresse de livraison.</span>
          <span className="ac-delivery-mode__action">Choisir cette course <span aria-hidden="true">→</span></span>
        </button>
        <button type="button" className="ac-card ac-delivery-mode" onClick={() => chooseMode("L3")}>
          <span className="ac-delivery-mode__eyebrow">Depuis une boutique</span>
          <strong>Boutique <span aria-hidden="true">→</span> Client</strong>
          <span>La boutique approuvée fournit le point de collecte.</span>
          <span className="ac-delivery-mode__action">Choisir cette course <span aria-hidden="true">→</span></span>
        </button>
      </div>}

      {step === "pickup" && <>
        {mode === "L2"
          ? <PointForm
            label="Point A · collecte"
            point={pickup}
            busy={busy || locatingPoint === "pickup" || confirmingPoint === "pickup"}
            onChange={(patch) => updatePoint("pickup", patch)}
            onConfirm={(checked) => void confirmPoint("pickup", checked)}
            onCurrent={() => void locatePoint("pickup")}
            onMapPointChange={(latitude, longitude) => { void handleMapPointChange("pickup", latitude, longitude); }}
          />
          : <>
            <p className="ac-text-sm">Choisissez une boutique approuvée. Son adresse et sa position enregistrées deviennent le point de collecte.</p>
            <label className="ac-field ac-mt-8">
              <span className="ac-label">Boutique d’origine</span>
              <select className="ac-input" value={originShopId} onChange={(event) => void selectShop(event.target.value)} disabled={busy || shopSelectionBusy || shopsLoading}>
                <option value="">{shopsLoading ? "Chargement des boutiques…" : "Sélectionner une boutique"}</option>
                {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}{shop.address ? ` · ${shop.address}` : ""}</option>)}
              </select>
              {!shopsLoading && shops.length === 0 && <small className="ac-help-text">Aucune boutique approuvée et géolocalisée n’est disponible actuellement.</small>}
            </label>
            {pickup.address && <PointForm
              label="Point de collecte de la boutique"
              point={pickup}
              locked
              busy={shopSelectionBusy}
              onChange={() => undefined}
              onConfirm={() => undefined}
              onCurrent={() => undefined}
              onMapPointChange={() => undefined}
            />}
            {shopSelectionBusy && <p className="ac-help-text" role="status">Vérification de la boutique et de sa position par le serveur…</p>}
          </>}
        <WizardActions onBack={() => setStep("mode")} onContinue={continueFromPickup} continueLabel="Continuer vers la livraison" disabled={busy || shopSelectionBusy} />
      </>}

      {step === "destination" && <>
        <PointForm
          label="Point B · livraison"
          point={destination}
          busy={busy || locatingPoint === "destination" || confirmingPoint === "destination"}
          onChange={(patch) => updatePoint("destination", patch)}
          onConfirm={(checked) => void confirmPoint("destination", checked)}
          onCurrent={() => void locatePoint("destination")}
          onMapPointChange={(latitude, longitude) => { void handleMapPointChange("destination", latitude, longitude); }}
        />
        <WizardActions onBack={() => setStep("pickup")} onContinue={continueFromDestination} continueLabel="Continuer vers les contacts" disabled={busy} />
      </>}

      {step === "details" && <>
        <div className="ac-delivery-summary">
          <div><span>Collecte</span><strong>{pickup.address}</strong></div>
          <div><span>Livraison</span><strong>{destination.address}</strong></div>
        </div>
        <div className="ac-form-grid ac-mt-8">
          <label className="ac-field">
            <span className="ac-label">Téléphone au point de collecte</span>
            <input className="ac-input" type="tel" autoComplete="tel" inputMode="tel" value={pickupContactPhone} onChange={(event) => setPickupContactPhone(event.target.value)} placeholder="07 XX XX XX XX" required disabled={busy} />
            <small className="ac-help">Le coursier appellera ce contact pour vous identifier au point de collecte.</small>
          </label>
          <label className="ac-field">
            <span className="ac-label">Téléphone du destinataire</span>
            <input className="ac-input" type="tel" autoComplete="tel" inputMode="tel" value={recipientPhone} onChange={(event) => setRecipientPhone(event.target.value)} placeholder="07 XX XX XX XX" required disabled={busy} />
            <small className="ac-help">Contact à appeler pour remettre le colis. Ce numéro ne sera pas débité.</small>
          </label>
          <label className="ac-field">
            <span className="ac-label">Numéro Mobile Money à débiter</span>
            <input className="ac-input" type="tel" autoComplete="tel" inputMode="tel" value={payerPhone} onChange={(event) => setPayerPhone(event.target.value)} placeholder="07 XX XX XX XX" required disabled={busy} />
            <small className="ac-help">Numéro du compte qui paie la course, selon l’opérateur choisi.</small>
          </label>
        </div>
        <label className="ac-field ac-mt-8">
          <span className="ac-label">Moyen de paiement</span>
          <select className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={busy || Boolean(paymentStatus)}>
            {FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}
          </select>
          <small className="ac-help">Choisissez l’opérateur Mobile Money correspondant au numéro qui sera débité.</small>
        </label>
        <label className="ac-field ac-mt-8">
          <span className="ac-label">Instructions (facultatif)</span>
          <textarea className="ac-input" rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Repère, étage, consigne…" disabled={busy} />
        </label>
        <p className="ac-help-text">Le devis sera calculé par le serveur. Aucun paiement ni dispatch n’est déclenché avant votre confirmation du tarif.</p>
        <WizardActions onBack={() => setStep("destination")} onContinue={() => void submitQuote()} continueLabel="Calculer mon devis" disabled={busy} />
      </>}

      {step === "quote" && <>
        <div className="ac-delivery-summary">
          <div><span>Collecte</span><strong>{pickup.address}</strong></div>
          <div><span>Livraison</span><strong>{destination.address}</strong></div>
        </div>
        {busy && <div className="ac-alert ac-alert--info ac-mt-8" role="status">Calcul sécurisé de l’itinéraire et du tarif en cours…</div>}
        {error && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</div>}
        {notice && <div className="ac-alert ac-alert--info ac-mt-8" role="status">{notice}</div>}
        {!quote && !busy && <div className="ac-delivery-wizard__actions">
          {!requestId && <button type="button" className="ac-btn ac-btn--outline" onClick={() => setStep("details")}>← Modifier les contacts</button>}
          <button type="button" className="ac-btn ac-btn--primary" disabled={busy} onClick={() => void submitQuote()}>{requestId ? "Réessayer le devis" : "Demander le devis"}</button>
          {requestId && <button type="button" className="ac-btn ac-btn--ghost" onClick={startOver}>Corriger les points et recommencer</button>}
        </div>}
        {quote && <div className="ac-card ac-card--pad ac-mt-8">
          <h3 className="ac-section-title">Votre devis de course</h3>
          <p className="ac-text-sm">Distance : {quote.distanceKm?.toFixed(2)} km · Durée estimée : {Math.ceil((quote.durationSeconds ?? 0) / 60)} min</p>
          <p className="ac-stat-card__value">{formatFCFA(quote.deliveryFee ?? 0)}</p>
          <p className="ac-text-sm">Référence : {requestId?.slice(0, 8).toUpperCase()}</p>
          <label className="ac-field ac-mt-8">
            <span className="ac-label">Opérateur Mobile Money</span>
            <select className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={busy || Boolean(paymentStatus)}>
              {FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}
            </select>
          </label>
          {!paymentStatus && <><PaymentProtectionNotice /><button className="ac-btn ac-btn--primary ac-mt-8" disabled={busy} onClick={() => void pay()}>{busy ? "Préparation du paiement…" : `Payer la course — ${formatFCFA(quote.deliveryFee ?? 0)}`}</button></>}
          {paymentStatus && requestId && <PaymentStatusAnimation
            deliveryRequestId={requestId}
            paymentId={paymentId ?? undefined}
            paymentUrl={paymentUrl}
            amount={quote.deliveryFee ?? 0}
            initialStatus={paymentStatus}
            initialReference={paymentReference}
            onContinue={(serverStatus) => {
              if (serverStatus !== "paid") {
                setNotice("Le paiement n’est pas encore confirmé par le serveur. Ne le relancez pas; son statut continue d’être vérifié.");
                return;
              }
              navigateWithParams({ workspace: "customer", tab: "tracking", order_id: requestId });
            }}
            onRetry={() => { setPaymentStatus(null); setPaymentReference(null); setPaymentUrl(undefined); setPaymentId(null); setNotice(null); window.setTimeout(() => void pay(), 0); }}
            continueLabel="Continuer"
          />}
        </div>}
      </>}

      {error && step !== "quote" && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</div>}
      {notice && step !== "quote" && <div className="ac-alert ac-alert--info ac-mt-8" role="status">{notice}</div>}
    </section>
  </main>;
}

function WizardActions({ onBack, onContinue, continueLabel, disabled = false }: { onBack: () => void; onContinue: () => void; continueLabel: string; disabled?: boolean }) {
  return <div className="ac-delivery-wizard__actions">
    <button type="button" className="ac-btn ac-btn--outline" onClick={onBack} disabled={disabled}>← Retour</button>
    <button type="button" className="ac-btn ac-btn--primary" onClick={onContinue} disabled={disabled}>{continueLabel} →</button>
  </div>;
}

function PointForm({ label, point, locked = false, busy = false, onChange, onConfirm, onCurrent, onMapPointChange }: { label: string; point: Point; locked?: boolean; busy?: boolean; onChange: (patch: Partial<Point>) => void; onConfirm: (checked: boolean) => void; onCurrent: () => void; onMapPointChange: (latitude: number, longitude: number) => void }) {
  const confirmationId = `confirm-gps-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  const coordinatesValid = validCoordinates(latitude, longitude);
  const gpsResolutionReady = point.source !== "gps" || (
    Boolean(point.resolutionId) && point.accuracyM !== null &&
    point.accuracyM <= GPS_MAX_AUTO_ACCURACY_M
  );
  const searchProximity = coordinatesValid ? { latitude, longitude } : undefined;
  return <div className="ac-card ac-card--pad ac-mt-8">
    <h3 className="ac-section-title">{label}</h3>
    <AddressAutocompleteInput
      label="Adresse ou repère"
      value={point.address}
      disabled={locked || busy}
      purpose={label.toLowerCase().includes("collecte") || label.toLowerCase().includes("boutique") ? "pickup" : "dropoff"}
      onChange={(address) => onChange({ address })}
      onSelect={(result: GeocodedAddress) => onChange({
        address: result.place_name,
        latitude: result.latitude.toFixed(7),
        longitude: result.longitude.toFixed(7),
        confirmed: false,
        resolutionId: result.resolution_id ?? null,
        source: "geocoded_address",
        accuracyM: null,
        geocode: {
          provider: result.provider ?? "here",
          result_id: result.id,
          feature_type: result.feature_type,
          relevance: result.relevance,
          query: result.matched_query,
          match_confidence: result.match_confidence,
          match_reason: result.match_reason,
        },
      })}
      placeholder="Commune, quartier, repère…"
      proximity={searchProximity}
    />
    <small className="ac-help-text">Recherchez l’adresse, puis vérifiez ou ajustez le repère sur la carte avant de confirmer.</small>
    {!locked && <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">
      <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={onCurrent} disabled={busy}>{busy ? "Localisation…" : "Utiliser ma position GPS"}</button>
    </div>}
    <DeliveryLocationMap
      purpose={label.toLowerCase().includes("collecte") || label.toLowerCase().includes("boutique") ? "pickup" : "dropoff"}
      latitude={coordinatesValid ? latitude : 5.36}
      longitude={coordinatesValid ? longitude : -4.0}
      label={point.address}
      gpsAccuracyM={point.accuracyM}
      disabled={locked || busy}
      onChange={(nextLatitude, nextLongitude) => onMapPointChange(nextLatitude, nextLongitude)}
    />
    {point.accuracyM !== null && <small className="ac-help-text">Précision GPS estimée : ±{Math.round(point.accuracyM)} m. Le cercle bleu visualise cette marge; le repère rouge suit automatiquement la meilleure mesure.</small>}
    <div className="ac-checkbox ac-mt-8">
      <input id={confirmationId} className="ac-checkbox__input" type="checkbox" checked={point.confirmed} disabled={locked || busy || !gpsResolutionReady} onChange={(event) => onConfirm(event.target.checked)} />
      <label className="ac-checkbox__label" htmlFor={confirmationId}>{point.confirmed ? "Point confirmé par le serveur" : "Je confirme précisément ce point GPS."}</label>
    </div>
  </div>;
}
