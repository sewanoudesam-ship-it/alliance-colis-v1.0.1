# ALLIANCE COLIS V1 — MISE À JOUR OPÉRATIONNELLE

## ADDENDUM PRIORITAIRE — 7 NOVEMBRE 2026, 00:16 UTC

**Dernier contrôle payout :** demande `63642150-fbfd-4103-be59-54a518f7af5b`  
**Montant :** 6 000 XOF  
**Réseau :** Wave CI  
**Téléphone contrôlé :** suffixe `7900`  
**Création :** 7 novembre 2026 à 00:13:32 UTC  
**Statut demande :** `pending`  
**Tentative FeexPay :** aucune  
**Référence fournisseur :** aucune

### Diagnostic confirmé

Le montant a été correctement réservé dans le wallet par une seule transaction ledger de type `debit`, pour 6 000 XOF. Aucun double débit, aucune tentative FeexPay, aucun audit `processing` et aucun remboursement n’ont été observés.

L’Edge Function `feexpay-create-payout` a bien été appelée, mais a répondu HTTP `409`. Les logs PostgreSQL identifient précisément l’erreur `payout_network_not_supported` dans `start_feexpay_payout_automatic`.

La définition SQL Live contient encore la restriction suivante :

```sql
IF v_request.network <> 'moov' THEN
  RAISE EXCEPTION 'payout_network_not_supported';
END IF;
```

La fonction SQL de production n’est donc pas alignée avec l’Edge Function version 21, qui sait désormais router MTN CI, Moov CI et Wave CI. Le blocage est côté contrat RPC Supabase, avant tout appel sortant FeexPay. Il ne s’agit pas d’un problème d’IP fixe, de DNS, de TLS ou de connectivité fournisseur.

### État opérationnel mis à jour

```text
Création demande Wave       = PASS
Réservation wallet          = PASS
Lancement automatique       = BLOQUÉ PAR RPC LIVE
Tentative FeexPay           = NON CRÉÉE
Appel fournisseur           = NON EFFECTUÉ
Remboursement               = NON EFFECTUÉ
Double débit                = NON CONSTATÉ
Edge Function version       = 21 / ACTIVE
Frontend CI                 = PASS
Déploiement FeexPay         = PASS
Migration RPC multi-réseau = NON ALIGNÉE EN LIVE
```

### Décision de sécurité

Ne pas relancer la demande `63642150…`, ne pas créer une deuxième demande et ne pas marquer le retrait comme payé. Les 6 000 XOF restent réservés tant qu’une correction RPC contrôlée ou une procédure de remboursement idempotente n’a pas été validée.

### Prochaine séquence obligatoire

1. Effectuer un backup production frais avant toute mutation SQL financière.
2. Comparer la migration `20261102103140_automatic_feexpay_payout_ci_channels` au corps réel de `start_feexpay_payout_automatic`.
3. Préparer une migration additive minimale autorisant uniquement `mtn`, `moov` et `wave`, avec conservation du verrouillage, de l’idempotence et de l’audit système.
4. Vérifier le contrat de normalisation du numéro Wave avant application.
5. Appliquer la migration uniquement après validation du backup et contrôle de réversibilité.
6. Vérifier que la demande existante reste intacte et qu’aucun second ledger n’est créé.
7. Traiter séparément le retrait `63642150…` par rapprochement contrôlé ; ne pas le relancer automatiquement.
8. Effectuer ensuite un nouveau test Wave distinct, avec un montant minimal convenu, uniquement après confirmation de la correction RPC.

**Statut global après cet addendum : NO-GO payout multi-réseaux maintenu.**

---

