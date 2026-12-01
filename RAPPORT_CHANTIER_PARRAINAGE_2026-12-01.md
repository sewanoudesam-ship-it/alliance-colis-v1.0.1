# Alliance Colis v1.0.1 — Rapport du chantier de parrainage

**Date :** 1er décembre 2026  
**Branche de travail :** `work/referral-phases-3-6`  
**Commit applicatif actuel :** `9c756dbb3f74887a82ce792cbc3eaa847093c304`  
**Projet Supabase vérifié :** `cyhegnomrlzdbeepfnia`  
**Statut global :** alignement frontend permanent réalisé sur le périmètre minimal ; chantier global non clôturé.

---

## 1. Résumé exécutif

Le chantier avait pour objectif de sortir le frontend du fonctionnement historique par campagnes promotionnelles et de l’aligner sur le réseau de parrainage permanent actuellement déployé dans Supabase.

Le frontend a désormais été réorienté vers les vraies RPC et tables permanentes : codes membres, réseau immuable, règles de taux, ledger, file de libération, wallets, anomalies et créances. Le parcours d’inscription transmet le code au serveur et ne réalise plus de double rattachement côté client. L’ancien moteur de campagnes n’est plus appelé par le frontend et les anciennes données promotionnelles sont conservées.

L’administration a été remplacée par une console minimale en lecture seule. Elle ne tente pas de contourner les politiques RLS et signale explicitement les compartiments que les administrateurs ne peuvent pas lire, notamment les wallets dans l’état actuel de la production.

Cette livraison ne constitue toutefois pas la fin du chantier. La production Supabase contient encore des migrations absentes du dépôt local, le trigger signup conserve un fallback backend historique, les tests métier/RLS complets n’ont pas été exécutés, et aucun push sur `master`, build APK ou déploiement réel n’a été effectué.

---

## 2. Référentiel et gouvernance appliqués

Les règles suivantes ont été respectées :

- travail réalisé sur une branche dédiée, sans modification de `master` ;
- aucune suppression des tables ou données promotionnelles historiques ;
- aucune migration Supabase ou écriture de production lancée pendant cette phase ;
- aucune clé `service_role` utilisée dans le frontend ;
- aucune reconstruction des règles métier, taux, délais ou soldes dans React ;
- administration limitée à la consultation ;
- aucune réactivation des anciennes campagnes ;
- aucun push effectué vers le dépôt distant ou vers `master`.

État Git vérifié :

```text
## work/referral-phases-3-6
9c756db fix(referral): align frontend with permanent network
```

L’arbre de travail est propre après le commit applicatif.

---

## 3. Travaux déjà réalisés

### 3.1 Phases 0 à 2 — Audit, cadrage et décision d’architecture

Les phases initiales ont permis de confirmer que le backend permanent Supabase est la source de vérité et que l’ancien écran frontend de campagnes n’est plus une fondation viable.

Les éléments suivants ont été établis :

- présence en production des tables permanentes :
  - `referral_member_codes` ;
  - `referral_network` ;
  - `referral_rate_rules` ;
  - `referral_calculation_ledger` ;
  - `referral_release_queue` ;
  - `referral_wallets` ;
  - `referral_wallet_transactions` ;
  - `referral_anomalies` ;
  - `referral_receivables` ;
- conservation des tables historiques :
  - `referral_campaigns` ;
  - `referral_invite_codes` ;
  - `referral_relationships` ;
  - `referral_bonus_ledger` ;
  - `referral_bonus_events` ;
- confirmation des RPC permanentes exposées au frontend :
  - `get_or_create_referral_code()` ;
  - `attach_referral_code(text)` ;
  - `get_my_referral_chain()` ;
- confirmation du helper privé d’inscription :
  - `private.attach_referral_code_for_signup(uuid,text)` ;
- confirmation des invariants serveur : unicité, anti-auto-parrainage, anti-cycle, attribution unique, immutabilité du réseau et idempotence du ledger/wallet ;
- confirmation des jobs Cron de libération et de retry des entrées retenues ;
- identification de la dérive entre les migrations locales et le schéma actuellement déployé en production ;
- identification de l’incompatibilité des RPC historiques d’administration avec les droits effectifs de production.

Les livrables documentaires correspondants sont conservés dans la branche :

