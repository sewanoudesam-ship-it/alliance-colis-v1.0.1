# calculate-delivery-route

Calcule et enregistre le trajet routier `point de collecte -> destination client` via Mapbox Directions API.

## Secret requis

Configurer côté Supabase Edge Functions :

```text
MAPBOX_ACCESS_TOKEN
```

La fonction reste volontairement en échec contrôlé (`routing_not_configured`) tant que ce secret n'est pas présent. Elle ne lit jamais le token depuis le frontend.

## Contrat

`POST /functions/v1/calculate-delivery-route`

```json
{ "delivery_id": "uuid" }
```

La fonction exige un JWT valide et autorise le client de la commande, le coursier affecté ou un administrateur. Elle enregistre uniquement les métriques de trajet : distance, durée, fournisseur, date et statut.
