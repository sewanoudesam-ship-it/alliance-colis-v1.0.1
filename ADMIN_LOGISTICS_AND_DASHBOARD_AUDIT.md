# Alliance Colis V1 — Audit logistique et dashboard administrateur

Date : 14 octobre 2026  
Branche auditée : `master`  
Dépôt : `sewanoudesam-ship-it/alliance-colis-v1.0.1`

## Constats vérifiés

### 1. Le paiement réussi ne suffit pas à rendre une course disponible

La base contient les statuts suivants :

- commande : `pending`, `payment_pending`, `paid`, `preparing`, `waiting_courier`, `courier_assigned`, `picked_up`, `in_delivery`, `delivered`, `completed`, `cancelled`, `refunded` ;
- livraison : `waiting`, `assigned`, `accepted`, `picked_up`, `in_progress`, `delivered`, `failed`, `cancelled` ;
- préparation boutique : `pending`, `preparing`, `ready`, `cancelled`.

La fonction `create_delivery_for_package` refuse de créer la livraison tant que toutes les préparations des boutiques de la commande ne sont pas `ready`. La fonction `consolidate_order_package` applique la même règle.

Le trigger `automatic_order_fulfillment_shop_preparation_ready` existe et appelle `trigger_automatic_order_fulfillment()` après une mise à jour de préparation. Le parcours opérationnel attendu est donc :

1. paiement validé ;
2. préparation créée et traitée par la boutique ;
3. toutes les préparations passent à `ready` ;
4. colis consolidé ;
5. livraison créée en `waiting` ;
6. assignation à un coursier ;
7. acceptation puis progression de la mission.

**Conséquence produit :** si la préparation vendeur n’est pas créée, visible ou marquée `ready`, le client peut avoir payé sans qu’une course soit encore dispatchable. Ce n’est pas un problème d’interface uniquement : c’est une dépendance métier du workflow.

### 2. L’assignation manuelle existe, mais aucun auto-dispatch n’existe

Dans `AdminDashboard.tsx`, l’onglet Livraisons charge :

- les livraisons actives ;
- les profils ayant le rôle `courier` et `is_active = true` ;
- une liste déroulante « Assigner un coursier ».

Dans `deliveryService.ts`, l’action appelle le RPC sécurisé `admin_assign_delivery_courier(delivery_id, courier_id)`.

Le RPC vérifie :

- que l’appelant est admin ;
- que le profil cible possède le rôle `courier` ;
- que le coursier est actif ;
- que la livraison est encore `waiting` ;
- puis affecte le coursier et passe la livraison à `assigned`.

Il n’existe actuellement :

- aucune table de présence coursier ;
- aucune colonne GPS sur `profiles` ou une table de positions ;
- aucune notion de `last_seen` ou de disponibilité en ligne ;
- aucune fonction de distance ;
- aucun algorithme de classement des coursiers ;
- aucune offre avec expiration, refus ou nouvelle tentative ;
- aucun verrou métier pour empêcher deux dispatchs concurrents ;
- aucun job ou trigger d’assignation automatique.

**Conclusion :** le comportement « choisir directement le livreur le plus proche, style Yango » n’est pas encore implémenté. Il ne peut pas fonctionner avec le schéma actuel sans ajouter ces briques.

### 3. Le GPS des boutiques ne permet pas encore le suivi du coursier

La table `shops` possède `shop_lat` et `shop_lng`, utiles pour le point de collecte. La table `orders` possède `delivery_distance_km`.

En revanche, la table `profiles` ne possède pas de position GPS, et aucune table de positions coursier n’a été trouvée. Les fonctions SQL existantes ne calculent donc pas la proximité réelle d’un coursier au moment du dispatch.

**Conclusion :** le GPS boutique et la distance de commande ne constituent pas un système de suivi temps réel. Il faut séparer :

- le point fixe de collecte ;
- la position courante du coursier ;
- la disponibilité opérationnelle ;
- l’historique des positions, avec une politique de rétention raisonnable.

## Audit UI/UX admin

L’administration actuelle est une page monolithique avec :

- un header simple ;
- un bouton de déconnexion ;
- des onglets horizontaux : Vue d’ensemble, KYC, Boutiques, Produits, Utilisateurs, Livraisons, Commandes ;
- des listes et sélecteurs directement affichés dans la page.

Le dashboard d’accueil affiche seulement quatre indicateurs calculés à partir des données déjà chargées : utilisateurs, boutiques approuvées, commandes et volume affiché.

Les boutons sont globalement larges parce que la classe `.ac-btn` applique par défaut `width: 100%`, `padding: 13px 20px`, `font-size: 14.5px` et `min-height: 46px`. Le style `.ac-btn--sm` réduit partiellement ces valeurs, mais le modèle reste conçu pour des formulaires et des écrans mobiles, pas pour une console opérationnelle dense.

