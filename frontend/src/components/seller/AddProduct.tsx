import { useEffect, useState } from "react";
import { createProduct } from "../../services/productService";
import { listActiveCategories } from "../../services/categoryService";
import type { ProductCategory } from "../../types";
import FileUploader from "../shared/FileUploader";

type Props = { shopId: string; userId: string; onCreated: () => void; onCancel: () => void };

export default function AddProduct({ shopId, userId, onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [photoUrl, setPhotoUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listActiveCategories()
      .then((items) => { setCategories(items); if (items.length === 1) setCategoryId(items[0].id); })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Les catégories ne peuvent pas être chargées."))
      .finally(() => setLoadingCategories(false));
  }, []);

  async function handleSubmit() {
    setError(null);
    const priceNum = Number(price);
    const stockNum = Number(stock);
    if (!name.trim() || !priceNum || priceNum <= 0) {
      setError("Nom et prix valides requis.");
      return;
    }
    if (!categoryId) {
      setError("Veuillez sélectionner une catégorie.");
      return;
    }
    setSubmitting(true);
    const result = await createProduct({
      shop_id: shopId,
      name,
      description,
      price: priceNum,
      stock_quantity: stockNum || 0,
      category_id: categoryId,
      image_url: photoUrl || undefined,
    });
    setSubmitting(false);
    if (!result.success) {
      setError(result.error ?? "Erreur lors de l'ajout du produit.");
      return;
    }
    onCreated();
  }

  return (
    <div className="ac-card ac-card--pad">
      <h3 className="ac-mb-8">Ajouter un produit</h3>
      {error && <div className="ac-alert ac-alert--danger">{error}</div>}
      <div className="ac-field">
        <label className="ac-label" htmlFor="add-product-name">Nom du produit</label>
        <input id="add-product-name" className="ac-input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="ac-field">
        <label className="ac-label" htmlFor="add-product-category">Catégorie</label>
        <select id="add-product-category" className="ac-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={loadingCategories || categories.length === 0} required>
          <option value="">{loadingCategories ? "Chargement des catégories…" : "Sélectionner une catégorie"}</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.icon ?? "•"} {category.name}</option>)}
        </select>
      </div>
      <div className="ac-field">
        <label className="ac-label" htmlFor="add-product-description">Description</label>
        <textarea id="add-product-description" className="ac-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="ac-input-group ac-field">
        <div style={{ flex: 1 }}>
          <label className="ac-label" htmlFor="add-product-price">Prix (FCFA)</label>
          <input id="add-product-price" className="ac-input" type="number" min="1" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div style={{ flex: 1 }}>
          <label className="ac-label" htmlFor="add-product-stock">Stock</label>
          <input id="add-product-stock" className="ac-input" type="number" min="0" value={stock} onChange={(e) => setStock(e.target.value)} />
        </div>
      </div>
      <FileUploader bucket="products" userId={userId} label="Photo du produit" currentUrl={photoUrl || undefined} onUploaded={setPhotoUrl} />
      <p className="ac-text-sm ac-mb-8">Le produit sera enregistré en brouillon. Utilisez ensuite « Soumettre à validation » pour l’envoyer à l’administration. Il sera visible sur la marketplace après approbation.</p>
      <div className="ac-flex ac-gap-8">
        <button className="ac-btn ac-btn--outline" onClick={onCancel}>Annuler</button>
        <button className="ac-btn ac-btn--primary" disabled={submitting || loadingCategories || categories.length === 0} onClick={() => void handleSubmit()}>
          {submitting ? "Enregistrement…" : "Enregistrer le brouillon"}
        </button>
      </div>
    </div>
  );
}
