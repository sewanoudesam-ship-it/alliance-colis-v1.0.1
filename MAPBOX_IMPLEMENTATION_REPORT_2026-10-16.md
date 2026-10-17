# Compte rendu d’implémentation Mapbox — Alliance Colis

**Date :** 16 octobre 2026  
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Branche/commit de départ :** `master` / `21ad175`  
**Règle tarifaire validée :** méthode A — 1 000 FCFA jusqu’à 5 km, puis 100 FCFA par kilomètre entamé au-delà de 5 km.

## 1. Modifications réalisées localement

### Tarif serveur

- Ajout de `supabase/migrations/20261016230000_mapbox_remaining_route_and_tariff.sql`.
- `public.calculate_delivery_fee(distance)` applique désormais la méthode A avec `CEIL(distance - 5)`.
- Le devis `quote-delivery` appelle cette fonction SQL côté serveur au lieu de recalculer une formule concurrente en TypeScript.
- Le devis continue d’exiger la configuration active existante `5 km / 1 000 FCFA / 100 FCFA` et refuse une configuration incohérente.
- `checkout_cart_with_quote` reste l’autorité de validation : le frontend ne fournit qu’un identifiant de devis, jamais un montant accepté directement.

### Origines L1/L2/L3

`calculate-delivery-route` ne déduit plus l’origine uniquement de `pickup_latitude/pickup_longitude` :

- L1 : entrepôt actif référencé par `origin_warehouse_id` ;
- L2 : coordonnées de récupération de la mission ;
- L3 : boutique référencée par `origin_shop_id` et ses coordonnées ;
- mode absent ou origine obligatoire manquante : erreur explicite.

La fonction demande maintenant une géométrie GeoJSON Mapbox (`overview=full`, `geometries=geojson`) et la renvoie avec les métriques initiales.

### Distance restante distincte

Ajout de l’Edge Function :

```text
supabase/functions/calculate-delivery-remaining-route/index.ts
```

Elle :

- lit la position actuelle depuis `courier_presence` ;
- vérifie le rôle d’accès à la livraison ;
- exige une mission active ;
- rejette coordonnées invalides, précision GPS supérieure à 1 000 m et position âgée de plus de 120 secondes ;
- appelle Mapbox entre le GPS du coursier et la destination effective ;
- demande distance, durée et géométrie GeoJSON ;
- persiste les champs `remaining_route_*` ;
- ne modifie jamais `delivery_fee` ni la distance initiale facturée ;
- distingue les états `calculated`, `stale` et `unavailable`.

### Frontend

- `deliveryService.ts` expose `calculateRemainingDeliveryRoute()`.
- `LiveTracking.tsx` appelle le calcul au chargement puis toutes les 30 secondes, sans appel à chaque rendu React.
- Le suivi affiche la distance restante, la durée estimée, l’heure du calcul et la polyligne Mapbox lorsqu’ils sont valides.
- Une position obsolète ou un échec de route affiche un état explicite et ne conserve pas une route périmée.
- Les types `Delivery` contiennent les champs `remaining_route_*`.

## 2. Migration proposée, non appliquée

La migration suivante doit être revue puis appliquée uniquement dans un environnement de test contrôlé :

```text
supabase/migrations/20261016230000_mapbox_remaining_route_and_tariff.sql
```

Elle :

- met à jour la fonction tarifaire ;
- restreint son exécution aux appels serveur `service_role` ;
- ajoute les champs de route restante à `deliveries` ;
- ajoute les contraintes d’unités positives et l’index de statut.

**Aucune migration n’a été appliquée au projet Supabase de production.** Les Edge Functions n’ont pas été déployées.

## 3. Fichiers modifiés ou ajoutés

- `frontend/src/components/tracking/LiveTracking.tsx`
- `frontend/src/services/deliveryService.ts`
- `frontend/src/types/index.ts`
- `supabase/functions/quote-delivery/index.ts`
- `supabase/functions/calculate-delivery-route/index.ts`
- `supabase/functions/calculate-delivery-route/README.md`
- `supabase/functions/calculate-delivery-remaining-route/index.ts`
- `supabase/functions/calculate-delivery-remaining-route/README.md`
- `supabase/migrations/20261016230000_mapbox_remaining_route_and_tariff.sql`

FeexPay, les commissions, les rôles et les workflows de commande n’ont pas été modifiés.

## 4. Tests et validations réellement exécutés

### Réussis

- `npm ci --ignore-scripts` : réussi précédemment pendant l’audit.
- `npm run lint` : réussi.
- `npm run build` : réussi (`tsc -b` et `vite build`).
- `git diff --check` : réussi.
- recherche statique des appels tarifaires concurrents et des nouveaux champs : exécutée.
- vérification de la présence des Edge Functions, README et migration : réussie.

### Non exécutés

- Tests unitaires/Edge Functions : aucun fichier de test existant dans le dépôt.
- Type-check Deno : impossible dans le sandbox, car `deno` n’est pas installé.
- Appels Mapbox réels : non exécutés pour ne pas créer de données ou de devis de production.
- Tests L1/L2/L3, timeout Mapbox, GPS obsolète, falsification du prix et affichage réel : à exécuter après application de la migration dans un environnement de test.

## 5. Points restant à valider avant déploiement

1. Appliquer la migration dans un environnement de test, puis vérifier la compatibilité SQL et les droits `service_role`.
2. Déployer les deux Edge Functions dans cet environnement de test uniquement.
3. Exécuter les scénarios L1/L2/L3 et les seuils 5,1 / 5,5 / 6 / 8 km.
4. Vérifier qu’une mise à jour de position ne modifie jamais le tarif confirmé.
5. Vérifier la géométrie GeoJSON sur un trajet réel et son affichage Leaflet.
6. Vérifier le comportement après 120 secondes sans position et après une erreur Mapbox.
7. Revoir la migration et les résultats avant toute production.

## Verdict

L’implémentation locale suit la méthode tarifaire validée et sépare maintenant le devis initial de la distance restante. Le frontend compile et passe le lint. **Le système n’est pas déclaré prêt pour la production tant que la migration, les Edge Functions et les 13 scénarios métier n’ont pas été validés dans un environnement de test.**
