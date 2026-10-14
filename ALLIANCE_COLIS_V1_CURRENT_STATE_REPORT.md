# Alliance Colis V1 — Rapport complet de l’état actuel

**Date de l’audit :** 14 octobre 2026  
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Projet Supabase vérifié :** `cyhegnomrlzdbeepfnia` — statut `ACTIVE_HEALTHY`  
**Branche inspectée :** `feat/p0-p2-logistics-dispatch`  
**Référence production frontend :** `master` / `origin/master` au commit `4f6222f`  
**Branche de travail P0–P2 :** commit `76139e3`

---

## 1. Résumé exécutif

Alliance Colis V1 possède déjà un socle fonctionnel sérieux pour :

- l’authentification et les profils ;
- la séparation public/admin au niveau applicatif ;
- les rôles client, vendeur, coursier et administrateur ;
- la création de commande ;
- le paiement FeexPay côté serveur ;
- la réception et la validation des webhooks de paiement ;
- l’historisation des commandes côté client ;
- le panier et sa vidange après paiement confirmé ;
- les boutiques et produits ;
- les candidatures KYC vendeur/coursier ;
- la préparation des commandes par les boutiques ;
- la création automatique du colis et de la livraison lorsque les préparations sont prêtes ;
- l’assignation manuelle d’une livraison à un coursier ;
- les notifications applicatives et push ;
- l’édition contrôlée des produits vendeur ;
- le build frontend et le code-splitting.

Cependant, Alliance Colis V1 n’est pas encore un système logistique complet de type Yango. Le blocage principal restant est confirmé :

> **Une commande payée ne devient pas automatiquement une course immédiatement. Elle doit d’abord traverser la préparation boutique, la consolidation du colis et la création de la livraison. Ensuite, l’assignation reste manuelle en production.**

La branche P0–P2 prépare une première réponse GPS/dispatch, mais cette partie n’est pas encore appliquée en production Supabase.

### Verdict actuel

| Domaine | État réel | Niveau |
|---|---|---:|
| Création de compte / profils | En place | Vert |
| Rôles client + vendeur ou client + coursier | En place côté SQL | Vert |
| Paiement FeexPay | En place côté serveur et Edge Functions | Vert avec validation opérationnelle à poursuivre |
| Commandes / suivi historique | En place | Vert |
| Panier après paiement confirmé | En place côté frontend | Vert |
| Notifications vendeur | Migration enregistrée en production | À tester avec un vrai scénario |
| Édition produit vendeur | Migration enregistrée en production | À tester avec un vrai scénario |
| Préparation boutique | En place | Orange |
| Fulfillment colis/livraison | En place sous conditions | Orange |
| Assignation manuelle | En place | Orange |
| GPS coursier en production | Non présent | Rouge |
| Auto-dispatch proche type Yango | Non présent en production | Rouge |
| Dashboard admin complet | Fonctionnel mais limité | Orange/Rouge |
| Analytics dynamiques 30 secondes | Pas encore un vrai module analytics | Rouge |
| Tests automatisés métier | Absents du dépôt inspecté | Rouge |

---

## 2. Preuves vérifiées

### 2.1 Dépôt Git

Branches importantes :

- `master` et `origin/master` : `4f6222f` — correctif paiement/workflow vendeur ;
- `feat/p0-p2-logistics-dispatch` : `76139e3` — préparation traçabilité, présence et dispatch ;
- plusieurs branches historiques de sécurisation admin et cache Cloudflare.

La branche actuelle est propre après les modifications du code P0–P2, à l’exception du rapport généré pendant cet audit.

### 2.2 Supabase production

Le projet Supabase est actif et sain selon l’API de gestion Supabase.

La table des migrations contient notamment les migrations récentes suivantes :