**Date de mise à jour :** 6 novembre 2026, 23:13 UTC  
**Document de référence :** feuille de route applicable du 6 novembre 2026  
**Statut global :** **NO-GO Live financier maintenu**  
**Fournisseur :** FeexPay Sandbox uniquement  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`

> Cette mise à jour est prioritaire sur toute information antérieure contradictoire dans le document. L’historique est conservé ci-dessous ; aucune donnée financière historique n’est supprimée.

## 1. Résultats nouveaux confirmés

Le correctif d’autorisation de `finalize_feexpay_payout` a été appliqué après confirmation `BACKUP_PRODUCTION=PASS`. La RPC accepte désormais le contexte système contrôlé tout en restant interdite à `anon` et `authenticated`. Le workflow automatique atteint donc correctement l’étape de finalisation.

Le retrait de 1 500 XOF, le retrait de 150 XOF et le dernier retrait de 500 XOF ont tous été observés. Ils ont chacun créé une seule tentative et ont été placés en `reconciliation_pending` après une réponse FeexPay sans référence exploitable. Aucun double débit, aucune nouvelle tentative automatique et aucun paiement confirmé n’ont été détectés.

Le dernier test est le plus important :

```text
Demande       = 853ece7a-e335-4dca-aea0-77cc126f0d96
Tentative     = 4a9aa252-e9c7-4b70-bb1e-3be4ca7f72ff
Montant       = 500 XOF
Réseau        = Moov CI
Téléphone     = suffixe 00
Réponse       = HTTP 400, status FAILED, référence absente
Finalisation  = HTTP 200
Edge Function = HTTP 202
```

Le suffixe `00` exclut le scénario Sandbox `01` précédemment utilisé, mais FeexPay renvoie encore `FAILED`. La cause immédiate à vérifier est maintenant le financement du canal Moov Sandbox et le message détaillé FeexPay. Le solde Moov Sandbox a été confirmé à `0 XOF`, ce qui est compatible avec un rejet `400 Low Balance` documenté par FeexPay.

## 2. Endpoints payout confirmés

Les routes présentes dans le code et cohérentes avec la documentation FeexPay Sandbox sont :

```text
MTN CI   → /api/payouts/public/mtn_ci  → configuré et autorisé côté RPC
Moov CI  → /api/payouts/public/moov_ci → configuré et testé, solde Sandbox = 0 XOF
Wave CI  → /api/payouts/public/wave_ci → configuré et autorisé côté RPC
Orange CI→ /api/payouts/public/orange_ci → non activé
```

La RPC système autorise actuellement `mtn`, `moov` et `wave`. Le frontend de retrait affiche MTN, Moov et Wave comme réseaux compatibles et laisse Orange désactivé. Orange ne doit pas être activé artificiellement : la documentation FeexPay Sandbox indique que le payout Orange Côte d’Ivoire n’est pas disponible.

Un test MTN ou Wave est possible, mais il faut d’abord disposer d’un solde positif sur le canal correspondant. Chaque payout Sandbox doit utiliser le numéro de scénario approprié ; le suffixe `00` est le scénario de succès immédiat.

## 3. IP fixe et connectivité — conclusion révisée

Les logs prouvent que l’appel sortant atteint FeexPay : l’API répond HTTP 400. Le chemin `Supabase Edge Function → FeexPay` est donc opérationnel au niveau DNS, TLS, connexion et endpoint. L’IP `35.123.45.67` affichée dans le tableau FeexPay n’est pas prouvée comme l’IP egress de l’Edge Function Supabase.

Supabase documente que ses Edge Functions n’ont pas une IP sortante publique unique et stable. Cette question reste obligatoire pour le passage Live, où FeexPay impose une whitelist IP pour les payouts. Elle n’est toutefois pas la cause démontrée du rejet Sandbox actuel, qui est un `HTTP 400 / FAILED` avec réponse fournisseur.

Avant Live, il faudra soit obtenir une confirmation écrite de FeexPay, soit faire passer les appels payout par un proxy ou un service à IP fixe. Aucune IP supposée ne doit être ajoutée dans Supabase Secrets, Cloudflare Pages ou le frontend.

## 4. État financier des tests

Les trois demandes testées sont conservées et ne doivent pas être relancées :

```text
1 500 XOF — Moov — reconciliation_pending
150 XOF   — Moov — reconciliation_pending
500 XOF   — Moov — reconciliation_pending
```

Chaque test possède un seul débit de réservation. Aucun payout n’est confirmé `paid`, aucune référence FeexPay n’est connue et aucun remboursement ne doit être déclenché sans preuve d’échec fournisseur permettant une finalisation contrôlée. Un rapprochement manuel ou webhook vérifié est requis.

## 5. Plan chronologique actualisé

### Étape A — Ne plus lancer de test Moov tant que le solde est nul

Vérifier le solde Moov Sandbox du shop et son financement. Ne pas relancer les trois demandes existantes. Conserver leurs tentatives en rapprochement.

### Étape B — Capturer le motif détaillé FeexPay

Le code persiste actuellement le statut et le code HTTP, mais pas encore tous les champs non sensibles `code`, `message`, `reason` et `statusCode`. Le prochain correctif technique doit conserver ces champs dans `provider_response`, sans enregistrer la clé API, le PIN ou un secret.

### Étape C — Tester MTN ou Wave séparément

Après crédit du canal correspondant, créer une seule nouvelle demande de test avec un numéro Sandbox se terminant par `00`. Vérifier la référence, le statut, le montant, le téléphone, le callback, le webhook et le ledger. Ne pas effectuer de troisième test Moov.

### Étape D — Vérifier le webhook payout

Confirmer dans FeexPay l’URL publique, l’événement payout, l’en-tête d’autorisation et le secret `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION`. Tester le webhook avec un payload contrôlé sans mouvement financier avant tout succès réel.

### Étape E — Décider l’egress Live

Obtenir la position FeexPay sur l’allowlist IP. Si une IP fixe est obligatoire, choisir un proxy sortant ou un service payout auto-hébergé à IP fixe. Ne pas basculer Live avant cette décision.

### Étape F — Go/No-Go Sandbox

Le Sandbox ne sera déclaré PASS qu’après obtention d’une référence FeexPay, confirmation du statut fournisseur, traitement du webhook ou de la relecture serveur, mise à jour locale idempotente et vérification d’un seul effet ledger.

### Étape G — Préparation Live

Seulement après le PASS Sandbox : remplacer l’environnement et l’URL par les valeurs Live dans les secrets Supabase, vérifier le shop Live, confirmer les réseaux Live, confirmer la whitelist IP et exécuter un unique test financier contrôlé.

## 6. Décision actuelle

```text
FeexPay Sandbox             = actif
Finalisation automatique    = corrigée
MTN payout                  = configuré, test à faire après financement
Wave payout                 = configuré, test à faire après financement
Moov payout                 = configuré, solde Sandbox insuffisant
Orange payout               = indisponible / désactivé
IP fixe Live                = décision encore requise
Payout Live                 = interdit
NO-GO Live financier        = maintenu
```

---

# Alliance Colis V1 — Feuille de route applicable

**Date de référence :** 6 novembre 2026  
**Branche :** `master`  
**Dernier commit audité :** `1cd7106942f401447eff92db742510b266500de5`
**Décision actuelle :** **NO-GO Live financier**  
**Mode de travail :** préproduction contrôlée, changements versionnés et réversibles

Cette feuille de route transforme les audits récents en actions directement exécutables. Elle ne prévoit aucune suppression immédiate de table, fonction, trigger ou historique. La priorité est de faire converger le code, le schéma Supabase, les Edge Functions et le site public vers les mêmes contrats.

---

## 1. Règles d’exécution obligatoires

1. Une seule source de vérité par fonction métier.
2. Aucun dual-write vers un modèle legacy.
3. Aucune suppression avant inventaire des lecteurs, écrivains, triggers, RPC, RLS, jobs et consommateurs externes.
4. Toute modification Supabase passe par une migration horodatée.
5. Aucune migration financière destructive en période de payout ambigu.
6. Toute modification frontend doit passer par build, lint et vérification du bundle public.
7. Tout paiement ou payout incertain doit être rapproché avant nouvelle tentative.
8. Les données historiques sont conservées ; les anciennes tables sont d’abord gelées, puis archivées seulement après preuve.
9. Un échec d’une porte P0 maintient automatiquement le NO-GO.

---

## 2. État de départ confirmé

Les modèles canoniques actuellement retenus sont :

- **KYC :** `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews` ;
- **Paiements :** `payments` ;
- **Webhooks :** `payment_webhooks` ;
- **Historique paiement :** `payment_event_history` ;
- **Wallet :** `wallets`, `wallet_transactions` ;
- **Retraits :** `wallet_withdrawal_accounts`, `wallet_withdrawal_requests`, `wallet_withdrawal_audit`, `feexpay_payout_attempts` ;
- **Panier :** `carts`, `cart_items` ;
- **Commandes :** `orders`, `order_items`, `order_item_fulfillment` ;
- **Livraison :** `delivery_requests` puis `deliveries` ;
- **Notifications :** `notifications`, `notification_logs`, préférences et files spécialisées.

Les objets legacy à protéger et examiner sont :

```text
kyc_documents
kyc_reviews
payment_transactions
payment_status_history
withdrawal_accounts
withdrawals
financial_transactions
product_media
```

Ils ne doivent pas recevoir de nouvelles écritures tant que leur rôle historique n’est pas justifié.

---

## 3. Phase 0 — Stabiliser et figer la base

**Priorité : P0 — immédiate**  
**Objectif : empêcher une divergence supplémentaire.**

**État au 5 novembre 2026 : CLÔTURÉE pour le périmètre documentaire.** L’inventaire Git/Supabase est réalisé, le dépôt est propre et aucune suppression ni écriture financière supplémentaire n’a été appliquée. Le détail des preuves figure dans `PHASE_0_1_ETAT_EXECUTION_2026-11-05.md`.

### Actions

- geler toute suppression de table ou de fonction ;
- geler toute nouvelle tentative de payout non rapprochée ;
- sauvegarder l’état Git et la liste des migrations appliquées ;
- comparer les migrations Supabase live aux migrations locales ;
- documenter les migrations payout appliquées après le 4 novembre ;
- vérifier que `master` reste propre et synchronisé.

### Livrables

- inventaire migrations Git/Supabase ;
- liste des écarts de version ;
- copie du cahier des charges V1.1 ;
- journal de décision approuvé.

### Critère de sortie

Aucune migration ou suppression ne peut être proposée sans connaître la version réelle de Supabase et les fonctions actives.

---

## 4. Phase 1 — Rapprocher le payout existant

**Priorité : P0 — bloque tout nouveau payout**  
**Objet :** tentative `c86786d4-c61d-4ae2-b53c-d03820184206`.

**État au 5 novembre 2026 : CORRECTION TECHNIQUE APPLIQUÉE — RAPPROCHEMENT FOURNISSEUR EN ATTENTE.** La demande et la tentative sont présentes en statut `processing`, pour 5 000 XOF, avec `attempt_count = 1`, sans référence fournisseur. Aucun second payout, appel de renvoi, changement de statut ou recrédit n’a été exécuté pendant le contrôle. La correction `20261104011500_fix_payout_finalize_admin_authorization.sql` est versionnée dans `master` via le commit `ab064d1` et la définition live de `finalize_feexpay_payout(uuid,text,text,jsonb,text,uuid)` confirme le contrôle direct de l’administrateur transmis par l’Edge Function.

### Actions

1. Rechercher la tentative dans FeexPay Sandbox avec le callback interne et la description fournisseur.
2. Comparer montant, réseau, bénéficiaire, date et référence externe.
3. Si le fournisseur répond `SUCCESSFUL`, enregistrer la référence et finaliser de façon idempotente.
4. Si le fournisseur répond `FAILED`, finaliser l’échec et vérifier le recrédit unique.
5. Si le fournisseur répond `PENDING`, conserver le rapprochement et interdire tout renvoi.
6. Si aucune correspondance n’est trouvée, ne pas conclure à un échec avant vérification de l’environnement, du compte et de l’allowlist IP.

### Interdictions

- ne pas cliquer une deuxième fois sur « envoyer » ;
- ne pas recréer une demande de retrait ;
- ne pas marquer manuellement le retrait comme payé ;
- ne pas supprimer la tentative existante.

### Critère de sortie

La tentative possède un état fournisseur prouvé et un état local cohérent, ou une décision de réconciliation formellement documentée.

**Preuve actuelle :** correction d’autorisation validée ; référence fournisseur toujours absente. Le payout reste non clôturé. Ne pas utiliser le mode `launch` et ne pas relancer le retrait. Le prochain geste autorisé est exclusivement le rapprochement manuel avec la référence ou le statut FeexPay vérifié.

---

## 4 bis. Preuve de correction prioritaire — finalisation payout

**Date du contrôle :** 5 novembre 2026  
**Résultat :** correction appliquée et publiée ; effet financier volontairement nul.

- La migration `20261104011500_fix_payout_finalize_admin_authorization.sql` est présente dans `master`.
- Le commit de correction est `ab064d1` (`fix: authorize admin payout finalization`), intégré dans le commit publié `546cf46`.
- La fonction live est `SECURITY DEFINER` et valide directement un `p_actor_id` actif portant le rôle `admin`.
- Un appel sans acteur n’est accepté que dans le contexte `service_role`, réservé au traitement système/webhook.
- Les privilèges vérifiés sont : `anon = false`, `authenticated = false`, `service_role = true`.
- La demande `838889b5-c548-462c-853d-288a8adde71d` et la tentative `c86786d4-c61d-4ae2-b53c-d03820184206` restent `processing` ; aucun renvoi n’a été effectué.

**Porte de sortie :** obtenir et vérifier la réponse FeexPay, puis utiliser le mode de rapprochement uniquement. Cette correction ne constitue pas une preuve de succès fournisseur et ne lève pas le NO-GO Live.

## 4 ter. Diagnostic Sandbox — IP fixe et webhook Payout

**Date du contrôle :** 6 novembre 2026  
**Environnement confirmé :** Sandbox uniquement. Aucune clé Live, URL Live ou transaction Live n’a été utilisée.

Le système possède deux chemins réseau distincts qui ne doivent pas être confondus :

1. **Webhook entrant : FeexPay → Supabase Edge Function**
2. **Appel sortant : Supabase Edge Function → API FeexPay Sandbox**

L’absence d’une IP fixe Supabase peut effectivement bloquer le deuxième chemin si FeexPay exige une allowlist IP pour les Payouts. La documentation officielle Supabase précise que les Edge Functions hébergées sont distribuées et ne sortent pas d’une IP publique unique et stable. Dans ce cas, l’IP ajoutée dans le tableau de bord FeexPay ne suffit que si FeexPay accepte une plage compatible avec l’egress Supabase, ce qui doit être confirmé par FeexPay. Sinon, il faut faire passer les appels Payout par un proxy sortant à IP fixe ou déplacer ce composant sur une infrastructure dont l’egress est contrôlé.

Dans ce cas, les symptômes attendus sont un refus côté API FeexPay, typiquement `403`, ou un timeout lors de `POST /api/payouts/public/moov_ci` ou de `GET /api/payouts/status/public/{reference}`. Cela peut produire `provider_status_unavailable` ou maintenir une tentative en `reconciliation_pending`.

Elle n’explique toutefois pas le `401` observé sur le webhook entrant. Le test sans effet financier a donné :

- `OPTIONS /feexpay-payout-webhook` : `200` ;
- `POST` sans autorisation : `401` avant traitement métier ;
- la fonction live est publiée avec `verify_jwt = false` ;
- le code live exige néanmoins l’en-tête exact défini par le secret `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION`.

Le `401` indique donc d’abord une absence ou une discordance de l’en-tête d’authentification du webhook. Ce n’est pas une preuve d’absence d’IP fixe. L’IP whitelist doit être vérifiée séparément sur le chemin sortant Payout.

### État des contrôles

- `FEEXPAY_ENVIRONMENT` est traité par le code comme une configuration obligatoire `sandbox`.
- `FEEXPAY_BASE_URL` doit être `https://sandbox-api.feexpay.me` lorsque l’environnement vaut `sandbox`.
- La clé Sandbox est contrôlée côté Edge Function ; elle ne doit jamais être dans Git ou Cloudflare Pages.
- `feexpay-create-payout` est active en version 19.
- `feexpay-payout-webhook` est active en version 13.
- Les RPC de création v2 et de finalisation restent correctement séparées par rôle.
- Le frontend public sert le commit `1cd7106…` et le chunk Wallet utilise `create_wallet_withdrawal_v2`.

