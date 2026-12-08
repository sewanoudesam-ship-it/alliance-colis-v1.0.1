import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { listActiveCategories } from "../../services/categoryService";
import { updateDigitalProduct, type DigitalProduct } from "../../services/digitalProductService";
import type { ProductCategory } from "../../types";

type Props = {
  product: DigitalProduct;
  onSaved: () => void;
  onCancel: () => void;
};

export default function EditDigitalProduct({ product, onSaved, onCancel }: Props) {
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description ?? "");
  const [price, setPrice] = useState(String(product.price));
  const [promotionalPrice, setPromotionalPrice] = useState(product.promotional_price == null ? "" : String(product.promotional_price));
  const [isFree, setIsFree] = useState(product.is_free);
  const [downloadLimit, setDownloadLimit] = useState(String(product.download_limit));
  const [instructions, setInstructions] = useState(product.post_purchase_instructions ?? "");
  const [categoryId, setCategoryId] = useState(product.category_id ?? "");
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listActiveCategories()
      .then((items) => { if (!cancelled) setCategories(items); })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Les catégories ne peuvent pas être chargées."); })
      .finally(() => { if (!cancelled) setLoadingCategories(false); });
    return () => { cancelled = true; };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const numericPrice = Number(price);
    const numericLimit = Number(downloadLimit);
    const numericPromo = promotionalPrice.trim() ? Number(promotionalPrice) : null;
    if (name.trim().length < 2) return setError("Le titre doit contenir au moins 2 caractères.");
    if (description.length > 4000 || instructions.length > 2000) return setError("La description ou les instructions dépassent la longueur autorisée.");
    if (!isFree && (!Number.isSafeInteger(numericPrice) || numericPrice <= 0)) return setError("Le prix doit être un montant entier positif en FCFA.");
    if (!isFree && numericPromo != null && (!Number.isSafeInteger(numericPromo) || numericPromo <= 0 || numericPromo > numericPrice)) return setError("Le prix promotionnel doit être un montant entier positif inférieur ou égal au prix normal.");
    if (!Number.isInteger(numericLimit) || numericLimit < 1 || numericLimit > 2_147_483_647) return setError("La limite doit être un nombre entier positif de téléchargements.");
    if (categoryId && !categories.some((category) => category.id === categoryId)) return setError("La catégorie choisie n’est plus active. Sélectionnez une catégorie disponible ou retirez-la.");

    setSaving(true);
    try {
      const result = await updateDigitalProduct(product.id, product.status, {
        name: name.trim(),
        description: description.trim() || null,
        price: isFree ? 0 : numericPrice,
        promotional_price: isFree ? null : numericPromo,
        is_free: isFree,
        download_limit: numericLimit,
        post_purchase_instructions: instructions.trim() || null,
        category_id: categoryId || null,
        cover_image_url: product.cover_image_url ?? null,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      onSaved();
    } catch {
      setError("La modification n’a pas pu être confirmée. Actualisez le produit puis réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const isPublished = product.status === "published" || product.status === "hidden";
  const currentCategoryAvailable = !product.category_id || categories.some((category) => category.id === product.category_id);

  return (
    <form className="ac-card ac-card--pad ac-digital-form ac-mt-16" onSubmit={(event) => void handleSubmit(event)} aria-labelledby="edit-digital-product-title">
      <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}>
        <div><p className="ac-eyebrow">Fiche commerciale numérique</p><h3 id="edit-digital-product-title" className="ac-section-title">Modifier le produit</h3></div>
        <span className="ac-badge ac-badge--neutral">Format : {product.file_kind.toUpperCase()}</span>
      </div>
      {isPublished && <div className="ac-alert ac-alert--warning ac-mt-8">Après l’enregistrement, le produit sera retiré de la vente jusqu’à sa nouvelle validation administrative. Les acheteurs existants conservent leur accès aux fichiers déjà achetés.</div>}
      {product.status === "pending_review" && <div className="ac-alert ac-alert--info ac-mt-8">La fiche est en cours d’examen. Attendez la décision administrative avant de la modifier.</div>}
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      <label className="ac-field"><span className="ac-label">Titre</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={180} /></label>
      <label className="ac-field"><span className="ac-label">Description commerciale</span><textarea className="ac-input" rows={4} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} /></label>
      <label className="ac-field"><span className="ac-label">Catégorie</span><select className="ac-select" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={loadingCategories}>
        <option value="">Sans catégorie</option>
        {product.category_id && !currentCategoryAvailable && <option value={product.category_id} disabled>Catégorie actuelle inactive</option>}
        {categories.map((category) => <option key={category.id} value={category.id}>{category.icon ?? "•"} {category.name}</option>)}
      </select>{product.category_id && !currentCategoryAvailable && <span className="ac-help-text">Cette catégorie n’est plus active. Choisissez-en une autre ou sélectionnez « Sans catégorie ».</span>}</label>
      <div className="ac-input-group ac-field">
        <label style={{ flex: 1 }}><span className="ac-label">Prix normal (FCFA)</span><input className="ac-input" type="number" min="1" step="1" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} disabled={isFree} required={!isFree} /></label>
        <label style={{ flex: 1 }}><span className="ac-label">Prix promotionnel facultatif</span><input className="ac-input" type="number" min="1" step="1" inputMode="numeric" value={promotionalPrice} onChange={(event) => setPromotionalPrice(event.target.value)} disabled={isFree} /></label>
      </div>
      <div className="ac-input-group ac-field">
        <label className="ac-check" style={{ flex: 1 }}><input type="checkbox" checked={isFree} onChange={(event) => setIsFree(event.target.checked)} /><span>Produit gratuit</span></label>
        <label style={{ flex: 1 }}><span className="ac-label">Téléchargements inclus par achat</span><input className="ac-input" type="number" min="1" max="2147483647" step="1" inputMode="numeric" value={downloadLimit} onChange={(event) => setDownloadLimit(event.target.value)} required /></label>
      </div>
      <label className="ac-field"><span className="ac-label">Instructions après achat</span><textarea className="ac-input" rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={2000} /></label>
      <div className="ac-flex ac-gap-8"><button type="button" className="ac-btn ac-btn--outline" disabled={saving} onClick={onCancel}>Annuler</button><button type="submit" className="ac-btn ac-btn--primary" disabled={saving || loadingCategories}>{saving ? "Enregistrement…" : "Enregistrer la fiche"}</button></div>
    </form>
  );
}
