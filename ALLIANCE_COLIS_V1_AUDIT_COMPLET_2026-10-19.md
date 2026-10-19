# Alliance Colis V1 — Audit technique complet

**Date de contrôle :** 19 octobre 2026, 20:13 UTC  
**Projet Supabase contrôlé :** `cyhegnomrlzdbeepfnia`  
**Branche locale contrôlée :** `master`  
**Commit local contrôlé :** `138abe7` (`docs: add Alliance Colis V1 technical report`)  
**Environnement de paiement :** Sandbox FeexPay déclaré par le projet  
**Méthode :** lecture seule pour la base et les fonctions déployées ; aucune donnée métier modifiée pendant cet audit.

## 1. Verdict exécutif

### Statut : NO-GO pour le lancement commercial

Le projet possède une base technique avancée et plusieurs contrôles importants sont présents, mais la validation commerciale n’est pas acquise. Le blocage principal est démontré en production : `https://alliancecolis.com/` sert encore un ancien bundle frontend.

Preuve directe :

- le domaine public charge `/assets/index-DrYeiiKO.js` ;
- le build local du master contrôlé charge `/assets/index-Dk7H7FGv.js` ;
- le fichier public `deployment-marker.txt` indique encore `Source commit: pending-cache-fix`, créé le 16 octobre 2026 ;
- le bundle public ne contient pas les marqueurs `ExternalDelivery`, `PaymentSuccessCard`, `reconciliation_pending`, `geocode-delivery-address` ou `checkout_cart_with_quote` présents dans le build local.

Le domaine répond en HTTP 200 et présente `Cache-Control: no-store, max-age=0, must-revalidate` avec `cf-cache-status: DYNAMIC`. Il ne s’agit donc pas d’une simple preuve de cache navigateur : le contenu servi par le domaine est réellement différent du build local actuel.

## 2. Éléments vérifiés et limites

Les affirmations de ce rapport sont classées ainsi :

- **Vérifié :** résultat direct d’une requête SQL, d’une commande locale ou d’une inspection du déploiement ;
- **Partiel :** le code ou la configuration existe, mais le parcours réel n’est pas démontré de bout en bout ;
- **Non validé :** aucune preuve suffisante dans l’environnement contrôlé.

L’audit n’a pas effectué de paiement réel ni de payout réel. Les secrets FeexPay et Mapbox n’ont pas été affichés ni exportés. La présence fonctionnelle et la cohérence des valeurs secrètes dans le coffre Supabase ne sont donc pas attestées par ce document.

## 3. État du dépôt et qualité de compilation

### Vérifié

- Le clone local est synchronisé avec `origin/master` au commit `138abe7`.
- Le dépôt contient 78 migrations SQL locales.
- La base contient les migrations récentes jusqu’à `20261019095613`, correspondant aux correctifs payout et aux transitions FeexPay.
- Le dépôt contient 17 fonctions Edge locales.
- `npm run lint` frontend : succès.
- `npm run build` frontend : succès.
- Le build produit notamment `PaymentSuccessCard-rspnjaW7.js`, `ExternalDelivery-CsF2HCxI.js`, `paymentService-BgxsnOi8.js` et le bundle principal `index-Dk7H7FGv.js`.
- Le workflow GitHub `Frontend CI` prévoit `npm ci`, lint, build, contrôles Deno, type-check des fonctions FeexPay et tests des guards FeexPay.

### Limite

Le binaire `deno` n’est pas installé dans le Sandbox contrôlé. Les commandes Deno de la CI n’ont donc pas pu être rejouées localement pendant cet audit. Leur présence dans le workflow ne constitue pas à elle seule une preuve d’exécution réussie sur le commit actuel.

## 4. Production frontend

### Vérifié — anomalie critique

Le domaine public n’est pas aligné sur le master actuel.

| Élément | Valeur observée |
|---|---|
| URL | `https://alliancecolis.com/` |
| Réponse | HTTP 200 |
| Bundle public | `/assets/index-DrYeiiKO.js` |
| Bundle local | `/assets/index-Dk7H7FGv.js` |
| Marqueur public | `pending-cache-fix` |
| Date du marqueur public | `2026-10-16T10:43:20Z` |
| Cache HTML | `no-store, max-age=0, must-revalidate` |
| Cloudflare | `cf-cache-status: DYNAMIC` |

Le bundle public ne contient aucun des marqueurs contrôlés pour les fonctions récentes GPS, devis routier, paiement réconcilié et sticker de succès. La version publique ne permet donc pas de valider l’expérience demandée, même si les fichiers locaux sont corrects.

