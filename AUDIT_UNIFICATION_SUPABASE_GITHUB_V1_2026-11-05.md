# Alliance Colis — Audit d’unification Supabase/GitHub et plan de migration V1

**Date :** 5 novembre 2026 — UTC  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Branche auditée :** `master`  
**Commit auditée :** `a49b313`  
**Décision :** **aucune suppression de table ou de fonction dans cette étape**

## 1. Objet de l’audit

Cet audit répond à la règle d’unification V1 : un seul système métier par fonction, une seule source de vérité par donnée et aucun doublon conservé sans justification.

La méthode appliquée est non destructive : inventaire du schéma actif, lecture des colonnes, contraintes, clés étrangères, triggers, fonctions SQL, références du frontend, références des Edge Functions et volumétrie des tables. Aucune écriture métier, suppression ou migration destructive n’a été exécutée dans Supabase.

Les statuts employés sont :

- **Canonique :** modèle actuellement utilisé par le checkout ou le parcours V1 principal.
- **Historique utile :** journal ou modèle conservé pour l’audit, sans être une source d’écriture principale.
- **Legacy actif :** ancien modèle encore lu ou déclenché par du code actif ; suppression interdite.
- **Legacy dormant :** table conservée mais sans données ou sans écriture active identifiée ; suppression seulement après preuve complète.
- **À cartographier :** dépendance insuffisamment démontrée.

## 2. Résultat exécutif

L’architecture n’est pas composée uniquement de doublons. Plusieurs paires représentent des étapes différentes du même processus :

- `delivery_requests` représente la demande et son devis ; `deliveries` représente l’exécution attribuée et suivie ;
- `payments` représente l’état financier canonique ; `payment_webhooks` représente les événements entrants bruts ; `payment_event_history` représente l’historique des transitions ;
- `kyc_cases` représente le dossier moderne ; `kyc_case_documents` et `kyc_case_reviews` représentent ses pièces et décisions ;
- `wallet_withdrawal_accounts` représente les bénéficiaires wallet actuels ; `wallet_withdrawal_requests` représente les demandes et tentatives de payout.

Les vrais risques d’unification sont les suivants :

1. l’ancien KYC (`kyc_documents`, `kyc_reviews`) est encore consulté par le frontend et possède des triggers actifs ;
2. l’ancien paiement `payment_transactions` est vide, mais possède encore un trigger de journalisation ;
3. les anciennes tables de retrait `withdrawals` et `withdrawal_accounts` sont vides, mais des fonctions et triggers historiques existent encore ;
4. plusieurs surcharges RPC ont été créées au fil des migrations pour commandes, livraisons et payouts ;
5. Supabase contient des migrations payout appliquées plus récentes que la copie locale connue dans Git.

**Conclusion :** il faut d’abord faire converger les lectures et les écritures vers les modèles canoniques, puis désactiver les chemins legacy, puis seulement envisager une archivage ou une suppression contrôlée.

## 3. Matrice des systèmes canoniques

| Domaine | Système canonique V1 proposé | Objets historiques ou concurrents | État | Décision immédiate |
|---|---|---|---|---|
| Profils et rôles | `profiles` et `profiles.roles` | anciens champs de rôle dans l’archive SQL | Canonique confirmé | ne pas recréer de table de rôles |
| KYC | `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews` | `kyc_documents`, `kyc_reviews` | Legacy actif | migrer les lectures et notifications, puis geler l’ancien |
| Paiement | `payments` | `payment_transactions` | Canonique confirmé / legacy dormant actif techniquement | interdire toute nouvelle écriture legacy |
| Événements de paiement | `payment_webhooks`, `payment_event_history` | `payment_status_history` | Canonique partiel | choisir `payment_event_history` pour les transitions et conserver les webhooks bruts |
| Wallet | `wallets`, `wallet_transactions` | `financial_transactions` | Canonique confirmé | ne pas dual-écrire dans le ledger générique |
| Retraits | `wallet_withdrawal_accounts`, `wallet_withdrawal_requests`, `wallet_withdrawal_audit`, `feexpay_payout_attempts` | `withdrawal_accounts`, `withdrawals` | Canonique V1 / legacy dormant techniquement | retirer les grants et triggers legacy après matrice de sécurité |
| Panier | `carts`, `cart_items` | `cart` non observée comme table active | Canonique confirmé | conserver une seule contrainte panier par utilisateur |
| Commandes | `orders`, `order_items`, `order_item_fulfillment` | anciens modèles de batch dans archive SQL | Canonique confirmé | ne pas recréer `order_batches` |
| Livraison | `delivery_requests` puis `deliveries` | `packages`, `shop_preparations` | Deux étapes complémentaires | documenter la machine d’état et les clés de liaison |
| Frais et commissions | RPC financières et `seller_commission_rules` | valeurs historiques codées dans anciennes migrations | Canonique logique à contrôler | rechercher toutes les anciennes règles avant changement |
| Notifications | `notifications`, `notification_logs`, préférences, queues spécialisées | appels email historiques | Canonique partiel | unifier les idempotency keys et les journaux |
| Catalogue | `products`, `product_images`, `product_variants` | `product_media` | Canonique partiel | inventorier les écritures media avant décision |
| Administration | RPC admin et tables métier existantes | vues ou fonctions historiques | À contrôler | garder l’accès par rôle et journaliser les actions |

