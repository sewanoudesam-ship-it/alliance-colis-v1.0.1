# Spécification technique — Résolution de localisation serveur

**Projet :** Alliance Colis V1
**Lot :** 9.4 — Confirmation cartographique obligatoire
**Statut :** implémentation du socle serveur
**Date :** 8 novembre 2026

## 1. Objectif

Remplacer la confiance accordée aux champs GPS et aux métadonnées envoyés directement par le navigateur par une résolution créée côté serveur, temporaire, rattachée à l’utilisateur authentifié et consommable une seule fois.

Le navigateur peut proposer une adresse, une position ou un déplacement de pin, mais il ne peut pas créer, confirmer, modifier ou prolonger lui-même une résolution en base.

## 2. Cycle de vie

```text
résolution backend
  → pending
  → confirm-location
  → confirmed
  → quote/checkout consomme la résolution
  → consumed
```

Une résolution non confirmée expire automatiquement selon `expires_at`. La confirmation ne prolonge jamais le TTL. Une résolution confirmée mais expirée ne peut plus être utilisée pour un devis.

## 3. Table `public.location_resolutions`

### Identité et propriétaire

- `id` : UUID public opaque, clé primaire.
- `user_id` : utilisateur authentifié propriétaire de la résolution.
- `purpose` : `customer_delivery`, `pickup`, `dropoff` ou `courier_navigation`.

### Provenance serveur

- `source` : `gps`, `geocoded_address` ou `manual_pin`.
- `provider` : `here`, `mapbox`, `browser_gps`, `alliance_server` ou autre fournisseur validé.
- `provider_result_id` : identifiant du résultat fournisseur, si disponible.
- `query` : requête normalisée à l’origine de la résolution.
- `address_label` : libellé retourné ou adresse inverse.
- `confidence` : `high`, `medium` ou `low`.
- `accuracy_m` : précision déclarée ou calculée, bornée à 1 000 m pour les positions GPS utilisées par le devis.
- `metadata` : objet JSON serveur, sans secret ni token fournisseur.

### Coordonnées et confirmation

- `latitude`, `longitude` : coordonnées résolues par le backend.
- `confirmed_latitude`, `confirmed_longitude` : point effectivement confirmé, écrit uniquement par `confirm-location`.
- `confirmation_method` : `exact_match` ou `manual_pin`.
- `confirmed_at` : horodatage de confirmation serveur.
- `consumed_at` : horodatage de consommation par un devis ou un parcours métier.
- `expires_at` : expiration courte, fixée à la création.

## 4. Règles de sécurité

1. RLS est activé.
2. `anon` et `authenticated` ne disposent d’aucun droit direct sur la table.
3. Les Edge Functions utilisent uniquement le rôle de service côté serveur.
4. Toute lecture est filtrée par `user_id = auth.uid()` côté fonction.
5. Une résolution doit être `confirmed_at IS NULL`, `consumed_at IS NULL` et `expires_at > now()` au moment de la confirmation.
6. Une confirmation est idempotente seulement si elle a déjà été finalisée par le même appel métier ; le endpoint ne réécrit jamais une confirmation existante.
7. Une confirmation manuelle ne peut pas déplacer le point de plus de 1 000 m par rapport au point résolu.
8. Les coordonnées invalides, `(0,0)`, NaN, infinis et précisions GPS supérieures à 1 000 m sont refusés.
9. Le client ne peut pas fournir une confiance, une source ou un résultat fournisseur qui remplacerait les valeurs stockées côté serveur.
10. Les devis futurs devront accepter `resolution_id` et vérifier la ligne confirmée côté serveur avant d’écrire le prix ou de créer le paiement.

## 5. Contrat `confirm-location`

### Requête

```json
{
  "resolution_id": "uuid",
  "confirmation_latitude": 5.35,
  "confirmation_longitude": -4.01,
  "confirmation_method": "exact_match"
}
```