### Action obligatoire

Identifier le projet Cloudflare Pages réellement associé à `alliancecolis.com`, puis lancer un déploiement depuis le commit `138abe7` ou un commit frontend ultérieur contenant le build actuel. Après publication, vérifier que l’index public référence `index-Dk7H7FGv.js` ou le hash issu du nouveau build, et que `deployment-marker.txt` porte le commit réellement publié.

## 5. Base de données — état quantitatif

### Volumes vérifiés

| Table | Lignes |
|---|---:|
| `profiles` | 9 |
| `products` | 1 |
| `orders` | 15 |
| `order_items` | 15 |
| `payments` | 22 |
| `payment_webhooks` | 0 |
| `deliveries` | 9 |
| `delivery_quotes` | 5 |
| `delivery_requests` | 9 |
| `delivery_incidents` | 1 |
| `wallet_withdrawal_requests` | 3 |
| `feexpay_payout_attempts` | 1 |

### Distribution des statuts vérifiée

- `orders` : 7 `delivered`, 1 `in_delivery`, 7 `payment_pending`.
- `payments` : 9 `paid`, 11 `failed`, 2 `pending`.
- `deliveries` : 7 `delivered`, 1 `accepted`, 1 `waiting`.
- `delivery_requests` : 5 `quoted`, 3 `draft`, 1 `waiting`.
- `delivery_quotes` : 5 fournisseurs `mapbox`.
- `wallet_withdrawal_requests` : 1 `paid`, 1 `failed`, 1 `processing`.

## 6. FeexPay paiement client et webhook

### Vérifié

- `public.payment_webhooks` contient exactement **0 ligne**.
- Aucun doublon de `transaction_reference` n’a été trouvé dans `payments`.
- Aucun ordre ne possède plusieurs paiements `paid`.
- Aucun paiement `paid` ne présente `paid_at IS NULL`.
- Aucun paiement `paid` n’est relié à un statut d’ordre hors de la liste post-paiement attendue.
- La fonction Edge `feexpay-webhook` est active, version 33, avec `verify_jwt=false`, ce qui est cohérent avec un callback externe mais impose une authentification métier propre dans le code.
- La fonction Edge `feexpay-create-payment` est active, version 36, avec `verify_jwt=false`; l’authentification doit donc être assurée explicitement dans le code de la fonction.
- La migration d’idempotence webhook existe et la table possède RLS activé ainsi qu’une policy.

### Non validé

L’absence totale de lignes dans `payment_webhooks` prouve qu’aucun callback n’a été enregistré dans la base contrôlée. Elle ne permet pas de conclure que FeexPay n’a jamais envoyé de callback, mais elle empêche de valider :

1. la réception réseau du webhook ;
2. la validation effective du statut fournisseur ;
3. l’idempotence sur un même événement réel ;
4. la transition complète webhook → paiement → commande → fulfillment.

### Risque

Le système peut continuer à confirmer certains paiements par un autre chemin ou par une réconciliation, mais sans ligne webhook il n’existe pas de preuve d’une chaîne asynchrone opérationnelle. En Sandbox, cela doit rester un blocage de validation, pas nécessairement un incident de production déjà démontré.

## 7. FeexPay payout et wallet

### Demande contrôlée

Pour la demande `a383e469-fec4-449a-906d-aa5a690926ea` :

- demande : `processing` ;
- montant : `2 000 FCFA` ;
- réseau : `moov` ;
- `provider_reference` : `NULL` ;
- tentative : `reconciliation_pending` ;
- `attempt_count` : 1 ;
- erreur : `provider_reference_missing` ;
- `processed_at` : `NULL`.

### Conclusion factuelle

Aucune preuve en base ne montre qu’un payout FeexPay a été confirmé ou finalisé pour cette demande. La tentative est en réconciliation en attente et ne possède aucune référence fournisseur. Le payout ne doit donc pas être présenté comme réussi.

### Contrôles positifs

- La table `feexpay_payout_attempts` contient une contrainte de statut et une contrainte de montant positif.
- Les migrations récentes durcissent les transitions `start_feexpay_payout` et `finalize_feexpay_payout`.
- Une seule tentative est reliée à la demande contrôlée ; aucun doublon de tentative n’a été observé pour cet identifiant.

## 8. GPS, Mapbox, devis et itinéraire

### Vérifié

