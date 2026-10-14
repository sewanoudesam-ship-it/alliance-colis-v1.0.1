# Système GPS actuel d’Alliance Colis — diagnostic vérifié

Date : 14 octobre 2026

## Réponse directe

Alliance Colis utilise actuellement **la géolocalisation native du navigateur**, **Leaflet** pour afficher la carte, **OpenStreetMap** comme fond cartographique et **Supabase Realtime** pour recevoir les mises à jour de la livraison.

Ce n’est pas encore un système GPS complet de dispatch comparable à Yango.

## Ce qui existe réellement dans le code actuel

### 1. Localisation de la boutique

Dans `frontend/src/components/seller/CreateShop.tsx`, l’application appelle `navigator.geolocation.getCurrentPosition()` une seule fois lorsque le vendeur demande de localiser sa boutique.

Les coordonnées sont enregistrées dans :

```text
shops.shop_lat
shops.shop_lng
```

Cette position est fixe. Elle concerne la boutique et non le coursier.

Migration correspondante :

```text
supabase/migrations/20261009070000_add_shop_coordinates.sql
```

### 2. Carte de suivi client

Le composant utilisé est :

```text
frontend/src/components/tracking/LiveTracking.tsx
```

Il utilise :

- `react-leaflet` ;
- `Leaflet` ;
- les tuiles `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png` ;
- aucune clé Google Maps ou Mapbox.

Le composant affiche la position uniquement lorsque la livraison contient :

```text
deliveries.courier_lat
deliveries.courier_lng
```

### 3. Mise à jour temps réel côté client

Le client s’abonne à Supabase Realtime sur les mises à jour de la livraison :

```text
postgres_changes
schema: public
table: deliveries
event: UPDATE
filter: id=eq.<delivery_id>
```

Lorsque Supabase reçoit une mise à jour de cette ligne, la carte est actualisée.

### 4. Ce qui manque dans le système actuellement déployé

Dans le parcours coursier de `master`, aucune logique ne :

- demande continuellement la position GPS du coursier ;
- appelle `watchPosition()` ;
- écrit une position GPS dans Supabase ;
- met à jour `deliveries.courier_lat` et `deliveries.courier_lng` ;
- conserve `last_seen_at` ;
- distingue coursier en ligne et coursier disponible ;
- calcule la distance du coursier au point de collecte ;
- sélectionne automatiquement le coursier le plus proche.

La carte client est donc techniquement prête à écouter une position, mais le producteur de cette position n’est pas encore présent dans la version live.

## Ce que contient la branche P0 à P2 non déployée

La branche actuelle :

```text
feat/p0-p2-logistics-dispatch
```

contient une première base P1/P2 :

- table `courier_presence` ;
- statut en ligne ;
- disponibilité ;
- latitude ;
- longitude ;
- précision GPS ;
- `last_seen_at` ;
- propositions de courses ;
- expiration ;
- acceptation ou refus ;
- recherche du coursier disponible le plus proche.

Cette base est dans la migration :

```text
supabase/migrations/20261014140000_logistics_traceability_presence_dispatch.sql
```

Elle n’est pas encore appliquée en production.

Important : cette première implémentation utilise actuellement `getCurrentPosition()` toutes les 30 secondes dans le dashboard coursier. Pour un suivi GPS plus fiable pendant une mission active, il faudra remplacer ou compléter ce mécanisme par `watchPosition()`, avec filtrage de précision, limitation de fréquence et arrêt automatique hors ligne ou en fin de mission.

## Architecture GPS recommandée

### Coursier

Le coursier doit disposer d’un bouton clair :

- Hors ligne ;
- En ligne mais indisponible ;
- En ligne et disponible ;
- En mission.

Lorsque le coursier passe en ligne, le navigateur doit demander explicitement l’autorisation GPS. La position doit être envoyée uniquement lorsque l’utilisateur a accepté et selon les règles de confidentialité affichées.

Pendant une mission active, le client GPS recommandé est :

```text
navigator.geolocation.watchPosition()
```

avec :

- `enableHighAccuracy: true` pendant une mission ;
- `maximumAge` limité ;
- `timeout` borné ;
- validation de la précision ;
- limitation du nombre d’écritures en base ;
- `clearWatch()` lorsque le coursier se déconnecte ou termine la mission.

La Geolocation API exige HTTPS et une autorisation explicite de l’utilisateur. Elle peut aussi être bloquée par la politique `Permissions-Policy`. [1]

### Serveur Supabase

La position courante devrait être stockée dans `courier_presence`, et non seulement dans `deliveries`, car :

- un coursier peut être disponible avant d’avoir une mission ;
- la position sert au dispatch ;
- il faut connaître sa fraîcheur ;
- l’accès doit être limité à l’admin, au coursier lui-même et au client concerné par sa livraison.

La livraison peut conserver une copie de la dernière position autorisée pour simplifier le suivi client, mais cette copie doit être écrite par une RPC contrôlée, pas par un `UPDATE` libre du navigateur.

Les tables exposées par Supabase doivent combiner privilèges SQL et politiques RLS. Supabase rappelle qu’une table exposée sans RLS peut être accessible à tout rôle disposant d’un grant, et que les clés privilégiées ne doivent jamais être exposées dans le navigateur. [2]

### Suivi client

Le client ne doit pas recevoir la position de tous les coursiers. Il doit recevoir uniquement :

- la position du coursier affecté à sa commande ;
- les événements de sa livraison ;
- une position dont la fraîcheur est affichée ou contrôlée.

Supabase Realtime peut diffuser les changements Postgres, mais chaque événement est autorisé pour chaque abonné. Il faut donc filtrer les événements par livraison et limiter les colonnes transmises. Supabase recommande également Broadcast lorsque le volume de changements et d’abonnés devient important. [3]

## Ce qu’il faut faire maintenant

1. Appliquer la migration P0 à P2 d’abord dans un environnement de test contrôlé, jamais directement sans validation.
2. Ajouter une vraie mise à jour GPS côté coursier avec `watchPosition()` pendant les périodes autorisées.
3. Créer une RPC d’écriture de position qui vérifie le rôle, le propriétaire du profil, la latitude, la longitude, la précision et la fréquence minimale d’écriture.
4. Synchroniser la position utile au suivi client avec la livraison effectivement assignée.
5. Configurer les politiques RLS pour protéger les positions.
6. Tester avec deux coursiers concurrents, un coursier hors ligne, une position ancienne, une faible précision et une livraison déjà assignée.
7. Activer ensuite l’auto-dispatch et observer les offres, refus, expirations et réaffectations.

## Conclusion

Le système actuel possède une **couche cartographique et un écouteur temps réel**, mais pas encore le système GPS opérationnel complet.

En termes simples :

> Alliance Colis sait afficher une position GPS si elle existe dans `deliveries.courier_lat` et `deliveries.courier_lng`, mais la version live ne produit pas encore régulièrement cette position depuis l’espace coursier.

La branche P0 à P2 commence à ajouter cette capacité avec `courier_presence`, mais elle doit encore être validée, enrichie avec une surveillance continue et déployée de façon contrôlée.

## Références

[1]: https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition "MDN Geolocation watchPosition"
[2]: https://supabase.com/docs/guides/database/postgres/row-level-security "Supabase Row Level Security"
[3]: https://supabase.com/docs/guides/realtime/postgres-changes "Supabase Realtime Postgres Changes"
