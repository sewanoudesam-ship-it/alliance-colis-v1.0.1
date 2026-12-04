import { useEffect, useState } from "react";
import { updateProduct } from "../../services/productService";
import { listActiveCategories } from "../../services/categoryService";
import { supabase } from "../../lib/supabase";
import type { Product, ProductCategory } from "../../types";
import FileUploader from "../shared/FileUploader";

type Props = { product: Product; userId: string; onSaved: () => void; onCancel: () => void };

export default function EditProduct({ product, userId, onSaved, onCancel }: Props) {
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description ?? "");
  const [price, setPrice] = useState(String(product.price));
  const [categoryId, setCategoryId] = useState(product.category_id ?? "");
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [photoUrl, setPhotoUrl] = useState(product.image_url ?? "");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [pendingPhotoPaths, setPendingPhotoPaths] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listActiveCategories()
      .then(setCategories)
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Les catégories ne peuvent pas être chargées."))
      .finally(() => setLoadingCategories(false));
  }, []);

  async function handleSubmit() {
    if (uploadingPhoto) {
      setError("Attendez la fin de l’envoi de la photo avant d’enregistrer.");
      return;
    }
    setError(null);
    const priceNum = Number(price);
    if (!name.trim() || !priceNum || priceNum <= 0) {
      setError("Nom et prix valides requis.");
      return;
    }
    if (!categoryId) {
      setError("Veuillez sélectionner une catégorie.");
      return;
    }
    setSubmitting(true);
    const result = await updateProduct(product.id, {
      name: name.trim(),
      description: description.trim(),
      price: priceNum,
      category_id: categoryId,
      image_url: photoUrl || undefined,
    });
    setSubmitting(false);
    if (!result.success) {
      if (pendingPhotoPaths.length > 0) {
        await supabase.storage.from("products").remove(pendingPhotoPaths);
        setPendingPhotoPaths([]);
      }
      setError(result.error ?? "Impossible d’enregistrer les modifications.");
      return;
    }
    setPendingPhotoPaths([]);
    onSaved();
  }

  async function handleCancel() {
    if (pendingPhotoPaths.length > 0) {
      await supabase.storage.from("products").remove(pendingPhotoPaths);
      setPendingPhotoPaths([]);
    }
    onCancel();
  }

  return (
    <div className="ac-card ac-card--pad">
      <h3 className="ac-mb-8">Modifier le produit</h3>
      {product.status === "approved" && <div className="ac-alert ac-alert--info ac-mb-8">Après modification, le produit repassera en validation avant d’être à nouveau visible sur la marketplace.</div>}
      {error && <div className="ac-alert ac-alert--danger">{error}</div>}
      <div className="ac-field">
        <label className="ac-label" htmlFor="edit-product-name">Nom du produit</label>
        <input id="edit-product-name" className="ac-input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="ac-field">
        <label className="ac-label" htmlFor="edit-product-category">Catégorie</label>
        <select id="edit-product-category" className="ac-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={loadingCategories || categories.length === 0} required>
          <option value="">{loadingCategories ? "Chargement des catégories…" : "Sélectionner une catégorie"}</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.icon ?? "•"} {category.name}</option>)}
        </select>
      </div>
      <div className="ac-field">
        <label className="ac-label" htmlFor="edit-product-description">Description</label>
        <textarea id="edit-product-description" className="ac-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="ac-field">
        <label className="ac-label" htmlFor="edit-product-price">Prix (FCFA)</label>
        <input id="edit-product-price" className="ac-input" type="number" min="1" value={price} onChange={(e) => setPrice(e.target.value)} />
      </div>
      <FileUploader
        bucket="products"
        userId={userId}
        label="Photo du produit"
        currentUrl={photoUrl || undefined}
        onUploading={setUploadingPhoto}
        onUploaded={() => undefined}
        onUploadedPath={(path, url) => {
          setPendingPhotoPaths((paths) => [...paths, path]);
          setPhotoUrl(url);
        }}
      />
      <div className="ac-flex ac-gap-8">
        <button className="ac-btn ac-btn--outline" disabled={submitting || uploadingPhoto} onClick={() => void handleCancel()}>Annuler</button>
        <button className="ac-btn ac-btn--primary" disabled={submitting || uploadingPhoto || loadingCategories || categories.length === 0} onClick={() => void handleSubmit()}>
          {uploadingPhoto ? "Envoi de la photo…" : submitting ? "Enregistrement…" : "Enregistrer les modifications"}
        </button>
      </div>
    </div>
  );
}