### Porte P0 ajoutée avant l’E2E

Avant tout Payin ou Payout Sandbox, les deux preuves suivantes sont obligatoires :

1. FeexPay Sandbox doit confirmer l’en-tête `Authorization` exact envoyé vers `feexpay-payout-webhook`, et cette valeur doit être présente uniquement dans le secret Supabase `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION`.
2. FeexPay doit confirmer si l’allowlist accepte l’egress distribué de Supabase Edge Functions. Une IP locale du Sandbox ou une IP Cloudflare Pages ne constitue pas cette preuve. Si FeexPay exige une IP unique, le Payout doit être routé par un proxy à IP fixe ou par un service auto-hébergé avant tout passage Live.

Il n’existe pas de champ Supabase Secrets ou Cloudflare Pages où recopier cette IP pour rendre l’egress Edge Functions fixe. L’IP doit être configurée chez FeexPay, tandis que la stabilité de l’IP doit être apportée par l’architecture réseau du composant qui effectue réellement l’appel sortant.

### Test de sortie attendu

Le webhook Payout doit répondre autrement que `401` avec l’en-tête FeexPay correctement configuré, par exemple `400` pour un payload volontairement incomplet ou `404` pour une référence inconnue. Ensuite seulement, un Payout Sandbox de faible montant peut être créé avec un compte de test séparé.

