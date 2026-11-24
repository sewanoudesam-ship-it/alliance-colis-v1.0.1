# Alliance Colis Admin V2 — Rapport d’audit phase 1

**Auteur : Samson HOUNDE**  
**Branche auditée : `alliancecolisdigital`**  
**Projet Supabase : `cyhegnomrlzdbeepfnia`**  
**Périmètre : frontend React/TypeScript/Vite, migrations Supabase, RPC, RLS et fonctions Edge**  
**Référence visuelle : proposition fournie par le demandeur (sidebar bleu nuit, en-tête de recherche, KPI, activité, opérations et suivi logistique).**

## 1. Conclusion exécutive

L’application possède déjà un véritable chemin administratif : `/admin`. Ce chemin n’est pas une simple page décorative. `main.tsx` le sélectionne explicitement, `AdminApp.tsx` exige une session authentifiée, charge le profil, puis refuse l’accès lorsque le profil n’est pas actif ou ne possède pas le rôle `admin`. Le site public renvoie en outre une réponse neutre pour éviter d’exposer l’espace administratif aux utilisateurs non autorisés.

La base Supabase de production contient les objets nécessaires à une grande partie du fonctionnement métier : profils, KYC, boutiques, produits physiques et digitaux, commandes, livraisons, présence coursiers, paiements, portefeuilles, retraits, incidents, support, notifications, audit et paramètres système. Plusieurs RPC administratives sont `SECURITY DEFINER` et le code existant les utilise pour les opérations sensibles.

En revanche, l’interface actuelle est un **centre opérationnel V1 partiel**, pas encore le centre de contrôle Admin V2 décrit dans le cahier des charges et la référence visuelle. Les lacunes principales sont :

- absence de recherche universelle réelle et sécurisée ;
- chargements de listes souvent non paginés et parfois limités implicitement côté service ;
- absence de navigation dédiée pour notifications, rapports, sécurité/journaux et paramètres ;
- absence de tableau de bord global couvrant tous les indicateurs demandés ;
- graphiques réels mais limités aux commandes chargées côté frontend ;
- carte opérationnelle dépendante du composant de suivi existant, sans vue admin dédiée des coursiers disponibles/hors ligne ;
- audit administratif présent en base mais non exposé dans une console de consultation complète ;
- pas de RPC de recherche globale repérée dans la production ;
- pas de migration justifiée à appliquer pendant cette phase d’audit.

Aucune donnée fictive n’a été introduite. Aucun changement de production n’a été effectué pendant l’audit.

## 2. État Git et règle de livraison

- `master` était synchronisé avec la livraison mobile précédente au moment de la reprise.
- La branche distante `origin/alliancecolisdigital` existe.
- La branche locale `alliancecolisdigital` a été créée/synchronisée à partir de cette branche distante.
- Le fichier non suivi préexistant `FEUILLE_DE_ROUTE_AUDIT_ANDROID_PWA_2026-11-21.md` a été conservé.
- Aucune fusion vers `master` ne doit être faite pour cette mission.
- Les futures modifications frontend et les éventuelles migrations documentées doivent être commitées uniquement sur `alliancecolisdigital`.

## 3. Architecture d’accès administrative

### 3.1 Entrée de route

`frontend/src/main.tsx` détecte `window.location.pathname.startsWith("/admin")` et charge `AdminApp` en lazy loading. Les autres chemins chargent `PublicApp`.

### 3.2 Protection frontend

`frontend/src/AdminApp.tsx` :

1. attend l’initialisation de l’authentification ;
2. charge le profil via `useProfile` ;
3. affiche `AdminAuthGate` sans session ;
4. affiche un écran d’erreur neutre si le profil est inaccessible ;
5. affiche `NotFoundScreen` si le profil est absent, inactif ou dépourvu du rôle `admin` ;
6. n’affiche le tableau administratif qu’après ces contrôles.

`PublicApp.tsx` traite également le profil admin de façon neutre dans l’espace public. Le lien administratif n’est pas exposé dans la navigation publique inspectée.

### 3.3 Limite importante

La protection frontend n’est pas suffisante seule. La sécurité effective repose sur RLS et RPC côté Supabase. Cette séparation est correcte dans l’architecture existante et doit être conservée. Les nouvelles lectures et écritures ne doivent donc pas contourner les RPC ou exposer une clé `service_role`.

## 4. Navigation actuelle comparée à la cible

### Présent

- Vue d’ensemble
- Finance & Wallets
- Rapprochement
- Coursiers & présence
- Commandes
- Livraisons
- Courses externes L2/L3
- Incidents
- Retraits
- Entrepôts
- Support et réclamations
- Parrainage
- KYC à traiter
- Boutiques
- Produits physiques
- Produits digitaux
- Utilisateurs

### Manquant ou non exposé comme module dédié

