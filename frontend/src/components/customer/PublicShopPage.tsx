import { useEffect, useState } from "react";
import { addToCart } from "../../services/cartService";
import { getPublicShopBySlug } from "../../services/shopService";
import { formatFCFA } from "../../utils/format";
import type { PublicShopPage as PublicShopPageData } from "../../types";
import Footer from "../layout/Footer";
import logo from "../../assets/logo.webp";

type Props = { slug: string; userId?: string; onRequestAuth: () => void };

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: PublicShopPageData };

export default function PublicShopPage({ slug, userId, onRequestAuth }: Props) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [addingId, setAddingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getPublicShopBySlug(slug).then((data) => {
      if (active) setState({ status: "ready", data });
    }).catch((error) => {
      if (active) setState({ status: "error", message: error instanceof Error ? error.message : "La boutique ne peut pas être chargée." });
    });
    return () => { active = false; };
  }, [slug]);

  useEffect(() => {
    if (state.status !== "ready" || !state.data.found || state.data.is_canonical || !state.data.canonical_slug) return;
    const next = `/boutique/${encodeURIComponent(state.data.canonical_slug)}/`;
    window.history.replaceState({}, "", next);
  }, [state]);

  async function handleAdd(productId: string) {
    if (!userId) {
      onRequestAuth();
      return;
    }
    setAddingId(productId);
    setNotice(null);
    const result = await addToCart(productId);
    setAddingId(null);
    if (!result.success) {
      setNotice(result.error ?? "Le produit n’a pas pu être ajouté au panier.");
      return;
    }
    setNotice("Produit ajouté au panier.");
  }

  if (state.status === "loading") return <div className="ac-app ac-customer-app"><main className="ac-main"><div className="ac-skeleton" style={{ height: 320 }} /></main></div>;
  if (state.status === "error" || !state.data.found || !state.data.shop) {
    return <div className="ac-app ac-customer-app"><main className="ac-main"><div className="ac-empty"><div className="ac-empty__icon">⌕</div><div className="ac-empty__title">Boutique indisponible</div><div className="ac-empty__text">Cette boutique n’existe pas ou n’est pas actuellement publiée.</div><a className="ac-btn ac-btn--primary ac-mt-16" href="/">Retour à l’accueil</a></div></main><Footer onOpenTerms={() => {}} onOpenPrivacy={() => {}} /></div>;
  }

  const { shop, products = [] } = state.data;
  return (
    <div className="ac-app ac-customer-app">
      <header className="ac-header ac-header--public">
        <div className="ac-header__bar">
          <a className="ac-header__brand" href="/" aria-label={`Retour à la boutique ${shop.name}`}><img src={shop.logo_url || logo} alt={shop.logo_url ? shop.name : "Alliance Colis"} width={28} height={28} /><span>{shop.logo_url ? shop.name : "Alliance Colis"}</span></a>
          {!userId && <button className="ac-btn ac-btn--primary ac-btn--sm" onClick={onRequestAuth}>Se connecter</button>}
        </div>
        <div className="ac-diamond-strip" />
      </header>
      <main className="ac-main">
        <section className="ac-public-shop-hero" aria-labelledby="public-shop-title">
          {shop.banner_url && <img className="ac-public-shop-hero__banner" src={shop.banner_url} alt="" />}
          <div className="ac-public-shop-hero__identity">
            {shop.logo_url ? <img className="ac-public-shop-hero__logo" src={shop.logo_url} alt="" /> : <div className="ac-public-shop-hero__logo ac-public-shop-hero__logo--fallback">AC</div>}
            <div><span className="ac-eyebrow">Boutique Alliance Colis</span><h1 id="public-shop-title" className="ac-page-title">{shop.name}</h1>{shop.description && <p className="ac-page-subtitle">{shop.description}</p>}</div>
          </div>
          {(shop.address || shop.phone) && <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8"><span className="ac-badge ac-badge--neutral">{shop.address ?? "Boutique partenaire"}</span>{shop.phone && <a className="ac-btn ac-btn--outline ac-btn--sm" href={`tel:${shop.phone}`}>Contacter la boutique</a>}</div>}
        </section>
        {notice && <div className="ac-alert ac-alert--info" role="status">{notice}</div>}
        <section className="ac-mt-16" aria-labelledby="public-shop-products-title">
          <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><span className="ac-eyebrow">Catalogue</span><h2 id="public-shop-products-title" className="ac-section-title">Produits disponibles</h2></div><span className="ac-badge ac-badge--neutral">{products.length} produit{products.length > 1 ? "s" : ""}</span></div>
          {products.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Catalogue en préparation</div><div className="ac-empty__text">Aucun produit n’est actuellement disponible.</div></div> : <div className="ac-product-grid">{products.map((product) => <article key={product.id} className="ac-product-card">
            <div className="ac-product-card__photo">{product.image_url ? <img src={product.image_url} alt={product.name} loading="lazy" decoding="async" /> : "📦"}</div>
            <div className="ac-product-card__body"><span className="ac-product-card__name">{product.name}</span>{product.description && <span className="ac-text-sm">{product.description}</span>}<span className="ac-product-card__price">{formatFCFA(product.price)}</span><button type="button" className="ac-btn ac-btn--dark ac-btn--sm ac-full-width ac-mt-8" disabled={addingId === product.id} onClick={() => void handleAdd(product.id)}>{addingId === product.id ? "Ajout…" : userId ? "Ajouter au panier" : "Se connecter pour acheter"}</button></div>
          </article>)}</div>}
        </section>
      </main>
      <Footer onOpenTerms={() => {}} onOpenPrivacy={() => {}} />
    </div>
  );
}