- `20261013001608` — accès service du workflow paiement/fulfillment ;
- `20261013031530` — optimisation de recherche FeexPay ;
- `20261013085350` — revenus admin uniquement sur paiements validés ;
- `20261013085805` — synchronisation financière ;
- `20261013161241` — annulation des commandes non payées ;
- `20261013161416` — protection contre les tentatives FeexPay concurrentes ;
- `20261013161514` — restauration du panier à l’annulation ;
- `20261013212403` — authentification renforcée du trigger fulfillment ;
- `20261013214738` — transitions de rôles livraison sécurisées ;
- `20261014002152` — accès `service_role` à `products` ;
- `20261014013902` — historique commande et rôles client ;
- `20261014121716` — notifications vendeur et édition produit ;
- `20261014121841` — seconde entrée enregistrée du correctif notifications/produit.

La migration demandée pour les tables GPS/dispatch :

```text
20261014140000_logistics_traceability_presence_dispatch.sql
```

**n’apparaît pas dans les migrations Supabase production vérifiées.**

### 2.3 Edge Functions actives

Les fonctions suivantes sont déployées et actives :

- `automatic-order-fulfillment` ;
- `send-web-push` ;
- `reject-kyc-and-notify` ;
- `reject-product-and-notify` ;
- `resend-receiving-forward` ;
- `feexpay-create-payment` ;
- `feexpay-webhook` ;
- `send-kyc-status-email`.

Les fonctions paiement et fulfillment sont donc bien présentes côté backend déployé.

### 2.4 Tables logistiques production

Les tables suivantes sont présentes :

- `orders` ;
- `payments` ;
- `payment_webhooks` ;
- `deliveries` ;
- `packages` ;
- `shop_preparations` ;
- `shops` ;
- `profiles` ;
- `notifications`.

Les tables suivantes n’ont pas été trouvées dans la production vérifiée :

- `courier_presence` ;
- `delivery_dispatch_offers`.

Conclusion vérifiable : **le GPS/dispatch préparé sur la branche n’est pas actif dans la base production actuelle.**

### 2.5 Fonctions SQL logistiques production

Les fonctions actuellement détectées incluent :

- `admin_assign_delivery_courier` ;
- `courier_update_delivery_status` ;
- `create_delivery_for_package` ;
- `trigger_automatic_order_fulfillment` ;
- `notify_delivery_completed` ;
- `create_notification`.

Les fonctions P0–P2 suivantes ne sont pas présentes dans la production vérifiée :

- `courier_update_presence` ;
- `courier_list_dispatch_offers` ;
- `courier_respond_dispatch_offer` ;
- `admin_auto_dispatch_delivery` ;
- `admin_logistics_queue`.

---

## 3. Ce qui est en place durablement

## 3.1 Architecture frontend

L’application React/Vite est organisée autour de deux environnements applicatifs :

- `PublicApp` pour le parcours client, vendeur et coursier ;
- `AdminApp` pour le chemin `/admin`.

Le routage principal utilise :

```ts
const isAdminRoute = window.location.pathname.startsWith("/admin");
```

Le chemin administratif historique `/admin` a été restauré conformément à la décision récente de conserver ce fonctionnement pour la V1.

Le contrôle d’accès admin ne repose pas seulement sur l’URL :

- un visiteur non connecté reçoit l’écran de connexion admin ;
- un compte connecté sans rôle `admin` reçoit une page 404 neutre ;
- le profil admin est contrôlé avant l’affichage du dashboard.

### Limite à traiter plus tard

Le chemin est protégé côté interface, mais il faut continuer à vérifier les réécritures Cloudflare et les statuts HTTP réels lors des tests de déploiement. Une page 404 React n’est pas toujours un véritable statut HTTP 404 si l’hébergement renvoie `index.html` pour toutes les URL.

---

## 3.2 Comptes et rôles

Le modèle métier retenu est cohérent avec la demande :

