import { useCallback, useEffect, useRef, useState } from "react";
import { listMarketplaceProducts } from "../../services/productService";
import { addToCart } from "../../services/cartService";
import { formatFCFA } from "../../utils/format";
import type { Product } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import ProductDetails from "./ProductDetails";
import { listActiveCategories } from "../../services/categoryService";
import type { ProductCategory } from "../../types";
import { listPublishedDigitalProducts, type PublishedDigitalProduct } from "../../services/digitalProductService";
import DigitalPurchaseFlow from "./DigitalPurchaseFlow";

type Props = { userId?: string; onAddedToCart?: (cartCount?: number) => void; onRequestAuth?: () => void; initialSearch?: string; shopId?: string };

export default function Marketplace({ userId, onAddedToCart, onRequestAuth, initialSearch = "", shopId }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [categoryLoadError, setCategoryLoadError] = useState<string | null>(null);
  const [digitalProducts, setDigitalProducts] = useState<PublishedDigitalProduct[]>([]);
  const [digitalProductToBuy, setDigitalProductToBuy] = useState<PublishedDigitalProduct | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (query: string, offset: number, append: boolean) => {
    const currentRequest = ++requestId.current;
    if (append) setLoadingMore(true);
    else {
      setLoading(true);
      setHasMore(false);
    }

    try {
      const page = await listMarketplaceProducts(query, shopId, offset, selectedCategoryId || undefined);
      if (requestId.current !== currentRequest) return;
      setLoadError(null);
      setProducts((current) => append ? [...current, ...page.products] : page.products);
      setHasMore(page.hasMore);
      setNextOffset(page.nextOffset);
    } catch (error) {
      if (requestId.current === currentRequest) {
        console.error("Marketplace:load:", error);
        setLoadError("Les produits ne peuvent pas être chargés pour le moment. Vérifiez votre connexion et réessayez.");
        if (!append) setProducts([]);
        setHasMore(false);
      }
    } finally {
      if (requestId.current === currentRequest) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [selectedCategoryId, shopId]);

  useEffect(() => {
    void listActiveCategories()
      .then(setCategories)
      .catch((cause) => setCategoryLoadError(cause instanceof Error ? cause.message : "Les catégories ne peuvent pas être chargées."));
  }, []);

  useEffect(() => {
    let active = true;
    void listPublishedDigitalProducts(search, shopId).then((items) => {
      if (active) setDigitalProducts(items);
    });
    return () => { active = false; };
  }, [search, shopId]);

  useEffect(() => {
    const delay = search.trim() ? 350 : 0;
    const timeout = window.setTimeout(() => { void load(search, 0, false); }, delay);
    return () => window.clearTimeout(timeout);
  }, [search, load]);

  function selectCategory(categoryId: string) {
    setSelectedCategoryId(categoryId);
    setProducts([]);
  }

  async function handleAdd(productId: string) {
    if (!userId) {
      onRequestAuth?.();
      return;
    }
    setAddingId(productId);
    setCartError(null);
    try {
    const result = await addToCart(productId);
      if (!result.success) {
        setCartError(result.error ?? "Le produit n’a pas pu être ajouté au panier.");
        return;
      }
      onAddedToCart?.(result.cartCount);
    } catch (error) {
      console.error("Marketplace:addToCart:", error);
      setCartError("Le panier est momentanément indisponible. Réessayez.");
    } finally {
      setAddingId(null);
    }
  }

  if (selectedProduct) {
    return <ProductDetails
      product={selectedProduct}
      onClose={() => setSelectedProduct(null)}
      adding={addingId === selectedProduct.id}
      onAdd={() => void handleAdd(selectedProduct.id)}
    />;
  }

  if (digitalProductToBuy) {
    return <DigitalPurchaseFlow product={digitalProductToBuy} onClose={() => setDigitalProductToBuy(null)} />;
  }

  return (
    <div>
      <div className="ac-marketplace-heading">
        <div>
          <span className="ac-eyebrow">Alliance Colis · Côte d’Ivoire</span>
          <h1 className="ac-page-title">Découvrez les boutiques près de vous</h1>
          <p className="ac-page-subtitle">Un seul panier, une livraison simplifiée.</p>
        </div>
        <span className="ac-marketplace-heading__count">{products.length || "—"}<small> offres affichées</small></span>
      </div>

      {cartError && <div className="ac-alert ac-alert--danger" role="alert">{cartError}</div>}
      {loadError && <div className="ac-alert ac-alert--danger" role="alert">{loadError}</div>}
      {categoryLoadError && <div className="ac-alert ac-alert--danger" role="alert">{categoryLoadError}</div>}

      <div className="ac-field">
        <input
          className="ac-input"
          placeholder="🔍 Rechercher un produit…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {categories.length > 0 && (
        <div className="ac-field" aria-label="Filtrer par catégorie">
          <select className="ac-select" value={selectedCategoryId} onChange={(event) => selectCategory(event.target.value)}>
            <option value="">Toutes les catégories</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.icon ?? "•"} {category.name}</option>)}
          </select>
        </div>
      )}

      {digitalProducts.length > 0 && (
        <section className="ac-card ac-card--pad ac-mb-16" aria-labelledby="digital-marketplace-title">
          <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}>
            <div><span className="ac-eyebrow">Nouveauté Alliance Colis</span><h2 id="digital-marketplace-title" className="ac-section-title">Contenus numériques</h2><p className="ac-text-sm">Guides, documents et ressources sélectionnés par nos vendeurs.</p></div>
            <span className="ac-badge ac-badge--brand">Validation administrative</span>
          </div>
          <div className="ac-product-grid ac-mt-16">
            {digitalProducts.map((product) => <article className="ac-product-card" key={product.id}>
              <div className="ac-product-card__photo">{product.cover_image_url ? <img src={product.cover_image_url} alt={product.name} loading="lazy" decoding="async" /> : <span aria-hidden="true">▧</span>}</div>
              <div className="ac-product-card__body"><span className="ac-product-card__shop ac-digital-product__shop">{product.shop?.[0]?.logo_url ? <img src={product.shop[0].logo_url} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">⌂</span>}<span>{product.shop?.[0]?.name ?? "Boutique"}</span></span><span className="ac-product-card__name">{product.name}</span><span className="ac-text-sm">{product.description || "Ressource numérique disponible immédiatement après paiement."}</span><span className="ac-product-card__price">{product.is_free ? "Gratuit" : formatFCFA(product.promotional_price ?? product.price)} {product.promotional_price != null && <del className="ac-text-xs">{formatFCFA(product.price)}</del>}</span><span className="ac-badge ac-badge--neutral ac-mt-8">{product.file_kind.toUpperCase()} · accès immédiat</span><button type="button" className="ac-btn ac-btn--dark ac-btn--sm ac-full-width ac-mt-8" onClick={() => { if (!userId) { onRequestAuth?.(); return; } setDigitalProductToBuy(product); }}>{product.is_free ? "Obtenir gratuitement" : "Acheter maintenant"}</button></div>
            </article>)}
          </div>
        </section>
      )}

      {loading && products.length === 0 && (
        <div className="ac-product-grid">
          {[0, 1, 2, 3].map((i) => <div key={i} className="ac-skeleton" style={{ height: 190 }} />)}
        </div>
      )}

      {!loading && products.length === 0 && !loadError && (
        <div className="ac-empty">
          <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.noProducts} alt="Illustration d’une marketplace sans produit" loading="lazy" decoding="async" />
          <div className="ac-empty__title">Aucun produit trouvé</div>
          <div className="ac-empty__text">{hasMore ? "Aucun produit disponible dans cette page." : "Essayez une autre recherche."}</div>
        </div>
      )}

      {products.length > 0 && (
        <>
          <div className="ac-product-grid" aria-busy={loading}>
            {products.map((p, index) => (
              <button key={p.id} type="button" className="ac-product-card" style={{ border: "0", padding: 0, textAlign: "left" }} onClick={() => {
                if (!userId) { onRequestAuth?.(); return; }
                setSelectedProduct(p);
              }} aria-label={`Consulter les détails de ${p.name}`}>
                <div className="ac-product-card__photo">
                  {p.image_url ? <img src={p.image_url} alt={p.name} loading={index < 4 ? "eager" : "lazy"} decoding="async" fetchPriority={index === 0 ? "high" : "auto"} /> : "📦"}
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
          {loading && products.length > 0 && <p className="ac-text-sm ac-text-center" role="status">Actualisation des produits…</p>}
        </>
      )}
      {hasMore && (
        <div className="ac-text-center ac-mt-16">
          <button type="button" className="ac-btn ac-btn--outline" disabled={loadingMore} onClick={() => void load(search, nextOffset, true)}>
            {loadingMore ? "Chargement…" : "Charger plus de produits"}
          </button>
        </div>
      )}
    </div>
  );
}