Un succès Payout exige toujours la concordance de la référence, du montant, du bénéficiaire et du statut fournisseur. Une IP whitelist correcte ne constitue pas à elle seule une preuve de crédit du compte Moov.

## 4 quater. Décision d’architecture Payout — action attendue

**État :** décision d’infrastructure en attente ; aucun Payout supplémentaire ne doit être lancé.

Le système ne doit pas inscrire une IP fictive dans Supabase Secrets. Trois options sont possibles :

### Option A — Proxy sortant à IP fixe, recommandée

```text
Frontend
  → Supabase Edge Function
  → proxy Payout privé à IP fixe
  → FeexPay Sandbox
```

Le proxy ne recevra que les appels authentifiés de Supabase, ne stockera pas les fonds et ne fournira que les opérations Payout nécessaires. Son IP publique sera ajoutée dans FeexPay. Il devra être protégé par pare-feu, secret partagé, limitation de débit, journalisation minimale et redémarrage automatique.

### Option B — FeexPay accepte l’egress Supabase distribué

Cette option ne nécessite pas de proxy, mais FeexPay doit confirmer par écrit que les Payouts Sandbox peuvent fonctionner sans IP unique fixe ou avec une plage compatible avec Supabase Edge Functions.

### Option C — Service Payout auto-hébergé à IP fixe

