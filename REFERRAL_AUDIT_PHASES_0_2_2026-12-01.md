# Alliance Colis — Rapport d’audit phases 0 à 2

**Date :** 1er décembre 2026  
**Périmètre :** dépôt `alliance-colis-v1.0.1` et projet Supabase `cyhegnomrlzdbeepfnia`  
**Mode d’intervention :** lecture seule pour l’audit. Aucun fichier applicatif, commit, push, migration, RPC d’écriture ou donnée de production n’a été modifié pendant cette intervention.

## 1. Phase 0 — Cadrage et gel

### 1.1 Référence Git

- Branche locale : `master`.
- Dépôt propre au début de l’audit : aucune modification non engagée.
- Synchronisation observée : `master...origin/master`.
- Commit de référence : `3def97e8171bfcd55aba938f38b89e1c750e9cd6` — `feat(referral): align signup with permanent network`.
- Les actions de migration Supabase, commit et push mentionnées dans l’historique de la conversation sont antérieures à cet audit et ne sont pas reproduites ici.

### 1.2 Référence Supabase

- Projet : `cyhegnomrlzdbeepfnia`.
- État : `ACTIVE_HEALTHY`.
- Instance interrogée : production actuellement attachée au projet Alliance Colis.

### 1.3 Règle de gouvernance appliquée

Le chantier reste gelé sur le plan applicatif et production :

- pas de modification de `frontend/` ;
- pas de nouvelle migration ;
- pas d’application SQL DDL/DML ;
- pas de commit ou push ;
- pas de réactivation des campagnes historiques ;
- pas de suppression ou de réécriture des données promotionnelles.

Les seuls livrables produits sont documentaires.

## 2. Phase 1 — Audit technique en lecture seule

## 2.1 Cartographie frontend

### Administration existante

L’administration existe déjà et est routée par `AdminApp.tsx`. L’onglet `referrals` est déjà déclaré dans la navigation et rendu par `AdminDashboard.tsx` via `AdminReferrals.tsx`.

Le contrôle d’accès frontend exige actuellement un profil actif portant le rôle `admin`. Cela protège l’interface, mais ne constitue pas à lui seul une preuve suffisante : les opérations sensibles doivent également être validées côté Supabase.

### Administration de parrainage actuelle

`AdminReferrals.tsx` est une interface de **campagnes promotionnelles historiques**. Elle permet actuellement de :

- lister `referral_campaigns` ;
- charger `admin_referral_overview()` ;
- créer un brouillon de campagne ;
- activer une campagne ;
- clôturer une campagne ;
- afficher le taux historique, le plafond de filleuls et les bonus de campagne.

Elle ne couvre pas les compartiments permanents demandés : réseau, codes personnels, barèmes, ledger de calcul, wallets de parrainage, file de libération, antifraude ou journal d’administration.

### Parcours d’inscription et parcours utilisateur

`AuthGate.tsx` :

- lit un code depuis le lien d’inscription ;
- transmet `referral_code` dans `supabase.auth.signUp({ options.data })` ;
- conserve le code en stockage local ;
- appelle ensuite `registerReferralByCode()` après connexion ou création de session ;
- charge encore la fenêtre de campagne `getPublicReferralCampaignWindow()`.

`PublicApp.tsx` et `useReferralCampaignWindow.ts` conditionnent encore la visibilité du panneau de parrainage à une fenêtre de campagne et à des rôles vendeur/coursier.

`ReferralPanel.tsx` reste principalement orienté campagne : invitation liée à une campagne, relations historiques et bonus de campagne.

### Service frontend actuel

`referralService.ts` contient les deux familles d’appels :

**Réseau permanent :**

- `get_or_create_referral_code()` ;
- `attach_referral_code(p_code text)` ;
- `get_my_referral_chain()`.

**Ancien moteur campagne :**

