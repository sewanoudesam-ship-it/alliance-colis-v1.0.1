import { useState, type FormEvent } from "react";
import { updateShopLocation } from "../../services/shopService";
import type { Shop } from "../../types";

type Props = {
  shop: Shop;
  onSaved: (shop: Shop) => void;
};

type FormState = {
  latitude: string;
  longitude: string;
};

type Message = { type: "success" | "danger" | "info"; text: string } | null;

function parseCoordinate(value: string, label: string, min: number, max: number): number {
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} doit être comprise entre ${min} et ${max}.`);
  }
  return parsed;
}

export default function ShopLocationSettings({ shop, onSaved }: Props) {
  const [form, setForm] = useState<FormState>({
    latitude: shop.shop_lat == null ? "" : String(shop.shop_lat),
    longitude: shop.shop_lng == null ? "" : String(shop.shop_lng),
  });
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  function updateField(field: keyof FormState, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage(null);
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setMessage({ type: "danger", text: "La géolocalisation n’est pas disponible sur cet appareil. Renseignez les coordonnées manuellement." });
      return;
    }
    setLocating(true);
    setMessage({ type: "info", text: "Autorisez la localisation dans votre navigateur pour récupérer la position de la boutique." });
    navigator.geolocation.getCurrentPosition(
      (position) => {
        updateField("latitude", position.coords.latitude.toFixed(7));
        updateField("longitude", position.coords.longitude.toFixed(7));
        setLocating(false);
        setMessage({ type: "success", text: "Position récupérée. Vérifiez-la sur Google Maps avant d’enregistrer." });
      },
      (error) => {
        setLocating(false);
        setMessage({
          type: "danger",
          text: error.code === error.PERMISSION_DENIED
            ? "Accès à la localisation refusé. Autorisez la localisation ou renseignez les coordonnées manuellement."
            : "Position indisponible. Vérifiez l’autorisation du navigateur et réessayez.",
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function openGoogleMaps() {
    try {
      const latitude = parseCoordinate(form.latitude, "La latitude", -90, 90);
      const longitude = parseCoordinate(form.longitude, "La longitude", -180, 180);
      window.open(`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`, "_blank", "noopener,noreferrer");
    } catch (cause) {
      setMessage({ type: "danger", text: cause instanceof Error ? cause.message : "Coordonnées invalides." });
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const latitude = parseCoordinate(form.latitude, "La latitude", -90, 90);
      const longitude = parseCoordinate(form.longitude, "La longitude", -180, 180);
      setSaving(true);
      setMessage({ type: "info", text: "Enregistrement de la position…" });
      const result = await updateShopLocation(shop.id, latitude, longitude);
      setSaving(false);
      if (!result.success || !result.shop) {
        setMessage({ type: "danger", text: result.error ?? "Enregistrement impossible. Réessayez." });
        return;
      }
      onSaved(result.shop);
      setMessage({ type: "success", text: "Localisation enregistrée. Elle pourra servir de point de départ au coursier." });
    } catch (cause) {
      setSaving(false);
      setMessage({ type: "danger", text: cause instanceof Error ? cause.message : "Coordonnées invalides." });
    }
  }

  return (
    <div className="ac-card ac-card--pad">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
        <div>
          <h2 className="ac-section-title">Localisation de la boutique</h2>
          <p className="ac-text-sm">Confirmez le point de départ du coursier pour vos commandes.</p>
        </div>
        <span className={`ac-badge ${shop.shop_lat != null && shop.shop_lng != null ? "ac-badge--success" : "ac-badge--warning"}`}>
          {shop.shop_lat != null && shop.shop_lng != null ? "Géolocalisée" : "À configurer"}
        </span>
      </div>
      <div className="ac-alert ac-alert--info ac-mb-8">
        <strong>Localisation sécurisée :</strong> utilisez le bouton de géolocalisation, puis vérifiez le point dans Google Maps avant d’enregistrer.
      </div>
      {message && <div className={`ac-alert ac-alert--${message.type}`} role="status">{message.text}</div>}
      <form onSubmit={(event) => void save(event)}>
        <div className="ac-grid-2">
          <label className="ac-field"><span className="ac-text-sm">Latitude GPS</span><input className="ac-input" inputMode="decimal" value={form.latitude} onChange={(event) => updateField("latitude", event.target.value)} placeholder="ex. 5.3874" required /></label>
          <label className="ac-field"><span className="ac-text-sm">Longitude GPS</span><input className="ac-input" inputMode="decimal" value={form.longitude} onChange={(event) => updateField("longitude", event.target.value)} placeholder="ex. -4.0720" required /></label>
        </div>
        <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">
          <button type="button" className="ac-btn ac-btn--outline" onClick={useCurrentLocation} disabled={locating}>{locating ? "Localisation…" : "Utiliser ma position"}</button>
          <button type="button" className="ac-btn ac-btn--outline" onClick={openGoogleMaps}>Vérifier dans Google Maps ↗</button>
        </div>
        <button className="ac-btn ac-btn--primary ac-mt-16" type="submit" disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer la localisation"}</button>
      </form>
    </div>
  );
}