## 4. Analyse objet par objet

### 4.1 KYC

Le modèle moderne est clairement identifiable :

```text
kyc_cases
kyc_case_documents
kyc_case_reviews
```

Il contient la révision, le rôle demandé, les documents versionnés, les décisions, la raison du rejet et les informations de resoumission. Le frontend `kycService.ts` l’utilise pour le parcours courant.

Le modèle ancien reste toutefois actif :

```text
kyc_documents
kyc_reviews
```

Le frontend les lit encore dans le chargement admin et dans `profileService.ts`. La base expose aussi des triggers sur `kyc_documents`, notamment l’activation de rôle, la notification de statut et la validation de changement de rôle. Une suppression immédiate casserait donc des parcours et pourrait créer une divergence de rôle.

**Décision :** `kyc_cases` est le modèle cible, mais l’ancien KYC est **legacy actif**. Il faut d’abord remplacer les lectures admin et profil, faire pointer toutes les notifications vers les dossiers modernes, puis ajouter une protection empêchant toute nouvelle insertion legacy. La migration historique doit être réconciliée par utilisateur, rôle, statut et date, sans écraser les décisions.

### 4.2 Paiements

Le checkout et les Edge Functions FeexPay utilisent `payments`. La table contient la relation à la commande ou à la demande de livraison, le montant, le statut et la référence de transaction.

`payment_webhooks` conserve les payloads entrants et les clés d’événement. `payment_event_history` conserve les transitions canoniques avec la source, le fournisseur, la référence et la clé d’événement.

`payment_transactions` est vide au moment de l’audit, mais possède encore le trigger `record_payment_transaction_status_history`, qui alimente `payment_status_history`. Cette chaîne est une branche historique inactive en données mais encore active dans le schéma.

**Décision :**

- `payments` est la source de vérité du statut ;
- `payment_webhooks` est le journal brut des callbacks ;
- `payment_event_history` est le journal canonique des transitions ;
- `payment_transactions` et `payment_status_history` restent en lecture seule de compatibilité jusqu’à preuve qu’aucun consommateur externe ne les utilise.

Il ne faut pas dual-écrire dans `payment_transactions`.

### 4.3 Retraits et payout

Le modèle actuel est :

```text
wallet_withdrawal_accounts
wallet_withdrawal_requests
wallet_withdrawal_audit
feexpay_payout_attempts
```

Il est utilisé par `walletService.ts`, `adminWithdrawalService.ts` et les fonctions FeexPay. Il contient l’idempotency key, le bénéficiaire, le statut, la référence fournisseur et le journal des transitions.

Le modèle historique est :

```text
withdrawal_accounts
withdrawals
```

Les deux tables historiques sont vides au moment de l’audit. Elles possèdent cependant des fonctions ou triggers historiques, dont `audit_withdrawal_creation`, `check_withdrawal_balance` et `limit_withdrawal_accounts`. Cette présence interdit de déclarer le doublon supprimable sans vérifier les droits, les jobs, les clients externes et les anciennes migrations appliquées.

**Décision :** le modèle wallet actuel est canonique. Il faut révoquer progressivement l’exposition publique des RPC legacy et désactiver les triggers legacy uniquement après vérification des privilèges et des consommateurs. Aucun payout existant ne doit être migré ou relancé dans cette opération.

