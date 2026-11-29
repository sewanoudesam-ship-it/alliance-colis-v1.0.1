import { useEffect, useState } from "react";
import { listPublishedDigitalProducts, type PublishedDigitalProduct } from "../../services/digitalProductService";
import { formatFCFA } from "../../utils/format";
import DigitalPurchaseFlow from "./DigitalPurchaseFlow";
import DigitalPurchaseHistory from "./DigitalPurchaseHistory";

type Props = { userId: string };

export default function DigitalMarket({ userId }: Props) {
  const [products, setProducts] = useState<PublishedDigitalProduct[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedProduct, setSelectedProduct] = useState<PublishedDigitalProduct | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void listPublishedDigitalProducts(search).then((items) => {
        if (!active) return;
        setProducts(items);
        setLoading(false);
      });
    }, search.trim() ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search]);

  if (selectedProduct) {
    return <DigitalPurchaseFlow product={selectedProduct} onClose={() => setSelectedProduct(null)} />;
  }

  return (
    <div className="ac-digital-market">
      <header className="ac-marketplace-heading">
        <div>
          <span className="ac-eyebrow">Alliance Colis · contenus numériques</span>
          <h1 className="ac-page-title">Digital market</h1>
          <p className="ac-page-subtitle">Guides, documents et ressources numériques, séparés des produits physiques. Chaque fiche indique le nombre de téléchargements compris dans l’achat.</p>
        </div>
        <span className="ac-marketplace-heading__count">{products.length}<small> offres affichées</small></span>
      </header>

      <label className="ac-field">
        <span className="ac-label">Rechercher un contenu numérique</span>
        <input className="ac-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Titre d’un guide, document ou fichier…" />
      </label>

      {loading && <div className="ac-product-grid" aria-busy="true">{[0, 1, 2].map((item) => <div key={item} className="ac-skeleton" style={{ height: 250 }} />)}</div>}
      {!loading && products.length === 0 && <div className="ac-empty"><div className="ac-empty__icon" aria-hidden="true">▧</div><div className="ac-empty__title">Aucun contenu numérique trouvé</div><div className="ac-empty__text">Essayez une autre recherche ou revenez découvrir les nouveautés.</div></div>}

      {!loading && products.length > 0 && <div className="ac-product-grid">
        {products.map((product) => <article className="ac-product-card" key={product.id}>
          <div className="ac-product-card__photo">{product.cover_image_url ? <img src={product.cover_image_url} alt={product.name} loading="lazy" decoding="async" /> : <span aria-hidden="true">▧</span>}</div>
          <div className="ac-product-card__body">
            <span className="ac-product-card__shop ac-digital-product__shop">{product.shop?.[0]?.logo_url ? <img src={product.shop[0].logo_url} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">⌂</span>}<span>{product.shop?.[0]?.name ?? "Boutique"}</span></span>
            <span className="ac-product-card__name">{product.name}</span>
            <span className="ac-text-sm">{product.description || "Ressource numérique disponible après activation de l’achat."}</span>
            <span className="ac-product-card__price">{product.is_free ? "Gratuit" : formatFCFA(product.promotional_price ?? product.price)} {product.promotional_price != null && <del className="ac-text-xs">{formatFCFA(product.price)}</del>}</span>
            <span className="ac-badge ac-badge--neutral ac-mt-8">{product.file_kind.toUpperCase()} · {product.download_limit} téléchargement{product.download_limit === 1 ? "" : "s"} inclus</span>
            <button type="button" className="ac-btn ac-btn--dark ac-btn--sm ac-full-width ac-mt-8" onClick={() => setSelectedProduct(product)}>{product.is_free ? "Obtenir gratuitement" : "Acheter maintenant"}</button>
          </div>
        </article>)}
      </div>}

      <div className="ac-mt-16"><DigitalPurchaseHistory userId={userId} /></div>
    </div>
  );
}