- tout nouveau compte commence comme `customer` ;
- un client peut demander à devenir vendeur ;
- un client peut demander à devenir coursier ;
- un compte ne peut pas cumuler vendeur et coursier ;
- le rôle `customer` est conservé avec vendeur ou coursier ;
- un compte vendeur devient donc `customer + seller` ;
- un compte coursier devient donc `customer + courier` ;
- l’administration est traitée comme un environnement distinct.

Les migrations de validation KYC et de transition des rôles imposent les contrôles serveur correspondants.

La migration `20261009231317_lock_kyc_to_single_requested_role` confirme l’exclusivité de la candidature vendeur/coursier.

### Point à surveiller

Les écrans admin permettent de modifier des rôles. Cette action doit rester exclusivement contrôlée par le RPC admin et les politiques RLS. Il ne faut jamais transformer le sélecteur frontend en autorité métier.

---

## 3.3 Paiements FeexPay

Le paiement est traité côté serveur par les Edge Functions :

- `feexpay-create-payment` ;
- `feexpay-webhook`.

Le frontend ne porte pas de clé secrète FeexPay.

Le serveur :

- vérifie que la commande appartient à l’utilisateur ;
- vérifie que la commande est payable ;
- évite les tentatives concurrentes ;
- conserve la tentative dans `payments` ;
- journalise les webhooks dans `payment_webhooks` ;
- vérifie le montant ;
- vérifie la correspondance avec la commande ;
- traite les paiements déjà confirmés de manière idempotente ;
- différencie les états payés, échoués, annulés et en attente.

Le frontend :

- empêche la relance pendant la confirmation ;
- affiche un message professionnel ;
- vide le panier uniquement après confirmation `paid` ;
- masque l’annulation lorsque le paiement est engagé ;
- affiche une confirmation animée ;
- redirige vers le suivi/historique via le callback prévu.

### Environnement FeexPay

Le dépôt prévoit une sélection Sandbox/Live par variables d’environnement et par la clé utilisée. Le code ne permet pas à lui seul de prouver la valeur secrète actuellement configurée dans Supabase. L’état hérité du projet indique que les tests actuels sont réalisés en Sandbox.

Il faut donc valider avant le Live :

- URL API Live ;
- clé Live ;
- identifiant boutique FeexPay du même environnement ;
- URL webhook Live ;
- statuts réellement envoyés par FeexPay Live ;
- montants, numéros et réseaux autorisés ;
- idempotence après plusieurs notifications identiques.

---

## 3.4 Commandes et panier

Le parcours est séparé en deux étapes saines :

1. création sécurisée de la commande ;
2. lancement séparé du paiement.

Le checkout récupère le montant autoritaire côté serveur. Le frontend ne décide pas seul du total final.

Après confirmation réelle du paiement :

- la commande est marquée localement comme payée ;
- le panier est vidé ;
- le bouton de relance est verrouillé ;
- l’utilisateur peut consulter le suivi.

L’historique client est alimenté par `listCustomerOrders()` et permet de retrouver une commande par identifiant court ou UUID complet.

---

## 3.5 Vendeurs, produits et notifications

Le dashboard vendeur permet maintenant :

- de voir ses produits ;
- d’ajouter un produit ;
- de modifier un produit ;
- de soumettre un produit ;
- de masquer ou resoumettre selon son état ;
- de voir ses commandes ;
- de faire progresser les préparations ;
- de consulter son portefeuille.

La règle attendue après modification est :

```text
approved → pending
```

La migration de production `fix_seller_notifications_and_product_edit` est enregistrée sous deux versions voisines dans `schema_migrations`. Il reste à vérifier en conditions réelles :

1. paiement client réussi ;
2. création d’une notification vendeur ;
3. apparition dans la cloche vendeur ;
4. éventuel push ;
5. visibilité de la commande dans la boutique concernée ;
6. modification d’un produit approuvé ;
7. retour automatique en `pending` ;
8. impossibilité de publication avant nouvelle validation admin.

---

## 3.6 Fulfillment logistique existant

Le workflow backend existant est conditionnel et cohérent :

