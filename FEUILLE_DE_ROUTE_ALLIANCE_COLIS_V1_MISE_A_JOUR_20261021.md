# Alliance Colis V1 — Feuille de route mise à jour

**Date de référence :** 21 octobre 2026  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Référence Git :** `origin/master` — dernier commit vérifié `65604212ea1ea7566f6955d5117e0e0afccd7f9a`  
**Environnement paiement :** FeexPay Sandbox  
**Décision commerciale :** NO-GO pour paiement réel et ouverture complète

## 1. État livré

### Phase 0 — Point de retour et inventaire : TERMINÉE

Le point de retour P0 est publié sous le tag `v1-p0-baseline-20261021`, attaché au commit `45d58f4`. L’inventaire Git, Supabase et Cloudflare a été documenté et fusionné sur `master` par la PR #60.

Le domaine public répond en HTTP 200 sur `/`, `/admin` et `/reset-password`. Le smoke test Cloudflare est passé après le commit `6560421`. Le bundle public reste `index-DeZG_u6R.js` / `index-Ck8GR_gI.css`, ce qui est cohérent avec une mise à jour documentaire sans changement frontend. Cloudflare ne publie pas le commit source dans la réponse HTTP ; la correspondance exacte commit-build reste donc à confirmer depuis l’historique Cloudflare.

### Phase 1 — Réconciliation Git/Supabase : DIAGNOSTIC TERMINÉ, DURCISSEMENT DISPATCH APPLIQUÉ

Le diagnostic a confirmé que le checkout actuel écrit dans `public.payments`, tandis que `payment_transactions` est vide. La migration P0 historique initiale ciblait donc le mauvais flux pour les paiements courants.

Le risque de privilège sur `trigger_auto_dispatch_new_delivery()` a été traité par une migration additive. La fonction reste `SECURITY DEFINER` pour son exécution interne par le trigger, mais son exécution API `anon` et `authenticated` est désormais révoquée.

La migration de production est `revoke_public_dispatch_trigger_execute` (version Supabase `20261021035547`). Le trigger `deliveries_auto_dispatch_new` est toujours actif. Après application : 1 livraison active, 2 lignes de présence coursier et 0 offre orpheline ouverte ont été observées ; aucun trigger n’a été supprimé ni désactivé.

### Phase 2 P0.1 — Historique canonique et rapprochement : APPLIQUÉE

La migration `payment_canonical_history_p01` a été appliquée en production puis versionnée par la PR #61.

Elle a ajouté :

- `payment_event_history`, directement lié à `payments` ;
- un backfill idempotent de 22 états de paiement ;
- un trigger sur les insertions et transitions de statut de `payments` ;
- la RPC admin `admin_payment_reconciliation` ;
- une clé d’événement unique pour éviter les doublons ;
- une protection RLS sans lecture directe par `anon` ou `authenticated`.

Preuves après migration : `payments = 22`, `payment_event_history = 22`, `payment_transactions = 0`, `payment_status_history = 0`, `wallet_transactions = 27`. Aucun montant, wallet ou statut existant n’a été réécrit.

## 2. Priorité immédiate — stabilisation P0

### Étape P0-A — Vérifier le déploiement public du commit `6560421` : SMOKE TEST PASSÉ

**Objectif :** confirmer que Cloudflare sert la version contenant la migration et les éventuelles interfaces actuelles.

À vérifier :

1. commit de build Cloudflare ;
2. hash des bundles publics ;
3. accès `/admin` ;
4. absence d’erreur JavaScript ;
5. disponibilité des RPC admin attendues ;
6. propagation du domaine canonique.

**Résultat :** HTTP 200 sur le domaine canonique, `/admin` et `/reset-password`, bundle public stable et propagation Cloudflare active. La preuve du commit source du build nécessite encore la lecture de l’historique de déploiement Cloudflare.

### Étape P0-B — Fermer l’exposition publique du dispatch : TERMINÉE

