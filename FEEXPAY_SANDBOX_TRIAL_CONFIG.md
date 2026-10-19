# Configuration d’essai FeexPay Sandbox — Alliance Colis V1

Cette configuration est destinée à un essai Sandbox contrôlé. Elle ne doit pas être utilisée pour un paiement réel.

## 1. Variables Supabase Edge Functions

Dans **Supabase → Project Settings → Edge Functions → Secrets**, vérifier ou créer les noms suivants :

```text
FEEXPAY_ENVIRONMENT=sandbox
FEEXPAY_BASE_URL=https://sandbox-api.feexpay.me
FEEXPAY_API_KEY=<clé privée Sandbox FeexPay>
FEEXPAY_SHOP_ID=<Shop ID public du même compte Sandbox>
FEEXPAY_NETWORKS=mtn_ci,moov_ci,orange_ci,wave_ci
```

`FEEXPAY_API_KEY` ne doit jamais être ajoutée au dépôt Git, au frontend, dans Cloudflare Pages ou dans un message. La clé doit être celle du tableau de bord **Sandbox** et doit commencer par le format de clé Sandbox attendu par FeexPay.

Le `FEEXPAY_SHOP_ID` doit provenir du même compte FeexPay Sandbox que la clé. Une clé d’un compte et un Shop ID d’un autre compte provoquent des erreurs difficiles à interpréter.

Le code utilise explicitement `FEEXPAY_BASE_URL` lorsqu’elle est définie. Cette variable est donc recommandée même si la détection automatique par préfixe de clé existe encore.

`FEEXPAY_NETWORKS` est une liste séparée par des virgules. Les quatre valeurs doivent être écrites exactement ainsi : `mtn_ci,moov_ci,orange_ci,wave_ci`. Le frontend permet ensuite de sélectionner le réseau au moment du Payin. L’ancien secret singulier `FEEXPAY_NETWORK` reste accepté pour compatibilité, mais `FEEXPAY_NETWORKS` est prioritaire.

## 2. URLs à déclarer dans FeexPay Sandbox

Dans le tableau de bord FeexPay Sandbox, déclarer les deux endpoints suivants selon les événements disponibles dans le compte :

### Payin commande et livraison

```text
https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-webhook
```

Événements attendus : paiement en attente, accepté, refusé et annulé, selon les noms proposés par FeexPay.

### Payout Moov

```text
https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-payout-webhook
```

Événements attendus : payout accepté, refusé ou en attente.

Les endpoints webhook sont publics par nécessité technique, mais ils ne font pas confiance au payload reçu seul. Ils recherchent la transaction, vérifient la référence, le montant et relisent le statut auprès de l’API FeexPay avant toute confirmation ou tout remboursement.

## 3. Parcours de test Payout

1. Se connecter avec un compte vendeur ou coursier disposant d’un wallet.
2. Ouvrir **Portefeuille**.
3. Configurer un compte Mobile Money Moov Sandbox.
4. Définir le PIN wallet à cinq chiffres si cela n’a pas encore été fait.
5. Demander un retrait Sandbox d’un petit montant de test.
6. Ouvrir le centre administrateur **Retraits**.
7. Passer la demande en **En traitement**.
8. Cliquer sur **Lancer Payout FeexPay**.
9. Vérifier la réponse affichée :
   - `PENDING` ou `reconciliation_pending` : ne pas relancer le retrait ; attendre le statut fournisseur ;
   - `SUCCESSFUL` : vérifier la référence FeexPay et le compte Moov Sandbox ;
   - `FAILED` : vérifier que le montant réservé est remboursé une seule fois ;
   - réponse inconnue ou timeout : la demande doit rester en rapprochement, jamais être marquée payée.

## 4. Contrôles obligatoires pendant l’essai

- Ne pas utiliser le bouton manuel **Confirmer payé** pour simuler une réussite FeexPay.
- Ne pas effectuer de test avec une clé Live.
- Ne pas réutiliser une référence FeexPay sur une autre demande.
- Rejouer un même webhook uniquement pour vérifier l’idempotence ; il ne doit pas créer un second remboursement.
- Vérifier les journaux Supabase des fonctions `feexpay-create-payout` et `feexpay-payout-webhook`.
- Vérifier la ligne `feexpay_payout_attempts` associée à la demande et son statut final.
- Supprimer ensuite les seules données de test créées pour l’essai, après export des références et des résultats. Ne jamais supprimer les journaux financiers de production.

## 5. Vérification avant le premier clic

La configuration est prête lorsque les conditions suivantes sont vraies :

- les cinq variables Sandbox sont présentes dans les secrets Supabase ;
- `FEEXPAY_BASE_URL` pointe vers `https://sandbox-api.feexpay.me` ;
- le Shop ID correspond à la clé Sandbox ;
- le webhook Payin et le webhook Payout sont actifs dans FeexPay ;
- les Edge Functions `feexpay-create-payout` et `feexpay-payout-webhook` sont `ACTIVE` ;
- la demande de retrait est en statut `processing` avant le lancement du Payout.

Le code et les RPC Payout sont déjà publiés sur `master`. Aucune clé secrète n’est stockée dans ce fichier.
