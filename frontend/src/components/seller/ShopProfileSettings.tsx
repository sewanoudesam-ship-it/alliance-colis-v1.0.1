import { useState } from "react";
import { updateShopProfile } from "../../services/shopService";
import type { Shop } from "../../types";

type Props = { shop: Shop; onSaved: (shop: Shop) => void };
type Notice = { type: "success" | "danger"; text: string } | null;

export default function ShopProfileSettings({ shop, onSaved }: Props) {
  const [name, setName] = useState(shop.name);
  const [description, setDescription] = useState(shop.description ?? "");
  const [phone, setPhone] = useState(shop.phone ?? "");
  const [address, setAddress] = useState(shop.address ?? "");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function save() {
    if (!name.trim()) {
      setNotice({ type: "danger", text: "Le nom de la boutique est obligatoire." });
      return;
    }
    if (!phone.trim()) {
      setNotice({ type: "danger", text: "Le téléphone professionnel de la boutique est obligatoire." });
      return;
    }
    if (!address.trim()) {
      setNotice({ type: "danger", text: "L’adresse descriptive de la boutique est obligatoire." });
      return;
    }
    setSaving(true);
    setNotice(null);
    const result = await updateShopProfile(shop.id, { name, description, phone, address });
    setSaving(false);
    if (!result.success || !result.shop) {
      setNotice({ type: "danger", text: result.error ?? "Enregistrement impossible." });
      return;
    }
    onSaved(result.shop);
    setNotice({ type: "success", text: "Identité et coordonnées de la boutique enregistrées." });
  }

  return (
    <section className="ac-card ac-card--pad" aria-labelledby="shop-profile-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
        <div><p className="ac-eyebrow">Identité · Coordonnées</p><h2 id="shop-profile-title" className="ac-section-title">Profil de la boutique</h2><p className="ac-text-sm">Ces informations alimentent la vitrine publique, les contacts clients et les opérations de collecte.</p></div>
        <span className="ac-badge ac-badge--success">Configuration</span>
      </div>
      {notice && <div className={`ac-alert ac-alert--${notice.type} ac-mb-8`} role="status">{notice.text}</div>}
      <div className="ac-grid-2">
        <label className="ac-field"><span className="ac-label">Nom commercial</span><input className="ac-input" value={name} maxLength={160} onChange={(event) => setName(event.target.value)} required /></label>
        <label className="ac-field"><span className="ac-label">Téléphone professionnel · obligatoire</span><input className="ac-input" type="tel" value={phone} maxLength={40} onChange={(event) => setPhone(event.target.value)} placeholder="07 XX XX XX XX" required /></label>
      </div>
      <label className="ac-field"><span className="ac-label">Adresse descriptive · obligatoire</span><input className="ac-input" value={address} maxLength={500} onChange={(event) => setAddress(event.target.value)} placeholder="Quartier, rue, repère…" required /></label>
      <label className="ac-field"><span className="ac-label">Description de la boutique</span><textarea className="ac-input" rows={4} maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Activité, spécialités, horaires ou informations utiles…" /></label>
      <button type="button" className="ac-btn ac-btn--primary" onClick={() => void save()} disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer le profil"}</button>
    </section>
  );
}