### 4.4 Panier

Le modèle actif est `carts` et `cart_items`. La base impose un panier par utilisateur et une unicité `(cart_id, product_id)`. Le frontend `cartService.ts` utilise ces deux tables et la RPC rapide `cart_add_product_fast`.

La référence à `cart` dans l’audit correspond à des composants ou à la notion métier, pas à une table concurrente observée dans le schéma actif.

**Décision :** aucune consolidation de table nécessaire. Vérifier seulement que la création automatique de panier et la RPC rapide partagent les mêmes règles RLS et la même session.

### 4.5 Commandes

Le modèle actif est `orders`, `order_items` et `order_item_fulfillment`. Le frontend, le paiement et le fulfillment l’utilisent. L’ancien modèle `order_batches` n’appartient plus au schéma courant ; il reste uniquement dans l’archive `schema.sql` selon la documentation de réconciliation.

**Décision :** ne pas recréer `order_batches`. Maintenir une seule commande de référence et contrôler les relations avec paiements, préparations, packages et livraisons.

### 4.6 Livraisons

`delivery_requests` et `deliveries` ne sont pas des doublons simples.

`delivery_requests` contient la demande client, le mode L1/L2/L3, l’origine, la destination, le devis, le paiement et le lien éventuel vers la livraison exécutée. `deliveries` contient l’exécution attribuée, le coursier, les statuts opérationnels, les positions, les itinéraires et la confirmation client.

Les deux tables comptent actuellement 12 lignes et sont liées par `delivery_requests.delivery_id` et `deliveries.delivery_request_id`.

**Décision :** conserver les deux tables, formaliser la machine d’état et interdire les créations orphelines ou doubles. Les jobs de quote, paiement, dispatch, GPS et confirmation doivent utiliser la même relation.

## 5. Cartographie des écritures observées

### Écritures canoniques confirmées dans le code

- `payments` est écrit par `feexpay-create-payment`, `feexpay-create-delivery-payment` et `feexpay-webhook` ;
- `payment_webhooks` est écrit par `feexpay-webhook` ;
- `carts` et `cart_items` sont écrits par `cartService.ts` et la RPC panier ;
- `orders` et `order_items` sont utilisés par le service commande et le checkout ;
- `delivery_requests` est écrit par le devis et le parcours de livraison externe ;
- `deliveries` est mis à jour par le suivi, les routes et les fonctions de dispatch ;
- `kyc_cases` et `kyc_case_documents` sont écrits par le parcours KYC moderne ;
- les retraits wallet sont appelés par les RPC `create_wallet_withdrawal_v2`, `start_feexpay_payout` et `finalize_feexpay_payout`.

### Lectures legacy encore confirmées

- `profileService.ts` lit encore `kyc_documents` en parallèle de `kyc_cases` ;
- `kycService.ts` lit encore `kyc_documents` pour la file KYC legacy/admin ;
- `send-kyc-status-email` choisit encore entre `kyc_cases` et `kyc_documents` selon la notification ;
- le trigger `activate_role_trigger` reste attaché à `kyc_documents` ;
- le trigger `kyc_notification_trigger` reste attaché à `kyc_documents` ;
- `payment_transactions` possède encore un trigger d’historisation ;
- `withdrawals` possède encore des triggers de contrôle et d’audit.

Ces résultats imposent une phase de basculement avant tout retrait d’objets anciens.

## 6. Plan de migration V1 par phases

### Phase U0 — Gel et inventaire signé

**Aucune suppression.**

Créer une matrice versionnée contenant, pour chaque objet : propriétaire métier, lecteurs, écrivains, triggers, RLS, grants, Edge Functions, jobs, données, date du dernier usage connu et décision proposée.

Comparer la liste des migrations appliquées dans Supabase avec le dossier Git local. Les migrations payout appliquées après le 4 novembre doivent être récupérées ou documentées comme drift approuvé avant toute nouvelle migration.

### Phase U1 — KYC canonique

1. modifier `profileService.ts` et la file admin pour lire le modèle moderne ;
2. adapter l’email de statut pour utiliser une notification unifiée contenant la référence du `kyc_case` ;
3. migrer les historiques legacy vers `kyc_cases` et `kyc_case_reviews` avec un mapping documenté ;
4. vérifier les rôles approuvés après migration ;
5. bloquer toute nouvelle insertion dans `kyc_documents` ;
6. désactiver ensuite les triggers legacy après preuve de non-utilisation ;
7. conserver l’ancien modèle en archivage jusqu’à clôture de la période de rétention.

