import { useEffect, useState } from "react";
import { formatFCFA } from "../../utils/format";
import { getPublicProductShare } from "../../services/productShareService";
import { addToCart } from "../../services/cartService";
import ProductShareActions from "../shared/ProductShareActions";
import type { Product } from "../../types";

type Props = { shareId: string; userId?: string; onRequestAuth: () => void; onContinueShopping: () => void };

export default function PublicProductSharePage({ shareId, userId, onRequestAuth, onContinueShopping }: Props) {
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getPublicProductShare(shareId)
      .then((value) => { if (active) setProduct(value); })
      .catch((error) => { if (active) setLoadError(error instanceof Error ? error.message : "La fiche produit est momentanément indisponible."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [shareId]);

  async function addProduct() {
    if (!product) return;
    if (!userId) { onRequestAuth(); return; }
    setAdding(true);
    setMessage(null);
    const result = await addToCart(product.id);
    setAdding(false);
    setMessage(result.success ? "Produit ajouté à votre panier." : result.error ?? "Le produit n’a pas pu être ajouté au panier.");
  }

  const available = product ? Math.max(0, product.stock_quantity - product.reserved_quantity) : 0;
  return (
    <main className="ac-public-product-share" style={{ maxWidth: 900, margin: "0 auto", padding: "24px 16px" }}>
      <a href="/" className="ac-btn ac-btn--ghost">← Alliance Colis</a>
      {loading && <section className="ac-card ac-card--pad ac-mt-16" role="status"><div className="ac-skeleton" style={{ height: 260 }} /><p className="ac-text-sm ac-mt-8">Chargement de la fiche produit…</p></section>}
      {!loading && loadError && <section className="ac-alert ac-alert--danger ac-mt-16" role="alert">{loadError}</section>}
      {!loading && !loadError && !product && <section className="ac-card ac-card--pad ac-mt-16 ac-text-center"><h1 className="ac-section-title">Produit indisponible</h1><p className="ac-text-sm">Ce produit n’est plus publié ou le lien n’est pas valide.</p><button className="ac-btn ac-btn--primary ac-mt-8" type="button" onClick={onContinueShopping}>Découvrir les produits disponibles</button></section>}
      {product && <>
        <article className="ac-card ac-card--pad ac-mt-16">
          <div className="ac-product-detail">
            <div className="ac-product-detail__photo">{product.image_url ? <img src={product.image_url} alt={product.name} loading="eager" decoding="async" /> : <span aria-hidden="true">📦</span>}</div>
            <div>
              <span className="ac-product-card__shop">{product.shops?.name || "Boutique partenaire"}</span>
              <h1 className="ac-mt-8">{product.name}</h1>
              <p className="ac-product-card__price ac-mt-8">{formatFCFA(product.price)}</p>
              <p className="ac-text-sm ac-mt-8">{product.description?.trim() || "Aucune description supplémentaire."}</p>
              <p className="ac-text-sm ac-mt-8" role="status">{available > 0 ? `${available} article(s) disponible(s)` : "Temporairement en rupture de stock"}</p>
              <button type="button" className="ac-btn ac-btn--dark ac-mt-16" disabled={adding || available < 1} onClick={() => void addProduct()}>
                {adding ? "Ajout au panier…" : userId ? "Ajouter au panier" : "Se connecter pour commander"}
              </button>
              {message && <p className="ac-text-sm ac-mt-8" role="status">{message}</p>}
            </div>
          </div>
          {product.public_share_id && <ProductShareActions shareId={product.public_share_id} productName={product.name} priceLabel={formatFCFA(product.price)} />}
        </article>
      </>}
    </main>
  );
}
