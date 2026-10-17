import { useCallback, useEffect, useState } from "react";
import { listMarketplaceProducts } from "../../services/productService";
import { addToCart } from "../../services/cartService";
import { formatFCFA } from "../../utils/format";
import type { Product } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import ProductDetails from "./ProductDetails";

type Props = { userId?: string; onAddedToCart?: () => void; onRequestAuth?: () => void; initialSearch?: string; shopId?: string };

export default function Marketplace({ userId, onAddedToCart, onRequestAuth, initialSearch = "", shopId }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [loading, setLoading] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  const load = useCallback(async (query?: string) => {
    setLoading(true);
    setProducts(await listMarketplaceProducts(query, shopId));
    setLoading(false);
  }, [shopId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const timeout = setTimeout(() => load(search), 350);
    return () => clearTimeout(timeout);
  }, [search, load]);

  async function handleAdd(productId: string) {
    if (!userId) {
      onRequestAuth?.();
      return;
    }
    setAddingId(productId);
    setCartError(null);
    const result = await addToCart(userId, productId);
    setAddingId(null);
    if (!result.success) {
      setCartError(result.error ?? "Le produit n’a pas pu être ajouté au panier.");
      return;
    }
    onAddedToCart?.();
  }

  if (selectedProduct) {
    return <ProductDetails
      product={selectedProduct}
      onClose={() => setSelectedProduct(null)}
      adding={addingId === selectedProduct.id}
      onAdd={() => void handleAdd(selectedProduct.id)}
    />;
  }

  return (
    <div>
      <div className="ac-marketplace-heading">
        <div>
          <span className="ac-eyebrow">Alliance Colis · Côte d’Ivoire</span>
          <h1 className="ac-page-title">Découvrez les boutiques près de vous</h1>
          <p className="ac-page-subtitle">Un seul panier, une livraison simplifiée.</p>
        </div>
        <span className="ac-marketplace-heading__count">{products.length || "—"}<small> offres</small></span>
      </div>

      {cartError && <div className="ac-alert ac-alert--danger" role="alert">{cartError}</div>}

      <div className="ac-field">
        <input
          className="ac-input"
          placeholder="🔍 Rechercher un produit…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading && (
        <div className="ac-product-grid">
          {[0, 1, 2, 3].map((i) => <div key={i} className="ac-skeleton" style={{ height: 190 }} />)}
        </div>
      )}

      {!loading && products.length === 0 && (
        <div className="ac-empty">
          <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noProducts} alt="Illustration d’une marketplace sans produit" loading="lazy" decoding="async" />
          <div className="ac-empty__title">Aucun produit trouvé</div>
          <div className="ac-empty__text">Essayez une autre recherche.</div>
        </div>
      )}

      {!loading && products.length > 0 && (
        <div className="ac-product-grid">
          {products.map((p) => (
            <button key={p.id} type="button" className="ac-product-card" style={{ border: "0", padding: 0, textAlign: "left" }} onClick={() => {
              if (!userId) { onRequestAuth?.(); return; }
              setSelectedProduct(p);
            }} aria-label={`Consulter les détails de ${p.name}`}>
              <div className="ac-product-card__photo">
                {p.image_url ? <img src={p.image_url} alt={p.name} /> : "📦"}
              </div>
              <div className="ac-product-card__body">
                <span className="ac-product-card__shop">{p.shops?.name ?? "Boutique"}</span>
                <span className="ac-product-card__name">{p.name}</span>
                <span className="ac-product-card__price">{formatFCFA(p.price)}</span>
                <span className="ac-btn ac-btn--dark ac-btn--sm ac-full-width ac-mt-8">
                  {userId ? "Voir les détails" : "Se connecter pour consulter"}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