- Recherche globale et recherche avancée
- Centre de notifications administratives
- Rapports et exports centralisés
- Sécurité et journaux administratifs
- Paramètres généraux organisés
- Gestion opérationnelle complète des coursiers en direct
- Centre de supervision paiements indépendant
- Centre de supervision portefeuilles indépendant
- Centre de gestion utilisateurs avec historique complet et actions autorisées
- Centre digital complet avec ventes, téléchargements et paiements

Certains domaines sont partiellement couverts par `AdminControlCenter`, `AdminWithdrawals`, `AdminSupport`, `AdminDigitalProducts` ou des services existants, mais ils ne correspondent pas encore à des espaces Admin V2 complets.

## 5. Fonctionnalités existantes vérifiées

### Vue d’ensemble et analytics

`AdminDashboard.tsx` charge réellement les commandes, boutiques, produits en attente, profils et file logistique. `AdminAnalytics.tsx` calcule des KPI à partir de ces données réelles : volume encaissé confirmé, conversion, taux livré, blocages, activité chronologique et répartition des statuts.

Limites :

- la période est limitée à aujourd’hui, semaine et mois ;
- la liste de commandes n’est pas une source paginée dédiée aux analytics ;
- les KPI demandés pour clients, vendeurs, coursiers, boutiques, produits, transactions échouées, commissions et retraits ne sont pas tous présents dans la vue ;
- les données servent aussi de base aux graphiques, ce qui peut devenir incomplet lorsque le volume dépasse le chargement frontend.

### KYC

Le centre KYC est avancé et réel : séparation vendeur/coursier, affichage du téléphone d’inscription, informations boutique, contact d’urgence, statut du contact, ouverture d’URL signée temporaire, revue pièce par pièce, motif obligatoire pour correction/refus et décision globale via RPC.

Le frontend utilise notamment :

- `listKycCases` ;
- `reviewAdminKyc` ;
- `reviewKycDocument` ;
- `reviewKycEmergencyContact` ;
- `getKycSignedUrl`.

La base contient les champs de snapshot et de revue du contact d’urgence. Ce module doit être conservé et étendu uniquement par pagination, filtres et historique, sans changer les règles de décision.

### Boutiques et produits physiques

Les boutiques sont listées depuis Supabase et les transitions de statut passent par `admin_transition_shop_status`. Les produits en attente sont lus depuis `products` et les transitions passent par `admin_transition_product_status`. Les motifs de rejet sont demandés côté interface.

Limites : listes non paginées dans l’interface actuelle, historique non présenté comme une fiche complète et peu de filtres.

### Produits digitaux

`AdminDigitalProducts` existe et s’appuie sur le service digital existant. Le module expose les produits, fichiers, empreintes, aperçu et historique de statut.

Limite : il ne constitue pas encore le centre demandé pour ventes, acheteurs, paiements, téléchargements, liens personnalisés et supervision financière complète.

### Utilisateurs

`listAdminUsers` appelle `list_admin_user_directory`. Les rôles ne sont pas modifiés depuis cette vue, ce qui respecte la contrainte de ne pas contourner les workflows KYC. La fiche affiche nom, téléphone, email, rôles, adresse et date de création.

Limites : pas de recherche/pagination globale, pas d’historique commandes/paiements/incidents/activité, pas d’actions suspendre/réactiver avec confirmation et audit visibles dans le frontend.

### Commandes

Les commandes sont listées depuis `orders`, avec les articles et les états de préparation. La validation du regroupement et le lancement de livraison passent par `admin_validate_order_for_delivery`.

Limites : chargement non paginé, filtres insuffisants, recherche par référence/téléphone/coursier non centralisée, historique chronologique et paiement/livraison/incidents non regroupés dans une fiche complète.

### Livraisons et dispatch

Le module charge les livraisons actives, les options de coursiers, la file logistique et les événements Realtime sur `deliveries` et `courier_presence`. Les assignations passent par des RPC administratives existantes.

La carte/suivi utilisé est `LiveTracking`, mais il ne correspond pas encore à une carte admin autonome avec filtres disponibilité, dernière position connue et date de fraîcheur clairement regroupés.

### Courses externes L2/L3

`listAdminDeliveryRequests` appelle `admin_delivery_request_queue`. Le frontend distingue correctement les courses externes des commandes marketplace et affiche mode, départ, destination, tarif, paiement, téléphone destinataire, payeur, livraison et coursier.

### Incidents

`delivery_incidents` est réellement utilisé. La résolution et l’ignorance avec justification passent par `admin_update_delivery_incident`. Ce module couvre les incidents logistiques ouverts mais pas encore un centre transversal de réclamations, sécurité, paiement, commande, utilisateur, boutique et produit.

### Finance, rapprochement et présence