`confirmation_latitude` et `confirmation_longitude` sont facultatives pour `exact_match`. Elles sont obligatoires pour `manual_pin`.

### Réponse succès

```json
{
  "success": true,
  "resolution_id": "uuid",
  "purpose": "customer_delivery",
  "latitude": 5.35,
  "longitude": -4.01,
  "source": "geocoded_address",
  "confidence": "high",
  "confirmed_at": "2026-11-08T01:00:00.000Z",
  "expires_at": "2026-11-08T01:10:00.000Z"
}
```

### Erreurs contractuelles

- `401 unauthorized` : session absente ou invalide.
- `400 resolution_id_required` : identifiant absent ou invalide.
- `422 invalid_confirmation_method` : méthode inconnue.
- `422 invalid_confirmation_coordinates` : coordonnées invalides.
- `404 location_resolution_not_found` : résolution inaccessible ou inconnue.
- `409 location_resolution_not_confirmable` : expirée, déjà confirmée ou consommée.
- `422 location_pin_displacement_too_large` : déplacement supérieur à 1 km.
- `503 backend_not_configured` : variables Supabase manquantes.

## 6. Intégration ultérieure aux devis

L’étape suivante modifiera `quote-delivery` et `quote-delivery-request` afin qu’ils reçoivent un ou deux `resolution_id` au lieu de considérer `delivery_latitude`, `delivery_longitude`, `delivery_accuracy_m` et les métadonnées client comme autorité.

Le serveur devra :

1. charger la résolution appartenant à l’utilisateur ;
2. exiger `confirmed_at IS NOT NULL` ;
3. refuser `expires_at <= now()` ou `consumed_at IS NOT NULL` ;
4. copier les coordonnées et la provenance depuis la table ;
5. calculer l’itinéraire et le prix à partir de ces valeurs serveur ;
6. marquer la résolution consommée dans la même transaction que le checkout ou la création de la course.

## 7. Non-objectifs de cette étape

Cette livraison ne modifie pas encore les prix, les wallets, les payouts, les paiements, le dispatch ou les données historiques. Elle installe uniquement la preuve serveur nécessaire au durcissement cartographique.

## 8. Carte de confirmation du pin rouge

La carte utilisée pour déplacer le point client n'utilise plus Leaflet. Elle utilise Mapbox Static Images via l'Edge Function `render-location-map`.

- le token Mapbox reste exclusivement côté serveur ;
- le navigateur reçoit uniquement une image cartographique proxifiée ;
- le pin rouge est un élément interactif de l'interface, superposé à la carte ;
- un clic ou un déplacement du pin est converti en coordonnées Web Mercator à zoom contrôlé ;
- le point est recentré et la carte est régénérée après validation du déplacement ;
- les cartes de suivi coursier historiques conservent temporairement Leaflet et ne sont pas modifiées par ce lot.

Cette séparation évite d'exposer une clé fournisseur tout en fournissant une expérience de confirmation plus cohérente avec Alliance Colis : repère rouge précis, correction tactile, zoom stable et confirmation serveur obligatoire dans l'étape suivante.

## 9. Boucle d’exécution validée

Le parcours applicatif utilise désormais le flux suivant :

```text
GPS ou pin déplacé
  → resolve-location
  → confirm-location
  → reverse-geocode-delivery-location
  → adresse inverse affichée
  → resolution_id transmis au devis
```

Les devis sont fermés par défaut lorsqu’ils ne reçoivent pas une résolution confirmée :

- L1 : `delivery_resolution_id` obligatoire ;
- L2 : `pickup_resolution_id` et `delivery_resolution_id` obligatoires ;
- L3 : `delivery_resolution_id` obligatoire, l’origine boutique restant vérifiée côté serveur.

Les coordonnées brutes encore présentes dans certains appels historiques ne sont plus utilisées comme autorité par les fonctions de devis. Les coordonnées routées sont lues depuis la résolution confirmée en base.
