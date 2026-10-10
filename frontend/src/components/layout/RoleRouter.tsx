import { getPrimaryRole } from "../../types";
import type { Profile, TabType } from "../../types";
import { visualKit } from "../../lib/visualKit";
import KycScreen from "../kyc/KycScreen";
import Marketplace from "../customer/Marketplace";
import Cart from "../customer/Cart";
import OrderTracking from "../customer/OrderTracking";
import SellerDashboard from "../seller/SellerDashboard";
import CourierDashboard from "../courier/CourierDashboard";

type Props = {
  profile: Profile;
  tab: TabType;
  onCartChanged: () => void;
  workspace: "customer" | "professional";
};

/**
 * Routeur du site public (client/vendeur/coursier). Les appels métier et les
 * routes existantes restent inchangés; seul l’habillage de l’accueil client
 * est présenté dans un nouveau système visuel.
 */
export default function RoleRouter({ profile, tab, onCartChanged, workspace }: Props) {
  const role = getPrimaryRole(profile);
  const { id: userId } = profile;

  if (workspace === "professional" && role === "seller") return <SellerDashboard userId={userId} />;
  if (workspace === "professional" && role === "courier") return <CourierDashboard userId={userId} />;

  if (role === "seller_pending") return <KycScreen userId={userId} target="seller" />;
  if (role === "courier_pending") return <KycScreen userId={userId} target="courier" />;

  switch (tab) {
    case "market":
      return <Marketplace userId={userId} onAddedToCart={onCartChanged} />;
    case "cart":
      return <Cart userId={userId} onOrderPlaced={onCartChanged} />;
    case "tracking":
      return <OrderTracking userId={userId} />;
    case "home":
    default:
      return <CustomerHome profile={profile} />;
  }
}

function CustomerHome({ profile }: { profile: Profile }) {
  const firstName = profile.full_name.trim().split(" ")[0] || "vous";

  return (
    <div className="ac-home">
      <section className="ac-home__hero" aria-labelledby="home-title">
        <div className="ac-home__location"><span aria-hidden="true">⌖</span> Abidjan, Côte d'Ivoire</div>
        <h1 id="home-title" className="ac-home__title">
          Achetez dans<br />plusieurs boutiques,<br /><span>un seul colis livré.</span>
        </h1>
        <p className="ac-home__intro">Bonjour {firstName}. Regroupez vos achats de différentes boutiques et recevez tout en une seule livraison.</p>
        <div className="ac-home__search" aria-label="Recherche de produit ou boutique disponible depuis l’onglet Boutiques">
          <span aria-hidden="true">⌕</span>
          <span>Rechercher un produit ou boutique…</span>
        </div>
      </section>

      <section className="ac-home__benefits" aria-label="Avantages Alliance Colis">
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">◇</span><strong>Multi-boutiques</strong><span>Un seul colis, plusieurs boutiques</span></div>
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">▱</span><strong>Livraison rapide</strong><span>Partout à Abidjan</span></div>
        <div className="ac-home__benefit"><span className="ac-home__benefit-icon" aria-hidden="true">◇</span><strong>Paiement sécurisé</strong><span>Mobile Money accepté</span></div>
      </section>

      <section className="ac-home__section" aria-labelledby="popular-title">
        <div className="ac-home__section-heading">
          <h2 id="popular-title">Boutiques populaires</h2>
          <span>Voir tout <b aria-hidden="true">→</b></span>
        </div>
        <div className="ac-home__empty-shop">
          <div className="ac-home__empty-icon" aria-hidden="true">⌂</div>
          <strong>Aucune boutique disponible pour le moment</strong>
          <p>Revenez bientôt pour découvrir nos boutiques partenaires.</p>
        </div>
      </section>

      <section className="ac-home__visual-story" aria-label="L’expérience Alliance Colis">
        <img src={visualKit.heroHome} alt="Alliance Colis, marketplace et livraison locale" loading="lazy" decoding="async" />
        <div>
          <span className="ac-home__eyebrow">Une expérience locale, pensée pour vous</span>
          <h2>Du choix à la livraison, tout est réuni.</h2>
          <p>Retrouvez les repères visuels Alliance Colis sur chaque étape de votre parcours.</p>
        </div>
        <img src={visualKit.howItWorks} alt="Fonctionnement de la marketplace et de la livraison Alliance Colis" loading="lazy" decoding="async" />
      </section>
    </div>
  );
}
