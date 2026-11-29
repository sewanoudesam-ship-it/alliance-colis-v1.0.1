import { lazy, Suspense, useEffect, useState } from "react";
import { getPrimaryRole } from "../../types";
import type { Profile, Shop, TabType } from "../../types";
import { brandVisuals } from "../../lib/brandVisuals";
import { listFeaturedShops } from "../../services/shopService";

const KycScreen = lazy(() => import("../kyc/KycScreen"));
const Marketplace = lazy(() => import("../customer/Marketplace"));
const DigitalMarket = lazy(() => import("../customer/DigitalMarket"));
const Cart = lazy(() => import("../customer/Cart"));
const OrderTracking = lazy(() => import("../customer/OrderTracking"));
const ExternalDelivery = lazy(() => import("../customer/ExternalDelivery"));
const SellerDashboard = lazy(() => import("../seller/SellerDashboard"));
const CourierDashboard = lazy(() => import("../courier/CourierDashboard"));

function DeferredRoleScreen() {
  return <div className="ac-card ac-card--pad ac-text-center" role="status" aria-live="polite"><div className="ac-skeleton" style={{ height: 160 }} /><p className="ac-text-sm ac-mt-8">Chargement de votre espace…</p></div>;
}

type Props = {
  profile: Profile;
  tab: TabType;
  onCartChanged: (count?: number) => void;
  onPaymentConfirmed: (orderId: string) => void;
  trackingOrderId?: string;
  workspace: "customer" | "professional";
  appSurface?: "all" | "client" | "pro";
  onOpenMarketplace: (query?: string, shopId?: string) => void;
  marketSearch: string;
  marketShopId?: string;
};

/**
 * Routeur du site public (client/vendeur/coursier). Les appels métier et les
 * routes existantes restent inchangés; seul l’habillage de l’accueil client
 * est présenté dans un nouveau système visuel.
 */
export default function RoleRouter({ profile, tab, onCartChanged, onPaymentConfirmed, trackingOrderId, workspace, appSurface = "all", onOpenMarketplace, marketSearch, marketShopId }: Props) {
  const role = getPrimaryRole(profile);
  const { id: userId } = profile;
  const effectiveWorkspace = appSurface === "client" ? "customer" : appSurface === "pro" ? "professional" : workspace;

  if (effectiveWorkspace === "customer" && tab === "digital_market") return <Suspense fallback={<DeferredRoleScreen />}><DigitalMarket userId={userId} /></Suspense>;

  if (effectiveWorkspace === "professional" && role === "seller") return <Suspense fallback={<DeferredRoleScreen />}><SellerDashboard userId={userId} /></Suspense>;
  if (effectiveWorkspace === "professional" && role === "courier") return <Suspense fallback={<DeferredRoleScreen />}><CourierDashboard userId={userId} /></Suspense>;

  if (role === "seller_pending") return <Suspense fallback={<DeferredRoleScreen />}><KycScreen userId={userId} target="seller" /></Suspense>;
  if (role === "courier_pending") return <Suspense fallback={<DeferredRoleScreen />}><KycScreen userId={userId} target="courier" /></Suspense>;

  switch (tab) {
    case "market":
      return <Suspense fallback={<DeferredRoleScreen />}><Marketplace userId={userId} onAddedToCart={onCartChanged} initialSearch={marketSearch} shopId={marketShopId} /></Suspense>;
    case "cart":
      return <Suspense fallback={<DeferredRoleScreen />}><Cart userId={userId} onOrderPlaced={onCartChanged} onCartUpdated={onCartChanged} onPaymentConfirmed={onPaymentConfirmed} /></Suspense>;
    case "tracking":
      return <Suspense fallback={<DeferredRoleScreen />}><OrderTracking userId={userId} initialOrderId={trackingOrderId} /></Suspense>;
    case "delivery":
      return <Suspense fallback={<DeferredRoleScreen />}><ExternalDelivery /></Suspense>;
    case "home":
    default:
      return <CustomerHome profile={profile} onOpenMarketplace={onOpenMarketplace} />;
  }
}

function CustomerHome({ profile, onOpenMarketplace }: { profile: Profile; onOpenMarketplace: Props["onOpenMarketplace"] }) {
  const firstName = profile.full_name.trim().split(" ")[0] || "vous";
  const [search, setSearch] = useState("");
  const [shops, setShops] = useState<Shop[]>([]);

  useEffect(() => {
    let mounted = true;
    void listFeaturedShops().then((data) => { if (mounted) setShops(data); });
    return () => { mounted = false; };
  }, []);

  return (
    <div className="ac-home ac-customer-dashboard">
      <section className="ac-home__hero" aria-labelledby="home-title">
        <div className="ac-home__location"><span aria-hidden="true">⌖</span> Abidjan, Côte d'Ivoire</div>
        <h1 id="home-title" className="ac-home__title">
          Achetez dans<br />plusieurs boutiques,<br /><span>un seul colis livré.</span>
        </h1>
        <p className="ac-home__intro">Bonjour {firstName}. Regroupez vos achats de différentes boutiques et recevez tout en une seule livraison.</p>
        <form className="ac-home__search" role="search" onSubmit={(event) => { event.preventDefault(); onOpenMarketplace(search.trim()); }}>
          <span aria-hidden="true">⌕</span>
          <input aria-label="Rechercher un produit ou une boutique" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher un produit ou une boutique…" />
          <button type="submit">Rechercher</button>
        </form>
      </section>

      <section className="ac-home__benefits" aria-label="Avantages Alliance Colis">
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">◇</span><strong>Multi-boutiques</strong><span>Un seul colis, plusieurs boutiques</span></div>
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">▱</span><strong>Livraison rapide</strong><span>Partout à Abidjan</span></div>
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">◇</span><strong>Paiement sécurisé</strong><span>Mobile Money accepté</span></div>
      </section>

      <section className="ac-home__section" aria-labelledby="popular-title">
        <div className="ac-home__section-heading">
          <h2 id="popular-title">Boutiques populaires</h2>
          <button type="button" onClick={() => onOpenMarketplace()}>Voir tout <b aria-hidden="true">→</b></button>
        </div>
        {shops.length === 0 ? <div className="ac-home__empty-shop"><div className="ac-home__empty-icon" aria-hidden="true">⌂</div><strong>Aucune boutique disponible pour le moment</strong><p>Revenez bientôt pour découvrir nos boutiques partenaires.</p></div> : <div className="ac-home__shop-rail">{shops.map((shop) => <button type="button" className="ac-home__shop-card" key={shop.id} onClick={() => onOpenMarketplace(undefined, shop.id)}>{shop.logo_url ? <img src={shop.logo_url} alt="" loading="lazy" decoding="async" /> : <span className="ac-home__shop-placeholder">⌂</span>}<strong>{shop.name.trim()}</strong><span>Voir les produits →</span></button>)}</div>}
      </section>

      <section className="ac-home__visual-story" aria-label="L’expérience Alliance Colis">
        <img src={brandVisuals.heroHome} alt="Alliance Colis, marketplace et livraison locale" loading="lazy" decoding="async" />
        <div>
          <span className="ac-home__eyebrow">Une expérience locale, pensée pour vous</span>
          <h2>Du choix à la livraison, tout est réuni.</h2>
          <p>Retrouvez les repères visuels Alliance Colis sur chaque étape de votre parcours.</p>
        </div>
        <img src={brandVisuals.howItWorks} alt="Fonctionnement de la marketplace et de la livraison Alliance Colis" loading="lazy" decoding="async" />
      </section>
    </div>
  );
}