Le composant Payout est déplacé sur une infrastructure persistante administrée par Alliance Colis. Cette option donne le contrôle réseau complet, mais exige une exploitation séparée, des sauvegardes, du monitoring et une procédure de rotation des secrets.

### Ce que le responsable du projet doit faire maintenant

1. Dans FeexPay Sandbox, conserver l’IP déjà saisie et demander si elle correspond à l’egress Supabase ou à une IP de proxy.
2. Demander à FeexPay si l’allowlist IP est obligatoire pour `POST /api/payouts/public/moov_ci` et `GET /api/payouts/status/public/{reference}`.
3. Confirmer l’en-tête `Authorization` attendu par le webhook Payout et sa valeur à conserver dans `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION`.
4. Confirmer que les deux URLs déclarées sont le webhook Payin et `https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-payout-webhook`.
5. Choisir l’Option A, B ou C. Ne pas ajouter l’IP dans Supabase Secrets, Cloudflare Pages ou le frontend.
6. Ne pas relancer la tentative historique de 5 000 XOF et ne pas utiliser « Confirmer payé ».

### Ce qui sera exécuté après le choix

- Option A : provisionner la machine persistante, verrouiller le proxy, configurer l’IP dans FeexPay et faire passer uniquement les appels Payout par ce proxy.
- Option B : conserver l’appel direct, exécuter un test Sandbox contrôlé et vérifier les codes HTTP, la référence et le statut.
- Option C : isoler le service Payout, définir son contrat interne et établir les procédures d’exploitation avant tout test.

### Critères de sortie de cette porte

- chemin sortant identifié et stable ou accepté explicitement par FeexPay ;
- webhook Payout accepté autrement que `401` avec l’autorisation correcte ;
- aucune clé FeexPay dans le frontend, Git ou Cloudflare Pages ;
- tentative historique rapprochée ou décision fournisseur documentée ;
- test Sandbox séparé avec référence fournisseur, statut et effet ledger vérifiés.

