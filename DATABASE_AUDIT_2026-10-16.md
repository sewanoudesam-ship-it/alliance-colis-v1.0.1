# Audit de la base Alliance Colis V1 — 2026-10-16

## Périmètre et méthode

Audit effectué en lecture seule sur le projet Supabase `cyhegnomrlzdbeepfnia`, état `ACTIVE_HEALTHY`, région `eu-west-1`, PostgreSQL 17.6.1.

Aucune insertion, mise à jour, suppression ou migration n’a été exécutée pendant cet audit.

Les vérifications portent sur :

- les tables de commandes, paiements, webhooks, devis et livraisons ;
- les contraintes et leur état de validation PostgreSQL ;
- les index et politiques RLS ;
- les fonctions SQL exposées ;
- les données métier effectivement présentes ;
- les alertes Supabase Security et Performance Advisors.

## Conclusion factuelle

La base n’est pas vide ni indisponible. Les paramètres de tarification et l’entrepôt actif nécessaires au nouveau calcul de route sont présents et cohérents.

En revanche, quatre faits bloquants sont confirmés :

1. **Aucun devis routier n’a été enregistré** : `delivery_quotes` contient `0` ligne.
2. **Aucun webhook FeexPay n’a été enregistré** : `payment_webhooks` contient `0` ligne.
3. **La contrainte anti-coordonnées `0,0` sur `orders` n’est pas validée** : PostgreSQL la marque `convalidated = false` et sa définition contient `NOT VALID`.
4. **La base contient effectivement des commandes avec `0,0` ou sans coordonnées**, y compris une commande payée et livrée.

Ces résultats démontrent que les nouveaux parcours GPS/devis et webhook ne sont pas représentés dans les données actuelles. Ils ne permettent pas d’attribuer une erreur précise à Mapbox ou à la tarification, car aucun devis n’a été persisté.

## 1. Configuration de la tarification et du routage

### Configuration présente

La requête sur `delivery_rates` retourne exactement une règle active globale :

```text
id                 514a73bd-c49a-450e-97a8-fe82cfd5f727
active             true
zone_id            NULL
base_distance_km  5.00
base_price        1000.00
extra_price_km    100.00
```

L’entrepôt actif utilisé par `quote-delivery` est présent :

```text
id         27033cf8-da45-43fb-aec5-5f9d9e287f3d
active     true
latitude   5.3873874
longitude -4.0720417
```

La configuration SQL nécessaire au calcul financier n’est donc pas absente.

### Blocage observé dans les données

```text
delivery_quotes = 0 ligne
```

Aucun devis Mapbox n’a été sauvegardé. Il n’existe donc actuellement aucune preuve en base d’un calcul récent de distance routière, de durée ou de prix lié à une commande.

Le problème observé dans l’interface ne peut pas être causé par une incohérence d’un devis existant : aucun devis n’existe dans la table.

## 2. Coordonnées client : violation réelle de l’intégrité GPS

Les contrôles retournent :

```text
orders_placeholder_0_0                  3
orders_missing_coordinates              8
active_deliveries_route_not_calculated  1
delivered_deliveries_route_not_calculated 7
```

Une commande payée et livrée est encore enregistrée ainsi :

```text
order_id              bb110dc1-0f05-467e-9977-56d5a94dce86
order_status          delivered
payment_status        paid
delivery_latitude     0
delivery_longitude    0
delivery_distance_km  NULL
delivery_route_status not_calculated
route_distance_km     NULL
```

La contrainte PostgreSQL censée empêcher `0,0` est :

```text
orders_delivery_coordinates_not_placeholder_check
convalidated = false
CHECK (...) NOT VALID
```

### Interprétation certaine

`NOT VALID` signifie que PostgreSQL n’a pas validé les lignes existantes contre cette contrainte. La contrainte protège les nouvelles opérations qui la rencontrent, mais les anciennes lignes invalides restent présentes.

Ce n’est pas une hypothèse : l’état `convalidated = false` et les trois lignes `0,0` ont été lus directement dans la base.

La migration récente empêche bien le nouveau RPC `checkout_cart_with_quote` d’accepter des coordonnées absentes ou `0,0`. Elle ne nettoie cependant pas les commandes historiques déjà invalides.

## 3. Paiements et webhook FeexPay

### État des tables

```text
payments             16 lignes
payment_webhooks      0 ligne
payment_transactions  0 ligne
orders                12 lignes
```

La table `payment_webhooks` possède bien l’index unique d’idempotence :

```text
payment_webhooks_event_key_key
UNIQUE INDEX sur event_key WHERE event_key IS NOT NULL
```

Mais aucun événement n’a été écrit dans la table. L’idempotence est donc configurée dans le schéma, sans preuve d’exécution effective du webhook.

### Paiements actuels

```text
payments paid      8
payments failed    8
```