### Phase U2 — Paiements et journaux

1. confirmer `payments` comme unique source de statut ;
2. conserver `payment_webhooks` pour l’entrée brute ;
3. conserver `payment_event_history` pour les transitions ;
4. rechercher les consommateurs de `payment_transactions` et `payment_status_history` ;
5. révoquer les écritures legacy ;
6. laisser les tables historiques en lecture seule pendant la période de surveillance ;
7. supprimer seulement après preuve de zéro usage et plan de restauration.

### Phase U3 — Retraits et payout

1. confirmer `wallet_withdrawal_requests` comme objet de demande ;
2. confirmer `wallet_withdrawal_accounts` comme objet bénéficiaire ;
3. confirmer `feexpay_payout_attempts` comme objet de tentative externe ;
4. conserver `wallet_withdrawal_audit` comme journal métier ;
5. rechercher tous les grants sur `withdrawals` et `withdrawal_accounts` ;
6. révoquer les RPC legacy ;
7. surveiller sans suppression ;
8. archiver les tables vides après validation sécurité et restauration.

### Phase U4 — Livraison

Conserver `delivery_requests` et `deliveries`, mais formaliser leurs transitions :

```text
draft → quoted → paid → created → assigned → in_progress → delivered → completed
```

La demande ne doit pas être recréée lorsqu’une livraison existe déjà. La livraison ne doit pas être créée sans demande admissible ou commande éligible. Les jobs GPS, dispatch, route et confirmation doivent utiliser les clés de liaison existantes.

### Phase U5 — Contrats RPC et suppression contrôlée

Pour chaque RPC, produire une signature canonique, révoquer les surcharges inutiles, vérifier les appels frontend et Edge Functions, puis exécuter les tests de privilèges.

Aucune suppression physique ne sera autorisée sans :

- zéro lecteur et zéro écrivain confirmé ;
- zéro trigger actif requis ;
- migration historique réconciliée ;
- sauvegarde vérifiée ;
- plan de restauration ;
- test de non-régression ;
- validation administrative explicite.

## 7. Risques et décisions

### Risque élevé — KYC double activation

Le maintien simultané des triggers legacy et modernes peut provoquer des notifications ou des activations contradictoires. Priorité : basculer les lectures et isoler les écritures legacy.

### Risque élevé — Paiement double source

Même si `payment_transactions` est vide, son trigger historique montre qu’une ancienne chaîne existe encore. Priorité : confirmer l’absence d’appel externe puis retirer les droits d’écriture.

### Risque élevé — Retrait ambigu

Deux modèles de retrait existent dans le schéma historique. Le modèle wallet actuel est celui utilisé par l’interface et FeexPay. Priorité : verrouiller les RPC legacy et ne pas migrer une tentative payout en cours.

### Risque moyen — Livraison multi-étapes mal comprise

La coexistence de `delivery_requests` et `deliveries` est justifiée, mais la machine d’état doit être documentée et testée pour éviter une double création.

## 8. Critères de clôture de l’audit d’unification

L’audit sera considéré comme transformé en plan exécutable lorsque :

- chaque table concurrente possède une décision canonique ;
- chaque lecture et écriture est associée à un service ou une fonction ;
- les triggers legacy sont identifiés ;
- les fonctions RPC surchargées sont listées ;
- le drift migration Supabase/Git est documenté ;
- le plan de migration ne contient aucune suppression prématurée ;
- les tests de non-régression sont définis par domaine ;
- les changements à venir sont versionnés et réversibles.

## 9. Prochaine action recommandée

La prochaine modification de code doit être limitée à la préparation U1 : supprimer les lectures frontend legacy KYC en les remplaçant par le modèle `kyc_cases`, sans supprimer les tables ni les triggers tant que l’email et la décision administrative n’ont pas été vérifiés sur un échantillon contrôlé.

En parallèle, préparer un inventaire des grants et des consommateurs des RPC legacy de paiement et de retrait. Aucun payout, aucune commande, aucun wallet et aucune donnée utilisateur ne doit être modifié par l’audit d’unification.