Il manque notamment :

- un menu latéral repliable de type hamburger ;
- une navigation par domaines métier ;
- une recherche globale ;
- une boîte d’alertes et d’actions urgentes ;
- des filtres, tris, pagination et vues sauvegardées ;
- une fiche détaillée commande avec timeline et historique ;
- une carte opérationnelle des livraisons et coursiers ;
- une file « à traiter maintenant » ;
- une gestion fine des permissions administratives ;
- une journalisation des actions sensibles ;
- des indicateurs de fraîcheur des données ;
- des analytics temporelles avec comparaison de périodes ;
- la surveillance des paiements, échecs, remboursements et anomalies ;
- une vraie vue de capacité coursiers et de qualité de service.

## Modèles professionnels étudiés

### Shopify Admin

Shopify structure l’administration autour d’une barre latérale, d’une recherche transversale, d’un flux d’alertes et de domaines distincts comme commandes, produits, clients, analytics, promotions et paramètres. Son accueil met en avant les métriques récentes et les tâches urgentes. Les rôles et permissions limitent les opérations disponibles pour chaque membre de l’équipe. [1]

Pour Alliance Colis, il faut reprendre le principe de navigation par domaine et de file d’actions urgentes, sans copier l’interface ni les fonctionnalités inutiles à la logistique.

### Shopify Analytics

Shopify distingue les cartes synthétiques du dashboard et les rapports détaillés. Une carte doit ouvrir une analyse plus profonde, avec visualisation et tableau. [2]

Pour Alliance Colis, les cartes devraient ouvrir les commandes, paiements, livraisons, revenus, délais et anomalies correspondant à la période sélectionnée.

### Uber Fleet

La page d’aide publique Uber Fleet est une référence de supervision de flotte ; son contenu n’a pas pu être extrait automatiquement pendant l’audit. Le résultat public associé mentionne une visibilité temps réel sur les véhicules et chauffeurs ainsi que l’activité des trajets, avec une carte en direct pour suivre les positions et itinéraires. [3] Cette référence sert donc de direction UX, pas de spécification technique vérifiée pour Alliance Colis.

Pour Alliance Colis, le point important n’est pas de reproduire Uber, mais d’adopter la séparation entre disponibilité, carte live, activité de mission et supervision des exceptions.

### Stripe Dashboard

Stripe organise son dashboard par ressources opérationnelles : solde, transactions, clients, catalogue, analytics, paramètres et équipe. Il fournit recherche, filtres, export, widgets personnalisables, alertes et journaux d’intégration. [4] [5]

Pour Alliance Colis, cela justifie une console où une commande, un paiement, une livraison et les événements associés sont consultables dans une même fiche auditable.

## Architecture cible recommandée pour Alliance Colis V1

### Navigation admin

Un shell desktop et mobile avec :

- menu hamburger toujours accessible ;
- barre latérale repliable ;
- sections : Vue d’ensemble, Opérations, Commandes, Livraisons, Coursiers, Boutiques, Produits, Utilisateurs/KYC, Paiements, Finance, Analytics, Paramètres ;
- badge de compteur sur les files urgentes ;
- recherche globale par commande, téléphone, boutique, coursier ou identifiant ;
- profil admin et déconnexion dans la barre supérieure.

### Vue d’ensemble

Afficher en priorité :

- commandes payées à préparer ;
- livraisons en attente d’assignation ;
- missions en retard ;
- coursiers en ligne et disponibles ;
- taux de paiement réussi et échoué ;
- chiffre d’affaires et commissions ;
- délai moyen paiement → préparation → livraison ;
- commandes annulées et remboursements ;
- alertes système et webhooks en erreur.

Les graphiques doivent avoir une période sélectionnable : aujourd’hui, 7 jours, 30 jours, période personnalisée. La dernière actualisation doit être visible.

### Centre des livraisons

Deux vues complémentaires :

1. **Tableau de dispatch** : commandes prêtes, statut, distance, ancienneté, coursier assigné, délai SLA, actions.
2. **Carte opérationnelle** : points de collecte, destinations, coursiers en ligne, dernière position connue, mission active et état de fraîcheur GPS.

L’auto-dispatch doit rester explicable : l’admin doit pouvoir voir pourquoi un coursier a été choisi, par exemple distance estimée, disponibilité et heure de dernière position.

### Gestion d’une commande

Une fiche commande devrait regrouper :

- client et coordonnées nécessaires ;
- paiement et statut FeexPay ;
- boutiques et préparations ;
- colis et code de suivi ;
- livraison et coursier ;
- timeline des changements ;
- notifications envoyées ;
- actions autorisées selon le statut ;
- journal des erreurs et tentatives.

## Conception technique du dispatch automatique