- `REFERRAL_AUDIT_PHASES_0_2_2026-12-01.md` ;
- `FEUILLE_DE_ROUTE_PARRAINAGE_V2_2026-12-01.md`.

### 3.2 Phase 3 — Contrat backend et dérive documentés

La phase 3 n’est pas entièrement clôturée au sens de la reproductibilité du dépôt, mais le contrat actuellement observé a été formalisé dans :

- `docs/REFERRAL_PERMANENT_CONTRACT_2026-12-01.md`.

Ce document décrit :

- les RPC permanentes autorisées ;
- les tables permanentes consommées ;
- les règles de lecture et de pagination ;
- le fallback encore présent dans le trigger signup ;
- la limitation RLS des wallets pour les administrateurs ;
- la conservation de l’historique ;
- les versions de migrations observées en production mais absentes ou non réconciliées localement.

La décision appliquée pour cette phase est prudente : documenter le drift et ne pas réappliquer de migration à l’aveugle.

### 3.3 Phase 4 — Parcours d’inscription et parcours utilisateur

`AuthGate.tsx` a été corrigé comme suit :

- le code saisi est normalisé puis transmis via `options.data.referral_code` lors de `supabase.auth.signUp` ;
- le rattachement post-inscription côté client a été supprimé ;
- le stockage du code dans `localStorage` a été supprimé ;
- l’appel frontend à `register_referral_by_code` a été supprimé ;
- la variable de session devenue inutile après suppression du rattachement secondaire a été retirée ;
- le champ de code permanent est disponible sans dépendre d’une campagne active ;
- le message utilisateur indique que le rattachement éventuel est traité par le trigger serveur permanent.

`PublicApp.tsx` a été corrigé comme suit :

- suppression de la dépendance à `useReferralCampaignWindow` ;
- suppression de la visibilité conditionnée par une fenêtre promotionnelle ;
- éligibilité basée sur un profil actif et un rôle participant ;
- panneau permanent accessible sans réactiver le moteur de campagnes.

`HamburgerMenu.tsx` affiche désormais l’entrée de parrainage pour les profils éligibles non administrateurs, sans la limiter aux seuls vendeurs et coursiers.

Le hook historique `useReferralCampaignWindow.ts` a été supprimé.

### 3.4 Phase 5 — Services frontend permanents

Les services suivants ont été créés et intégrés :

- `referralTypes.ts` : types communs, pagination et gestion des jeux de données indisponibles ;
- `referralNetworkService.ts` : code personnel, chaîne, relations permanentes et codes membres ;
- `referralRateService.ts` : lecture des règles de taux ;
- `referralCommissionService.ts` : lecture du ledger de calcul ;
- `referralWalletService.ts` : lecture du wallet utilisateur et des compartiments wallet ;
- `referralReleaseService.ts` : lecture de la file de libération ;
- `referralAuditService.ts` : anomalies, créances et archive historique ;
- `referralAdminService.ts` : agrégation admin lecture seule avec traitement explicite des erreurs RLS.

Principes appliqués :

- sélections de colonnes explicites ;
- pagination Supabase par `range` avec lots de 50 ;
- messages d’erreur contrôlés ;
- aucun calcul de taux, délai, commission ou solde dans React ;
- aucun appel legacy d’écriture ;
- aucun crédit, débit, transfert ou correction wallet depuis le navigateur.

`referralService.ts` a été réduit à une façade du réseau permanent et à la lecture de l’archive historique.

### 3.5 Phase 6 — Administration permanente minimale en lecture

`AdminReferrals.tsx` a été remplacé par une version minimale connectée aux données réelles.

L’écran consulte les compartiments suivants lorsque la RLS l’autorise :

- codes membres ;
- réseau permanent ;
- règles de taux ;
- ledger ;
- file de libération ;
- wallets et mouvements wallet ;
- anomalies ;
- créances ;
- campagnes historiques archivées.

L’écran admin :

- ne crée aucune campagne ;
- n’active aucune campagne ;
- ne clôture aucune campagne ;
- ne modifie aucun code ;
- ne résout aucune anomalie ;
- ne crédite ni ne débite aucun wallet ;
- affiche les compartiments indisponibles sans contourner la RLS.

Le panneau utilisateur `ReferralPanel.tsx` affiche quant à lui :

- le code personnel permanent ;
- le partage du code ;
- le rattachement direct et indirect ;
- la date d’attribution ;
- les filleuls directs visibles ;
- le solde wallet lorsque la politique utilisateur le permet ;
- le formulaire de rattachement volontaire via `attach_referral_code`, contrôlé par le serveur.

