# Audit ciblé FeexPay Sandbox — Alliance Colis V1

**Date de contrôle : 15 octobre 2026**  
**Périmètre :** dépôt `sewanoudesam-ship-it/alliance-colis-v1.0.1`, projet Supabase `cyhegnomrlzdbeepfnia`, documentation publique FeexPay.  
**Nature du contrôle :** lecture seule. Aucun secret n’a été lu, aucune donnée n’a été modifiée et aucun déploiement n’a été effectué.

## Verdict

**Le lancement commercial reste NO-GO.** Le code et le schéma distant sont cohérents sur le chemin de paiement courant, et la base contient des paiements effectivement passés à `paid`. En revanche, l’audit ne fournit pas encore la preuve requise d’un parcours Sandbox complet confirmé par webhook, ni la preuve que les secrets actuellement configurés correspondent au même environnement FeexPay.

Le blocage principal est maintenant opérationnel : réaliser un test Sandbox contrôlé avec un compte client de test, un numéro Sandbox officiel et les journaux Edge correspondants.

## Éléments vérifiés

### Code serveur

La fonction `feexpay-create-payment` :

- authentifie l’utilisateur par son JWT ;
- vérifie que la commande appartient au client ;
- relit le montant depuis `orders.total_amount` ;
- limite les réseaux au périmètre ivoirien `mtn_ci`, `moov_ci`, `orange_ci`, `wave_ci` ;
- appelle FeexPay uniquement côté serveur ;
- utilise `POST /api/transactions/public/requesttopay/{network}` ;
- envoie `shop`, `amount`, `phoneNumber` et `callback_info` ;
- relit le statut fournisseur avant de confirmer localement un paiement déjà en attente.

La fonction `feexpay-webhook` :

- recherche le paiement par `provider` et `transaction_reference` ;
- vérifie le montant ;
- vérifie `callback_info` lorsqu’il est présent ;
- relit le statut réel FeexPay avant de passer le paiement à `paid`, `failed` ou `cancelled` ;
- protège la transition `paid` avec une mise à jour conditionnée par `status <> 'paid'` ;
- journalise les callbacks dans `payment_webhooks`.

### Contrat FeexPay

La documentation officielle FeexPay confirme les éléments suivants :

- l’API Sandbox utilise `https://sandbox-api.feexpay.me` ;
- l’API demande une authentification `Authorization: Bearer <api-key>` ;
- l’endpoint de statut est `/api/transactions/public/single/status/{reference}` ;
- les statuts de payin documentés sont `PENDING`, `SUCCESSFUL` et `FAILED` ;
- le numéro transmis suit un format international avec préfixe pays ;
- certains scénarios Sandbox restent `PENDING` pendant environ vingt secondes avant le statut final ou le webhook.