```text
paiement validé
→ préparations boutique créées
→ vendeurs préparent
→ toutes les préparations passent à ready
→ colis consolidé
→ livraison créée en waiting
→ coursier assigné
→ mission acceptée
→ colis récupéré
→ livraison en cours
→ livré
```

La fonction `automatic-order-fulfillment` est active et protégée par un secret de trigger.

Elle :

- vérifie la transition vers `ready` ;
- vérifie les boutiques nécessaires ;
- vérifie que toutes les préparations sont prêtes ;
- consolide le colis ;
- crée la livraison ;
- notifie les administrateurs.

### Conséquence importante

Un paiement confirmé ne crée pas instantanément une course si les vendeurs n’ont pas encore terminé la préparation. Ce comportement est une règle métier, pas un bug d’interface.

Le vrai besoin V1 est donc d’afficher clairement à l’admin et au client :

- paiement confirmé ;
- préparation en attente ;
- préparation partielle ;
- toutes préparations prêtes ;
- colis créé ;
- livraison en attente de coursier.

---

## 3.7 Livraison et coursier

En production actuelle :

- la livraison peut être créée ;
- l’admin peut voir les livraisons actives ;
- l’admin peut choisir manuellement un coursier ;
- le RPC vérifie le rôle, l’activité du profil et l’état `waiting` ;
- le coursier peut accepter/progresser une mission qui lui est affectée ;
- le client peut écouter les changements de sa livraison.

En revanche, production ne possède pas encore :

- la présence en ligne ;
- la disponibilité temps réel ;
- la dernière position ;
- la précision GPS ;
- le classement des coursiers ;
- les offres avec expiration ;
- les reprises après refus ;
- l’auto-dispatch.

---

## 3.8 GPS et cartographie

Le système actuel utilise :

- `navigator.geolocation` pour la localisation ponctuelle de la boutique ;
- Leaflet ;
- OpenStreetMap ;
- Supabase Realtime pour recevoir les mises à jour de `deliveries`.

Le composant `LiveTracking` affiche une carte si :

```text
deliveries.courier_lat
 deliveries.courier_lng
```

contiennent une position.

Mais la production actuelle n’a pas le producteur GPS complet côté coursier. La carte est donc prête à afficher une position, mais elle peut rester vide si aucune mise à jour n’est écrite.

La branche P0–P2 ajoute une première table `courier_presence` et des offres de dispatch, mais ces objets ne sont pas encore en production.

---

## 3.9 Dashboard admin

Le dashboard actuel contient :

- Vue d’ensemble ;
- KYC ;
- Boutiques ;
- Produits ;
- Utilisateurs ;
- Livraisons ;
- Commandes.

La vue d’ensemble actuelle affiche principalement quatre valeurs :

- utilisateurs ;
- boutiques approuvées ;
- commandes ;
- volume affiché.

L’assignation manuelle existe dans l’onglet Livraisons.

### Ce qui manque pour une administration professionnelle

- menu latéral hamburger ;
- navigation par domaine métier ;
- recherche globale ;
- files urgentes ;
- filtres et pagination ;
- fiche commande complète ;
- timeline de commande ;
- carte opérationnelle ;
- centre de dispatch ;
- monitoring paiements et webhooks ;
- remboursement et anomalies ;
- journal d’actions admin ;
- permissions administratives fines ;
- indicateurs avec période ;
- analytics agrégées ;
- indicateur de fraîcheur des données ;
- supervision de capacité coursiers.

La branche P0–P2 ajoute déjà une première file opérationnelle et un bouton de proposition au plus proche, mais ce n’est pas encore un dashboard complet ni un auto-dispatch entièrement automatisé.

---

## 4. Ce qui reste à faire pour rendre V1 fonctionnelle

## P0 — Bloquer les régressions et rendre le workflow observable

Objectif : savoir exactement où se trouve une commande payée.

À finaliser :

