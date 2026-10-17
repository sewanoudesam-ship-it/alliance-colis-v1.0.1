# calculate-delivery-remaining-route

Calcule côté serveur la distance routière restante entre la position GPS actuelle du coursier et la destination de sa mission via Mapbox Directions API.

## Entrée

```json
{ "delivery_id": "uuid" }
```

## Contrôles

- JWT valide obligatoire ;
- accès réservé au client de la commande, au coursier affecté ou à l’administration ;
- livraison dans un état actif (`accepted`, `picked_up` ou `in_progress`) ;
- présence GPS en ligne, précise et âgée de 120 secondes maximum ;
- destination valide et non nulle ;
- secret `MAPBOX_ACCESS_TOKEN` conservé côté serveur.

## Sortie réussie

```json
{
  "success": true,
  "provider": "mapbox",
  "distance_meters": 4200,
  "duration_seconds": 780,
  "geometry": { "type": "LineString", "coordinates": [] },
  "calculated_at": "...",
  "position_last_seen_at": "..."
}
```

Le résultat est enregistré dans les champs `remaining_route_*` de `deliveries`. Il ne modifie jamais `delivery_fee` ni la distance initiale facturée.

## Erreurs importantes

- `courier_position_stale` : dernière position trop ancienne ;
- `courier_position_invalid` / `courier_position_accuracy_invalid` : GPS inutilisable ;
- `route_not_found` : Mapbox n’a pas fourni un itinéraire exploitable ;
- `routing_provider_unreachable` : fournisseur temporairement indisponible.