Les huit paiements payés correspondent à des commandes dans des états post-paiement autorisés (`delivered` ou `in_delivery`). Le contrôle ne trouve donc pas de paiement payé associé à une commande dans un état impossible.

Aucun paiement payé ne manque de `paid_at`.

Aucune référence de paiement n’est dupliquée.

Trois paiements `failed` possèdent une référence fournisseur. Leurs réponses stockées indiquent explicitement :

```text
provider_status       FAILED
status_confirmed_api  FAILED
```

Cette donnée prouve que ces trois tentatives ont reçu une référence puis ont été confirmées échouées par l’API Sandbox. Elle ne prouve pas un double débit.

### Cause structurelle du paiement sans webhook

La fonction Edge `feexpay-create-payment`, version déployée `31`, contient un chemin qui appelle directement l’API de statut FeexPay :

```text
providerStatusIsConfirmed(...)
```

Lorsque le fournisseur retourne un état confirmé, cette fonction met directement `public.payments.status` à `paid` et renseigne `reconciled_by: create_payment_retry`.

Le webhook n’est donc pas l’unique chemin capable de passer un paiement à `paid`. Cette conclusion est prouvée par le code Edge déployé et par l’absence de toute ligne dans `payment_webhooks`.

## 4. Fulfillment et itinéraire

Les données montrent :

```text
orders delivered       7
orders in_delivery     1
orders payment_pending 4

deliveries delivered   7
deliveries accepted     1
```

Pour les huit paiements payés contrôlés :

- les livraisons ont un entrepôt d’origine valide ;
- l’entrepôt possède bien les coordonnées `5.3873874, -4.0720417` ;
- toutes les livraisons ont `route_status = not_calculated` ;
- aucune ne possède `route_distance_km`.

La commande active `5ac21b98-0652-47c1-bc9e-721f129c93c7` est dans l’état :

```text
order_status       in_delivery
payment_status     paid
delivery_status    accepted
route_status       not_calculated
route_distance_km  NULL
```

Cela prouve que le flux de livraison historique a pu atteindre `in_delivery` sans enregistrer de snapshot de route.

## 5. Exposition SQL critique confirmée

La fonction suivante est exposée avec des droits publics par défaut :

```text
public.sync_order_fulfillment_state(uuid)
security definer = true
ACL = DEFAULT_PUBLIC
```

La définition lue ne contient aucun contrôle `auth.uid()` ni contrôle de rôle avant de modifier `shop_preparations` et potentiellement le statut de la commande.

Supabase Advisor confirme cette exposition : la fonction peut être exécutée par `anon` et `authenticated`.

C’est une anomalie de sécurité confirmée, distincte du problème de cache frontend.

Les autres fonctions `SECURITY DEFINER` accessibles aux utilisateurs authentifiés doivent être revues fonction par fonction, mais leur simple présence ne suffit pas à prouver une vulnérabilité : plusieurs sont des RPC métier qui contiennent des contrôles internes.

## 6. Alertes Supabase confirmées

### Sécurité

- `delivery_confirmation_tokens` : RLS activé sans politique RLS.
- `sync_order_fulfillment_state(uuid)` : exécutable publiquement en `SECURITY DEFINER`.
- `touch_order_item_fulfillment_updated_at()` : exécutable publiquement en `SECURITY DEFINER`.
- 28 fonctions `SECURITY DEFINER` accessibles aux utilisateurs authentifiés.
- Protection contre les mots de passe compromis désactivée dans Supabase Auth.

### Performance

- 7 clés étrangères sans index couvrant, notamment les origines de livraison et les devis.
- 52 politiques RLS réévaluent `auth.uid()` par ligne au lieu d’utiliser la forme mise en cache `(select auth.uid())`.
- 21 tables de sauvegarde `maintenance_backup` sans clé primaire. Elles sont dans le schéma de sauvegarde, pas dans le flux métier public.

Ces alertes de performance ne sont pas la preuve de l’erreur `non-2xx`; elles représentent une dette technique mesurée.

## Verdict de lancement

**NO-GO confirmé.**

Les blocages prouvés sont :

1. La donnée GPS historique est invalide ou absente sur une partie importante des commandes.
2. La contrainte anti-`0,0` n’est pas validée sur les données existantes.
3. Aucun devis routier n’a encore été écrit.
4. Aucun webhook FeexPay n’a encore été écrit.
5. Le chemin de confirmation directe du paiement peut produire `paid` sans ligne webhook.
6. Une fonction de synchronisation de fulfillment est exécutable publiquement en `SECURITY DEFINER` sans contrôle d’identité visible.

Aucune correction de donnée n’a été effectuée pendant cet audit. Les actions correctives doivent être traitées séparément et de façon réversible : sécuriser la fonction exposée, décider du traitement des commandes historiques sans coordonnées, valider la contrainte après traitement des exceptions, puis réaliser un nouveau test Sandbox contrôlé avec vérification simultanée de `payment_webhooks`, `payments`, `delivery_quotes` et `deliveries`.
