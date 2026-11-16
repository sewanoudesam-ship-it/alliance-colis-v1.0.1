import { Suspense, type ComponentType } from "react";
import PublicProductShowcase from "./PublicProductShowcase";

type PublicLandingProps = {
  onRequestAuth: () => void;
  onExploreMarketplace: () => void;
};

const STEPS = [
  { number: "01", title: "Explorez", text: "Trouvez les boutiques et produits qui comptent pour vous." },
  { number: "02", title: "Commandez", text: "Votre commande est confirmée avec un parcours simple et clair." },
  { number: "03", title: "Recevez", text: "Suivez l’acheminement jusqu’à la remise de votre colis." },
];

const METRICS = [
  { value: "24/7", label: "Une plateforme disponible" },
  { value: "CI", label: "Pensée pour la Côte d’Ivoire" },
  { value: "1→1", label: "Un suivi de bout en bout" },
];

export default function PublicLanding({ onRequestAuth, onExploreMarketplace }: PublicLandingProps) {
  return (
    <div className="ac-public-landing">
      <header className="ac-public-landing__header">
        <a className="ac-public-landing__brand" href="#top" aria-label="Alliance Colis, accueil">
          <img src="/visuals/alliance-colis-v2/compact-symbol.webp" alt="" width="38" height="38" />
          <span>Alliance <b>Colis</b></span>
        </a>
        <nav className="ac-public-landing__nav" aria-label="Navigation principale">
          <a href="#solution">La solution</a>
          <a href="#fonctionnement">Comment ça marche</a>
          <a href="#partenaires">Partenaires</a>
        </nav>
        <div className="ac-public-landing__actions">
          <button className="ac-public-link" type="button" onClick={onRequestAuth}>Se connecter</button>
          <button className="ac-public-button ac-public-button--small" type="button" onClick={onRequestAuth}>Créer un compte</button>
        </div>
      </header>

      <main id="top">
        <section className="ac-public-landing__hero" aria-labelledby="public-landing-title">
          <div className="ac-public-landing__hero-copy">
            <span className="ac-public-kicker"><i /> Le commerce local, en mouvement</span>
            <h1 id="public-landing-title">Le bon colis.<br /><em>Au bon moment.</em></h1>
            <p>Alliance Colis connecte les clients, les boutiques et les coursiers dans une expérience de livraison conçue pour être simple, fiable et proche de vous.</p>
            <div className="ac-public-landing__hero-actions">
              <button className="ac-public-button" type="button" onClick={onExploreMarketplace}>Découvrir la marketplace <span aria-hidden="true">→</span></button>
              <button className="ac-public-text-action" type="button" onClick={onRequestAuth}>Rejoindre Alliance Colis <span aria-hidden="true">↗</span></button>
            </div>
            <div className="ac-public-trust-row"><span className="ac-public-trust-check">✓</span> Sans compte pour explorer <span className="ac-public-trust-divider" /> Paiement sécurisé <span className="ac-public-trust-divider" /> Suivi transparent</div>
          </div>
          <div className="ac-public-landing__hero-visual" aria-label="Illustration d’une livraison Alliance Colis">
            <div className="ac-public-orbit ac-public-orbit--one" />
            <div className="ac-public-orbit ac-public-orbit--two" />
            <img src="/visuals/alliance-colis-v2/hero-home.webp" alt="Livraison d’un colis Alliance Colis" />
            <div className="ac-public-floating-card ac-public-floating-card--route"><span className="ac-public-floating-icon">↗</span><span><b>En route</b><small>Votre colis avance</small></span></div>
            <div className="ac-public-floating-card ac-public-floating-card--status"><span className="ac-public-status-dot" /><span><b>Livraison suivie</b><small>De la boutique à votre porte</small></span></div>
          </div>
        </section>

        <section className="ac-public-metrics" aria-label="Alliance Colis en bref">
          {METRICS.map((metric) => <div key={metric.value}><strong>{metric.value}</strong><span>{metric.label}</span></div>)}
        </section>

        <PublicProductShowcase onRequestAuth={onRequestAuth} onExploreMarketplace={onExploreMarketplace} />

        <section className="ac-public-landing__section" id="solution" aria-labelledby="solution-title">
          <div className="ac-public-section-intro"><span className="ac-public-kicker">Une expérience pensée pour vous</span><h2 id="solution-title">Tout ce qu’il faut pour livrer <em>avec confiance.</em></h2></div>
          <div className="ac-public-feature-grid">
            <article className="ac-public-feature-card ac-public-feature-card--dark"><span className="ac-public-feature-card__index">01</span><span className="ac-public-feature-card__icon">⌁</span><h3>Proche par nature</h3><p>Des boutiques locales, des repères familiers et une livraison adaptée à votre quotidien.</p><button type="button" onClick={onExploreMarketplace}>Voir les boutiques <span>→</span></button></article>
            <article className="ac-public-feature-card"><span className="ac-public-feature-card__index">02</span><span className="ac-public-feature-card__icon">◌</span><h3>Suivi sans zone grise</h3><p>Chaque étape est lisible : commande, préparation, course et réception. Vous savez où en est votre colis.</p><button type="button" onClick={onRequestAuth}>Créer mon espace <span>→</span></button></article>
            <article className="ac-public-feature-card"><span className="ac-public-feature-card__index">03</span><span className="ac-public-feature-card__icon">+</span><h3>Une communauté qui avance</h3><p>Clients, vendeurs et coursiers construisent ensemble une logistique locale plus efficace.</p><button type="button" onClick={onRequestAuth}>Devenir partenaire <span>→</span></button></article>
          </div>
        </section>

        <section className="ac-public-process" id="fonctionnement" aria-labelledby="process-title">
          <div className="ac-public-process__visual"><img src="/visuals/alliance-colis-v2/how-it-works.webp" alt="Illustration du fonctionnement d’Alliance Colis" /><span className="ac-public-process__stamp">LOCAL<br /><b>FIRST</b></span></div>
          <div className="ac-public-process__copy"><span className="ac-public-kicker">Simple du premier clic à la réception</span><h2 id="process-title">Votre livraison,<br /><em>en trois temps.</em></h2><div className="ac-public-steps">{STEPS.map((step) => <div className="ac-public-step" key={step.number}><strong>{step.number}</strong><span><b>{step.title}</b><small>{step.text}</small></span></div>)}</div><button className="ac-public-button ac-public-button--dark" type="button" onClick={onExploreMarketplace}>Commencer à explorer <span aria-hidden="true">→</span></button></div>
        </section>

        <section className="ac-public-partner-banner" id="partenaires" aria-labelledby="partner-title"><div><span className="ac-public-kicker">Vous avez une boutique ou du temps à partager ?</span><h2 id="partner-title">Faites partie de<br /><em>l’élan local.</em></h2></div><div><p>Alliance Colis donne aux vendeurs et aux coursiers les outils pour développer leur activité et servir leur communauté.</p><button className="ac-public-button" type="button" onClick={onRequestAuth}>Rejoindre le réseau <span aria-hidden="true">↗</span></button></div></section>
      </main>

      <footer className="ac-public-landing__footer"><a className="ac-public-landing__brand" href="#top"><img src="/visuals/alliance-colis-v2/compact-symbol.webp" alt="" width="30" height="30" /><span>Alliance <b>Colis</b></span></a><span>Le commerce local, livré avec attention.</span><button className="ac-public-link" type="button" onClick={onRequestAuth}>Accéder à mon espace ↗</button><small>© Alliance Colis 2026</small></footer>
    </div>
  );
}

type PublicMarketplaceViewProps = {
  onRequestAuth: () => void;
  onBack: () => void;
  shopId?: string;
  Marketplace: ComponentType<{ onRequestAuth: () => void; shopId?: string }>;
};

export function PublicMarketplaceView({ onRequestAuth, onBack, shopId, Marketplace }: PublicMarketplaceViewProps) {
  return <div className="ac-app ac-public-marketplace ac-customer-app">
    <header className="ac-header ac-header--public">
      <div className="ac-header__bar">
        <button className="ac-public-marketplace__back" type="button" onClick={onBack} aria-label="Retourner à l’accueil">← <span>Accueil</span></button>
        <div className="ac-header__brand"><img src="/visuals/alliance-colis-v2/compact-symbol.webp" alt="" width={42} height={42} /><span>Alliance Colis</span></div>
        <button className="ac-btn ac-btn--primary ac-btn--sm" type="button" onClick={onRequestAuth}>Se connecter</button>
      </div>
      <div className="ac-diamond-strip" />
    </header>
    <main className="ac-main">
      <Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status">Chargement de la Marketplace…</div>}>
        <Marketplace onRequestAuth={onRequestAuth} shopId={shopId} />
      </Suspense>
    </main>
  </div>;
}