- une file opérationnelle admin alimentée par des données serveur ;
- une timeline commande ;
- les blocages explicites ;
- les dates de dernière mise à jour ;
- les erreurs de fulfillment visibles ;
- un état client cohérent après paiement.

Critère de réussite : une commande payée ne peut plus disparaître entre paiement, préparation, colis et livraison.

## P1 — Valider les notifications et produits

À faire immédiatement :

- test réel d’un paiement réussi en Sandbox ;
- vérifier la notification vendeur ;
- vérifier la réception push si activée ;
- vérifier la commande côté boutique ;
- modifier un produit approuvé ;
- constater `approved → pending` ;
- vérifier que la modification ne rend pas directement le produit public.

Critère de réussite : le vendeur reçoit une information fiable et ne peut jamais contourner la validation admin.

## P2 — Déployer et sécuriser la présence GPS

Avant activation :

- appliquer la migration GPS sur un environnement contrôlé ;
- vérifier les grants ;
- vérifier les policies RLS ;
- ajouter la surveillance continue `watchPosition()` pour une mission active ;
- limiter la fréquence des écritures ;
- vérifier la précision ;
- arrêter le suivi hors ligne et en fin de mission ;
- n’exposer au client que la position de son coursier.

Critère de réussite : un coursier autorisé peut être vu comme disponible avec une position fraîche, sans fuite des positions d’autres coursiers.

## P3 — Auto-dispatch transactionnel

À finaliser :

- distance au point de collecte ;
- exclusion des positions anciennes ;
- exclusion des coursiers en mission ;
- verrouillage contre les doubles affectations ;
- offre avec expiration ;
- refus ;
- nouvelle tentative ;
- file d’exception ;
- notification admin.

Critère de réussite : une livraison `waiting` peut être proposée au meilleur candidat vérifiable, et rester visible dans une exception si aucun candidat n’est éligible.

## P4 — Refonte progressive de l’admin

Ne pas réécrire tout le dashboard en une seule fois. Procéder par shell :

1. header et menu hamburger ;
2. navigation latérale ;
3. layout responsive ;
4. cartes KPI compactes ;
5. tables denses ;
6. files urgentes ;
7. fiche commande ;
8. centre dispatch ;
9. carte ;
10. analytics.

Les boutons d’action de tableau doivent devenir compacts. Les grands boutons doivent rester réservés aux actions principales.

## P5 — Analytics professionnelles

Prévoir des RPC agrégées, plutôt que charger toutes les lignes dans le navigateur :

- paiements réussis et échoués ;
- chiffre d’affaires réellement payé ;
- commandes par statut ;
- délai paiement → préparation ;
- délai préparation → livraison ;
- délai livraison → remise ;
- coursiers actifs ;
- taux d’acceptation des offres ;
- livraisons en retard ;
- annulations ;
- remboursements ;
- erreurs webhook.

Le rafraîchissement toutes les 30 secondes est adapté aux analytics admin, mais il ne doit pas remplacer le temps réel pour les statuts critiques de livraison.

---

## 5. Plan professionnel sans casser l’existant

### Règle 1 — Ne pas modifier le paiement pour construire le dispatch

Le paiement est déjà sensible et fonctionnel. Le GPS/dispatch doit être ajouté après le paiement, au niveau de la livraison `waiting`, sans réécrire FeexPay.

### Règle 2 — Migration additive

Ajouter :

- nouvelles tables ;
- nouvelles RPC ;
- nouvelles policies ;
- nouveaux index.

Ne pas supprimer les colonnes ou fonctions existantes pendant la V1.

### Règle 3 — Feature flag pour l’auto-dispatch

Prévoir trois modes :

- manuel ;
- suggestion au plus proche ;
- automatique.

Commencer en mode suggestion, comparer les résultats, puis activer l’automatique après tests.

### Règle 4 — Fallback manuel permanent

Même lorsque l’auto-dispatch est actif, l’admin doit pouvoir :

