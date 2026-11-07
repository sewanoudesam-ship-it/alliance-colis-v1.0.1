# Alliance Colis V1 — Rapport final de boucle GO Live

**Date :** 7 novembre 2026  
**Projet Supabase Sandbox audité :** `cyhegnomrlzdbeepfnia`  
**Méthode :** audit → correction ciblée → re-audit  
**Données financières :** aucune demande FeexPay, tentative payout ou écriture wallet modifiée.

## Verdict

### Verdict technique Sandbox : GO

La correction ciblée a été appliquée puis vérifiée. Aucun blocage critique actif n’a été démontré dans le périmètre contrôlé des fonctions `SECURITY DEFINER`, des wallets, des payouts, de la confirmation de livraison et du contrôle d’accès anonyme.

### Verdict Live commercial : GO conditionnel

Le système peut passer à la préparation Live, mais l’activation commerciale finale doit rester conditionnée à la vérification explicite de l’environnement Live, des secrets Live, du webhook FeexPay Live et d’un test de bout en bout contrôlé. Il serait incorrect de déclarer que ces éléments sont déjà validés alors que l’audit réalisé porte sur le Sandbox.

## Blocage trouvé et correction appliquée

L’audit avait identifié `get_public_referral_campaign_window()` comme fonction `SECURITY DEFINER` exécutable par `anon`. L’inspection du code frontend a démontré que cette fonction n’est pas utilisée : le frontend appelle `list_current_referral_campaigns()`, dont l’accès anonyme était déjà révoqué.

Correction appliquée dans Supabase :

```sql
REVOKE EXECUTE
ON FUNCTION public.get_public_referral_campaign_window()
FROM anon;
```

La correction est également enregistrée dans la migration :

`20261107203600_revoke_anon_referral_campaign_window_execute.sql`

## Re-audit après correction

La fonction `get_public_referral_campaign_window()` possède désormais uniquement les accès `postgres` et `authenticated`. Aucune fonction `SECURITY DEFINER` n’est encore exécutable par `anon` dans le contrôle réalisé.

Le frontend continue d’utiliser `list_current_referral_campaigns()`, qui est une fonction `SECURITY INVOKER` accessible à `authenticated`. Le parcours de parrainage authentifié n’a donc pas été cassé.

Les compteurs métier contrôlés avant et après correction sont restés cohérents :

| Indicateur | Valeur après correction |
|---|---:|
| Demandes de retrait | 14 |
| Tentatives FeexPay payout | 9 |
| Transactions wallet | 47 |
| Livraisons | 12 |

Aucune modification financière n’a été observée.

## Contrôles de sécurité confirmés

Les fonctions financières contrôlées disposent de protections d’identité et d’intégrité adaptées : `create_wallet_withdrawal_v2` utilise le wallet de l’utilisateur authentifié, vérifie le PIN, le solde et la clé d’idempotence ; `review_wallet_withdrawal` exige un administrateur et verrouille la demande ; `start_feexpay_payout_automatic` vérifie que l’utilisateur est propriétaire du wallet ; `finalize_feexpay_payout` limite les transitions, contrôle la référence fournisseur et empêche les remboursements répétés.

La confirmation de livraison exige que l’utilisateur soit le client associé, vérifie le token lorsque la confirmation est faite par QR ou code manuel, verrouille la livraison et rend la transition idempotente si elle est déjà livrée.

Les fonctions `admin_*` accessibles à `authenticated` vérifient `is_admin_user()`. `admin_set_profile_role` n’est pas exécutable par `authenticated` et reste limité à `postgres`.

Les webhooks FeexPay payout exigent un header d’autorisation configuré, vérifient l’environnement, la référence, le callback, le montant, le téléphone et le statut fournisseur avant toute finalisation.

## Alerte Supabase restante

L’Advisor Supabase continue de signaler 82 fonctions `SECURITY DEFINER` exécutables par `authenticated`. Ce signal est générique et inclut les RPC métier nécessaires au fonctionnement de l’application, notamment les fonctions de checkout, livraison, wallet, vendeur, coursier et administration.

L’audit ciblé a confirmé que les fonctions administratives contrôlées exigent `is_admin_user()` et que les fonctions wallet contrôlées délèguent à `wallet_current_user_wallet()` fondé sur `auth.uid()`. Révoquer en bloc l’accès `authenticated` casserait les parcours métier et ne serait pas une correction professionnelle.

Cette alerte doit être traitée comme un point de gouvernance et de revue continue, pas comme une preuve d’exploitation. Les fonctions qui ne sont pas nécessaires au frontend doivent toutefois être retirées de l’API exposée lors d’un prochain lot dédié, après inventaire d’usage.

## Conditions obligatoires avant activation Live

Le verdict technique Sandbox est GO. Pour convertir le verdict en GO Live définitif, les contrôles suivants doivent produire une preuve datée dans l’environnement Live :

1. `FEEXPAY_ENVIRONMENT=production` et clé FeexPay Live cohérente avec l’environnement.
2. URL FeexPay Live exacte et testée.
3. `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION` présente dans le secret manager Live, sans révéler sa valeur.
4. URL webhook FeexPay Live configurée côté fournisseur.
5. Test de paiement Live contrôlé avec un faible montant et preuve du callback.
6. Vérification du passage paiement → commande → fulfillment → livraison.
7. Vérification d’une confirmation de livraison et d’un seul crédit wallet coursier.
8. Vérification de la procédure de retour arrière et des sauvegardes.
9. Vérification finale des journaux et absence d’erreur critique.

## Conclusion

La boucle demandée a été exécutée avec une correction réelle et une revalidation complète du blocage identifié. Le Sandbox est **GO technique**. Le lancement commercial est **GO conditionnel pour la préparation Live**, mais ne doit pas être annoncé comme définitivement GO tant que les preuves propres à Live et le test de bout en bout Live ne sont pas disponibles.
