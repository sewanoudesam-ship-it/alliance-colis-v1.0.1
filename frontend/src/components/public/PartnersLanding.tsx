import { brandVisuals } from "../../lib/brandVisuals";
import logo from "../../assets/logo.webp";

type Props = { onLogin: () => void };

const benefits = [
  ["◈", "Gestion professionnelle", "Un espace construit pour piloter votre activité au quotidien."],
  ["↗", "Suivi transparent", "Commandes, missions et étapes visibles au même endroit."],
  ["✓", "Paiements sécurisés", "Des revenus et commissions suivis dans un environnement fiable."],
  ["+", "Opportunités commerciales", "Développez votre présence dans le réseau Alliance Colis."],
];

export default function PartnersLanding({ onLogin }: Props) {
  return (
    <div className="ac-partners-landing">
      <header className="ac-partners-landing__header">
        <a className="ac-partners-landing__brand" href="#partners-top" aria-label="Alliance Colis Partners">
          <img src={logo} alt="Alliance Colis" width={44} height={44} />
          <span><strong>Alliance Colis</strong><small>PARTNERS</small></span>
        </a>
        <button className="ac-partners-landing__login" type="button" onClick={onLogin}>Se connecter <span aria-hidden="true">↗</span></button>
      </header>

      <main id="partners-top">
        <section className="ac-partners-landing__hero">
          <div className="ac-partners-landing__hero-copy">
            <span className="ac-partners-kicker"><i /> Réseau professionnel Alliance Colis</span>
            <h1>Votre activité.<br /><em>Vos commandes.</em><br />Vos revenus.</h1>
            <p>Rejoignez le réseau professionnel Alliance Colis. Développez votre commerce, recevez des commandes et participez à la livraison des colis grâce à une plateforme conçue pour les professionnels.</p>
            <button className="ac-partners-landing__cta" type="button" onClick={onLogin}>Se connecter à mon espace professionnel <span aria-hidden="true">→</span></button>
            <div className="ac-partners-landing__trust"><span>✓</span> Gestion sécurisée <i /> <span>✓</span> Réseau local <i /> <span>✓</span> Accompagnement Alliance Colis</div>
          </div>
          <div className="ac-partners-landing__hero-visual" aria-hidden="true">
            <div className="ac-partners-landing__orbit ac-partners-landing__orbit--one" />
            <div className="ac-partners-landing__orbit ac-partners-landing__orbit--two" />
            <div className="ac-partners-landing__hero-panel"><img src={brandVisuals.courierMarketing} alt="" /></div>
            <div className="ac-partners-landing__signal"><strong>Réseau actif</strong><small>Une activité qui avance</small><b><i /> En ligne</b></div>
          </div>
        </section>

        <section className="ac-partners-landing__activities" aria-labelledby="partners-activities-title">
          <div className="ac-partners-landing__section-intro"><span className="ac-partners-kicker"><i /> Deux parcours, un même réseau</span><h2 id="partners-activities-title">Choisissez l’activité qui vous ressemble.</h2><p>Après connexion, votre dossier professionnel vous guide vers l’espace adapté à votre activité.</p></div>
          <div className="ac-partners-landing__activity-grid">
            <article className="ac-partners-activity-card ac-partners-activity-card--seller">
              <div className="ac-partners-activity-card__visual"><img src={brandVisuals.sellerMarketing} alt="Commerçant dans son espace boutique" /></div>
              <div className="ac-partners-activity-card__body"><span className="ac-partners-activity-card__number">01 · BOUTIQUIERS</span><h3>Développez votre boutique.</h3><p>Présentez vos produits, recevez des commandes et gérez votre activité depuis votre espace professionnel.</p><ul><li>Gestion de boutique et produits</li><li>Réception et préparation des commandes</li><li>Suivi des ventes et commissions</li></ul></div>
            </article>
            <article className="ac-partners-activity-card ac-partners-activity-card--courier">
              <div className="ac-partners-activity-card__visual"><img src={brandVisuals.courierMarketing} alt="Coursier Alliance Colis en situation de livraison" /></div>
              <div className="ac-partners-activity-card__body"><span className="ac-partners-activity-card__number">02 · COURSIERS</span><h3>Faites avancer les colis.</h3><p>Recevez des courses, effectuez vos livraisons et suivez vos revenus au fil de vos missions.</p><ul><li>Courses et missions disponibles</li><li>Navigation et itinéraires</li><li>Suivi et confirmation des livraisons</li></ul></div>
            </article>
          </div>
        </section>

        <section className="ac-partners-landing__benefits" aria-labelledby="partners-benefits-title">
          <div><span className="ac-partners-kicker"><i /> L’essentiel pour avancer</span><h2 id="partners-benefits-title">Un cadre clair pour votre activité.</h2></div>
          <div className="ac-partners-benefit-grid">{benefits.map(([icon, title, text]) => <article key={title} className="ac-partners-benefit"><span>{icon}</span><div><h3>{title}</h3><p>{text}</p></div></article>)}</div>
        </section>

        <section className="ac-partners-landing__bottom-cta"><div><span className="ac-partners-kicker"><i /> Prêt à rejoindre le réseau ?</span><h2>Votre espace professionnel commence ici.</h2></div><button className="ac-partners-landing__cta ac-partners-landing__cta--light" type="button" onClick={onLogin}>Se connecter à mon espace professionnel <span aria-hidden="true">↗</span></button></section>
      </main>
      <footer className="ac-partners-landing__footer"><span>© Alliance Colis 2026</span><span>Professionnels du commerce et de la livraison</span><button type="button" onClick={onLogin}>Accéder à la connexion</button></footer>
    </div>
  );
}