- Les 5 devis existants ont le fournisseur `mapbox`.
- Les contraintes de coordonnées sont présentes sur les tables récentes de devis et de courses.
- Les fonctions Edge `geocode-delivery-address`, `quote-delivery`, `quote-delivery-request`, `calculate-delivery-route` et `calculate-delivery-remaining-route` sont déployées et actives.
- Le calcul serveur du devis et le tarif basé sur la distance sont présents dans le dépôt.

### Anomalies mesurées

- 8 commandes ont des coordonnées de livraison manquantes.
- 3 commandes ont encore les coordonnées placeholder `(0,0)`.
- 9 livraisons ont `route_status = 'not_calculated'`.
- Aucune livraison active ne présente d’origine manquante selon le contrôle exécuté.

Ces anomalies sont des données historiques ou des parcours incomplets ; le contrôle ne permet pas d’affirmer que chaque livraison active récente est cassée. En revanche, elles empêchent de déclarer la qualité GPS globale parfaite.

### Point de schéma à corriger

La contrainte `orders_delivery_coordinates_not_placeholder_check` est présente mais déclarée `NOT VALID`. Elle protège les nouvelles lignes selon le comportement PostgreSQL applicable, mais elle ne certifie pas les anciennes lignes. Les trois lignes `(0,0)` et les huit lignes sans coordonnées doivent être classées, corrigées ou explicitement archivées avant un verdict de qualité de données.

## 9. Fulfillment, dispatch et logistique

### Vérifié

- 9 livraisons existent ; 7 sont `delivered`, 1 `accepted`, 1 `waiting`.
- Le contrôle des livraisons actives sans origine ne remonte aucune ligne.
- Les migrations de résolution d’origine, de présence coursier, de synchronisation de disponibilité et de dispatch sont appliquées.
- Les fonctions de dispatch et de suivi sont présentes dans le schéma et les fonctions Edge de routage sont actives.

### Non validé

Un cycle complet indépendant avec comptes client, vendeur, coursier et administrateur n’a pas été exécuté pendant cet audit. Les transitions métier sont donc **partielles**, non entièrement validées en conditions réelles.

## 10. RLS, privilèges et sécurité

### Couverture RLS vérifiée

La majorité des tables publiques ont RLS activé. Toutefois, les tables suivantes ont RLS activé avec **zéro policy** :

- `delivery_confirmation_tokens` ;
- `scheduled_wallet_payouts` ;
- `wallet_withdrawal_accounts` ;
- `wallet_withdrawal_audit` ;
- `wallet_withdrawal_requests`.

Le fait qu’une table n’ait pas de policy peut être intentionnel si aucun rôle client n’a de droit direct, mais cela doit être documenté et testé. Le contrôle des privilèges montre notamment :

- `anon` n’a pas de `SELECT` direct sur ces tables ;
- `authenticated` a un `SELECT` direct sur `wallet_withdrawal_accounts` et `wallet_withdrawal_requests` malgré l’absence de policy ;
- les insertions directes `anon` et `authenticated` contrôlées sont refusées.

Ces tables wallet exigent une vérification ciblée des droits directs, car l’exposition `SELECT` combinée à une absence de policy dépend fortement des privilèges exacts et du rôle effectif utilisé par PostgREST.

### Alertes Supabase de sécurité vérifiées

Le linter Supabase signale :

1. **3 fonctions `SECURITY DEFINER` exécutables par `anon`** :
   - `get_wallet_financial_summary()` ;
   - `list_wallet_withdrawal_accounts()` ;
   - `schedule_deferred_delivery_payouts()`.
2. **47 fonctions `SECURITY DEFINER` exécutables par `authenticated`**, dont des RPC admin, dispatch, fulfillment et payout.
3. **Protection contre les mots de passe compromis désactivée** dans Supabase Auth.

Le cas le plus critique est `schedule_deferred_delivery_payouts()`: sa définition est celle d’un trigger mais la fonction est toujours exécutable par `anon` et `authenticated`. Même si son corps dépend de `NEW` et ne devrait pas être appelé comme une RPC classique, son exposition publique est inutile et doit être supprimée.

Les fonctions financières qui doivent rester privées au serveur ou à un rôle admin doivent être révoquées explicitement de `PUBLIC`, `anon` et, si nécessaire, `authenticated`, puis accordées uniquement au rôle prévu. Chaque fonction `SECURITY DEFINER` doit aussi être testée avec un JWT client non administrateur.

### Alertes Supabase de performance

Le linter signale notamment :

- 15 clés étrangères sans index couvrant ;
- 51 policies qui réévaluent `auth.*` ligne par ligne au lieu d’utiliser `(select auth.*())` ;
- plusieurs tables de sauvegarde `maintenance_backup` sans clé primaire.