---

## 4. Contrôles techniques réalisés

Les validations suivantes sont passées après correction d’une règle ESLint sur le chargement initial de l’écran admin :

```text
npm run lint       OK
npm run build      OK
 git diff --check  OK
```

Le build produit uniquement un avertissement non bloquant concernant des chunks JavaScript supérieurs à 500 kB.

Une recherche finale dans `frontend/src` ne trouve aucune référence aux éléments suivants :

- `registerReferralByCode` ;
- `register_referral_by_code` ;
- `getPublicReferralCampaignWindow` ;
- `getReferralCampaignWindow` ;
- `useReferralCampaignWindow` ;
- `admin_upsert_referral_campaign` ;
- `admin_activate_referral_campaign` ;
- `close_referral_campaign`.

---

## 5. Ce qui reste à faire

### 5.1 Bloquant de reproductibilité — Réconcilier le drift des migrations

Le dépôt local ne contient pas toutes les migrations qui ont été observées en production, notamment celles liées au moteur de taux, au ledger, aux wallets, à la libération, au retry, à la retraite du moteur historique et au verrouillage de l’archive.

Il reste à :

1. comparer de façon exhaustive `schema_migrations` production et `supabase/migrations` local ;
2. récupérer les fichiers manquants si leur provenance est disponible, ou déclarer officiellement le dépôt incomplet ;
3. établir un manifeste de drift signé et réutilisable ;
4. vérifier qu’aucune migration ne sera réappliquée ;
5. définir le dépôt ou l’export SQL qui fera foi pour les futurs environnements.

Aucune livraison backend sérieuse ne devrait être considérée reproductible tant que ce point n’est pas traité.

### 5.2 Décision backend sur le fallback signup

Le trigger `handle_new_user` appelle le helper permanent en priorité mais conserve encore un fallback interne vers un mécanisme historique.

Il reste à décider, côté backend, s’il faut :

- conserver ce fallback de compatibilité ; ou
- le retirer après vérification des liens existants, des cas d’erreur et des inscriptions avec confirmation email.

Cette décision nécessite une migration contrôlée et des tests SQL. Elle ne doit pas être simulée dans le frontend.

### 5.3 Tests fonctionnels et sécurité Supabase

Les contrôles de compilation ne remplacent pas la recette métier. Il reste à exécuter, dans un environnement autorisé et sans données fictives persistantes :

- inscription avec code permanent valide ;
- inscription sans code ;
- code invalide ;
- auto-parrainage ;
- tentative de second rattachement ;
- code déjà attribué ;
- utilisateur sans rôle éligible ;
- reprise après confirmation email ;
- utilisateur déconnecté ;
- session invalide ou expirée ;
- lecture admin autorisée ;
- lecture utilisateur ordinaire refusée sur les compartiments admin ;
- lecture des wallets limitée à leur propriétaire ;
- idempotence et immutabilité du réseau ;
- absence de double calcul ou de double mouvement wallet.

Ces tests doivent couvrir les RPC, la RLS et les triggers côté serveur, pas seulement l’interface.

### 5.4 Administration permanente à compléter

L’écran actuel est volontairement minimal. Les capacités suivantes restent à améliorer si les données et permissions backend le permettent :

- filtres par date, catégorie, niveau, statut, membre et source ;
- recherche membre ;
- exploration des générations directes et indirectes ;
- détail complet d’un membre ;
- rapprochement ledger/libération/wallet ;
- affichage détaillé des anomalies ;
- journal admin permanent si une table ou RPC réelle existe ;
- états vides et erreurs plus détaillés par compartiment ;
- pagination interactive au-delà du premier lot.

Aucune de ces extensions ne doit créer une logique métier locale ou contourner les permissions Supabase.

### 5.5 Clarification des permissions wallets admin

La production ne fournit pas actuellement de lecture admin directe observée pour `referral_wallets` et `referral_wallet_transactions`.

Deux options sont possibles :

- conserver l’indisponibilité dans l’interface ;
- proposer ultérieurement une RPC ou une vue backend sécurisée, après validation de `is_admin_user()`, de la journalisation et des contrôles de confidentialité.

Une clé `service_role` dans le frontend est interdite.

### 5.6 Documentation et recette de livraison

