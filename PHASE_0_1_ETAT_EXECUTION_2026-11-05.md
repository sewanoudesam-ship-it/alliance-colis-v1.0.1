# Alliance Colis — État d’exécution des premières corrections

**Date :** 5 novembre 2026 — UTC  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Branche Git :** `master`  
**Commit avant mise à jour documentaire :** `ee8f4ac`  
**Décision financière :** aucune nouvelle tentative payout autorisée

## Phase 0 — Stabilisation et gel

### Résultat : CLÔTURÉE pour le périmètre documentaire

Les contrôles suivants ont été effectués sans modification des données métier :

- le dépôt local est propre ;
- `master` est synchronisé avec `origin/master` ;
- aucune table, fonction, trigger ou migration n’a été supprimé ;
- les migrations Supabase récentes ont été relevées ;
- le drift payout live/local est identifié ;
- le cahier des charges V1.1, l’audit d’unification et la feuille de route sont versionnés dans Git.

### Migrations Supabase récentes observées

```text
20261027130657 dispatch_nearest_courier_max_10km
20261027131847 fix_wallet_email_worker_auth
20261027132000 grant_wallet_email_worker_access
20261027162352 restore_live_wallet_payout_contract
20261027200021 product_categories_catalog_sync
20261027200358 grant_category_catalog_read
20261027200956 add_complementary_product_categories
20261029194016 fix_seller_commission_rules_authenticated_read
20261029225524 secure_owner_scoped_wallet_read_access
20261029231952 ensure_wallet_for_approved_seller_shops
20261029233149 align_seller_wallet_type_with_houndevi
20261030010626 include_delivery_commissions_in_admin_dashboard
20261030010641 count_all_recorded_sales_commissions_in_admin_dashboard
20261102103140 automatic_feexpay_payout_ci_channels
20261102104852 wallet_withdrawal_history_owner
20261102105915 admin_withdrawal_history_details
20261104002814 admin_accounting_confirmed_payments_20261104
20261104011520 fix_payout_finalize_admin_authorization
20261104034136 fix_payout_finalize_admin_authorization
20261104040747 remove_obsolete_payout_rpc_overload
```

Les migrations `20261104011520`, `20261104034136` et `20261104040747` sont présentes dans Supabase alors que les fichiers portant ces versions ne figurent pas dans la copie locale inspectée. Elles doivent être récupérées ou documentées comme migrations distantes approuvées avant toute nouvelle migration SQL financière.

**Décision :** ne pas tenter de rejouer ces migrations et ne pas créer de migration compensatoire à ce stade.

## Phase 1 — Rapprochement payout existant

### Résultat : BLOQUÉE — aucune relance effectuée

La demande et la tentative existent dans Supabase :

```text
Demande : 838889b5-c548-462c-853d-288a8adde71d
Tentative : c86786d4-c61d-4ae2-b53c-d03820184206
Montant : 5 000 XOF
Réseau : Moov CI
Bénéficiaire : 0140317901
État demande : processing
État tentative : processing
Nombre de tentatives : 1
Référence fournisseur : absente
Réponse fournisseur persistée : absente
Dernière erreur : absente
```

Le payload persistant contient le callback interne :

```text
c86786d4-c61d-4ae2-b53c-d03820184206
```

Le code de rapprochement exige une référence fournisseur pour interroger FeexPay. Lorsqu’aucune référence n’est disponible, il classe prudemment l’opération en `reconciliation_pending` au lieu d’identifier une transaction arbitraire. Cette protection est correcte.

### Pourquoi aucune action fournisseur n’a été exécutée

Une nouvelle invocation du mode `reconcile` sans référence ne permettrait pas de vérifier le fournisseur. Une invocation du mode `launch` pourrait créer un risque d’appel externe ou de double paiement selon l’état réel chez FeexPay. Elle est donc interdite.

Aucune écriture n’a été effectuée pendant cette phase :

- pas de nouvel appel FeexPay ;
- pas de nouvelle tentative ;
- pas de changement de statut ;
- pas de recrédit ;
- pas de finalisation manuelle ;
- pas de suppression d’historique.

## Action nécessaire pour clôturer la Phase 1

Il faut obtenir dans le tableau FeexPay Sandbox, ou dans son historique API, la référence fournisseur correspondant au callback interne ci-dessus. Ensuite seulement, l’administration pourra utiliser le mode `reconcile` et le backend vérifiera :

- référence identique ;
- montant 5 000 XOF ;
- numéro bénéficiaire correspondant ;
- callback correspondant ;
- statut fournisseur réel.

La Phase 1 sera alors :

- **réussie** si FeexPay répond `SUCCESSFUL` et que la finalisation idempotente est confirmée ;
- **échouée** si FeexPay répond `FAILED` et que le recrédit unique est confirmé ;
- **en attente** si FeexPay répond `PENDING` ;
- **non rapprochable** si aucune transaction ne correspond après vérification du compte Sandbox, de l’environnement et de l’allowlist IP.

## Décision de sécurité

Le payout Live et tout nouveau payout Sandbox restent gelés jusqu’à la clôture de cette tentative. La prochaine action autorisée est une lecture ou une saisie contrôlée de la référence fournisseur, jamais une relance aveugle.
