# Alliance Colis V1 — État de conformité et plan de reprise

**Date de revue :** 17 octobre 2026
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`
**Branche :** `master`
**Commit frontend courant :** `d789a34`
**Projet Supabase :** `cyhegnomrlzdbeepfnia`
**Statut Supabase :** `ACTIVE_HEALTHY`
**Décision actuelle :** **NO-GO pour déclaration V1 certifiée**

## 1. Synthèse exécutive

Le socle frontend est compilé, linté et optimisé. Le dépôt est synchronisé avec `origin/master`. La performance de chargement a été traitée dans le commit `d789a34`.

La certification métier reste bloquée par des contrôles backend et opérationnels non démontrés en production. Le premier blocage traité dans cette reprise est une exposition de sécurité confirmée : les fonctions `public.sync_order_fulfillment_state(uuid)` et `public.touch_order_item_fulfillment_updated_at()` sont exécutables par `anon` et `authenticated`, alors qu’elles sont destinées aux triggers et aux appels internes de fulfillment.

Une migration additive corrective a été préparée mais **n’a pas encore été appliquée** en production.

## 2. Matrice de conformité actuelle

| Domaine | État | Preuve / constat | Action de sortie |
|---|---|---|---|
| Build frontend | Conforme | Build Node 24 réussi | Conserver dans chaque PR |
| Lint frontend | Conforme | ESLint réussi | Conserver dans chaque PR |
| Performance frontend | Conforme localement | Assets WebP, lazy-loading QR, cache versionné | Vérifier sur URL publique |
| Synchronisation Git | Conforme | `master` = `origin/master` au commit `d789a34` | Revue normale |
| Fonctions fulfillment internes | Bloqué sécurité | Production : `anon_execute=true`, `authenticated_execute=true` | Appliquer migration additive et recontrôler ACL |
| Tarif serveur | À certifier | Fonctions et règle présentes dans le dépôt | Test de distances et preuve en base |
| Devis Mapbox | À certifier | La table `delivery_quotes` doit contenir des preuves récentes | Exécuter un scénario contrôlé |
| Webhook FeexPay | À certifier | Idempotence codée, exécution réelle non démontrée | Test Sandbox contrôlé |
| L1 | À certifier | Parcours codé, recette bout en bout absente dans ce cycle | Recette L1 complète |
| L2 | À certifier | `delivery_requests`, devis, paiement et fulfillment présents dans le code | Vérifier une livraison L2 créée après paiement |
| L3 | À certifier | Contrat `origin_shop_id` et géolocalisation présents | Tester avec boutique active réelle |
| Historique commandes | À certifier | Requêtes détail présentes avec relations imbriquées | Tester anciennes commandes et relations nulles |
| GPS coursier | À certifier | Fonctions et UI présentes, preuve de production à compléter | Tester présence, stale, route restante et RLS |
| Dispatch | À certifier | RPC de dispatch présentes | Vérifier client/coursier interdits, admin autorisé |
| Coordonnées historiques | Bloqué données | L’audit précédent signale des lignes `0,0` ou nulles | Classer les historiques, ne pas recalculer sans décision métier |
| Payout | Bloqué métier/fournisseur | Contrainte IP fixe FeexPay non résolue | Documenter alternative ou traitement manuel V1 |

## 3. Bloc P0 préparé : fermeture de l’exposition SQL

Migration préparée :

```text
supabase/migrations/20261017170000_revoke_public_fulfillment_trigger_functions.sql
```

Elle révoque l’exécution directe pour `PUBLIC`, `anon` et `authenticated` sur :

- `sync_order_fulfillment_state(uuid)` ;
- `touch_order_item_fulfillment_updated_at()`.

La logique métier n’est pas modifiée. Les triggers et les fonctions `SECURITY DEFINER` propriétaires continuent leur fonctionnement interne. La migration est additive et réversible par une migration de restauration des droits, si une procédure de rollback le requiert.

### Vérification de production effectuée avant migration

Requête de lecture seule sur le projet Supabase :

```text
sync_order_fulfillment_state(uuid)
anon_execute = true
authenticated_execute = true

 touch_order_item_fulfillment_updated_at()
anon_execute = true
authenticated_execute = true
```

Après application, la même requête doit retourner `false` pour `anon_execute` et `authenticated_execute` sur les deux fonctions.

## 4. Ordre professionnel de reprise

### P0-A — Sécurité SQL

1. [ ] Faire relire la migration `20261017170000_revoke_public_fulfillment_trigger_functions.sql`.
2. [ ] Appliquer la migration sur l’environnement contrôlé ou la branche Supabase de test.
3. [ ] Vérifier que le trigger de paiement et la mise à jour vendeur fonctionnent toujours.
4. [ ] Vérifier les ACL après migration.
5. [ ] Appliquer en production seulement après preuve de test.

### P0-B — Certification L2/L3

1. [ ] Créer une demande L2 contrôlée.
2. [ ] Obtenir et persister le devis serveur.
3. [ ] Payer en Sandbox.
4. [ ] Vérifier `payer_phone` et `recipient_phone`.
5. [ ] Vérifier la création effective de `deliveries` après paiement confirmé.
6. [ ] Répéter avec L3 et boutique réelle géolocalisée.
7. [ ] Vérifier que le client ne peut pas dispatcher.

### P0-C — Non-régression L1 et historique

1. [ ] Exécuter le parcours L1 complet.
2. [ ] Vérifier stock, total, paiement, fulfillment et dispatch.
3. [ ] Ouvrir une commande récente.
4. [ ] Ouvrir une commande historique sans livraison active.
5. [ ] Tester paiement nul, livraison nulle et lignes incomplètes.
6. [ ] Archiver les preuves de recette.

## 5. Règles de déploiement pour la suite

- [ ] Ne pas appliquer une migration directement sans vérifier les migrations déjà présentes.
- [ ] Ne pas recalculer les anciennes livraisons automatiquement.
- [ ] Ne pas modifier un tarif historique confirmé.
- [ ] Ne pas déclarer L2 ou L3 certifié sur la seule présence d’un écran.
- [ ] Ne pas pousser une modification métier sur `master` sans build, lint, revue SQL et plan de rollback.
- [ ] Utiliser Node 24 pour tous les builds frontend.
- [ ] Conserver une preuve de chaque résultat de test.

## 6. Décision de certification

**Statut actuel :** `NO-GO — sécurité et recettes opérationnelles à compléter`
**Prochain jalon recommandé :** migration de révocation des droits, test de fulfillment L1, puis certification contrôlée L2/L3.
**Aucune déclaration V1 certifiée avant :** preuve SQL corrigée, preuves de paiement/webhook, livraisons L2/L3 créées après paiement et non-régression L1 validée.