Il reste à compléter :

- matrice écran → service → table/RPC → permission → statut ;
- manifeste définitif du drift ;
- inventaire RLS détaillé ;
- rapport des tests SQL et fonctionnels ;
- captures des écrans réellement connectés ;
- plan de retour arrière ;
- validation CI ;
- vérification du build Android ;
- vérification des APK générés et installables.

### 5.7 Livraison de production et APK

La livraison complète demandée initialement n’est pas encore réalisée. Il reste, après validation explicite :

1. revue finale du diff ;
2. validation backend et migrations ;
3. merge ou push contrôlé vers `master` ;
4. exécution de la CI ;
5. build Android signé ;
6. tests de fumée sur l’application ;
7. publication et vérification réelle des APK attendus ;
8. confirmation de la version effectivement distribuée.

Aucun de ces actes n’a été exécuté dans la présente phase.

---

## 6. État par phase

| Phase | Objet | État | Commentaire |
|---|---|---|---|
| 0 | Cadrage et gel | Réalisée | Branche, gouvernance et périmètre établis. |
| 1 | Audit technique lecture seule | Réalisée | Frontend, Supabase, RPC, tables, RLS et Cron cartographiés. |
| 2 | Tableau des écarts | Réalisée | Écarts et priorités documentés. |
| 3 | Réconciliation backend | Partielle | Contrat documenté ; drift complet non réconcilié. |
| 4 | Parcours utilisateur | Réalisée côté frontend | Signup et espace utilisateur alignés sur le réseau permanent. Tests métier à faire. |
| 5 | Services frontend permanents | Réalisée sur le périmètre minimal | Services typés, paginés et lecture contrôlée ajoutés. |
| 6 | Administration lecture seule | Réalisée sur le périmètre minimal | Console réelle ajoutée ; filtres, détails et journal restent à compléter. |
| 7 | Backend complémentaire | Non démarrée | Aucune migration ou RPC additionnelle lancée. |
| 8 | Tests et recette | Partielle | Lint/build/diff passés ; recette métier/RLS complète restante. |
| 9 | Documentation et captures | Partielle | Audit, feuille de route et contrat présents ; matrice complète et captures restantes. |
| 10 | Livraison contrôlée | Non démarrée | Aucun push master, CI, build APK ou déploiement réel effectué. |

---

## 7. Risques actuels

| Risque | Niveau | Conséquence | Mesure recommandée |
|---|---|---|---|
| Drift migrations dépôt/production | Critique | Backend non reproductible localement | Produire le manifeste et décider de la source canonique. |
| Fallback signup historique | Élevé | Ambiguïté en cas d’échec du helper permanent | Décision backend et tests avant suppression éventuelle. |
| RLS wallets admin | Élevé | Console admin incapable de rapprocher les wallets | Conserver l’indisponibilité ou ajouter une RPC sécurisée séparée. |
| Tests métier non exécutés | Élevé | Régression possible sur signup et attribution | Exécuter la matrice positive/négative côté Supabase. |
| Administration encore minimale | Moyen | Visibilité partielle pour les opérations | Compléter seulement après confirmation des permissions. |
| Livraison APK non réalisée | Critique pour la mise en production | Les utilisateurs ne disposent pas encore de la version corrigée | Lancer une phase de livraison autorisée après recette. |

---

## 8. Recommandation de continuation

La prochaine étape recommandée n’est pas une nouvelle écriture frontend. Elle est de finaliser la phase 3 en lecture seule :

1. produire le manifeste complet du drift ;
2. figer la matrice RPC/RLS/table ;
3. décider du fallback signup ;
4. exécuter la recette Supabase de l’inscription et de l’attribution ;
5. seulement ensuite compléter les modules admin encore minimaux ;
6. terminer par une autorisation distincte de livraison `master` et APK.

Le frontend actuel peut donc servir de base de travail alignée sur le backend permanent, mais il ne faut pas encore le présenter comme une livraison de production complète.

---

## 9. Documents associés

- [Audit des phases 0 à 2](./REFERRAL_AUDIT_PHASES_0_2_2026-12-01.md)
- [Feuille de route du chantier](./FEUILLE_DE_ROUTE_PARRAINAGE_V2_2026-12-01.md)
- [Contrat backend permanent](./docs/REFERRAL_PERMANENT_CONTRACT_2026-12-01.md)
