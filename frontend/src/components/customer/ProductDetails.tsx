import { formatFCFA } from "../../utils/format";
import type { Product } from "../../types";
import ProductShareActions from "../shared/ProductShareActions";

type Props = { product: Product; onClose: () => void; onAdd: () => void; adding: boolean };

export default function ProductDetails({ product, onClose, onAdd, adding }: Props) {
  const available = Math.max(0, Number(product.stock_quantity ?? 0) - Number(product.reserved_quantity ?? 0));
  return (
    <div className="ac-card ac-card--pad ac-mb-8" role="dialog" aria-label={`Détails de ${product.name}`}>
      <button type="button" className="ac-btn ac-btn--ghost ac-mb-8" onClick={onClose}>← Retour aux produits</button>
      <div className="ac-product-detail">
        <div className="ac-product-detail__photo">
          {product.image_url ? <img src={product.image_url} alt={product.name} loading="eager" decoding="async" /> : "📦"}
        </div>
        <div>
          <span className="ac-product-card__shop">{product.shops?.name ?? "Boutique"}</span>
          <h2 className="ac-mt-8">{product.name}</h2>
          <p className="ac-product-card__price ac-mt-8">{formatFCFA(product.price)}</p>
          <p className="ac-text-sm ac-mt-8">{product.description?.trim() || "Aucune description supplémentaire."}</p>
          <p className="ac-text-sm ac-mt-8">{available > 0 ? `${available} article(s) disponible(s)` : "Rupture de stock"}</p>
          <button type="button" className="ac-btn ac-btn--dark ac-mt-16" disabled={adding || available < 1} onClick={onAdd}>
            {adding ? "Ajout…" : "Ajouter au panier"}
          </button>
        </div>
      </div>
      {product.public_share_id && <ProductShareActions shareId={product.public_share_id} productName={product.name} priceLabel={formatFCFA(product.price)} />}
    </div>
  );
}