**Objectif :** retirer l’exécution `PUBLIC` de `trigger_auto_dispatch_new_delivery()` sans casser les triggers PostgreSQL.

Procédure obligatoire :

1. vérifier que la fonction est uniquement appelée par son trigger interne et les voies serveur autorisées ;
2. créer une migration additive avec préconditions ;
3. révoquer `EXECUTE` à `PUBLIC` et `anon` ;
4. conserver uniquement les droits nécessaires ;
5. vérifier le heartbeat, le dispatch, la rotation des offres et l’acceptation coursier ;
6. documenter le post-test en production.

**Résultat :** `anon_execute = false`, `authenticated_execute = false`, trigger PostgreSQL actif (`tgenabled = O`). Les indicateurs dispatch sont restés stables après migration. Un test E2E de création de livraison reste à faire avec une nouvelle donnée de test isolée.

### Étape P0-C — Vérifier la RPC de rapprochement

**Objectif :** prouver que `admin_payment_reconciliation` respecte l’isolation admin et retourne les 22 paiements avec leur historique.

Tests :

- admin actif : accès autorisé ;
- utilisateur authentifié non admin : refus ;
- anon : refus ;
- pagination `limit/offset` ;
- période invalide : refus ;
- idempotence de lecture ;
- correspondance historique/webhook ;
- aucun secret dans le résultat.

## 3. Phase 3 — Interface admin de rapprochement

**Statut :** à développer sur branche distante frontend.

Le dashboard admin doit afficher :

- référence interne ;
- référence FeexPay ;
- montant ;
- statut local ;
- date de paiement ;
- nombre d’événements historiques ;
- nombre de webhooks ;
- dernière transition ;
- état `tracked`, `pending_review` ou `needs_review` ;
- lien vers la commande ou la demande de livraison.

Les changements frontend devront être :

1. créés depuis `origin/master` ;
2. développés sur une branche distante ;
3. validés par build, lint et tests fonctionnels ;
4. fusionnés automatiquement après validation CTO conformément à la délégation active ;
5. suivis jusqu’à propagation Cloudflare.

Aucune modification frontend ne doit être appliquée directement dans la production Supabase.

## 4. Phase 4 — Certification Payin FeexPay Sandbox

**Dépendances :** P0-A, P0-C et interface de rapprochement minimale.

Scénarios obligatoires :

| Scénario | Résultat attendu |
|---|---|
| Payin accepté | `pending → paid`, webhook historisé, fulfillment unique |
| Payin refusé | `failed`, aucun fulfillment, aucun wallet crédité |
| Payin annulé | `cancelled`, aucun fulfillment |
| Webhook rejoué | doublon ignoré, aucun second effet métier |
| Réponse ambiguë | `reconciliation_pending`, aucune réussite automatique |
| Montant incohérent | refus contrôlé, anomalie visible |
| Référence absente | attente de rapprochement, aucune confirmation aveugle |

Chaque test doit conserver la référence de scénario, l’heure, la réponse HTTP, le statut local, le statut fournisseur et les preuves SQL minimales.

## 5. Phase 5 — Certification E2E L1

Parcours à exécuter avec des comptes de test isolés :

```text
client
→ panier multi-boutiques
→ devis serveur
→ commande
→ Payin Sandbox
→ préparation par article
→ regroupement entrepôt
→ validation admin
→ dispatch
→ acceptation coursier
→ collecte entrepôt
→ livraison
→ QR ou code manuel client
→ confirmation client
→ delivered
→ règlements différés
```

Règle métier non négociable : pour L1, l’origine est l’entrepôt Alliance Colis. Les coordonnées des boutiques ne doivent pas influencer le départ d’une livraison L1 groupée.

Contrôles :

- chaque article validé par sa boutique ;
- aucun double fulfillment ;
- aucune clôture par le coursier ;
- QR et code manuel à usage unique ;
- confirmation uniquement par le client ;
- un seul split financier ;
- règlements différés idempotents ;
- GPS visible côté client pendant la mission.

