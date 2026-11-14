import { useEffect, useState } from "react";
import { listShopProducts, updateProductStock } from "../../services/productService";
import type { Product } from "../../types";

type Props = { shopId: string };
type Notice = { type: "success" | "danger" | "info"; text: string } | null;

export default function ShopInventorySettings({ shopId }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  async function load() {
    setLoading(true);
    const rows = await listShopProducts(shopId);
    setProducts(rows);
    setDrafts(Object.fromEntries(rows.filter((product) => product.status !== "deleted").map((product) => [product.id, String(product.stock_quantity ?? 0)])));
    setLoading(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId]);

  async function saveStock(product: Product) {
    const value = Number(drafts[product.id]);
    if (!Number.isInteger(value) || value < 0) {
      setNotice({ type: "danger", text: "Le stock doit être un nombre entier positif ou nul." });
      return;
    }
    setSavingId(product.id);
    setNotice({ type: "info", text: `Mise à jour du stock de « ${product.name} »…` });
    const result = await updateProductStock(product.id, Number(product.stock_quantity ?? 0), value);
    setSavingId(null);
    if (!result.success) {
      setNotice({ type: "danger", text: result.error ?? "Le réassort n’a pas été confirmé." });
      return;
    }
    setNotice({ type: "success", text: `Stock de « ${product.name} » mis à jour. ${Math.max(0, value - Number(product.stock_quantity ?? 0))} unité(s) ajoutée(s).` });
    await load();
  }

  return (
    <section className="ac-card ac-card--pad" aria-labelledby="shop-inventory-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
        <div>
          <p className="ac-eyebrow">Catalogue · Inventaire</p>
          <h2 id="shop-inventory-title" className="ac-section-title">Gestion administrative du stock</h2>
          <p className="ac-text-sm">Réapprovisionnez un produit même lorsque le stock disponible est épuisé. Les réservations existantes restent protégées.</p>
        </div>
        <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void load()} disabled={loading}>↻ Actualiser</button>
      </div>
      <div className="ac-alert ac-alert--info ac-mb-8">
        <strong>Règle de sécurité :</strong> le nouveau stock ne peut jamais être inférieur aux quantités déjà réservées. Chaque modification est enregistrée dans le journal d’inventaire.
      </div>
      {notice && <div className={`ac-alert ac-alert--${notice.type} ac-mb-8`} role="status">{notice.text}</div>}
      {loading ? <p className="ac-text-sm">Chargement de l’inventaire…</p> : products.length === 0 ? <p className="ac-text-sm">Aucun produit physique enregistré dans cette boutique.</p> : (
        <div className="ac-list">
          {products.map((product) => {
            const total = Number(product.stock_quantity ?? 0);
            const reserved = Number(product.reserved_quantity ?? 0);
            const available = Math.max(0, total - reserved);
            const isDeleted = product.status === "deleted";
            return (
              <div className="ac-row" key={product.id}>
                <div className="ac-row__main">
                  <span className="ac-row__title">{product.name}</span>
                  <span className="ac-row__meta">{product.status} · {reserved} réservé(s) · {available} disponible(s)</span>
                </div>
                {!isDeleted && <div className="ac-flex ac-gap-8 ac-items-center">
                  <label className="ac-field" style={{ margin: 0 }}>
                    <span className="ac-sr-only">Nouveau stock pour {product.name}</span>
                    <input className="ac-input" style={{ width: 110 }} type="number" min={reserved} step="1" value={drafts[product.id] ?? total} onChange={(event) => setDrafts((current) => ({ ...current, [product.id]: event.target.value }))} aria-label={`Nouveau stock pour ${product.name}`} />
                  </label>
                  <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" disabled={savingId === product.id} onClick={() => void saveStock(product)}>
                    {savingId === product.id ? "Enregistrement…" : "Enregistrer"}
                  </button>
                </div>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