`AdminControlCenter` appelle les RPC d’overview financier, événements financiers, rapprochement, comptabilité boutique et présence coursiers. Le code précise que les événements sont en lecture serveur et qu’aucun solde n’est modifiable ici. Cette précaution est conforme au cahier des charges.

### Retraits, support, parrainage et entrepôts

Ces modules disposent de services et composants actifs :

- retraits et tentatives de paiement ;
- réclamations financières et tickets support ;
- campagnes de parrainage ;
- gestion des entrepôts.

Ils doivent être intégrés dans une navigation cohérente Admin V2 sans recréer d’engines métier.

## 6. Inventaire Supabase de production

La base contient notamment les tables suivantes, vérifiées via `information_schema` :

- identité et sécurité : `profiles`, `audit_logs`, `security_audit_logs`, `security_attempts`, `production_audits` ;
- KYC : `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews`, `kyc_documents`, `kyc_reviews` ;
- commerce : `shops`, `shop_status_audit`, `products`, `product_status_audit`, `categories`, `orders`, `order_items`, `order_item_fulfillment` ;
- logistique : `deliveries`, `delivery_requests`, `delivery_incidents`, `courier_presence`, `delivery_dispatch_offers`, `packages`, `warehouses` ;
- finance : `payments`, `payment_transactions`, `payment_event_history`, `payment_status_history`, `financial_transactions`, `commissions`, `wallets`, `wallet_transactions`, `wallet_withdrawal_requests`, `wallet_withdrawal_audit`, `scheduled_wallet_payouts` ;
- digital : `digital_products`, `digital_product_files`, `digital_product_slugs`, `digital_orders`, `digital_order_items`, `digital_purchases`, `digital_purchase_files`, `digital_download_logs`, `digital_financial_entries`, `digital_payout_schedule`, `digital_product_status_audit` ;
- support et communication : `support_tickets`, `support_messages`, `support_history`, `notifications`, `notification_logs`, `conversations`, `messages` ;
- configuration : `system_settings`, `delivery_rates`, `delivery_zones`, `platform_statistics`, `search_history`.

Aucune table `admin_global_search` ou RPC de recherche globale n’a été identifiée pendant l’inventaire. Il faut donc d’abord concevoir la recherche à partir des tables existantes, probablement via une RPC sécurisée et paginée, seulement après audit détaillé des colonnes et des droits.

## 7. RPC et sécurité constatées

Les RPC administratives de production incluent notamment :

- `admin_financial_overview` ;
- `admin_financial_events` ;
- `admin_payment_reconciliation` ;
- `admin_shop_accounting_analytics` ;
- `admin_courier_presence_overview` ;
- `admin_logistics_queue` ;
- `admin_list_courier_assignment_options` ;
- `admin_assign_delivery_courier` ;
- `admin_dispatch_next_courier` ;
- `admin_assign_nearest_courier` ;
- `admin_validate_order_for_delivery` ;
- `admin_transition_shop_status` ;
- `admin_transition_product_status` ;
- `admin_update_delivery_incident` ;
- `admin_update_support_ticket` ;
- `admin_list_claim_financial_cases` ;
- `admin_decide_claim` ;
- `admin_referral_overview` ;
- `admin_upsert_referral_campaign` ;
- `admin_activate_referral_campaign` ;
- `admin_set_profile_role`.

Les fonctions listées sont majoritairement `SECURITY DEFINER`. Les policies RLS vérifiées couvrent notamment profils, KYC, commandes, livraisons, incidents, présence coursiers, produits, boutiques, support, digital et audit. Les contrôles côté serveur doivent être vérifiés fonction par fonction avant de réutiliser une RPC dans une nouvelle vue.

Point de vigilance : certaines policies sont accordées au rôle `authenticated` et délèguent l’autorisation à une expression comme `is_admin_user()`. Toute nouvelle lecture directe doit être testée avec un utilisateur non admin et un administrateur afin de confirmer l’absence de fuite de données.

## 8. Écarts par rapport aux critères de validation

| Critère | État | Justification |
|---|---|---|
| Chemin admin réel | Conforme | `/admin`, auth + profil + rôle + activité |
| Données Supabase réelles | Partiellement conforme | Modules existants réels ; couverture globale incomplète |
| Recherche universelle | Non conforme | Aucun composant/RPC global identifié |
| Pagination serveur | Partiellement conforme | Quelques services limitent ; plusieurs listes admin chargent sans pagination explicite |
| KPI globaux | Partiellement conforme | Analytics commandes/logistique ; couverture financière et opérationnelle incomplète |
| Graphiques | Partiellement conforme | Graphiques SVG calculés depuis commandes réelles, peu de séries |
| Carte opérationnelle | Partiellement conforme | Suivi existant, pas de centre admin complet et filtrable |
| KYC sécurisé | Conforme pour le parcours existant | URL signées, RPC de revue, contact d’urgence |
| Actions sensibles journalisées | Présumé côté RPC/audit, console incomplète | À vérifier dans chaque RPC et à exposer en lecture |
| Notifications admin | Non conforme comme module | Tables présentes, centre non exposé |
| Rapports/exports | Non conforme comme centre | Pas de module central identifié |
| Sécurité/journaux | Non conforme comme centre | Tables présentes, navigation et filtres absents |
| Paramètres généraux | Partiellement conforme | Entrepôts existants, paramètres globaux non regroupés |
| Responsive | À améliorer | Shell existant responsive, densité Admin V2 non encore alignée à la référence |
| Non-régression client/Partners | À préserver | Aucun fichier public/mobile ne doit être modifié par défaut |