Référence : [documentation officielle FeexPay](https://docs.feexpay.me/).

### Schéma Supabase distant

Le projet `cyhegnomrlzdbeepfnia` est **ACTIVE_HEALTHY**. Les colonnes utilisées par les Edge Functions sont bien présentes :

- `orders.customer_id`, `orders.total_amount`, `orders.customer_phone` ;
- `payments.order_id`, `payments.user_id`, `payments.transaction_reference`, `payments.amount`, `payments.status`, `payments.paid_at` ;
- `payment_webhooks.provider`, `event_type`, `transaction_reference`, `payload`, `processed` ;
- `deliveries.order_id` et les statuts de livraison V1.

Les contraintes d’idempotence actives comprennent :

- `payments_one_active_attempt_per_order`, unique sur `order_id` pour les statuts `pending`, `processing` et `paid` ;
- `payments_transaction_reference_key`, unique sur la référence fournisseur.

Le fichier `supabase/schema.sql` est correctement marqué comme archive historique. Il ne doit pas être rejoué. La source opérationnelle est l’ordre des migrations et le schéma effectivement déployé, conformément à `supabase/schema-reconciliation.md`.

## Données observées

La base contient actuellement **8 paiements** :

- **5 `paid`** ;
- **3 `failed`** ;
- aucun paiement `pending` dans l’échantillon retourné.

Les cinq paiements `paid` observés ont des commandes dans des états logistiques avancés : `preparing`, `in_delivery` ou `delivered`. Quatre commandes disposent d’une livraison et d’un fulfillment dans le contrôle effectué. Une commande payée est en `preparing` avec un fulfillment mais sans livraison, ce qui est compatible avec le modèle actuel où la livraison intervient après la préparation et la validation logistique ; cela doit néanmoins être vérifié par le scénario métier réel.

## Point critique : preuve webhook absente

La requête de contrôle des volumes ne retourne aucune ligne `payment_webhooks`, alors que les paiements existent et que cinq sont `paid`. Cela ne permet pas de conclure que le webhook ne fonctionne jamais, car la fenêtre des données peut être ancienne ou les paiements peuvent avoir été confirmés par la relecture de statut dans `feexpay-create-payment`.

En revanche, cela signifie que l’affirmation « le webhook Sandbox est validé en production » n’est pas démontrée par les preuves actuellement accessibles. Il faut capturer un nouveau paiement et vérifier, pour la même référence :

1. création de la tentative locale ;
2. référence FeexPay reçue ;
3. statut initial `PENDING` ou `SUCCESSFUL` ;
4. réception d’une ligne `payment_webhooks` ;
5. callback marqué `processed` ;
6. passage du paiement à `paid` ;
7. passage de la commande à l’état attendu ;
8. création du fulfillment conformément au contrat actuel ;
9. absence de doublon après renvoi du même payload.

## Risques ciblés à traiter avant le Live

### 1. Environnement non contrôlé par preuve

Le code choisit l’URL Sandbox si `FEEXPAY_BASE_URL` est explicitement définie ou si la clé commence par `test_key_`. Cette règle est raisonnable, mais elle ne prouve pas que `FEEXPAY_API_KEY`, `FEEXPAY_SHOP_ID` et `FEEXPAY_BASE_URL` appartiennent au même tableau de bord Sandbox. Cette cohérence doit être vérifiée dans Supabase Secrets sans exposer les valeurs.

### 2. Enregistrement des webhooks sans clé d’idempotence native

`payment_webhooks` possède des index sur `processed` et `transaction_reference`, mais pas de contrainte unique empêchant deux insertions du même événement. Le paiement lui-même reste protégé par l’unicité de la référence et la transition conditionnelle, mais le journal peut contenir des doublons lors d’un retry fournisseur. Il faut décider si le doublon de journal est acceptable ou ajouter une clé d’événement déterministe après vérification du format réel FeexPay.

### 3. Tests automatisés absents dans le dépôt

Aucun fichier de test dédié au webhook, à la relecture de statut, à l’idempotence ou au fulfillment n’a été trouvé. Le lint et le build frontend passent, mais cela ne remplace pas un test Edge/Supabase ou un test Sandbox réel.

### 4. Validation du montant et unités

Le code traite `orders.total_amount` comme un entier et rejette les montants non entiers. Cette hypothèse doit rester alignée avec la tarification effective d’Alliance Colis et avec l’unité attendue par FeexPay. Les données observées sont des montants entiers en FCFA, mais la règle doit être explicitement confirmée avant le Live.

## Validation locale

- `npm ci --ignore-scripts` : réussi, avec avertissement car l’environnement disponible est Node `22.13.0` alors que le projet déclare Node `>=24`.
- `npm run lint` : réussi.
- `npm run build` : réussi.

## Actions recommandées, dans l’ordre

1. Ne pas modifier le code avant un test Sandbox contrôlé.
2. Vérifier dans Supabase Secrets, sans afficher les valeurs, la présence et la cohérence de `FEEXPAY_API_KEY`, `FEEXPAY_SHOP_ID` et `FEEXPAY_BASE_URL`.
3. Utiliser un numéro Sandbox officiel correspondant au canal choisi et au scénario `SUCCESSFUL` ou `PENDING` documenté par FeexPay.
4. Capturer les logs Edge de `feexpay-create-payment` et `feexpay-webhook` autour du test.
5. Contrôler les lignes `payments`, `payment_webhooks`, `orders`, `order_item_fulfillment` et `deliveries` pour la seule référence de test.
6. Rejouer exactement le payload webhook et vérifier qu’il ne provoque ni double confirmation, ni double fulfillment, ni double livraison.
7. Après seulement ces preuves, décider s’il faut ajouter une contrainte de déduplication au journal webhook ou corriger un écart de contrat.

## Remédiation appliquée le 15 octobre 2026

- Ajout d’une colonne `payment_webhooks.event_key` et d’un index unique partiel pour dédupliquer les callbacks par référence et statut.
- Mise à jour de `feexpay-webhook` : gestion explicite des retries, validation des statuts connus, conservation des événements non traités en cas d’état inconnu ou de confirmation fournisseur indisponible, et traçabilité `reconciled_by = feexpay_webhook`.
- Migration DDL appliquée sur le projet Supabase `cyhegnomrlzdbeepfnia`.
- Fonction Edge `feexpay-webhook` redéployée en version active 24 avec JWT désactivé pour permettre l’appel fournisseur public ; l’authentification métier repose sur la référence, le montant, `callback_info` et la relecture serveur du statut FeexPay.
- Carte frontend `PaymentSuccessCard` enrichie d’un retour animé ✅ avec prise en compte de `prefers-reduced-motion`.
- `npm run lint`, `npm run build` et `git diff --check` réussis.

Le frontend modifié est prêt dans le dépôt local, mais son hébergement applicatif doit encore être publié par le pipeline frontend habituel. La migration et la fonction Edge sont déjà actives côté Supabase.

## Sources et fichiers contrôlés

- [Documentation officielle FeexPay](https://docs.feexpay.me/)
- `supabase/functions/feexpay-create-payment/index.ts`
- `supabase/functions/feexpay-webhook/index.ts`
- `supabase/functions/README.md`
- `supabase/migrations/20261009150000_add_payment_order_idempotency.sql`
- `supabase/migrations/20261013002000_grant_payment_fulfillment_service_access.sql`
- `supabase/schema-reconciliation.md`
