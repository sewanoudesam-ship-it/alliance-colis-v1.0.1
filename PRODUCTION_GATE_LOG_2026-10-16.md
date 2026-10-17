
## Porte 1 — mise en conformité et déploiement

**Statut : PARTIELLEMENT VALIDÉE**

La migration additive a été appliquée en production et vérifiée. Les champs `remaining_route_*`, les contraintes et l’index existent désormais. `calculate_delivery_fee()` applique la méthode A et n’est plus exécutable par `anon` ou `authenticated`.

Les trois Edge Functions sont actives avec JWT obligatoire :

| Fonction | Version active |
|---|---:|
| `quote-delivery` | 4 |
| `calculate-delivery-route` | 6 |
| `calculate-delivery-remaining-route` | 1 |

Les trois endpoints renvoient `401` sans authentification, ce qui confirme la protection de la passerelle.

## Porte 3 — données opérationnelles

**Statut : BLOQUÉE**

La production contient 8 livraisons, toutes L1. L’entrepôt actif possède des coordonnées valides. Une livraison active présente cependant une destination GPS absente :

- livraison : `692bf115-b4e9-47dd-a4e2-c3afd997a126` ;
- commande : `5ac21b98-0652-47c1-bc9e-721f129c93c7` ;
- statut livraison : `accepted` ;
- statut commande : `in_delivery` ;
- adresse texte : `Cité Maca non loin de la pharmacie` ;
- latitude/longitude : absentes ;
- source de localisation : absente.

La route Mapbox ne doit pas utiliser une adresse approximative ni la position du coursier comme destination. Cette mission doit recevoir des coordonnées exactes depuis le client ou être mise en attente par un opérateur autorisé avant que L1 soit déclaré opérationnel à 100 %.