- `get_public_referral_campaign_window()` ;
- `get_referral_campaign_window()` ;
- `list_current_referral_campaigns()` ;
- `get_or_create_referral_invite_code(uuid)` ;
- `update_referral_invite_code(uuid,text)` ;
- `register_referral_by_code(text)` ;
- `admin_referral_overview()` ;
- `admin_upsert_referral_campaign(...)` ;
- `admin_activate_referral_campaign(uuid)` ;
- `close_referral_campaign(uuid,text)`.

Le wrapper `registerReferralByCode()` essaie le réseau permanent puis retombe sur `register_referral_by_code()` lorsque le code permanent est déclaré invalide. Ce fallback est désormais un point bloquant à revalider, car la production a reçu des migrations de retraite du moteur historique.

## 2.2 Backend Supabase réellement présent

### Compartiments permanents confirmés

Les tables suivantes sont présentes en production :

- `referral_member_codes` ;
- `referral_network` ;
- `referral_rate_rules` ;
- `referral_calculation_ledger` ;
- `referral_release_queue` ;
- `referral_wallets` ;
- `referral_wallet_transactions` ;
- `referral_anomalies` ;
- `referral_receivables`.

Les tables historiques existent également et sont conservées :

- `referral_campaigns` ;
- `referral_invite_codes` ;
- `referral_relationships` ;
- `referral_bonus_ledger` ;
- `referral_bonus_events`.

### Volumes observés

| Compartiment | Volume observé |
|---|---:|
| `referral_member_codes` | 37 |
| `referral_network` | 0 |
| `referral_rate_rules` | 4 |
| `referral_calculation_ledger` | 0 |
| `referral_release_queue` | 0 |
| `referral_wallets` | 0 |
| `referral_wallet_transactions` | 0 |
| `referral_anomalies` | 0 |
| `referral_receivables` | 0 |
| `referral_campaigns` | 2 |
| `referral_relationships` | 0 |
| `referral_bonus_ledger` | 0 |

Les deux campagnes historiques observées sont toutes deux au statut `closed`. Elles doivent rester conservées mais ne doivent pas être réactivées par le nouveau frontend.

### Barème permanent vérifié

| Catégorie backend | Direct | Indirect | Assiette | Source |
|---|---:|---:|---|---|
| `courier` | 2 % | 1 % | `eligible_paid_delivery_amount` | `platform_commission` |
| `physical_shop` | 0,75 % | 0,25 % | `fixed_5_percent_shop_commission` | `platform_commission` |
| `digital_seller` | 1 % | 0,5 % | `eligible_digital_platform_share` | `platform_commission` |
| `ordinary_customer` | 0,5 % | 0,25 % | `eligible_customer_purchase_amount` | `platform_marketing_budget` |

La contrainte du ledger limite les niveaux rémunérés à 1 et 2. La fonction de calcul applique bien une base de 5 % pour les boutiques physiques, indépendamment du taux commercial de la boutique.

### Invariants réseau vérifiés

La production impose notamment :

- un code personnel unique par utilisateur ;
- un code globalement unique ;
- un seul filleul direct par `referred_user_id` ;
- interdiction de l’auto-parrainage ;
- `ON DELETE RESTRICT` sur les membres et le réseau ;
- contrôle de propriété du code source et de son parrain ;
- garde anti-cycle ;
- trigger d’immutabilité empêchant update/delete du réseau ;
- idempotence du ledger par `(source_type, source_id, referral_level)` ;
- idempotence des mouvements wallet par `(ledger_id, transaction_type)` ;
- impossibilité d’obtenir un solde négatif.

### RPC permanentes vérifiées

#### Exposées à `authenticated`

- `get_or_create_referral_code()` → `text` ;
- `attach_referral_code(p_code text)` → `uuid` ;
- `get_my_referral_chain()` → table `(direct_referrer_id uuid, indirect_referrer_id uuid, attributed_at timestamptz)`.

#### Privées ou réservées au service