## 9. Plan de conception proposé après l’audit

### Étape A — Shell visuel non destructif

Modifier uniquement le shell Admin : sidebar bleu nuit, logo officiel, en-tête, profil et niveau d’autorisation, notifications, recherche permanente, zone centrale, responsive. Réutiliser le logo et les classes existantes. Ne pas toucher à `PublicApp`, aux surfaces Client/Partners ni aux règles métier.

### Étape B — Recherche universelle

Créer un service de recherche avec :

- debounce côté frontend ;
- limite stricte de résultats ;
- pagination par curseur ou offset selon le schéma choisi ;
- catégories explicites ;
- gestion d’erreur et état vide ;
- navigation vers une fiche sans perdre le contexte ;
- contrôle serveur par catégorie ;
- journalisation des recherches sensibles si le mécanisme existant le permet.

Avant d’ajouter une migration, auditer les colonnes et index existants. Une RPC dédiée est probablement nécessaire, mais elle ne doit être créée qu’avec une proposition SQL idempotente, une vérification des droits, un plan de rollback et une validation séparée.

### Étape C — Modules manquants

Priorité 1 : recherche globale, utilisateurs, notifications, journaux sécurité/audit, rapports et paramètres.  
Priorité 2 : vue globale paiements/portefeuilles, centre coursiers en direct, incidents transversal.  
Priorité 3 : enrichissement digital, exports et historiques détaillés.

### Étape D — Tests

- `npm run build` et vérification TypeScript ;
- test route `/admin` sans session ;
- test route `/admin` avec profil non admin ;
- test recherche UUID, téléphone, commande, paiement, incident ;
- test pagination et limites ;
- test accès admin/non-admin avec RLS ;
- test actions sensibles et erreurs serveur ;
- test responsive mobile/tablette/desktop ;
- non-régression public, Client et Partners.

## 10. Migration et rollback

**Migration appliquée pendant cette phase : aucune.**

Aucune modification du schéma de production n’est justifiée uniquement pour produire la maquette. Le premier lot peut être réalisé avec les services et tables existants, à l’exception possible de la recherche globale. Si une RPC ou un index devient nécessaire, la migration devra :

1. être séparée du frontend ;
2. être idempotente ;
3. ne supprimer aucune donnée ni colonne ;
4. vérifier `auth.uid()`, le rôle admin et les catégories accessibles ;
5. écrire dans les journaux existants lorsque l’action est sensible ;
6. être testée sur une copie/branche de migration ;
7. disposer d’une procédure de retour arrière documentée ;
8. être proposée avant toute application en production.

## 11. Risques identifiés

- Charger toutes les commandes/utilisateurs dans le navigateur ne passera pas à l’échelle et peut exposer des données inutilement.
- Une recherche multi-table directe côté frontend pourrait contourner les limites RLS si elle est mal conçue.
- La présence de nombreuses RPC `SECURITY DEFINER` impose une revue des grants et des contrôles internes avant réutilisation.
- Les KPI financiers ne doivent pas être recalculés dans le frontend à partir de colonnes approximatives ; les RPC comptables existantes restent la référence.
- La carte ne doit jamais afficher une position inventée ou présenter une position périmée comme actuelle.
- L’ajout d’actions de suspension/réactivation sans RPC existante serait une modification métier non autorisée.
- Les données KYC et coordonnées sensibles doivent rester limitées aux administrateurs autorisés et aux champs nécessaires.

## 12. Décision de passage à l’implémentation

L’audit est suffisamment établi pour commencer un premier lot frontend limité, sur `alliancecolisdigital`, sans migration de production :

1. shell Admin V2 visuel ;
2. recherche globale en architecture prête à recevoir la source Supabase réelle ;
3. navigation explicite des modules existants et des modules non encore disponibles ;
4. pagination et filtres sur les premières listes réellement supportées par les services ;
5. rapport de tests avant tout commit.

La recherche multi-table et les nouveaux droits serveur restent bloqués jusqu’à la définition et à la validation d’une RPC sécurisée. Aucun écran ne doit afficher des KPI inventés pour remplir la maquette.
