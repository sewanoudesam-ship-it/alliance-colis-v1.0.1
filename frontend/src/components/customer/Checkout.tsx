import { useRef, useState } from "react";
import { cancelUnpaidOrder, checkoutCart, geocodeDeliveryAddress, quoteDeliveryRoute, reverseGeocodeDeliveryLocation, type CheckoutOrder, type GeocodedAddress } from "../../services/orderService";
import { clearCart } from "../../services/cartService";
import { createFeexPayPayment, FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import { formatFCFA } from "../../utils/format";
import type { CartItem } from "../../types";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";

type Props = {
  userId: string;
  cartItems: CartItem[];
  onBack: () => void;
  onSuccess: () => void;
  onPaymentConfirmed?: (orderId: string) => void;
};

type Step = "address" | "order";

/** Le serveur est l'unique autorité pour la commande, le stock et les montants. */
export default function Checkout({ userId, cartItems, onBack, onSuccess, onPaymentConfirmed }: Props) {
  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [locationSource, setLocationSource] = useState<"gps" | "manual_confirmation" | "geocoded_address">("gps");
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [geocodedResults, setGeocodedResults] = useState<GeocodedAddress[]>([]);
  const [locating, setLocating] = useState(false);
  const [paymentNetwork, setPaymentNetwork] = useState<FeexPayNetwork>("mtn_ci");
  const [createdOrder, setCreatedOrder] = useState<CheckoutOrder | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paymentLocked, setPaymentLocked] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState<string | undefined>();
  const busyRef = useRef(false);

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError("La géolocalisation n'est pas disponible sur cet appareil. Saisissez les coordonnées GPS manuellement.");
      return;
    }
    setError(null);
    setLocating(true);
	navigator.geolocation.getCurrentPosition(
		async (position) => {
			const nextLatitude = position.coords.latitude;
			const nextLongitude = position.coords.longitude;
			setLatitude(nextLatitude.toFixed(7));
			setLongitude(nextLongitude.toFixed(7));
			setAccuracyM(Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null);
			setLocationSource("gps");
			setLocationConfirmed(false);
			setNotice("Position GPS récupérée. Identification du lieu en cours…");
			const reverseGeocode = await reverseGeocodeDeliveryLocation(nextLatitude, nextLongitude);
			if (reverseGeocode.success && reverseGeocode.address) {
				setAddress(reverseGeocode.address);
				setNotice("Position calibrée. L’adresse détectée a été ajoutée ; vérifiez-la puis confirmez le point GPS.");
			} else {
				setNotice("Position GPS récupérée, mais le nom du lieu n’a pas pu être déterminé. Ajoutez ou vérifiez l’adresse manuellement.");
			}
			setLocating(false);
		},
      () => {
        setLocating(false);
        setError("Position GPS indisponible. Autorisez la localisation ou saisissez latitude et longitude manuellement.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function searchAddress() {
    if (address.trim().length < 3) {
      setError("Saisissez au moins un quartier, une commune ou un point de repère.");
      return;
    }
    setGeocoding(true);
    setError(null);
    setNotice(null);
    try {
      const proximity = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
        ? { latitude: Number(latitude), longitude: Number(longitude) }
        : undefined;
      const result = await geocodeDeliveryAddress(address, proximity);
      if (!result.success) {
        setError(result.error ?? "Le repère n'a pas pu être recherché.");
        return;
      }
      setGeocodedResults(result.results);
      if (result.results.length === 0) setNotice("Aucun repère fiable trouvé. Ajoutez une précision ou utilisez votre position GPS.");
      else setNotice("Sélectionnez le résultat qui correspond exactement à votre lieu.");
    } finally {
      setGeocoding(false);
    }
  }

  function selectGeocodedAddress(result: GeocodedAddress) {
    setAddress(result.place_name);
    setLatitude(result.latitude.toFixed(7));
    setLongitude(result.longitude.toFixed(7));
    setAccuracyM(null);
    setLocationSource("geocoded_address");
    setLocationConfirmed(false);
    setNotice("Repère sélectionné. Vérifiez le lieu indiqué, puis confirmez-le.");
  }

  function validateLocation() {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
      setError("Saisissez une position GPS réelle avant de confirmer la destination.");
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
      const routeQuote = await quoteDeliveryRoute(Number(latitude), Number(longitude));
      if (!routeQuote.success || !routeQuote.quoteId) {
        setError(routeQuote.error ?? "Impossible de calculer le trajet et le prix de livraison.");
        return;
      }
      setNotice(`Trajet routier calculé : ${routeQuote.distanceKm?.toFixed(2)} km. Frais : ${formatFCFA(routeQuote.deliveryFee ?? 0)}.`);
      const result = await checkoutCart(address, phone, notes, Number(latitude), Number(longitude), accuracyM ?? undefined, locationSource, routeQuote.quoteId);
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
      if (payment.status) setPaymentStatus(payment.status);
      if (!payment.success) {
        if (["failed", "cancelled"].includes(payment.status ?? "")) setPaymentLocked(true);
        if (payment.status === "reconciliation_pending") {
          setPaymentReference(payment.reference);
          setPaymentLocked(true);
          setNotice(payment.error ?? "Le résultat FeexPay est incertain. Ne relancez pas le paiement et consultez le suivi de commande.");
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

  const isCancelled = createdOrder?.status === "cancelled";

  if (paymentLocked && createdOrder && paymentStatus) {
    return (
      <div>
        <h1 className="ac-page-title">Commande confirmée</h1>
        <PaymentStatusAnimation
          orderId={createdOrder.id}
          amount={createdOrder.total_amount}
          initialStatus={paymentStatus}
          initialReference={paymentReference}
          onContinue={onSuccess}
          onRetry={() => { setPaymentLocked(false); setPaymentStatus(null); setPaymentReference(undefined); }}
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
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-address">Adresse / quartier / point de repère</label>
            <input id="checkout-address" className="ac-input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ex : Yopougon, Soghon, marché Kassemblé" disabled={processing} />
            <button type="button" className="ac-btn ac-btn--outline ac-mt-4" onClick={() => void searchAddress()} disabled={processing || geocoding}>
              {geocoding ? "Recherche du repère…" : "Rechercher ce lieu sur la carte"}
            </button>
          </div>
          {geocodedResults.length > 0 && (
            <div className="ac-card ac-card--pad ac-mb-8" role="listbox" aria-label="Résultats de recherche d'adresse">
              <strong>Repères trouvés</strong>
              {geocodedResults.map((result) => (
                <button type="button" key={`${result.id ?? result.place_name}-${result.latitude}`} className="ac-btn ac-btn--ghost ac-mt-4" style={{ width: "100%", textAlign: "left" }} onClick={() => selectGeocodedAddress(result)}>
                  {result.place_name}
                </button>
              ))}
            </div>
          )}
          <div className="ac-field">
            <label className="ac-label" htmlFor="checkout-phone">Numéro à débiter</label>
            <input id="checkout-phone" className="ac-input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex : 07 00 00 00 00" disabled={processing} />
            <span className="ac-help-text">Ce numéro Mobile Money sera utilisé pour le débit de la commande selon l’opérateur choisi.</span>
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
          <div className="ac-grid-2">
            <div className="ac-field">
              <label className="ac-label" htmlFor="checkout-latitude">Latitude</label>
              <input id="checkout-latitude" className="ac-input" inputMode="decimal" value={latitude} onChange={(e) => { setLatitude(e.target.value); setLocationSource("manual_confirmation"); setLocationConfirmed(false); }} placeholder="Ex : 5.359951" disabled={processing} />
            </div>
            <div className="ac-field">
              <label className="ac-label" htmlFor="checkout-longitude">Longitude</label>
              <input id="checkout-longitude" className="ac-input" inputMode="decimal" value={longitude} onChange={(e) => { setLongitude(e.target.value); setLocationSource("manual_confirmation"); setLocationConfirmed(false); }} placeholder="Ex : -4.008256" disabled={processing} />
            </div>
          </div>
          <label className="ac-check ac-mb-8">
            <input type="checkbox" checked={locationConfirmed} onChange={(e) => setLocationConfirmed(e.target.checked)} disabled={processing} />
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
                  <div className="ac-field ac-mb-8">
                    <label className="ac-label" htmlFor="payment-network">Opérateur Mobile Money</label>
                    <select id="payment-network" className="ac-input" value={paymentNetwork} onChange={(event) => setPaymentNetwork(event.target.value as FeexPayNetwork)} disabled={processing}>
                      {FEEXPAY_NETWORKS.map((network) => <option key={network.value} value={network.value}>{network.label}</option>)}
                    </select>
                    <span className="ac-help-text">{FEEXPAY_NETWORKS.find((network) => network.value === paymentNetwork)?.hint}. Le numéro doit correspondre à cet opérateur.</span>
                  </div>
                  <div className="ac-alert ac-alert--info ac-mb-8">Après votre validation, vous recevrez une confirmation de paiement.</div>
                  <div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}>
                  {!paymentLocked && <button className="ac-btn ac-btn--primary" disabled={processing} onClick={() => void handlePay()}>{processing ? "Préparation du paiement…" : `Payer maintenant — ${formatFCFA(createdOrder.total_amount)}`}</button>}
                  {!paymentLocked && <button className="ac-btn ac-btn--danger" disabled={processing} onClick={() => void handleCancel()}>Annuler ma commande</button>}
                </div>
                {paymentLocked && <div className="ac-alert ac-alert--info ac-mt-8" role="status">{notice ?? "Votre paiement est en cours de confirmation. Merci de patienter et de ne pas relancer le paiement."}</div>}
              </>
              )}
              <button className="ac-btn ac-btn--ghost ac-mt-8" disabled={processing} onClick={onSuccess}>Voir mes commandes</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