Ces éléments ne sont pas tous des bloqueurs commerciaux immédiats, mais ils doivent être planifiés avant montée en charge.

## 11. Edge Functions déployées

Les fonctions critiques observées comme actives incluent :

- `feexpay-create-payment` v36 ;
- `feexpay-webhook` v33 ;
- `feexpay-create-delivery-payment` v6 ;
- `feexpay-create-payout` v8 ;
- `feexpay-payout-webhook` v5 ;
- `geocode-delivery-address` v6 ;
- `quote-delivery` v6 ;
- `quote-delivery-request` v3 ;
- `calculate-delivery-route` v10 ;
- `calculate-delivery-remaining-route` v5.

Les fonctions de callback externes sont déployées avec `verify_jwt=false`; c’est acceptable uniquement si leur propre vérification de signature/secret, validation de statut et contrôle d’idempotence sont effectifs. La présence du déploiement ne remplace pas un test avec un événement fournisseur réel.

## 12. Risques prioritaires

### P0 — Bloquants avant toute validation commerciale

1. Le frontend public sert un ancien bundle et ne contient pas les fonctionnalités locales GPS, devis, paiement et succès.
2. Aucun webhook FeexPay n’est enregistré dans `payment_webhooks`.
3. Le payout de test est toujours `reconciliation_pending` sans référence fournisseur.
4. Trois fonctions `SECURITY DEFINER` financières sont exécutables par `anon`.
5. La protection Auth contre les mots de passe compromis est désactivée.

### P1 — À traiter avant ouverture élargie

1. Corriger ou classer les 3 coordonnées `(0,0)` et 8 coordonnées manquantes.
2. Recalculer ou expliquer les 9 itinéraires `not_calculated`.
3. Définir explicitement les policies ou les privilèges autorisés pour les tables wallet sans policies.
4. Exécuter le test E2E complet avec comptes distincts et preuve SQL à chaque transition.
5. Vérifier que le webhook payout et la réconciliation sont idempotents sur un même événement répété.

### P2 — Industrialisation

1. Ajouter les index FK signalés.
2. Optimiser les policies avec `(select auth.uid())` ou équivalent.
3. Ajouter une clé primaire aux tables de sauvegarde si elles doivent être interrogées comme tables opérationnelles.
4. Installer ou utiliser Deno dans l’environnement d’audit afin de rejouer localement exactement la CI.

## 13. Plan de sortie du NO-GO

1. Publier le frontend depuis le commit master courant via le projet Cloudflare Pages réellement lié au domaine.
2. Vérifier par HTTP que le hash du bundle public correspond au build local et que le marqueur de déploiement porte le commit publié.
3. Créer un paiement Sandbox FeexPay contrôlé, conserver sa référence et attendre le callback.
4. Vérifier l’apparition d’une ligne dans `payment_webhooks`, puis vérifier la transition idempotente du paiement et de la commande.
5. Répéter le même webhook et démontrer qu’aucun doublon financier n’est créé.
6. Exécuter un payout Sandbox ; ne considérer le payout comme réussi qu’avec référence fournisseur, réponse API conservée et état final cohérent.
7. Révoquer l’exécution `anon` des trois fonctions financières signalées et recontrôler les advisors Supabase.
8. Exécuter un test RLS avec au minimum : anon, client, vendeur, coursier et administrateur.
9. Traiter les données GPS historiques ou les exclure explicitement du périmètre actif avec une justification auditée.
10. Refaire un cycle E2E : recherche adresse → confirmation pin → devis Mapbox → paiement → fulfillment → dispatch → acceptation coursier → livraison → confirmation → wallet.

## 14. Conclusion

Le projet n’est pas dans un état incohérent ou vide : les migrations, fonctions Edge, devis Mapbox et contrôles d’unicité existent réellement, et le frontend local compile avec succès. Cependant, les preuves de production et de base ne permettent pas de déclarer Alliance Colis V1 prête pour le lancement commercial.

Le problème technique actuellement le plus certain et le plus directement observable est le décalage entre le dépôt master et le frontend public. Le deuxième problème certain est l’absence totale de traces dans `payment_webhooks`. Le troisième est l’état non finalisé du payout Sandbox. Enfin, l’audit Supabase révèle des exécutions publiques de fonctions `SECURITY DEFINER` financières qui doivent être durcies avant le passage en Live.

**Décision recommandée : rester en Sandbox et NO-GO jusqu’à clôture des P0 avec preuves reproductibles.**