## 5. Phase 2 — Basculer le KYC vers le modèle canonique

**Priorité : P0/P1**  
**Modèle cible :** `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews`.

**État au 5 novembre 2026 : FRONTEND ET WORKER EMAIL BASCULÉS.** `profileService.ts`, `kycService.ts`, la file KYC admin et `send-kyc-status-email` utilisent désormais uniquement `kyc_cases`. Le build et le lint frontend sont passés. Le worker Edge a été redéployé en version 33 avec JWT conservé. Les tables et triggers legacy restent conservés, car la migration SQL de gel et la réconciliation des trois historiques legacy ne sont pas encore exécutées.

### Actions frontend

- supprimer les lectures `kyc_documents` de `profileService.ts` ;
- supprimer les lectures legacy de la file KYC admin ;
- afficher les statuts depuis `kyc_cases` uniquement ;
- afficher les motifs depuis `kyc_cases.decision_reason` et `kyc_case_reviews.reason` ;
- conserver la correction et la resoumission sur le même rôle ;
- vérifier qu’un KYC approuvé ne propose plus de resoumission ;
- vérifier que vendeur et coursier restent mutuellement exclusifs.

### Actions backend

- faire pointer les notifications KYC vers `kyc_cases` ;
- ajouter, si nécessaire, un mapping contrôlé des anciennes décisions ;
- empêcher les nouvelles insertions legacy après validation ;
- conserver temporairement les anciennes tables en lecture seule ;
- vérifier les triggers d’activation de rôle avant désactivation.

### Tests de sortie

- aucun dossier moderne absent de la file admin ;
- aucune décision moderne perdue ;
- aucun rôle activé deux fois ;
- email de rejet reçu avec le motif ;
- email d’approbation reçu sans demande de resoumission ;
- ancien modèle non utilisé pour une nouvelle soumission.

### Preuve de l’étape exécutée

- les lectures frontend legacy ont été retirées ;
- les types frontend legacy inutilisés ont été retirés ;
- le fallback `kyc_documents` a été retiré du worker email ;
- le worker `send-kyc-status-email` est actif en version 33 ;
- `pnpm --dir frontend run build` : PASS ;
- `pnpm --dir frontend run lint` : PASS ;
- `git diff --check` : PASS ;
- aucune migration Supabase n’a été appliquée dans cette étape.

### Reste à faire avant clôture complète de la Phase 2

- vérifier les emails KYC modernes sur un compte de test ;
- confirmer le mapping des 3 lignes historiques legacy ;
- empêcher les nouvelles insertions legacy ;
- désactiver les triggers legacy uniquement après cette preuve ;
- publier le build frontend et vérifier le chunk public réellement servi.

---

## 6. Phase 3 — Unifier paiements et historiques

**Priorité : P0/P1**  
**Source de statut :** `payments`.

### Contrat cible

```text
payments              = état financier courant
payment_webhooks      = événements bruts fournisseur
payment_event_history = transitions canoniques idempotentes
```

### Actions

- confirmer que toutes les Edge Functions FeexPay écrivent dans `payments` ;
- confirmer l’idempotence de la clé webhook ;
- rechercher les consommateurs de `payment_transactions` ;
- révoquer les nouvelles écritures vers `payment_transactions` ;
- conserver `payment_status_history` uniquement comme archive si aucune dépendance ne subsiste ;
- vérifier que le revenu admin utilise uniquement les paiements confirmés ;
- tester un webhook répété, un paiement expiré et une réponse fournisseur ambiguë.

### Critère de sortie

Une commande ne peut avoir qu’une confirmation financière effective et un seul fulfillment déclenché par cette confirmation.

---

## 7. Phase 4 — Unifier les retraits et le payout

**Priorité : P0/P1**  
**Modèle cible :** wallet withdrawal V1.

### Contrat cible

```text
wallet_withdrawal_accounts = bénéficiaires
wallet_withdrawal_requests = demandes métier
feexpay_payout_attempts    = tentatives fournisseur
wallet_withdrawal_audit    = journal des transitions
wallet_transactions        = ledger wallet
```

### Actions

- confirmer que le frontend utilise uniquement `create_wallet_withdrawal_v2` ;
- confirmer que chaque demande possède une clé d’idempotence ;
- révoquer les RPC legacy après inventaire des grants ;
- conserver les tables `withdrawals` et `withdrawal_accounts` sans écriture ;
- vérifier l’affichage admin du bénéficiaire, statut, référence et transitions ;
- contrôler le recrédit unique en cas d’échec confirmé.

### Critère de sortie

Aucun nouveau retrait ne peut être créé dans le modèle legacy et aucune tentative ambiguë ne peut être relancée automatiquement.

### Mise à jour du 5 novembre 2026 — lancement automatique sécurisé

