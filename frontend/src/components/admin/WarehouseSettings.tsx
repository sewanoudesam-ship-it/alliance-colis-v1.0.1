import { type FormEvent, useEffect, useMemo, useState } from "react";
import { createWarehouse, listWarehouses, updateWarehouse } from "../../services/warehouseService";
import type { Warehouse } from "../../types";

type FormState = {
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  active: boolean;
};

const EMPTY_FORM: FormState = {
  name: "Entrepôt principal Alliance Colis",
  address: "",
  latitude: "",
  longitude: "",
  active: true,
};

function toForm(warehouse: Warehouse): FormState {
  return {
    name: warehouse.name,
    address: warehouse.address,
    latitude: warehouse.latitude == null ? "" : String(warehouse.latitude),
    longitude: warehouse.longitude == null ? "" : String(warehouse.longitude),
    active: warehouse.active,
  };
}

function parseCoordinate(value: string, label: string, min: number, max: number): number {
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} doit être comprise entre ${min} et ${max}.`);
  }
  return parsed;
}

export default function WarehouseSettings() {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "danger" | "info"; text: string } | null>(null);

  async function refresh() {
    setLoading(true);
    const rows = await listWarehouses();
    setWarehouses(rows);
    if (rows.length > 0 && !editingId) {
      const principal = rows.find((item) => item.active) ?? rows[0];
      setEditingId(principal.id);
      setForm(toForm(principal));
    }
    setLoading(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
    // Le formulaire recharge uniquement à l’ouverture de l’onglet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeWarehouse = useMemo(() => warehouses.find((item) => item.active) ?? null, [warehouses]);

  function updateField(field: keyof FormState, value: string | boolean) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage(null);
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setMessage({ type: "danger", text: "La géolocalisation n’est pas disponible sur cet appareil. Renseignez les coordonnées manuellement." });
      return;
    }
    setLocating(true);
    setMessage({ type: "info", text: "Autorisez la localisation dans votre navigateur pour récupérer la position de l’entrepôt." });
    navigator.geolocation.getCurrentPosition(
      (position) => {
        updateField("latitude", position.coords.latitude.toFixed(7));
        updateField("longitude", position.coords.longitude.toFixed(7));
        setLocating(false);
        setMessage({ type: "success", text: "Position récupérée. Vérifiez-la sur Google Maps avant d’enregistrer." });
      },
      (error) => {
        setLocating(false);
        const text = error.code === error.PERMISSION_DENIED
          ? "Accès à la localisation refusé. Autorisez la localisation ou renseignez les coordonnées manuellement."
          : "Position indisponible. Vérifiez l’autorisation du navigateur et réessayez.";
        setMessage({ type: "danger", text });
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

  function startNew() {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, active: activeWarehouse == null });
    setMessage(null);
  }

  function edit(warehouse: Warehouse) {
    setEditingId(warehouse.id);
    setForm(toForm(warehouse));
    setMessage(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    if (!form.name.trim() || !form.address.trim()) {
      setMessage({ type: "danger", text: "Le nom et l’adresse sont obligatoires." });
      return;
    }
    if (form.active && activeWarehouse && activeWarehouse.id !== editingId) {
      setMessage({ type: "danger", text: "Un seul entrepôt peut être actif. Désactivez d’abord l’entrepôt actif existant." });
      return;
    }
    try {
      const latitude = parseCoordinate(form.latitude, "La latitude", -90, 90);
      const longitude = parseCoordinate(form.longitude, "La longitude", -180, 180);
      setSaving(true);
      const payload = { name: form.name.trim(), address: form.address.trim(), latitude, longitude, active: form.active };
      const ok = editingId ? await updateWarehouse(editingId, payload) : await createWarehouse(payload);
      setSaving(false);
      if (!ok) {
        setMessage({ type: "danger", text: "Enregistrement impossible. Vérifiez les droits administrateur Supabase et réessayez." });
        return;
      }
      setMessage({ type: "success", text: "Entrepôt enregistré. Il devient l’origine L1 si son statut est actif." });
      await refresh();
    } catch (cause) {
      setSaving(false);
      setMessage({ type: "danger", text: cause instanceof Error ? cause.message : "Données GPS invalides." });
    }
  }

  return (
    <div className="ac-list">
      <div className="ac-card ac-card--pad">
        <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
          <div>
            <h2 className="ac-section-title">Entrepôt Alliance Colis</h2>
            <p className="ac-text-sm">Point de départ obligatoire des livraisons L1.</p>
          </div>
          <span className={`ac-badge ${activeWarehouse ? "ac-badge--success" : "ac-badge--warning"}`}>
            {activeWarehouse ? "Actif" : "À configurer"}
          </span>
        </div>
        <div className="ac-alert ac-alert--info ac-mb-8">
          <strong>Localisation sécurisée :</strong> utilisez le bouton de géolocalisation pour demander l’autorisation du navigateur, puis vérifiez le point dans Google Maps avant d’enregistrer.
        </div>
        {message && <div className={`ac-alert ac-alert--${message.type === "info" ? "info" : message.type}`} role="status">{message.text}</div>}
        <form onSubmit={(event) => void save(event)}>
          <label className="ac-field"><span className="ac-text-sm">Nom officiel</span><input className="ac-input" value={form.name} onChange={(event) => updateField("name", event.target.value)} required /></label>
          <label className="ac-field"><span className="ac-text-sm">Adresse complète</span><textarea className="ac-input" rows={3} value={form.address} onChange={(event) => updateField("address", event.target.value)} required placeholder="Quartier, rue, commune, ville, pays" /></label>
          <div className="ac-grid-2">
            <label className="ac-field"><span className="ac-text-sm">Latitude GPS</span><input className="ac-input" inputMode="decimal" value={form.latitude} onChange={(event) => updateField("latitude", event.target.value)} placeholder="ex. 6.3703" required /></label>
            <label className="ac-field"><span className="ac-text-sm">Longitude GPS</span><input className="ac-input" inputMode="decimal" value={form.longitude} onChange={(event) => updateField("longitude", event.target.value)} placeholder="ex. 2.3912" required /></label>
          </div>
          <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">
            <button type="button" className="ac-btn ac-btn--outline" onClick={useCurrentLocation} disabled={locating}>{locating ? "Localisation…" : "Utiliser ma position"}</button>
            <button type="button" className="ac-btn ac-btn--outline" onClick={openGoogleMaps}>Vérifier dans Google Maps ↗</button>
          </div>
          <label className="ac-check ac-mt-16"><input type="checkbox" checked={form.active} onChange={(event) => updateField("active", event.target.checked)} /><span>Activer comme origine des livraisons L1</span></label>
          <div className="ac-flex ac-gap-8 ac-mt-16">
            <button className="ac-btn ac-btn--primary" type="submit" disabled={saving}>{saving ? "Enregistrement…" : editingId ? "Enregistrer les modifications" : "Créer l’entrepôt"}</button>
            {editingId && <button className="ac-btn ac-btn--outline" type="button" onClick={startNew}>Nouveau formulaire</button>}
          </div>
        </form>
      </div>

      {!loading && warehouses.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">🏢</div><div className="ac-empty__title">Aucun entrepôt configuré</div><div className="ac-empty__text">Renseignez l’adresse et les coordonnées GPS pour débloquer les livraisons L1.</div></div>}
      {warehouses.map((warehouse) => (
        <div className="ac-row" key={warehouse.id}>
          <div className="ac-row__main"><span className="ac-row__title">{warehouse.name}</span><span className="ac-row__meta">{warehouse.address} · {warehouse.latitude ?? "—"}, {warehouse.longitude ?? "—"}</span></div>
          <div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${warehouse.active ? "ac-badge--success" : "ac-badge--neutral"}`}>{warehouse.active ? "Actif" : "Inactif"}</span><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => edit(warehouse)}>Modifier</button></div>
        </div>
      ))}
    </div>
  );
}