- `private.attach_referral_code_for_signup(uuid,text)` → `uuid` ;
- `private.calculate_and_record_referral(...)` ;
- `private.release_due_referral_entries(integer)` ;
- `private.requeue_held_referral_entries(integer)` ;
- `private.credit_referral_wallet_from_ledger(uuid)` ;
- `private.reverse_referral_entries_for_refunded_payment(uuid)` ;
- `private.reverse_referral_wallet_credit_from_ledger(uuid)`.

L’inscription serveur appelle le helper privé `private.attach_referral_code_for_signup(uuid,text)`. Ce helper valide le profil actif, l’existence du code, l’auto-parrainage, l’existence d’un rattachement préalable et les cycles.

### Automatisations confirmées

Deux jobs Cron actifs ont été vérifiés :

- `alliance_colis_referral_release` — toutes les minutes — libération contrôlée des entrées arrivées à échéance ;
- `alliance_colis_referral_held_retry` — toutes les minutes — remise en file des entrées retenues admissibles.

Les triggers permanents vérifiés couvrent notamment :

- création automatique du code à la création d’un profil ;
- attribution permanente à l’inscription ;
- calcul après livraison client ;
- calcul après paiement digital ;
- calcul après paiement coursier ;
- mise en file après calcul ;
- libération ou retenue selon les critères serveur ;
- inversion en cas de remboursement ;
- blocage des mutations du réseau.

## 2.3 Écart dépôt / production

Le dépôt local s’arrête actuellement à `20261130230000_referral_signup_permanent_compatibility.sql`. La production contient des migrations postérieures et des migrations du même chantier permanent absentes du dépôt, notamment :

- moteur de taux et calcul permanent ;
- ledger de calcul idempotent ;
- création automatique des codes personnels ;
- attribution permanente à l’inscription ;
- file de libération à un mois ;
- moteur de libération gardé ;
- contrôles de source et de fulfillment digital ;
- durcissement de l’attribution et de l’immutabilité ;
- retry des entrées retenues ;
- intégrité des wallets ;
- rapprochement des wallets ;
- retraite du moteur historique ;
- verrouillage de l’archive historique.

Il existe donc une **dérive de schéma et de migrations** entre le dépôt et la production. Le dépôt ne constitue pas encore une représentation complète et reproductible du backend actuellement déployé.

## 2.4 Sécurité et RLS observés

Les tables permanentes disposent de RLS et de politiques de lecture différenciées :

- le membre lit son propre code ;
- le membre lit les relations où il est concerné ;
- le membre lit son propre ledger de bonus historique lorsque la politique le permet ;
- le wallet permanent et ses mouvements sont limités au propriétaire ;
- les anomalies sont réservées à l’administrateur ;
- le réseau complet est lisible côté admin selon la politique correspondante.

`public.is_admin_user()` est exécutable par `authenticated` et vérifie le statut d’administration côté serveur. Le frontend ne doit pas se limiter au seul rôle chargé dans le profil.

## 2.5 Blocage critique identifié sur l’administration existante

Les fonctions historiques utilisées par `AdminReferrals.tsx` ne sont plus exécutables par `authenticated` dans l’état de production observé :

- `admin_referral_overview()` : non exécutable par `authenticated` ;
- `admin_upsert_referral_campaign(...)` : non exécutable ;
- `admin_activate_referral_campaign(uuid)` : non exécutable ;
- `close_referral_campaign(uuid,text)` : non exécutable ;
- `register_referral_by_code(text)` : non exécutable.

Conclusion : l’écran de campagnes existant est désormais incompatible avec les droits effectifs de production et avec la retraite du moteur historique. Il ne doit pas être simplement étendu ; il doit être remplacé ou neutralisé après décision de gouvernance.

## 3. Phase 2 — Tableau des écarts frontend/backend

