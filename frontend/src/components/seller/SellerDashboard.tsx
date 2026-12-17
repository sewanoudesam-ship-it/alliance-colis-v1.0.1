import { useEffect, useState } from "react";
import { getShopByOwner } from "../../services/shopService";
import { listShopProducts, updateProductStatus, submitProductForReview, deleteProduct } from "../../services/productService";
import { listShopOrders, listShopPreparations, listShopItemFulfillments, getShopItemFulfillment, updateOrderItemFulfillment } from "../../services/orderService";
import { getWallet, listWalletTransactions } from "../../services/walletService";
import { formatFCFA, formatDateShort, formatOrderReference } from "../../utils/format";
import { ORDER_STATUS_LABELS } from "../../lib/constants";
import { brandVisuals } from "../../lib/brandVisuals";
import Toast from "../shared/Toast";
import type { Shop, Product, Order, OrderItemFulfillment, ShopPreparation, Wallet } from "../../types";
import CreateShop from "./CreateShop";
import AddProduct from "./AddProduct";
import EditProduct from "./EditProduct";
import ShopLocationSettings from "./ShopLocationSettings";
import ShopPublicLinkSettings from "./ShopPublicLinkSettings";
import ShopInventorySettings from "./ShopInventorySettings";
import ShopProfileSettings from "./ShopProfileSettings";
import DigitalCatalog from "./DigitalCatalog";
import WalletPanel from "../shared/WalletPanel";
import { navigateWithParams, subscribeToNavigation } from "../../lib/navigation";

type Props = { userId: string };
type Tab = "products" | "digital" | "orders" | "wallet" | "inventory" | "settings";
const SELLER_TABS = new Set<Tab>(["products", "digital", "orders", "wallet", "inventory", "settings"]);
function readSellerTab(): Tab {
  const value = new URLSearchParams(window.location.search).get("section") as Tab | null;
  return value && SELLER_TABS.has(value) ? value : "orders";
}

/**
 * Le vendeur ne contrôle que la préparation de sa part : "confirmé" signale
 * à l'entrepôt que sa part est prête. "Livré" est désormais déclenché
 * automatiquement par la livraison (coursier), pas choisi manuellement ici.
 */
type ToastState = { type: "success" | "danger"; text: string } | null;