- Le titulaire authentifié déclenche automatiquement son propre payout via `start_feexpay_payout_automatic`.
- La RPC vérifie la propriété du wallet, l’état `pending`, le réseau, le numéro et l’unicité de la tentative.
- Les réponses FeexPay clairement `SUCCESSFUL` ou `FAILED` sont finalisées automatiquement.
- Les timeouts, réponses ambiguës, références absentes et statuts `PENDING` restent `reconciliation_pending` pour rapprochement administrateur.
- Aucun retry automatique ni second envoi n’est autorisé pour une tentative existante.
- Migration appliquée dans Supabase : `20261105230000_enable_automatic_payout_launch.sql`.
- Commit applicatif : `deb67a0`; correction de pipeline et publication : `aace456`.

**État :** contrat automatique implémenté et vérifié localement. La CI et le déploiement Edge Functions du commit `aace456` doivent être confirmés avant de clore la porte de publication.

---

## 8. Phase 5 — Clarifier le cycle commande/livraison

**Priorité : P1**

Ne pas supprimer `delivery_requests` ni `deliveries` : ils représentent deux étapes différentes.

### Cycle cible

```text
delivery_requests : demande → devis → paiement → admissibilité
          ↓
deliveries        : création → attribution → prise en charge → livraison → confirmation
```

### Actions

- documenter chaque transition autorisée ;
- empêcher deux `deliveries` pour la même demande ;
- empêcher une livraison sans demande admissible ;
- conserver `orders` comme source de commande Marketplace ;
- vérifier les liens `order_id`, `delivery_request_id` et `delivery_id` ;
- tester L1, L2 et L3 avec leurs origines respectives ;
- tester le dispatch, le GPS, la confirmation client et la clôture financière.

### Critère de sortie

Chaque opération de livraison possède une demande ou une commande source, une livraison d’exécution au maximum et une clôture financière unique.

---

## 9. Phase 6 — Sécurité et contrats RPC

**Priorité : P0/P1**

### Actions

- produire la matrice RPC : appelant, rôle, tables touchées, effet financier ;
- vérifier les fonctions `SECURITY DEFINER` ;
- révoquer les grants publics inutiles ;
- vérifier RLS sur tables canoniques et legacy ;
- supprimer les surcharges RPC inutilisées uniquement après vérification frontend/Edge Functions ;
- contrôler les triggers qui écrivent dans les modèles legacy ;
- activer la protection contre les mots de passe compromis si elle est encore désactivée ;
- qualifier l’alerte Dependabot modérée.

### Critère de sortie

Chaque RPC exposée possède une justification, un contrôle d’autorisation et un test de privilège négatif.

---

## 10. Phase 7 — Publication frontend vérifiable

**Priorité : P0**

### Actions

- générer `deployment-marker.txt` depuis le commit réel ;
- publier SHA, branche, date, projet et asset principal ;
- vérifier que l’HTML public pointe vers le build testé ;
- télécharger les chunks Admin, Wallet, Courier et Tracking ;
- rechercher les marqueurs fonctionnels ;
- vérifier le service worker et son cache ;
- documenter le rollback vers le build précédent.

### Critère de sortie

Le site public sert exactement le commit testé, sans dépendre d’un ancien marqueur ou d’un cache non identifié.

---

## 11. Phase 8 — Recette E2E contrôlée

La recette doit être exécutée avec des comptes de test séparés et des montants Sandbox maîtrisés. Elle est précédée par la preuve d’ingress webhook et la preuve d’allowlist sortante décrites en Phase 4 ter.

### Parcours à valider

1. Inscription client.
2. Panier et commande multi-boutiques.
3. Paiement Sandbox confirmé.
4. Webhook répété sans double effet.
5. Préparation vendeur.
6. Dispatch coursier.
7. Position GPS sur Android.
8. Confirmation client.
9. Crédit wallet différé.
10. Retrait idempotent.
11. Réception du webhook Payout avec l’autorisation FeexPay correcte.
12. Vérification de l’appel sortant Sandbox et de l’allowlist IP.
13. Rapprochement payout.
14. Support public et note interne.
15. Rejet KYC avec email.
16. Rejet produit avec email.
17. Reprise après erreur réseau.

### Preuve attendue pour chaque scénario

```text
identifiant du scénario
heure UTC
compte utilisé
référence commande ou demande
référence paiement ou payout
état fournisseur
état local avant/après
effet wallet
notification reçue
résultat PASS/FAIL
```

---

## 12. Ordre exact d’exécution

```text
J1 — Geler les suppressions et inventorier le drift migrations.
J1 — Rapprocher la tentative payout existante.
J2 — Fermer le contrat de publication frontend.
J2 — Remplacer les lectures KYC legacy du frontend.
J3 — Tester KYC moderne, emails et rôles.
J3 — Verrouiller les écritures payment legacy.
J4 — Verrouiller les écritures withdrawal legacy.
J4 — Vérifier RPC, RLS, grants et triggers.
J5 — Tester L1/L2/L3, GPS et dispatch.
J5 — Exécuter la matrice pay-in Sandbox.
J6 — Prouver l’authentification du webhook Payout et l’allowlist IP sortante Sandbox.
J6 — Exécuter la matrice payout Sandbox après rapprochement.
J7 — Qualifier Dependabot et produire le rapport de sécurité.
J8 — Rejouer build, lint, CI, bundle et rollback.
J9 — Décider GO pilote limité ou maintien NO-GO.
```