### Données minimales

Créer une table dédiée, par exemple `courier_presence`, avec :

- `courier_id` unique ;
- `is_online` ;
- `is_available` ;
- `latitude`, `longitude` ;
- `accuracy_meters` ;
- `last_seen_at` ;
- `current_delivery_id` ;
- `updated_at`.

Ajouter des index adaptés, notamment sur disponibilité et dernière activité. Une extension géospatiale peut être envisagée, mais la première version peut utiliser une distance calculée côté SQL si le volume reste limité.

### Algorithme V1 sain

1. Une livraison passe à `waiting` uniquement lorsqu’elle est réellement créée.
2. Une fonction transactionnelle récupère les coursiers `online`, `available` et dont `last_seen_at` est inférieur à un seuil de fraîcheur.
3. Elle classe les candidats par distance au point de collecte, puis par ancienneté de disponibilité.
4. Elle verrouille la livraison et le candidat retenu pour éviter les doubles affectations.
5. Elle crée une offre d’affectation avec expiration.
6. Le coursier accepte ou refuse.
7. En cas d’expiration ou de refus, le système tente le suivant.
8. Après plusieurs échecs, la livraison reste dans une file d’exception visible par l’admin.

Il ne faut pas affecter silencieusement un coursier simplement parce qu’il a le rôle `courier` et `is_active = true`. Le rôle et l’activité du compte ne prouvent pas la disponibilité opérationnelle.

### Actualisation toutes les 30 secondes

Pour les analytics, un rafraîchissement toutes les 30 secondes est acceptable en V1 et doit être indiqué comme tel dans l’interface.

Pour le dispatch et la position des coursiers, un simple polling de 30 secondes est trop lent pour une supervision de type Yango. Il faut préférer :

- des événements temps réel pour les changements de livraison ;
- une mise à jour de présence GPS plus fréquente côté coursier ;
- un fallback de polling pour reconstruire l’état si une connexion temps réel est interrompue.

## Ordre de réalisation recommandé

### Priorité 0 — Rendre le parcours payé → livraison observable

Avant l’auto-dispatch, afficher et tracer clairement les étapes : paiement confirmé, préparation en attente, préparation prête, colis créé, livraison en attente d’assignation. Cela permettra de distinguer une commande bloquée chez le vendeur d’une livraison bloquée par le dispatch.

### Priorité 1 — Corriger et densifier le centre admin

Construire le shell avec menu hamburger, navigation latérale, responsive desktop/mobile, tableaux compacts, filtres, pagination, badges de statut, files urgentes et fiche commande détaillée. Réduire les boutons à une taille adaptée aux actions de tableau et conserver les grands boutons uniquement pour les actions principales.

### Priorité 2 — Présence et GPS coursier

Ajouter la présence, la disponibilité, la dernière position et les règles RLS/RPC correspondantes. Ne pas exposer la position d’un coursier à un client qui n’est pas concerné par sa commande.

### Priorité 3 — Auto-dispatch transactionnel

Implémenter le classement par distance, l’offre avec expiration, les refus, les reprises et la file d’exception. Tester les courses concurrentes et les coursiers indisponibles avant d’activer toute automatisation en production.

### Priorité 4 — Analytics et observabilité

Ajouter les indicateurs dynamiques, la période, les comparaisons, la date de dernière mise à jour, les erreurs de paiement, les webhooks, les remboursements, les SLA de préparation et de livraison. Commencer par des requêtes SQL agrégées limitées plutôt que de charger toutes les lignes dans le navigateur.

## Conclusion

Le problème actuel n’est pas seulement que « l’admin manque de boutons ». Le parcours logistique n’a pas encore le moteur de dispatch nécessaire : il manque la présence GPS, la disponibilité, le calcul de proximité, l’offre, l’expiration et les reprises.

La bonne stratégie est donc de traiter d’abord la visibilité du workflow, puis le shell UI admin, puis la présence GPS et enfin l’auto-dispatch. Une refonte visuelle seule ne rendrait pas les courses exécutables et pourrait masquer le vrai blocage.

Aucune modification de production n’a été appliquée pendant cet audit.

## Références

[1]: https://help.shopify.com/en/manual/shopify-admin/shopify-admin-overview "Shopify Admin navigation, alerts, search and permissions"
[2]: https://help.shopify.com/en/manual/reports-and-analytics/shopify-reports "Shopify Analytics dashboards and reports"
[3]: https://help.uber.com/en-GB/fleet/article/fleet-hub-portal-and-managing-your-fleet-faq "Uber Fleet Hub portal and fleet visibility"
[4]: https://docs.stripe.com/dashboard/basics "Stripe Dashboard navigation, transactions, teams and monitoring"
[5]: https://docs.stripe.com/payments/analytics "Stripe Payments analytics and filters"