## 6. Phase 6 — Certification L2 et L3

### L2 — Course externe

Vérifier l’origine saisie, la destination, le devis serveur, le numéro à débiter, le paiement séparé, le dispatch, le GPS, la confirmation client et le règlement.

### L3 — Boutique vers client

Vérifier que l’origine est exclusivement la boutique émettrice, que le devis repose sur la distance routière serveur, que les coordonnées `0,0` sont rejetées, puis exécuter paiement, dispatch, GPS, confirmation et settlement.

Règle métier non négociable : L3 utilise la boutique comme origine. L1 utilise l’entrepôt comme origine.

## 7. Phase 7 — Certification Payout FeexPay Moov CI Sandbox

Scénarios :

1. payout réussi avec référence fournisseur et statut `SUCCESSFUL` ;
2. payout échoué avec remboursement unique ;
3. timeout en `reconciliation_pending` ;
4. webhook ou notification rejoué sans double finalisation ;
5. référence absente refusée ;
6. aucune relance externe automatique après incertitude.

Le système ne doit jamais afficher « Moov crédité » sans preuve fournisseur `SUCCESSFUL`.

## 8. Phase 8 — Sécurité et RLS

À réaliser avant tout passage Live :

- matrice multi-comptes client, vendeur, coursier, admin ;
- refus des lectures croisées ;
- refus des mutations wallet directes ;
- revue de chaque fonction `SECURITY DEFINER` ;
- `search_path` fixé ;
- protection contre le double clic et les rejeux ;
- contrôle des secrets Git et du bundle frontend ;
- activation de la protection Supabase contre les mots de passe compromis ;
- résolution des cinq tables RLS sans policy, avec décision documentée pour les tables strictement service-role ;
- traitement des advisors d’index et policies par priorité, sans refactor massif risqué.

## 9. Phase 9 — Sauvegarde, restauration et exploitation

Préparer et tester :

- sauvegarde logique sans secrets ;
- restauration isolée ;
- vérification des migrations, RPC, RLS et Cron ;
- rollback Cloudflare ;
- alerte paiement bloqué ;
- alerte webhook absent ;
- alerte payout sans référence ;
- alerte wallet négatif ;
- alerte GPS obsolète ;
- runbooks pour paiement, payout, coursier invisible, rollback et incident sécurité.

## 10. Passage Live — décision finale

Le passage Live reste interdit jusqu’à preuve de toutes les conditions suivantes :

- Payin Sandbox accepté, refusé, annulé et ambigu ;
- webhook Payin idempotent ;
- historique financier rapprochable ;
- E2E L1 terminé ;
- E2E L2 terminé ;
- E2E L3 terminé ;
- Payout Moov Sandbox terminé ;
- QR et code manuel testés ;
- wallets et settlements idempotents ;
- RLS multi-comptes validée ;
- secrets contrôlés ;
- sauvegarde et restauration testées ;
- alertes actives ;
- rollback prêt ;
- données de test isolées ou nettoyées ;
- décision formelle `GO` signée.

## 11. Ordre d’exécution mis à jour

```text
P0-A Cloudflare public
→ P0-B sécurité dispatch
→ P0-C test RPC rapprochement
→ Phase 3 dashboard admin rapprochement
→ Phase 4 Payin Sandbox
→ Phase 5 E2E L1
→ Phase 6 L2/L3
→ Phase 7 Payout Moov Sandbox
→ Phase 8 RLS et SECURITY DEFINER
→ Phase 9 sauvegarde/restauration et observabilité
→ Phase 10 Go/No-Go Live
```

**Décision actuelle : NO-GO maintenu.** Aucun paiement réel, retrait réel ou activation de clé FeexPay Live ne doit être effectué avant la décision finale fondée sur les preuves archivées.