Les jours sont des séquences de travail et non une promesse de durée. Une porte bloquée arrête la séquence suivante.

---

## 13. Décision de mise en production

### NO-GO automatique

Le Live reste interdit si :

- le payout existant n’est pas rapproché ;
- une table legacy reçoit encore des écritures non justifiées ;
- le frontend public ne correspond pas au commit testé ;
- une confirmation de paiement peut produire deux effets ;
- un retrait ambigu peut être renvoyé ;
- le GPS/dispatch n’est pas testé sur Android réel ;
- les emails de rejet ne sont pas distribués ;
- les grants ou RLS ne sont pas vérifiés ;
- la vulnérabilité Dependabot n’est pas qualifiée ;
- le rollback ou la restauration n’ont pas été testés.
- le webhook Payout répond `401` avec la configuration FeexPay déclarée ;
- l’allowlist IP sortante Sandbox n’est pas confirmée par FeexPay ;

### GO pilote limité

Autorisé uniquement après fermeture de toutes les portes P0, avec comptes approuvés, plafonds de montant, surveillance manuelle, rapprochement quotidien et arrêt financier immédiat documenté.

### GO grand public

Nécessite en plus le support opérationnel, les politiques légales, le monitoring actif, le remboursement documenté, la restauration testée et la validation de performance mobile.

---

## 14. Prochaine action immédiate

Pour la demande historique `838889b5...`, la prochaine action reste le **rapprochement manuel de Phase 1** :

1. retrouver la référence ou le statut FeexPay dans Sandbox ;
2. vérifier montant, réseau, bénéficiaire et date ;
3. appeler uniquement le mode `reconcile` avec le compte administrateur ;
4. contrôler l’état local final et l’absence de double recrédit ;
5. conserver la preuve avant d’ouvrir la matrice payout Sandbox.

Pour les nouvelles demandes normales, la prochaine action est la **recette E2E contrôlée** du payout automatique : créer une demande avec un compte réel de test, vérifier la tentative unique, observer la réponse FeexPay et contrôler le ledger sans intervention admin en cas de succès clair.

La réponse fournisseur du payout historique et la recette E2E restent obligatoires avant toute ouverture Live. Le NO-GO Live est maintenu.


---

## ADDENDUM — 14 NOVEMBRE 2026 — CORRECTION DU RÉASSORT VENDEUR

### Incident constaté

La mise à niveau du stock depuis l’espace boutiquier était refusée par le serveur malgré une RPC présente et exécutable par `authenticated`.

### Cause racine confirmée

La RPC `public.seller_update_product_stock(uuid, integer, integer)` inscrivait les mouvements avec les types `restock` et `seller_adjustment`, alors que la contrainte live `stock_movements_movement_type_check` n’autorisait que :

```text
increase
reservation
release
sale
cancel
```

L’échec intervenait donc après la validation du vendeur, au moment de l’écriture dans le journal `stock_movements`. Aucun stock n’a été modifié par le diagnostic.

### Correction appliquée

Migration Supabase production appliquée :

```text
20261114213412_align_stock_movement_types
```

La contrainte autorise désormais les types historiques et ceux utilisés par la RPC :

```text
increase
restock
seller_adjustment
reservation
release
sale
cancel
```

La correction est additive, ne supprime aucun mouvement historique et ne modifie aucune donnée financière.

### Vérifications après migration

```text
Contrainte live = PASS
RPC seller_update_product_stock = PASS
EXECUTE authenticated = PASS
EXECUTE anon = FALSE (refusé)
Migration enregistrée = PASS
Backup production préalable = PASS
```

### État opérationnel

```text
Mise à niveau positive du stock = AUTORISÉE PAR LE CONTRAT LIVE
Ajustement vendeur contrôlé = AUTORISÉ PAR LE CONTRAT LIVE
Protection stock réservé = CONSERVÉE
Contrôle propriétaire boutique = CONSERVÉ
Journal stock = CONSERVÉ
Données historiques = CONSERVÉES
```

### Test fonctionnel restant

Effectuer un seul test depuis l’espace boutiquier avec un produit de test, en augmentant le stock d’une unité ou davantage. Vérifier ensuite :

1. le message de succès frontend ;
2. la valeur `stock_quantity` et `stock` ;
3. l’absence de modification de `reserved_quantity` ;
4. une seule ligne `stock_movements` de type `restock` ;
5. l’absence de double mouvement.

Ne pas effectuer de test sur un produit supprimé et ne jamais descendre sous la quantité réservée.

**Statut de la porte stock : CORRECTION SERVEUR APPLIQUÉE — TEST E2E VENDEUR À CONFIRMER.**