- reprendre une livraison ;
- annuler une offre ;
- assigner manuellement ;
- voir pourquoi aucun coursier n’a été retenu.

### Règle 5 — RPC comme autorité métier

Le frontend ne doit pas décider seul :

- du statut de paiement ;
- du total ;
- de l’assignation ;
- de la disponibilité réelle ;
- de la transition de livraison.

### Règle 6 — Pas de migration production sans preuve

Chaque migration doit être :

1. versionnée ;
2. testée sur un schéma contrôlé ;
3. appliquée ;
4. vérifiée dans `schema_migrations` ;
5. accompagnée d’un test de non-régression.

---

## 6. Tests indispensables avant déclaration « V1 fonctionnelle »

### Paiement

- commande créée ;
- paiement accepté ;
- paiement refusé ;
- webhook dupliqué ;
- relance bloquée ;
- montant incohérent refusé ;
- panier vidé uniquement après `paid` ;
- retour à l’historique ;
- commande visible dans le suivi.

### Rôles

- compte client simple ;
- client + vendeur ;
- client + coursier ;
- tentative de candidature vendeur puis coursier ;
- impossibilité de cumuler vendeur et coursier ;
- admin séparé du public ;
- non-admin refusé sur `/admin`.

### Vendeur

- commande visible dans la boutique ;
- notification créée ;
- push éventuel ;
- produit brouillon visible par son propriétaire ;
- produit approuvé modifié ;
- retour en `pending` ;
- produit non republié sans validation.

### Fulfillment

- préparation créée ;
- préparation en cours ;
- préparation prête ;
- plusieurs boutiques ;
- colis consolidé une seule fois ;
- livraison créée une seule fois ;
- commande bloquée si une préparation manque ;
- livraison visible en `waiting`.

### GPS/dispatch

- permission GPS acceptée ;
- permission GPS refusée ;
- précision faible ;
- position ancienne ;
- coursier disponible ;
- coursier occupé ;
- deux commandes concurrentes ;
- refus de l’offre ;
- expiration ;
- reprise par le candidat suivant ;
- fallback admin manuel.

### Build et code

Le build frontend exécuté précédemment sur la branche P0–P2 a réussi :

```text
tsc -b
vite build
```

Le lint des fichiers modifiés a également réussi.

Le dépôt ne contient toutefois pas encore de suite automatisée de tests métier identifiable. C’est un risque V1 à traiter.

---

## 7. Décision recommandée

Alliance Colis V1 doit être déclarée :

> **fonctionnelle pour le parcours client–paiement–commande–préparation–assignation manuelle, mais pas encore complète pour le dispatch GPS automatique et l’administration opérationnelle avancée.**

La prochaine séquence saine est :

1. tester en réel la notification vendeur et l’édition produit ;
2. rendre la file logistique observable ;
3. appliquer et tester la présence GPS ;
4. activer le dispatch en mode suggestion ;
5. tester les offres et reprises ;
6. activer l’automatique sous feature flag ;
7. densifier progressivement le dashboard admin ;
8. ajouter les analytics et les tests automatisés.

Il ne faut pas commencer par une grande refonte visuelle ou par une réécriture du paiement. Le risque principal actuel est le passage incomplet entre **commande payée**, **préparation prête**, **livraison créée** et **coursier assigné**.

---

## Conclusion finale

Le projet possède déjà une base V1 exploitable et plusieurs corrections critiques ont été durablement intégrées en production. Les paiements, les rôles, les commandes, les notifications, le fulfillment conditionnel et l’assignation manuelle sont structurés.

Le point qui empêche encore de parler d’une V1 logistique pleinement fonctionnelle est précis :

> **la production ne possède pas encore le système GPS de présence ni le moteur d’auto-dispatch.**

La branche P0–P2 prépare cette évolution sans modifier le chemin de paiement. Elle doit maintenant être validée et déployée progressivement, avec un mode manuel de secours conservé en permanence.
