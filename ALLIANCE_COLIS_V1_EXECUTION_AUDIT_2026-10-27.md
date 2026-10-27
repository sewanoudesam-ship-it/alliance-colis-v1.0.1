# Alliance Colis V1 — Rapport d’exécution de la mission

**Date de contrôle :** 27 octobre 2026, UTC 00:29  
**Environnement :** Supabase Sandbox  
**Commit frontend contrôlé :** `6b1aa61d0012c1cce2d68bfc924c3a69bbefec2c`  
**Périmètre :** FeexPay Payin, webhook, confirmation serveur, fulfillment/livraison, wallet et sécurité ciblée.

## 1. Décision actuelle

Le parcours Payin Sandbox contrôlé est **cohérent sur les données présentes**. Il ne peut toutefois pas être déclaré certifié commercialement ni autoriser le passage en Live : le scénario négatif complet, le payout FeexPay avec retour fournisseur vérifié et une recette E2E indépendante restent à exécuter.

Le statut de lancement demeure **NO-GO pour Live** jusqu’à production de ces preuves.

## 2. FeexPay Payin et webhook

Les fonctions Edge critiques sont actives dans Supabase : `feexpay-create-payment` version 40 et `feexpay-webhook` version 37. Le webhook est public par conception (`verify_jwt=false`) et réalise les contrôles suivants dans le code déployé : référence, montant, `callback_info`, statut fournisseur relu auprès de FeexPay, puis confirmation via `confirm_feexpay_payment`.

La base Sandbox contient actuellement :

- **9 paiements**, tous au statut `paid` ;
- **10 lignes `payment_webhooks`**, toutes `processed=true` ;
- **0 webhook non traité** ;
- **0 `event_key` dupliqué** ;
- **0 référence fournisseur réutilisée dans plusieurs paiements**.

Pour la commande liée à `B2272EC9`, l’historique de statut montre une création locale en `reconciliation_pending`, suivie trois secondes plus tard d’une transition vers `paid` avec la référence FeexPay `2b73b49d-2a4c-48cb-8d2b-4c55eb4cd1c4`. Le callback correspondant est enregistré comme `SUCCESSFUL`, avec le montant `10600` et le `callback_info` égal à l’identifiant de commande.

Cette preuve montre que le mécanisme de rapprochement et d’idempotence fonctionne pour les transactions présentes. Elle ne prouve pas encore les cas d’échec, d’annulation, de timeout, de montant incorrect ou de callback rejoué après une erreur.

## 3. Fulfillment et livraison

La livraison `B2272EC9` a finalement été confirmée côté serveur le 26 octobre 2026 à **19:54:33 UTC** par le client avec `confirmation_method=manual_code`. L’état final contrôlé est :

- livraison : `delivered` ;
- `completed` : `true` ;
- `confirmed_at` et `delivered_at` renseignés au même instant ;
- commande : `delivered`.

Le comportement observé auparavant — coursier affichant encore `in_progress` tandis que le client voyait une autre course livrée — provenait de deux références différentes. Le RPC `customer_confirm_delivery` est bien l’autorité serveur pour clôturer la livraison ; le RPC coursier refuse explicitement une transition directe vers `delivered`.

Les contrôles de cohérence effectués n’ont trouvé aucune livraison `delivered` incomplète, aucune livraison terminée sans paiement payé associé et aucun paiement payé sans livraison associée parmi les lignes contrôlées.

## 4. Wallet et règlement différé

Pour `B2272EC9`, les règles financières sont cohérentes :

- payout coursier : **3 680 FCFA**, statut `paid`, une seule transaction wallet de **3 680 FCFA** ;
- payout vendeur : **5 700 FCFA**, statut `pending`, disponibilité prévue 24 heures après la confirmation ;
- aucune livraison ne présente plusieurs payouts payés du même type dans le contrôle ;
- aucun crédit référencé dupliqué ;
- aucun wallet négatif ;
- aucun payout planifié orphelin.

La règle de crédit utilise une contrainte d’idempotence sur `(wallet_id, reference_id, type)`. C’est une protection importante contre les retries du worker de règlement.

Un retrait wallet existe en Sandbox avec le statut `pending`, montant **400 FCFA**, sans tentative FeexPay créée. Il n’y a donc aucune preuve qu’un payout externe ait été déclenché pour cette demande à l’instant du contrôle.

## 5. Sécurité Supabase

L’audit Supabase signale deux tables RLS activées sans policy : `claim_shop_reserves` et `wallet_email_notifications`. Ce n’est pas une ouverture de données : en l’état, l’absence de policy bloque normalement les accès directs. Il faut néanmoins ajouter des policies explicites ou documenter leur usage strictement serveur afin d’éviter une dépendance implicite au comportement par défaut.

Supabase signale également 77 fonctions `SECURITY DEFINER` exécutables par `authenticated`. Ce résultat est un signal de revue, pas la preuve d’une vulnérabilité généralisée. Les fonctions sensibles contrôlées ici sont différenciées :

- `confirm_feexpay_payment` : exécutable uniquement par `service_role` ;
- `admin_initialize_paid_order_fulfillment` : exécutable par `authenticated`, mais vérifie `is_admin_user()` dans son corps ;
- `customer_confirm_delivery` : exécutable par `authenticated`, avec contrôle de session et de propriété de la livraison ;
- `get_public_referral_campaign_window` : exécutable par `anon` et `authenticated` par conception, car il ne renvoie que la fenêtre publique active. Cette fonction reste à documenter ou à passer en `SECURITY INVOKER` si la lecture publique directe n’est pas indispensable.

L’audit performance signale notamment l’absence d’index sur `wallet_email_notifications.user_id`. Ce point est de priorité performance, non un blocage financier immédiat.

## 6. Validation du dépôt

Le frontend du commit contrôlé passe :

- `npm run lint` : réussi, avec un avertissement React existant dans `AdminSupport.tsx` sur une dépendance `useEffect` manquante ;
- `npm run build` : réussi ;
- tests Deno FeexPay : non exécutés, car Deno n’est pas installé dans le Sandbox actuel.

Les fonctions FeexPay déployées sont présentes et actives. La documentation officielle FeexPay Sandbox reste la référence pour la recette fournisseur : [documentation FeexPay Sandbox](https://docs.feexpay.me/?section=sandbox&version=v2).

## 7. Travaux encore obligatoires avant passage Live

1. Exécuter une matrice Payin Sandbox avec succès, refus, annulation, timeout, callback rejoué, montant incohérent et référence absente.
2. Vérifier pour chaque cas que le fulfillment est créé au maximum une fois et qu’aucun statut `paid` n’est accordé sans vérification fournisseur.
3. Tester le payout Sandbox avec succès, échec, timeout, callback rejoué, référence fournisseur et réconciliation.
4. Ajouter les policies explicites ou une migration documentée pour `claim_shop_reserves` et `wallet_email_notifications`, puis ajouter l’index `wallet_email_notifications.user_id` si la table reste active.
5. Installer Deno ou exécuter la suite de tests Edge dans un environnement CI afin que les contrats FeexPay soient effectivement exécutés, et non seulement présents dans le dépôt.
6. Conserver une preuve horodatée des logs Edge pour au moins un callback entrant et son résultat de traitement.

## Conclusion

Les preuves actuelles démontrent un fonctionnement cohérent du Payin Sandbox, du webhook traité et du règlement interne différé sur les transactions contrôlées. Elles ne suffisent pas encore à lever le NO-GO Live, car la couverture des scénarios négatifs FeexPay, du payout externe et de la recette E2E indépendante n’est pas complète.