| ID | Domaine | Réalité backend | Frontend actuel | Gravité | Décision recommandée |
|---|---|---|---|---|---|
| GAP-01 | Source de vérité | Réseau permanent actif et moteur historique retiré | Service hybride avec fallback legacy | Bloquant | Supprimer le fallback après validation de non-régression des liens historiques |
| GAP-02 | Inscription | Helper privé permanent disponible au trigger | `AuthGate` appelle encore ensuite une RPC legacy/hybride | Élevée | Conserver seulement la transmission contrôlée du code et éviter le double rattachement |
| GAP-03 | Visibilité | Code permanent indépendant des campagnes | `PublicApp` et hook dépendent d’une fenêtre de campagne | Bloquant | Repenser la visibilité autour du réseau permanent |
| GAP-04 | Partage | `get_or_create_referral_code()` disponible | `ReferralPanel` utilise surtout les codes d’invitation campagne | Bloquant | Afficher et partager le code personnel permanent |
| GAP-05 | Membres | `referral_member_codes`, `profiles`, `referral_network` disponibles | Aucun écran permanent | Majeure | Créer la consultation admin paginée et sécurisée |
| GAP-06 | Réseau | Relations immuables, anti-cycle, deux niveaux | Aucun explorateur permanent | Majeure | Créer la vue réseau et les filtres côté serveur |
| GAP-07 | Taux | `referral_rate_rules` est la source de vérité | Aucun affichage des quatre règles | Majeure | Lecture serveur ; gestion d’écriture seulement après RPC admin dédiée |
| GAP-08 | Ledger | `referral_calculation_ledger` existe, idempotent | Aucun registre permanent | Majeure | Créer le registre avec pagination/filtres |
| GAP-09 | Wallet permanent | Tables dédiées, crédits uniquement par service | UI wallet orientée ancien modèle | Majeure | Lecture et rapprochement ; aucune écriture directe |
| GAP-10 | Libérations | Queue, worker Cron, retry et holds disponibles | Aucun écran | Majeure | Créer consultation des lots et retenues |
| GAP-11 | Antifraude | `referral_anomalies`, contraintes et guards présents | Aucun écran | Majeure | Créer une console non destructive |
| GAP-12 | Journal admin | Des journaux existent pour plusieurs domaines ; journal parrainage dédié à confirmer | Aucun journal parrainage | Élevée | Identifier la table/RPC réelle avant UI d’écriture |
| GAP-13 | Admin RPC | RPC admin historiques non exécutables dans la production actuelle | Frontend les appelle | Bloquant | Ne pas livrer l’écran actuel tel quel |
| GAP-14 | Migrations | Production en avance et divergente du dépôt | Dépôt incomplet | Bloquant de reproductibilité | Réconcilier/documenter le drift avant livraison |
| GAP-15 | Promotions | Deux campagnes fermées conservées | UI prévoit création/activation/clôture | Bloquant de gouvernance | Archiver l’UI historique, conserver les données en lecture seule |
| GAP-16 | Expiration | Queue permanente et délai de libération côté backend | Aucun affichage | Majeure | Afficher les statuts backend, sans simuler une règle |
| GAP-17 | RLS | RLS permanent présent, accès admin côté serveur | Services frontend à créer | Élevée | Cartographier chaque RPC/table avant implémentation |

## 4. Décision de phase 2

Le chantier n’est pas un simple ajout de tableaux à `AdminReferrals.tsx`. Il doit être traité comme une migration d’interface :

1. réconcilier le dépôt avec le backend permanent réellement présent ;
2. retirer les dépendances opérationnelles aux campagnes historiques ;
3. construire une administration permanente en lecture d’abord ;
4. n’ajouter des actions d’administration qu’à partir de RPC serveur réellement présentes et autorisées ;
5. conserver les tables historiques en archive non réactivée.

## 5. Limites de cet audit

- Les données personnelles n’ont pas été extraites.
- Aucun test d’écriture avec un utilisateur admin ou ordinaire n’a été exécuté.
- Aucun appel RPC métier susceptible de produire une écriture n’a été lancé.
- La présence d’une table de journal d’administration dédiée au parrainage reste à confirmer dans la phase backend suivante.
- Les signatures et droits observés décrivent la production à la date de l’audit ; toute migration ultérieure doit entraîner une nouvelle vérification.
