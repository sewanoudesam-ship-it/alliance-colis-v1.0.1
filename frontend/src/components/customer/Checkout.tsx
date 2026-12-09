import { useRef, useState } from "react";
import { cancelUnpaidOrder, checkoutCart, confirmLocation, quoteDeliveryRoute, resolveLocation, reverseGeocodeDeliveryLocation, type CheckoutOrder, type GeocodedAddress } from "../../services/orderService";
import { GeolocationAcquisitionError, GPS_MAX_AUTO_ACCURACY_M, getPreciseCurrentPosition, geolocationAcquisitionMessage, type BrowserLocationFix } from "../../services/geolocationService";
import { clearCart } from "../../services/cartService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, openPaymentCheckout, type FeexPayNetwork } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";
import type { CartItem } from "../../types";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import AddressAutocompleteInput from "../shared/AddressAutocompleteInput";
import DeliveryLocationMap from "../shared/DeliveryLocationMap";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import logo from "../../assets/logo.webp";

type Props = {
  userId: string;
  cartItems: CartItem[];
  onBack: () => void;
  onSuccess: (orderId?: string) => void;
  onPaymentConfirmed?: (orderId: string) => void;
};

type Step = "address" | "order";

/** Le serveur est l'unique autorité pour la commande, le stock et les montants. */
export default function Checkout({ userId, cartItems, onBack, onSuccess, onPaymentConfirmed }: Props) {
  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [pickupContactPhone, setPickupContactPhone] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [locationSource, setLocationSource] = useState<"gps" | "manual_confirmation" | "geocoded_address">("gps");
  const [geocodeMetadata, setGeocodeMetadata] = useState<GeocodedAddress | null>(null);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [resolutionId, setResolutionId] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("wave_ci");
  const [createdOrder, setCreatedOrder] = useState<CheckoutOrder | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paymentLocked, setPaymentLocked] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState<string | undefined>();
  const [paymentUrl, setPaymentUrl] = useState<string | undefined>();
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mapAddressRequestRef = useRef(0);

  async function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError("La géolocalisation n'est pas disponible sur cet appareil. Recherchez votre adresse ou choisissez le point sur la carte.");
      return;
    }
    setError(null);
    setNotice("Recherche de votre position GPS précise…");
    setLocating(true);

    const applyFixToMap = (fix: BrowserLocationFix) => {
      setLatitude(fix.latitude.toFixed(7));
      setLongitude(fix.longitude.toFixed(7));
      setAccuracyM(Math.ceil(fix.accuracyM));
      setAddress("");
      setLocationSource("gps");
      setGeocodeMetadata(null);
      setLocationConfirmed(false);
      setResolutionId(null);
      setNotice(`Position GPS en cours d’amélioration… précision estimée ±${Math.ceil(fix.accuracyM)} m.`);
    };

    const applyReverseGeocode = async (fix: BrowserLocationFix) => {
      const reverse = await reverseGeocodeDeliveryLocation(fix.latitude, fix.longitude);
      const nextAddress = reverse.success ? reverse.address ?? "" : "";
      setAddress(nextAddress);
      setLatitude(fix.latitude.toFixed(7));
      setLongitude(fix.longitude.toFixed(7));
      setAccuracyM(Math.ceil(fix.accuracyM));
      setLocationSource("gps");
      setGeocodeMetadata(null);
      setLocationConfirmed(false);
      setResolutionId(null);
      return nextAddress;
    };

    try {
      const fix = await getPreciseCurrentPosition({ onBestFix: applyFixToMap });
      const detectedAddress = await applyReverseGeocode(fix);
      if (!detectedAddress) {
        setNotice("Le point GPS est placé, mais le nom du quartier n’a pas pu être trouvé. Complétez l’adresse avant de continuer.");
      }
      const accuracy = Math.ceil(fix.accuracyM);
      const resolution = await resolveLocation({
        purpose: "customer_delivery",
        source: "gps",
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyM: accuracy,
        addressLabel: detectedAddress || null,
      });
      if (!resolution.success || !resolution.resolutionId) {
        setError(resolution.error ?? "La position GPS n’a pas pu être sécurisée côté serveur.");
        return;
      }
      setResolutionId(resolution.resolutionId);
      setNotice(detectedAddress
        ? `Position GPS sécurisée par le serveur (précision estimée ±${accuracy} m). Vérifiez l’adresse et confirmez le point.`
        : "Position GPS sécurisée par le serveur. Ajoutez le nom du quartier puis confirmez ce point.");
    } catch (error) {
      if (error instanceof GeolocationAcquisitionError) {
        if (error.bestFix) {
          try {
            await applyReverseGeocode(error.bestFix);
          } catch {
            // Keep the best coordinates on the map if reverse geocoding is unavailable.
          }
        }
        setError(geolocationAcquisitionMessage(error));
      } else {
        setError("La position a été détectée, mais son adresse ou sa validation serveur n’a pas abouti. Vérifiez la connexion puis relancez la localisation; ce point n’est pas confirmé.");
      }
    } finally {
      setLocating(false);
    }
  }

  function handleAddressChange(nextAddress: string) {
    setAddress(nextAddress);
    setLatitude("");
    setLongitude("");
    setAccuracyM(null);
    setLocationSource("manual_confirmation");
    setGeocodeMetadata(null);
    setLocationConfirmed(false);
    setResolutionId(null);
    setNotice(null);
  }

  function selectGeocodedAddress(result: GeocodedAddress) {
    setAddress(result.place_name);
    setLatitude(result.latitude.toFixed(7));
    setLongitude(result.longitude.toFixed(7));
    setAccuracyM(null);
    setLocationSource("geocoded_address");
    setGeocodeMetadata(result);
    setResolutionId(result.resolution_id ?? null);
    setLocationConfirmed(false);
    setNotice("Repère sélectionné. Vérifiez le lieu indiqué, puis confirmez-le.");
  }

  async function handleMapPointChange(nextLatitude: number, nextLongitude: number) {
    const requestId = ++mapAddressRequestRef.current;
    setLatitude(nextLatitude.toFixed(7));
    setLongitude(nextLongitude.toFixed(7));
    setAccuracyM(null);
    setLocationSource("manual_confirmation");
    setLocationConfirmed(false);
    setResolutionId(null);
    setGeocodeMetadata(null);
    setNotice("Point GPS sélectionné. Identification de l’adresse en cours…");
    const reverseGeocode = await reverseGeocodeDeliveryLocation(nextLatitude, nextLongitude);
    if (requestId !== mapAddressRequestRef.current) return;
    if (reverseGeocode.success && reverseGeocode.address) {
      setAddress(reverseGeocode.address);
      setNotice("Adresse synchronisée avec le point GPS. Confirmez le point pour continuer.");
    } else {
      setNotice("Point GPS sélectionné. Vérifiez ou complétez l’adresse avant de confirmer.");
    }
  }

  async function confirmCheckoutLocation(checked: boolean) {
    if (!checked) {
      setLocationConfirmed(false);
      return;
    }
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
      setError("Utilisez votre position GPS ou sélectionnez un point sur la carte avant de confirmer la destination.");
      return;
    }
    if (locationSource === "gps" && (
      !resolutionId || accuracyM === null || accuracyM > GPS_MAX_AUTO_ACCURACY_M
    )) {
      setError("La position GPS n’est pas encore suffisamment précise ou sécurisée. Réessayez le GPS précis ou ajustez le repère manuellement.");
      return;
    }
    setError(null);
    let nextResolutionId = resolutionId;
    const requiresManualPin = locationSource === "manual_confirmation"
      || (locationSource === "geocoded_address" && geocodeMetadata?.match_confidence !== "high");
    if (!nextResolutionId || requiresManualPin) {
      const resolution = await resolveLocation({ purpose: "customer_delivery", source: "manual_pin", latitude: lat, longitude: lng, addressLabel: address });
      if (!resolution.success || !resolution.resolutionId) {
        setError(resolution.error ?? "Le serveur n’a pas pu préparer ce point GPS.");
        return;
      }
      nextResolutionId = resolution.resolutionId;
      setResolutionId(nextResolutionId);
    }
    const confirmationMethod = locationSource === "gps" || (locationSource === "geocoded_address" && geocodeMetadata?.match_confidence === "high")
      ? "exact_match" : "manual_pin";
    const confirmed = await confirmLocation({ resolutionId: nextResolutionId, latitude: lat, longitude: lng, method: confirmationMethod });
    if (!confirmed.success) {
      setError(confirmed.error ?? "Le serveur a refusé la confirmation du point GPS.");
      return;
    }
    setLocationConfirmed(true);
    // La RPC de devis enregistre la source de la résolution serveur. Après une
    // confirmation exacte, elle reste donc gps ou geocoded_address. Elle ne
    // devient manual_confirmation que si un nouveau repère manuel a réellement
    // été créé pour ce point.
    setLocationSource(requiresManualPin ? "manual_confirmation" : locationSource);
    setNotice("Point GPS confirmé par le serveur.");
  }

  function validateLocation() {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
      setError("Utilisez votre position GPS ou sélectionnez un point sur la carte avant de confirmer la destination.");
      return false;
    }
    if (!locationConfirmed) {
      setError("Cochez la confirmation du point GPS pour sécuriser la livraison.");
      return false;
    }
    return true;
  }

  function continueToOrder() {
    setError(null);
    setNotice(null);
    if (cartItems.length === 0) {
      setError("Le panier est vide.");
      return;
    }
    if (!address.trim()) {
      setError("Veuillez saisir votre adresse, quartier ou point de repère.");
      return;
    }
    if (!validateLocation()) return;
    setStep("order");
  }

  async function handleCreateOrder() {
    if (busyRef.current || createdOrder) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      if (!resolutionId) {
        setError("Confirmez le point GPS sur la carte pour obtenir une résolution serveur.");
        return;
      }
      const routeQuote = await quoteDeliveryRoute(resolutionId);
      if (!routeQuote.success || !routeQuote.quoteId) {
        setError(routeQuote.error ?? "Impossible de calculer le trajet et le prix de livraison.");
        return;
      }
      setNotice(`Trajet routier calculé : ${routeQuote.distanceKm?.toFixed(2)} km. Frais : ${formatFCFA(routeQuote.deliveryFee ?? 0)}.`);
      const result = await checkoutCart(address, phone, notes, Number(latitude), Number(longitude), accuracyM ?? undefined, locationSource, routeQuote.quoteId, pickupContactPhone, recipientPhone);
      if (!result.success || !result.order) {
        setError(result.error ?? "Impossible de créer la commande.");
        return;
      }
      setCreatedOrder(result.order);
      setNotice("Votre commande est enregistrée. Vous pouvez maintenant procéder au paiement ou l’annuler si nécessaire.");
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  async function handlePay() {
    if (busyRef.current || !createdOrder) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const payment = await createFeexPayPayment(createdOrder.id, paymentNetwork);
      setPaymentId(payment.paymentId ?? null);
      setPaymentUrl(payment.paymentUrl);
      if (payment.status) setPaymentStatus(payment.status);
      if (!payment.success) {
        if (["failed", "cancelled"].includes(payment.status ?? "")) setPaymentLocked(true);
        if (payment.status === "reconciliation_pending") {
          setPaymentReference(payment.reference);
          setPaymentLocked(true);
          if (payment.paymentUrl) {
            const opened = await openPaymentCheckout(payment.paymentUrl);
            setNotice(opened
              ? "La page de paiement sécurisée s’ouvre dans le navigateur système. Revenez dans Alliance Colis après validation."
              : "La page de paiement n’a pas pu être ouverte automatiquement. Utilisez le bouton de reprise dans le suivi.");
          } else {
            setNotice(payment.error ?? "Le résultat FeexPay est incertain. Ne relancez pas le paiement et consultez le suivi de commande.");
          }
          return;
        }
        setError(payment.error ?? "Impossible d'initier le paiement FeexPay. Actualisez le suivi avant de réessayer.");
        return;
      }
      setPaymentReference(payment.reference);
      setPaymentLocked(true);
      if (payment.status === "paid") {
        setCreatedOrder((current) => current ? { ...current, status: "paid" } : current);
        await clearCart(userId);
        onPaymentConfirmed?.(createdOrder.id);
      } else if (payment.status === "reconciliation_pending") {
        setNotice(payment.error ?? "FeexPay n’a pas encore confirmé le résultat. Ne relancez pas le paiement et consultez le suivi de commande.");
      } else {
        setNotice("Votre paiement est en cours. Validez la demande sur votre téléphone, puis consultez le suivi de votre commande.");
      }
      if (payment.paymentUrl) {
        const opened = await openPaymentCheckout(payment.paymentUrl);
        setNotice(opened
          ? "La page de paiement sécurisée s’ouvre dans le navigateur système. Revenez dans Alliance Colis après validation."
          : "La page de paiement n’a pas pu être ouverte automatiquement. Consultez le suivi pour vérifier le statut.");
      }
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  async function handleCancel() {
    if (busyRef.current || !createdOrder) return;
    if (!window.confirm("Voulez-vous vraiment annuler cette commande ? Les articles seront remis dans votre panier.")) return;
    busyRef.current = true;
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await cancelUnpaidOrder(createdOrder.id);
      if (!result.success) {
        setError(result.error ?? "La commande ne peut plus être annulée.");
        return;
      }
      setNotice("Commande annulée. Les articles ont été remis dans votre panier.");
      setCreatedOrder((current) => current ? { ...current, status: "cancelled" } : current);
    } finally {
      setProcessing(false);
      busyRef.current = false;
    }
  }

  const proximityLatitude = Number(latitude);
  const proximityLongitude = Number(longitude);
  const addressProximity = latitude.trim() !== "" && longitude.trim() !== ""
    && Number.isFinite(proximityLatitude) && proximityLatitude >= -90 && proximityLatitude <= 90
    && Number.isFinite(proximityLongitude) && proximityLongitude >= -180 && proximityLongitude <= 180
    && !(proximityLatitude === 0 && proximityLongitude === 0)
    ? { latitude: proximityLatitude, longitude: proximityLongitude }
    : undefined;
  const isCancelled = createdOrder?.status === "cancelled";

  if (paymentLocked && createdOrder && paymentStatus) {
    return (
      <div>
        <h1 className="ac-page-title">Commande confirmée</h1>
        <PaymentStatusAnimation
          orderId={createdOrder.id}
          paymentId={paymentId ?? undefined}
          paymentUrl={paymentUrl}
          amount={createdOrder.total_amount}
          initialStatus={paymentStatus}
          initialReference={paymentReference}
          onContinue={() => onSuccess(createdOrder.id)}
          onRetry={() => { setPaymentLocked(false); setPaymentStatus(null); setPaymentReference(undefined); setPaymentUrl(undefined); setPaymentId(null); }}
          continueLabel="Voir le suivi de ma commande"
        />
      </div>
    );
  }

  return (
    <div>
      <button className="ac-btn ac-btn--ghost ac-mb-8" style={{ width: "auto" }} onClick={onBack} disabled={processing}>← Retour au panier</button>
      <h1 className="ac-page-title">{step === "address" ? "Adresse de livraison" : "Votre commande"}</h1>

      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {notice && <div className="ac-alert ac-alert--success" role="status">{notice}</div>}

      {step === "address" && (
        <div className="ac-card ac-card--pad">
          <AddressAutocompleteInput
            label="Adresse / quartier / point de repère"
            value={address}
            onChange={handleAddressChange}
            onSelect={selectGeocodedAddress}
            placeholder="Ex : Yopougon, Soghon, marché Kassemblé"
            disabled={processing || locating}
            proximity={addressProximity}
          />
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-pickup-phone">Téléphone du lieu de collecte</label>
            <input id="checkout-pickup-phone" className="ac-input" type="tel" autoComplete="tel" inputMode="tel" value={pickupContactPhone} onChange={(e) => setPickupContactPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" disabled={processing} required />
            <span className="ac-help-text">Contact de l’entrepôt ou du point de collecte. Ce numéro ne sera pas débité.</span>
          </div>
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-recipient-phone">Téléphone du lieu de livraison</label>
            <input id="checkout-recipient-phone" className="ac-input" type="tel" autoComplete="tel" inputMode="tel" value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" disabled={processing} required />
            <span className="ac-help-text">Contact à appeler pour remettre le colis. Ce numéro ne sera pas débité.</span>
          </div>
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-phone">Numéro Mobile Money à débiter</label>
            <input id="checkout-phone" className="ac-input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" disabled={processing} />
            <span className="ac-help-text">Ce numéro Mobile Money sera utilisé uniquement pour le débit selon l’opérateur choisi.</span>
          </div>
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-notes">Note pour la livraison (optionnel)</label>
            <textarea id="checkout-notes" className="ac-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Point de repère ou instruction utile" disabled={processing} />
          </div>
          <div className="ac-alert ac-alert--info ac-mb-8">
            <strong>Position exacte obligatoire :</strong> elle permet de calculer le trajet et d’éviter une livraison à la mauvaise adresse.
          </div>
          <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mb-8">
            <button type="button" className="ac-btn ac-btn--outline" onClick={useCurrentLocation} disabled={processing || locating}>
              {locating ? "Localisation…" : "Utiliser ma position GPS"}
            </button>
          </div>
          <DeliveryLocationMap
            key={locationSource}
            latitude={addressProximity?.latitude ?? 5.36}
            longitude={addressProximity?.longitude ?? -4.0}
            disabled={processing || locating}
            label={address}
            gpsAccuracyM={accuracyM}
            onChange={(nextLatitude, nextLongitude) => { void handleMapPointChange(nextLatitude, nextLongitude); }}
          />
          <label className="ac-check ac-mb-8">
            <input type="checkbox" checked={locationConfirmed} onChange={(e) => { void confirmCheckoutLocation(e.target.checked); }} disabled={processing || locating || (locationSource === "gps" && (!resolutionId || accuracyM === null || accuracyM > GPS_MAX_AUTO_ACCURACY_M))} />
            <span>Je confirme que ce point GPS correspond au lieu exact de livraison{accuracyM != null ? ` (précision estimée : ${accuracyM} m)` : ""}.</span>
          </label>
          <div className="ac-alert ac-alert--info">Les frais de livraison et le montant total vous seront présentés avant le paiement.</div>
          <button className="ac-btn ac-btn--primary" disabled={processing} onClick={continueToOrder}>Continuer</button>
        </div>
      )}

      {step === "order" && (
        <div className="ac-card ac-card--pad">
          {!createdOrder ? (
            <>
              <p className="ac-text-sm ac-mb-8">Vérifiez votre commande avant de la confirmer. Aucun paiement ne sera lancé à cette étape.</p>
              <button className="ac-btn ac-btn--primary" disabled={processing} onClick={() => void handleCreateOrder()}>
                {processing ? "Création sécurisée…" : "Confirmer ma commande"}
              </button>
            </>
          ) : (
            <>
              <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Total produits</span><strong>{formatFCFA(createdOrder.subtotal)}</strong></div>
              <div className="ac-flex ac-justify-between ac-mb-8"><span className="ac-text-sm">Livraison</span><strong>{formatFCFA(createdOrder.delivery_fee)}</strong></div>
              <div className="ac-flex ac-justify-between ac-mb-8"><span>Total</span><strong>{formatFCFA(createdOrder.total_amount)}</strong></div>
              <p className="ac-text-sm ac-mb-8">Référence : <strong>#{createdOrder.id.slice(0, 8).toUpperCase()}</strong> · État : <strong>{isCancelled ? "Annulée" : "En attente de paiement"}</strong></p>

              {!isCancelled && (
                <>
                  <div className="ac-feexpay-selector" aria-label="Sélection du pays et du moyen de paiement">
                    <div className="ac-feexpay-merchant">
                      <img src={logo} alt="" className="ac-feexpay-merchant__logo" />
                      <strong>Alliance Colis</strong>
                      <span className="ac-feexpay-chevron" aria-hidden="true">⌄</span>
                    </div>
                    <div className="ac-feexpay-country-label">Pays</div>
                    <div className="ac-feexpay-country">
                      <span className="ac-feexpay-flag" aria-hidden="true">🇨🇮</span>
                      <span>Côte d’Ivoire</span>
                      <span className="ac-feexpay-chevron" aria-hidden="true">⌄</span>
                    </div>
                  </div>
                  <div className="ac-field ac-mb-8">
                    <span className="ac-label" id="payment-network-label">Choisissez un moyen de paiement</span>
                    <div className="ac-payment-method-list" role="radiogroup" aria-labelledby="payment-network-label">
                      {FEEXPAY_NETWORKS.map((network) => (
                        <button
                          key={network.value}
                          type="button"
                          className={`ac-payment-method${paymentNetwork === network.value ? " ac-payment-method--selected" : ""}`}
                          role="radio"
                          aria-checked={paymentNetwork === network.value}
                          onClick={() => setPaymentNetwork(network.value)}
                          disabled={processing}
                        >
                          <span className={`ac-payment-method__logo ac-payment-method__logo--${network.value}`} aria-hidden="true">{network.label === "MTN Mobile Money" ? "MTN" : network.label === "Orange Money" ? "OM" : network.label === "Moov Money" ? "Moov" : network.label}</span>
                          <span className="ac-payment-method__name">{network.label}</span>
                          <span className="ac-payment-method__arrow" aria-hidden="true">›</span>
                        </button>
                      ))}
                    </div>
                    <span className="ac-help-text">{FEEXPAY_NETWORKS.find((network) => network.value === paymentNetwork)?.hint}. Le numéro doit correspondre à ce moyen de paiement.</span>
                  </div>
                  <PaymentProtectionNotice />
                  <div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}>
                  {!paymentLocked && <button className="ac-btn ac-btn--primary" disabled={processing} onClick={() => void handlePay()}>{processing ? "Préparation du paiement…" : `Payer maintenant — ${formatFCFA(createdOrder.total_amount)}`}</button>}
                  {!paymentLocked && <button className="ac-btn ac-btn--danger" disabled={processing} onClick={() => void handleCancel()}>Annuler ma commande</button>}
                </div>
                {paymentLocked && <div className="ac-alert ac-alert--info ac-mt-8" role="status">{notice ?? "Votre paiement est en cours de confirmation. Merci de patienter et de ne pas relancer le paiement."}</div>}
              </>
              )}
              <button className="ac-btn ac-btn--ghost ac-mt-8" disabled={processing} onClick={() => onSuccess(createdOrder.id)}>Voir mes commandes</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