export default function SellerDashboard({ userId }: Props) {
  const [shop, setShop] = useState<Shop | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>(readSellerTab);
  const [focusedOrderId, setFocusedOrderId] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get("order_id") ?? undefined);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [preparations, setPreparations] = useState<ShopPreparation[]>([]);
  const [itemFulfillments, setItemFulfillments] = useState<OrderItemFulfillment[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<Awaited<ReturnType<typeof listWalletTransactions>>>([]);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [addingProduct, setAddingProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => subscribeToNavigation(() => {
    setTab(readSellerTab());
    setFocusedOrderId(new URLSearchParams(window.location.search).get("order_id") ?? undefined);
  }), []);

  useEffect(() => {
    if (tab !== "orders" || !focusedOrderId || orders.length === 0) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`ac-seller-order-${focusedOrderId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [focusedOrderId, orders.length, tab]);

  function selectTab(nextTab: Tab) {
    navigateWithParams({ workspace: "professional", section: nextTab, order_id: undefined });
  }

  function flashSuccess(text: string) {
    setToast({ type: "success", text });
    setTimeout(() => setToast(null), 4000);
  }
  function flashError(text: string) {
    setToast({ type: "danger", text });
  }

  async function loadShop() {
    setShop(await getShopByOwner(userId));
  }

  async function loadWallet() {
    setWalletLoading(true);
    setWalletError(null);
    const current = await getWallet();
    if (!current) {
      setWalletError("Le portefeuille n’a pas pu être chargé. Vérifiez votre session puis réessayez.");
      setWalletLoading(false);
      return;
    }
    setWallet(current);
    setTransactions(await listWalletTransactions(current.id));
    setWalletLoading(false);
  }

  async function loadSellerOrders(shopId: string) {
    const [shopOrders, shopPreparations, shopItems] = await Promise.all([
      listShopOrders(shopId),
      listShopPreparations(shopId),
      listShopItemFulfillments(shopId),
    ]);
    const knownItemIds = new Set(shopItems.map((item) => item.order_item_id));
    const missingItemIds = [...new Set(
      shopOrders.flatMap((order) => (order.order_items ?? []).map((item) => item.id))
        .filter((itemId) => !knownItemIds.has(itemId)),
    )];
    const repairedItems = (await Promise.all(missingItemIds.map((itemId) => getShopItemFulfillment(shopId, itemId))))
      .filter((item): item is OrderItemFulfillment => item !== null);
    setOrders(shopOrders);
    setPreparations(shopPreparations);
    setItemFulfillments([...shopItems, ...repairedItems]);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadShop(); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Si un administrateur valide la boutique pendant que ce tableau de bord est
  // déjà ouvert, on rafraîchit automatiquement dès que l'onglet redevient actif
  // (au lieu d'afficher un statut périmé jusqu'au prochain rechargement manuel).
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible") loadShop();
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (!shop) return;
    if (tab === "products") listShopProducts(shop.id).then(setProducts);
    if (tab === "orders") {
      window.setTimeout(() => void loadSellerOrders(shop.id), 0);
    }
    if (tab === "wallet") {
      window.setTimeout(() => void loadWallet(), 0);
    }
  }, [tab, shop, userId]);

  async function handleToggleProduct(product: Product) {
    if (!shop) return;
    if (product.status === "draft" || product.status === "rejected") {
      setBusyId(product.id);
      const ok = await submitProductForReview(product.id);
      setBusyId(null);
      if (!ok) {
        flashError(`Échec de l'envoi de "${product.name}" à la validation. Réessayez.`);
        return;
      }
      flashSuccess(`"${product.name}" envoyé à l'administration pour validation.`);
      listShopProducts(shop.id).then(setProducts);
      return;
    }
    setBusyId(product.id);
    const nextStatus = product.status === "approved" ? "hidden" : "approved";
    const result = await updateProductStatus(product.id, nextStatus);
    setBusyId(null);
    if (!result.success) {
      flashError(result.error?.includes("product_status_conflict")
        ? "Le produit a changé entre-temps. Actualisez la liste puis réessayez."
        : result.error?.includes("product_transition_not_allowed")
          ? "Cette action n’est pas disponible pour le statut actuel du produit."
          : result.error?.includes("product_has_finalized_sales")
            ? "Ce produit ne peut plus être masqué ou supprimé après une vente finalisée."
            : "Échec de la mise à jour du produit. Vérifiez votre session puis réessayez.");
      return;
    }
    flashSuccess(`"${product.name}" ${nextStatus === "approved" ? "visible" : "masqué"}.`);
    listShopProducts(shop.id).then(setProducts);
  }

  async function handleDeleteProduct(product: Product) {
    if (!shop) return;
    setBusyId(product.id);
    const ok = await deleteProduct(product.id);
    setBusyId(null);
    if (!ok) {
      flashError(`Échec de la suppression de "${product.name}". Réessayez.`);
      return;
    }
    flashSuccess(`"${product.name}" supprimé.`);
    listShopProducts(shop.id).then(setProducts);
  }

  async function handleItemStatus(item: OrderItemFulfillment, status: "preparing" | "served" | "unavailable" | "cancelled") {
    if (!shop) return;
    let reason: string | undefined;
    if (status === "unavailable") {
      reason = window.prompt("Indiquez pourquoi cet article est indisponible :")?.trim() || undefined;
      if (!reason) return;
    }
    setBusyId(item.id);
    const result = await updateOrderItemFulfillment(item.id, status, status === "served" ? item.quantity_ordered : 0, reason);
    setBusyId(null);
    if (!result.success) {
      flashError(result.error?.includes("unavailable_reason_required")
        ? "Le motif d'indisponibilité est obligatoire."
        : result.error?.includes("fulfillment_already_served") || result.error?.includes("fulfillment_locked_after_dispatch")
          ? "Cet article est verrouillé : il a déjà été servi ou la commande a quitté la préparation."
          : "Impossible de mettre à jour cet article.");
      return;
    }
    flashSuccess(status === "served" ? "Article marqué comme servi." : "Statut de l'article mis à jour.");
    void loadSellerOrders(shop.id);
  }

  if (shop === undefined) return <div className="ac-skeleton" style={{ height: 200 }} />;

  if (shop === null) {
    return <CreateShop ownerId={userId} onCreated={loadShop} />;
  }

  const orderStats = {
    total: orders.length,
    active: orders.filter((order) => ["paid", "preparing", "waiting_courier", "courier_assigned", "picked_up", "in_delivery"].includes(order.status)).length,
    completed: orders.filter((order) => ["delivered", "completed"].includes(order.status)).length,
  };

  return (
    <div className="ac-professional-dashboard ac-professional-dashboard--seller">
      <h1 className="ac-page-title">Espace boutiquier · {shop.name}</h1>
      <p className="ac-page-subtitle ac-flex ac-items-center ac-gap-8">
        Administration de la boutique · statut :{" "}
        <span className={`ac-badge ${shop.status === "approved" ? "ac-badge--success" : shop.status === "suspended" ? "ac-badge--danger" : "ac-badge--warning"}`}>
          {shop.status === "approved" ? "Validée" : shop.status === "suspended" ? "Suspendue" : "En attente de validation"}
        </span>
        <button className="ac-btn ac-btn--ghost" style={{ padding: "2px 8px", fontSize: 12 }} onClick={loadShop} title="Actualiser le statut">
          ↻ Actualiser
        </button>
      </p>

      <Toast toast={toast} />

      <nav className="ac-seller-nav" aria-label="Navigation espace vendeur">
        <button className={`ac-seller-nav__primary ${tab === "orders" ? "is-active" : ""}`} onClick={() => selectTab("orders")}>
          <span className="ac-seller-nav__icon" aria-hidden="true">▤</span>
          <span><strong>Commandes</strong><small>Préparer et suivre</small></span>
          {orders.length > 0 && <span className="ac-seller-nav__count">{orders.length}</span>}
        </button>
        <div className="ac-seller-nav__secondary">
          <button className={`ac-seller-nav__item ${tab === "products" ? "is-active" : ""}`} onClick={() => selectTab("products")}><span aria-hidden="true">◈</span> Catalogue</button>
          <button className={`ac-seller-nav__item ${tab === "digital" ? "is-active" : ""}`} onClick={() => selectTab("digital")}><span aria-hidden="true">▧</span> Catalogue digital</button>
          <button className={`ac-seller-nav__item ${tab === "inventory" ? "is-active" : ""}`} onClick={() => selectTab("inventory")}><span aria-hidden="true">▥</span> Stock &amp; inventaire</button>
          <button className={`ac-seller-nav__item ${tab === "wallet" ? "is-active" : ""}`} onClick={() => selectTab("wallet")}><span aria-hidden="true">◌</span> Finances</button>
          <button className={`ac-seller-nav__item ${tab === "settings" ? "is-active" : ""}`} onClick={() => selectTab("settings")}><span aria-hidden="true">⚙</span> Configuration</button>
        </div>
      </nav>

      {tab === "digital" && <DigitalCatalog shopId={shop.id} userId={userId} />}

      {tab === "inventory" && (
        <section className="ac-seller-settings" aria-labelledby="seller-inventory-workspace-title">
          <div className="ac-card ac-card--pad ac-seller-settings__intro">
            <div>
              <p className="ac-eyebrow">Opérations · gestion des stocks</p>
              <h2 id="seller-inventory-workspace-title" className="ac-section-title">Stock &amp; inventaire</h2>
              <p className="ac-text-sm">Pilotez les quantités disponibles, les réservations et les réassorts de votre catalogue physique.</p>
            </div>
            <span className="ac-badge ac-badge--info">Centre opérationnel</span>
          </div>
          <ShopInventorySettings shopId={shop.id} />
        </section>
      )}

      {tab === "settings" && (
        <section className="ac-seller-settings">
          <div className="ac-card ac-card--pad ac-seller-settings__intro">
            <div><p className="ac-eyebrow">Administration · boutique</p><h2 className="ac-section-title">Configuration de la boutique</h2><p className="ac-text-sm">Gérez l’identité, la visibilité, le lien public et la localisation opérationnelle de votre boutique.</p></div>
            <span className={`ac-badge ${shop.status === "approved" ? "ac-badge--success" : "ac-badge--warning"}`}>{shop.status === "approved" ? "Boutique active" : "Validation en cours"}</span>
          </div>
          <div className="ac-card ac-card--pad">
            <p className="ac-eyebrow">Centre de configuration</p>
            <div className="ac-grid-2">
              <div><strong>Identité et visibilité</strong><p className="ac-text-sm">Nom, description et lien public de la boutique.</p></div>
              <div><strong>Opérations et livraison</strong><p className="ac-text-sm">Localisation de collecte et règles de disponibilité.</p></div>
              <div><strong>Stock &amp; inventaire</strong><p className="ac-text-sm">Accédez à la section dédiée pour piloter le réassort, le stock réservé et la disponibilité.</p></div>
              <div><strong>Ventes et portefeuille</strong><p className="ac-text-sm">Suivi des commandes, préparations et revenus dans les espaces dédiés.</p></div>
            </div>
          </div>
          <ShopProfileSettings shop={shop} onSaved={(updatedShop) => { setShop(updatedShop); flashSuccess("Profil de la boutique enregistré."); }} />
          <ShopPublicLinkSettings shopId={shop.id} />
          <ShopLocationSettings key={`${shop.shop_lat ?? ""}:${shop.shop_lng ?? ""}`} shop={shop} onSaved={(updatedShop) => { setShop(updatedShop); flashSuccess("Localisation de la boutique enregistrée."); }} />
        </section>
      )}

      {tab === "products" && (
        <>
          {editingProduct ? (
            <EditProduct
              product={editingProduct}
              userId={userId}
              onCancel={() => setEditingProduct(null)}
              onSaved={() => { setEditingProduct(null); flashSuccess("Produit modifié. Il sera de nouveau visible après validation."); listShopProducts(shop.id).then(setProducts); }}
            />
          ) : addingProduct ? (
            <AddProduct
              shopId={shop.id}
              userId={userId}
              onCancel={() => setAddingProduct(false)}
              onCreated={() => { setAddingProduct(false); flashSuccess("Produit ajouté avec succès."); listShopProducts(shop.id).then(setProducts); }}
            />
          ) : (
            <>
              <button className="ac-btn ac-btn--primary ac-mb-8" onClick={() => setAddingProduct(true)}>+ Ajouter un produit</button>
              {shop.status !== "approved" && (
                <div className="ac-alert ac-alert--info">
                  Vos produits ne seront visibles sur la marketplace qu'une fois votre boutique validée par l'administrateur.
                </div>
              )}
              <div className="ac-list">
                {products.length === 0 && (
                  <div className="ac-empty">
                    <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.sellerMarketing} alt="Illustration de l’espace vendeur Alliance Colis" loading="lazy" decoding="async" />
                    <div className="ac-empty__title">Aucun produit</div>
                    <div className="ac-empty__text">Ajoutez votre premier produit pour préparer votre boutique.</div>
                  </div>
                )}
                {products.map((p) => (
                  <div key={p.id} className="ac-row">
                    <div className="ac-row__main">
                      <span className="ac-row__title">{p.name}</span>
                      <span className="ac-row__meta">
                        {formatFCFA(p.price)} · stock {p.stock_quantity - p.reserved_quantity} disponible(s)
                        {" · "}
                        {p.status === "approved" ? <span className="ac-badge ac-badge--success">Validé</span> : <span className="ac-badge ac-badge--warning">{p.status}</span>}
                      </span>
                    </div>
                    <div className="ac-flex ac-gap-8">
                      {["draft", "rejected", "approved", "hidden"].includes(p.status) && <button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === p.id} onClick={() => setEditingProduct(p)}>Modifier</button>}
                      {p.status === "deleted" ? (
                        <span className="ac-badge ac-badge--neutral">Supprimé</span>
                      ) : p.status === "pending" ? (
                        <span className="ac-badge ac-badge--warning">En validation administrative</span>
                      ) : (
                        <button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === p.id} onClick={() => handleToggleProduct(p)}>
                          {p.status === "approved" ? "Masquer" : p.status === "rejected" ? "Corriger et soumettre" : "Soumettre à validation"}
                        </button>
                      )}
                      {p.status !== "deleted" && <button className="ac-btn ac-btn--ghost" aria-label={`Supprimer ${p.name}`} disabled={busyId === p.id} onClick={() => handleDeleteProduct(p)}>🗑️</button>}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {tab === "orders" && (
        <>
          <div className="ac-seller-order-summary" aria-label="Résumé des commandes">
            <div className="ac-seller-order-summary__intro"><p className="ac-eyebrow">Centre opérationnel</p><h2 className="ac-section-title">Vos commandes</h2><p className="ac-text-sm">Traitez d’abord les commandes actives, puis consultez l’historique.</p></div>
            <div className="ac-seller-order-summary__stats">
              <div><strong>{orderStats.active}</strong><span>À traiter</span></div>
              <div><strong>{orderStats.completed}</strong><span>Terminées</span></div>
              <div><strong>{orderStats.total}</strong><span>Total affiché</span></div>
            </div>
          </div>
          <div className="ac-list">
          {orders.length === 0 && (
            <div className="ac-empty"><div className="ac-empty__icon">🧾</div><div className="ac-empty__title">Aucune commande reçue</div></div>
          )}
          {orders.map((o) => {
            const orderItems = (o.order_items ?? []).filter((orderItem) => orderItem.shop_id === shop.id);
            const itemRows = itemFulfillments.filter((item) => item.order_id === o.id && item.shop_id === shop.id);
            return <div key={o.id} id={`ac-seller-order-${o.id}`} className="ac-card ac-card--pad ac-seller-order-card" style={focusedOrderId === o.id ? { outline: "3px solid #f5b544", scrollMarginTop: 120 } : undefined}>
              <div className="ac-seller-order-card__head">
                <div><span className="ac-row__title">Commande {formatOrderReference(o)}</span><span className="ac-row__meta">{formatDateShort(o.created_at)} · {orderItems.length} article(s)</span></div>
                <span className="ac-badge ac-badge--neutral">{ORDER_STATUS_LABELS[o.status]}</span>
              </div>
              <div className="ac-list">
                {orderItems.map((orderItem) => {
                  const item = itemRows.find((candidate) => candidate.order_item_id === orderItem.id);
                  if (!item) return <div key={orderItem.id} className="ac-alert ac-alert--warning">Le statut de préparation de cet article n’est pas disponible. Actualisez la page avant toute action : {orderItem.product_name}</div>;
                  const itemLocked = item.status === "served" || ["in_delivery", "delivered", "completed", "refunded", "cancelled"].includes(o.status);
                  return <div key={item.id} className="ac-row ac-seller-order-item">
                    <div className="ac-row__main"><span className="ac-row__title">{orderItem.product_name} × {item.quantity_ordered}</span><span className="ac-row__meta">{item.status === "served" ? "Servi — état final vendeur" : item.status === "unavailable" ? `Indisponible : ${item.unavailable_reason}` : item.status === "cancelled" ? "Annulé" : itemLocked ? "Commande verrouillée après départ" : "En préparation"}</span></div>
                    <select className="ac-select ac-seller-order-select" value={item.status} disabled={busyId === item.id || itemLocked} aria-label={`${orderItem.product_name} — statut${itemLocked ? " verrouillé" : ""}`} onChange={(event) => void handleItemStatus(item, event.target.value as "preparing" | "served" | "unavailable" | "cancelled")}>
                      <option value="preparing">En préparation</option><option value="served">Servi</option><option value="unavailable">Indisponible</option><option value="cancelled">Annulé</option>
                    </select>
                  </div>;
                })}
              </div>
              {preparations.filter((preparation) => preparation.order_id === o.id).map((preparation) => <span key={preparation.id} className={`ac-badge ${preparation.status === "ready" ? "ac-badge--success" : "ac-badge--warning"}`}>{preparation.status === "ready" ? "Boutique prête" : "Préparation en cours"}</span>)}
            </div>;
          })}
          </div>
        </>
      )}

      {tab === "wallet" && <WalletPanel wallet={wallet} transactions={transactions} loading={walletLoading} error={walletError} onRetry={() => void loadWallet()} />}
    </div>
  );
}
