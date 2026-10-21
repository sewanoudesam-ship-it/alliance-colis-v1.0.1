# Alliance Colis V1 — Réconciliation Git / Supabase, Phase 1

Date : 21 octobre 2026
Référence Git : `origin/master` / `45d58f4`
Projet Supabase : `cyhegnomrlzdbeepfnia`

## Résultat exécutif

La Phase 1 est terminée en lecture seule. Le schéma de production est actif et les RPC P0 existent, mais une divergence fonctionnelle critique est confirmée : le checkout actuel utilise `public.payments`, alors que l’historique P0 est branché sur `public.payment_transactions`. En production, `payments` contient 22 lignes, tandis que `payment_transactions` et `payment_status_history` contiennent chacun 0 ligne.

La Phase 2 P0.1 ne doit donc pas ajouter un simple backfill aveugle dans `payment_status_history`. Cette table possède une clé étrangère vers `payment_transactions`, et ne peut pas historiser directement les identifiants de `payments`. Le contrat financier doit être corrigé de manière additive et explicite.

Aucune migration, écriture métier ou modification de privilège n’a été appliquée pendant cette phase.

## Inventaire du contrat financier en production

| Objet | Observé | Rôle probable |
|---|---:|---|
| `payments` | 22 lignes | source canonique du checkout actuel |
| `payment_transactions` | 0 ligne | ancien ou autre flux fournisseur, non utilisé par le checkout observé |
| `payment_webhooks` | 1 ligne | événements webhook reçus |
| `payment_status_history` | 0 ligne | historique actuellement non alimenté |
| `feexpay_payout_attempts` | table présente | tentatives de payout fournisseur |
| `wallet_transactions` | 27 lignes | ledger des mouvements internes |
| `wallets` | wallets présents | soldes internes par rôle |

Statuts actuellement présents dans `payments` : 11 `failed`, 9 `paid`, 2 `pending`. Aucun statut n’a été modifié.

## Divergence d’historisation

La migration P0 versionnée crée le trigger `payment_status_history_trigger` sur `payment_transactions` :

```text
AFTER INSERT OR UPDATE OF status ON public.payment_transactions
→ record_payment_transaction_status_history()
```

En production, ce trigger est effectivement présent. Il est donc techniquement actif, mais il ne couvre aucune ligne du flux courant puisque `payment_transactions` est vide.

Le trigger `payment_confirmation_trigger`, le trigger de notification et le trigger de confirmation de stock sont, eux, branchés sur `payments`. Cela confirme que la chaîne métier actuelle passe par `payments` et non par `payment_transactions`.

## Clé étrangère bloquante

La production expose la contrainte suivante :

```text
payment_status_history.payment_id
→ payment_transactions.id
```

Par conséquent, le champ `payment_id` de `payment_status_history` ne peut pas recevoir directement un identifiant issu de `payments` sans modifier le contrat relationnel. Une simple insertion des 22 paiements historiques serait incorrecte et risquerait de créer une incohérence financière.

## RPC P0 observées

Les RPC suivantes existent en production avec les signatures attendues :

- `admin_financial_overview(timestamptz, timestamptz)` ;
- `admin_financial_events(timestamptz, timestamptz, integer, integer)` ;
- `admin_courier_presence_overview()` ;
- `record_payment_transaction_status_history()` ;
- `start_feexpay_payout(uuid)` ;
- `finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)`.

Les RPC admin P0 sont exécutables par `authenticated`, mais refusées à `anon`. Leur implémentation vérifie également l’administrateur actif via `is_admin_user()` pour les agrégats financiers.

## Anomalie de privilèges prioritaire

`trigger_auto_dispatch_new_delivery()` est actuellement `SECURITY DEFINER` et exécutable par `PUBLIC`, donc potentiellement par `anon`.

La fonction est utilisée par un trigger de dispatch automatique. Cette exposition doit être corrigée dans une migration séparée et vérifiée, mais aucune révocation n’a été appliquée pendant la Phase 1 afin de ne pas interrompre le dispatch de production sans test de remplacement.

## Classification des divergences

### Divergences critiques

1. L’historique P0 est branché sur la mauvaise table par rapport au checkout actif.
2. Les 22 paiements actuels ne sont pas historisés.
3. La clé étrangère de l’historique empêche un backfill direct depuis `payments`.
4. `trigger_auto_dispatch_new_delivery()` est exposée à `PUBLIC`.

### Divergences importantes mais non bloquantes

1. La migration P0 Git est nommée `20261021040000_admin_financial_control_p0.sql`, tandis que l’historique Supabase expose `20261021031329_admin_financial_control_p0_v3`.
2. Le hash de migration Git est `908b0e7e81b96d72e9f256b8ee1c081d34b2b4f98c1961f2711feb0a30f2e41b` ; le contenu exact de la migration appliquée sous le suffixe `v3` doit être comparé via ses fonctions et grants avant toute réapplication.
3. Les advisors signalent 5 tables RLS sans policy détectée, 54 fonctions `SECURITY DEFINER` accessibles à `authenticated`, la protection des mots de passe compromis désactivée, 15 foreign keys non indexées et 51 policies à optimiser.

## Décision technique pour P0.1

Le correctif ne doit pas supprimer `payment_transactions` ni casser les anciennes fonctions FeexPay. La solution recommandée est une migration additive qui :

1. représente explicitement la source du paiement historique ;
2. permet d’historiser le flux `payments` sans violer la clé étrangère existante ;
3. conserve la compatibilité avec `payment_transactions` ;
4. ajoute une référence de transition idempotente ;
5. distingue les transitions locales des statuts fournisseur ;
6. protège contre les doublons de webhook et les doubles effets métier ;
7. permet au dashboard admin de rapprocher paiement, webhook, commande/livraison et wallet.

La forme exacte — table événementielle unifiée ou extension additive de l’historique existant — doit être arrêtée après lecture des fonctions FeexPay et de leurs écritures réelles. Cette décision ne doit pas être remplacée par une migration automatique.

## Critère de sortie Phase 1

La Phase 1 est documentée, mais son critère de sortie opérationnel est **non validé** tant que les quatre divergences critiques ne sont pas traitées ou explicitement acceptées dans le dossier de décision P0.1.

Le statut paiement réel reste **NO-GO**.
