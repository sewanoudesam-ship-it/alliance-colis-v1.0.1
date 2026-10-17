# calculate-delivery-route

Calcule côté serveur le trajet initial d’une mission via Mapbox Directions API.

## Origines obligatoires

- **L1** : entrepôt Alliance Colis actif référencé par `origin_warehouse_id` ;
- **L2** : `pickup_latitude` / `pickup_longitude` propres à la mission ;
- **L3** : boutique référencée par `origin_shop_id`, avec `shop_lat` / `shop_lng` valides.

Aucune origine de remplacement n’est utilisée. Une coordonnée obligatoire absente produit une erreur explicite.

## Secret requis

Configurer côté Supabase Edge Functions :

```text
MAPBOX_ACCESS_TOKEN
```

La fonction reste volontairement en échec contrôlé (`routing_not_configured`) tant que ce secret n’est pas présent. Elle ne lit jamais le token depuis le frontend.

## Contrat

`POST /functions/v1/calculate-delivery-route`

```json
{ "delivery_id": "uuid" }
```

La fonction exige un JWT valide et autorise le client de la commande, le coursier affecté ou un administrateur. Elle lit `routes[0].distance` en mètres, `routes[0].duration` en secondes et demande une géométrie GeoJSON avec `overview=full` et `geometries=geojson`.

Elle persiste le snapshot initial dans `deliveries.route_*` et renvoie aussi la géométrie pour un affichage éventuel. Elle ne calcule pas la distance restante d’un coursier en mouvement : ce calcul est séparé dans `calculate-delivery-remaining-route`.
