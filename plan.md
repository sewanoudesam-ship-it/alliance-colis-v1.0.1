# Plan d’implémentation — Alliance Colis V1

## Périmètre immédiat

- Ouvrir la racine sur une vitrine Marketplace publique sans imposer l’authentification.
- Réutiliser la requête existante `listMarketplaceProducts`, qui filtre déjà `status = approved` et le stock disponible.
- Conserver l’authentification existante et l’ouvrir depuis les CTA ; le panier reste réservé aux sessions authentifiées conformément aux RLS Supabase.
- Ne modifier ni les paiements, ni les commandes, ni les rôles, ni les politiques RLS dans cette tranche.
- Harmoniser le design des cartes, boutons, champs, header, navigation basse et états de chargement pour une expérience e-commerce mobile-first.

## Architecture réelle observée

- Frontend React 19 + TypeScript + Vite dans `frontend/`.
- Bootstrap dans `frontend/src/main.tsx`, route admin détectée par `/admin`.
- Site public orchestré par `PublicApp`, avec `RoleRouter`, `Marketplace`, `Cart`, `Checkout` et les espaces vendeur/coursier.
- Supabase réel : projet `cyhegnomrlzdbeepfnia`, tables publiques `products`, `shops`, `carts`, `cart_items`, `orders`, `payments`, `deliveries`, etc.
- RLS publique déjà prévue pour les produits approuvés et boutiques approuvées ; les tables panier sont authentifiées uniquement.
- Edge Functions de paiement FeexPay et de notifications déjà déployées ; aucune modification backend nécessaire pour le changement de vitrine.

## Design

- **Mouvement :** e-commerce éditorial local, inspiré des marketplaces de livraison modernes : découverte rapide, hiérarchie forte, surfaces aérées et CTA très lisibles.
- **Principes :** confiance, scan rapide sur mobile, chaleur ivoire/orange, précision logistique.
- **Couleurs :** orange Alliance Colis comme signature d’énergie et d’action ; indigo nuit pour la confiance ; ivoire pour réduire la fatigue visuelle ; cyan/bleu uniquement comme accent fonctionnel.
- **Mise en page :** hero pleine largeur, rails de découverte et grille produit responsive ; pas de surcharge décorative ni de fausses métriques.
- **Signatures :** bande de losanges sous le header, badges type étiquette colis, CTA orange en relief léger.
- **Interaction :** boutons avec états hover/active/disabled, feedback explicite après ajout au panier, focus visibles et cibles tactiles d’au moins 40 px.
- **Animation :** transitions courtes et discrètes, skeleton pour les chargements, respect de `prefers-reduced-motion`.
- **Typographie :** Space Grotesk pour titres et montants, Inter pour le contenu et les contrôles.
- **Essence de marque :** « Le commerce local réuni dans un seul colis. » Personnalité : fiable, chaleureuse, efficace.
- **Voix :** directe et rassurante ; exemples : « Découvrez les boutiques près de vous » et « Un seul panier, une livraison simplifiée. »
- **Wordmark :** logo existant conservé, présenté dans un header clair avec bande signature plutôt que redessiné.

## Structure modifiée

- `frontend/src/PublicApp.tsx` : vitrine publique à la racine, accès explicite à `AuthGate`, CTA final.
- `frontend/src/components/customer/Marketplace.tsx` : mode public de consultation et CTA de connexion, mode authentifié inchangé pour le panier.
- `frontend/src/index.css` : modernisation ciblée des composants partagés et de la vitrine.
- `frontend/public/manus-routes.json` : déclaration des routes publiques/admin existantes.

## Risques et limites

- Aucun panier invité n’est créé : le schéma et la migration montrent que le panier est propriétaire d’un utilisateur authentifié.
- Les données Supabase réelles restent la source de vérité ; aucun produit, chiffre ou boutique fictif ne sera ajouté.
- Toute évolution de RLS, paiement, solde, commande ou migration est hors de cette tranche et nécessiterait un audit renforcé.
