import { useEffect, useState } from "react";
import { listAllAvailableMarketplaceProducts } from "../../services/productService";
import { formatFCFA } from "../../utils/format";
import type { Product } from "../../types";

type Props = { onRequestAuth: () => void; onExploreMarketplace: () => void };

export default function PublicProductShowcase({ onRequestAuth, onExploreMarketplace }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void listAllAvailableMarketplaceProducts()
      .then((items) => { if (active) setProducts(items); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <section className="ac-public-showcase" id="produits" aria-labelledby="public-products-title">
      <div className="ac-public-showcase__heading">
        <div>
          <span className="ac-public-kicker">Vitrine Alliance Colis</span>
          <h2 id="public-products-title">Les produits disponibles maintenant.</h2>
          <p>Explorez librement les produits validés de nos boutiques partenaires. La création d’un compte est nécessaire uniquement pour acheter.</p>
        </div>
        <button type="button" className="ac-public-text-action" onClick={onExploreMarketplace}>Voir toute la marketplace <span aria-hidden="true">→</span></button>
      </div>

      {loading && <div className="ac-public-showcase__status" role="status">Chargement des produits disponibles…</div>}
      {!loading && products.length === 0 && <div className="ac-public-showcase__status">Aucun produit disponible pour le moment. Revenez bientôt découvrir nos boutiques.</div>}
      {!loading && products.length > 0 && <div className="ac-public-product-rail">
        {products.map((product) => <article className="ac-public-product-card" key={product.id}>
          <div className="ac-public-product-card__photo">
            {product.image_url ? <img src={product.image_url} alt={product.name} loading="lazy" decoding="async" /> : <span aria-hidden="true">📦</span>}
          </div>
          <div className="ac-public-product-card__body">
            <span className="ac-public-product-card__shop">{product.shops?.name?.trim() || "Boutique partenaire"}</span>
            <h3>{product.name}</h3>
            <strong>{formatFCFA(product.price)}</strong>
            <span className="ac-public-product-card__availability">Disponible · achat sécurisé</span>
            <button type="button" className="ac-public-button ac-public-button--small" onClick={onRequestAuth}>Créer un compte pour acheter <span aria-hidden="true">→</span></button>
          </div>
        </article>)}
      </div>}
    </section>
  );
}
