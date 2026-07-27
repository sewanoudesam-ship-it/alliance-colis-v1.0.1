import { useState } from "react";
import { formatFCFA } from "../../utils/format";
import type { Product } from "../../types";

type Props = {
  product: Product;
  onClose: () => void;
  onAddToCart: (productId: string) => Promise<void>;
};

export default function ProductDetail({ product, onClose, onAddToCart }: Props) {
  const [adding, setAdding] = useState(false);

  async function handleAdd() {
    setAdding(true);
    await onAddToCart(product.id);
    setAdding(false);
  }

  return (
    <div className="ac-overlay" onClick={onClose}>
      <div className="ac-detail-sheet" onClick={(e) => e.stopPropagation()}>
        <button className="ac-icon-btn ac-detail-sheet__close" onClick={onClose} aria-label="Fermer" style={{ background: "rgba(28,23,48,0.08)", color: "var(--ink)" }}>✕</button>

        <div className="ac-detail-sheet__photo">
          {product.photo_url ? <img src={product.photo_url} alt={product.name} /> : <span style={{ fontSize: 48 }}>📦</span>}
        </div>

        <div className="ac-detail-sheet__body">
          <span className="ac-text-sm">{product.shops?.name ?? "Boutique"}</span>
          <h2 className="ac-mt-8" style={{ fontSize: 20 }}>{product.name}</h2>
          <p className="ac-page-subtitle" style={{ marginBottom: 10 }}>
            {product.description?.trim() ? product.description : "Aucune description fournie par le vendeur."}
          </p>

          <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
            <span className="ac-product-card__price" style={{ fontSize: 22 }}>{formatFCFA(product.price)}</span>
            <span className={`ac-badge ${product.stock > 0 ? "ac-badge--success" : "ac-badge--danger"}`}>
              {product.stock > 0 ? `${product.stock} en stock` : "Rupture de stock"}
            </span>
          </div>

          <button
            className="ac-btn ac-btn--primary"
            disabled={adding || product.stock <= 0}
            onClick={handleAdd}
          >
            {adding ? "Ajout…" : product.stock > 0 ? "Ajouter au panier" : "Indisponible"}
          </button>
        </div>
      </div>
    </div>
  );
}
