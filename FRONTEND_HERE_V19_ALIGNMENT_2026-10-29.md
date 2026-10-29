# Alignement du frontend Alliance Colis sur HERE Discover — v19

**Date :** 29 octobre 2026
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`, branche `master`
**Commit de base :** `450ba23` (`feat: add interactive delivery GPS maps`)
**Projet Supabase :** `cyhegnomrlzdbeepfnia`

## Conclusion

La fonction de production `geocode-delivery-address` est ACTIVE en v19 avec `verify_jwt: true`. Le frontend utilisait déjà le contrat d’entrée `{ query, proximity? }` et les mêmes coordonnées normalisées `place_name`, `latitude`, `longitude`. Ses types de méthode de recherche et ses erreurs utilisateur restaient toutefois orientés Mapbox/Gemini, et les résultats JSON étaient adoptés sans valider le nom ni les coordonnées.

J’ai aligné le service frontend pour reconnaître `here_discover_multi_query`, lire les indicateurs `here_used` et `mapbox_used`, tolérer les champs descriptifs optionnels et filtrer les candidats invalides avant qu’ils atteignent les formulaires ou la carte. La proximité n’est envoyée que si latitude et longitude sont valides. Les erreurs HERE et les indisponibilités HTTP 502/503/504 ont des messages français dédiés. Le debounce existant a été ajusté à 400 ms et la protection contre les résultats périmés est conservée.

Aucune fonction de routage, tarification, fonction de paiement, clé, politique RLS, donnée ou schéma n’a été modifié. Les modifications sont locales, non commitées et non déployées.

## Éléments audités

Dans le frontend, les appels trouvés sont les suivants :

- `frontend/src/services/orderService.ts` appelle `geocode-delivery-address`, `reverse-geocode-delivery-location` et `quote-delivery`.
- `frontend/src/services/deliveryService.ts` appelle `calculate-delivery-route` et `calculate-delivery-remaining-route`.
- `frontend/src/services/deliveryRequestService.ts` appelle `quote-delivery-request`.
- `frontend/src/components/shared/AddressAutocompleteInput.tsx` est le composant partagé de recherche par adresse. Il est utilisé par le checkout client et le formulaire de livraison externe. Les autres interfaces repérées utilisent la géolocalisation du navigateur ou des coordonnées de boutique, pas ce composant d’autocomplétion.
- `frontend/src/components/shared/DeliveryLocationMap.tsx`, ajouté dans le commit antérieur `450ba23`, affiche le marqueur éditable pour le checkout et les points de livraison externes.
- `frontend/src/components/tracking/LiveTracking.tsx` et `frontend/src/components/courier/CourierLiveRoute.tsx` affichent des cartes Leaflet de suivi et de route. Le parcours de recherche d’adresse ne les remplace pas.

Les dépendances client directes ne comprennent pas Mapbox SDK, HERE SDK ni Google Maps SDK. Le frontend ne contient aucun accès à `HERE_API_KEY`, `MAPBOX_ACCESS_TOKEN` ou à une clé secrète Gemini. `VITE_GOOGLE_MAPS_API_KEY` est déclaré dans `frontend/src/vite-env.d.ts`; aucun usage de cette variable n’a été trouvé dans `frontend/src` pendant cette vérification.

## Contrat v19 vérifié en production

Le code de `geocode-delivery-address` v19 accepte POST avec `query` (chaîne normalisée, longueur 3–180) et une proximité facultative `{ latitude, longitude }`. La fonction valide le JWT via `auth.getUser`, lit `HERE_API_KEY` côté serveur et appelle HERE Discover sur `https://discover.search.hereapi.com/v1/discover` en limitant la recherche au pays CIV et à la langue française.

Les résultats sont normalisés en `place_name`, `latitude`, `longitude`, avec des informations facultatives telles que `id`, `relevance`, `feature_type`, `matched_query`, `match_confidence` et `match_reason`. Le code rejette les coordonnées non numériques, hors limites, ou (0,0). Il peut retourner une liste vide ; le cas « toutes les requêtes fournisseur en erreur et aucun résultat » retourne `here_search_unavailable` et HTTP 502. Une fonction réussie fournit notamment `search_method: "here_discover_multi_query"`, `here_used: true`, `mapbox_used: false`, les indicateurs Gemini/Google Maps à faux, `candidates_count`, `attempted_queries` et `no_confident_match`.

Les lieux, quartiers et noms de commerces sont des correspondances proposées par HERE, non une garantie d’exactitude. Le frontend affiche la confiance comme une correspondance estimée ; il ne l’utilise pas pour outrepasser la confirmation manuelle déjà requise par le parcours de livraison. Les coordonnées invalides sont filtrées avant l’affichage et la sélection.

L’appel au client Supabase officiel (`supabase.functions.invoke`) est conservé. Le frontend réessaie après rafraîchissement de session sur un 401. Un appel direct sans authentification à l’endpoint de production a retourné HTTP 401 ; ce test n’a pas atteint HERE et ne valide donc pas la recherche avec session utilisateur.

## Fournisseurs de routage et tarification — hors migration HERE

Les Edge Functions de production consultées sont :

- `calculate-delivery-route` v15, JWT requis : charge une livraison par `delivery_id`, valide l’accès utilisateur et ses coordonnées d’origine/destination, puis appelle Mapbox Directions. Elle stocke la distance et la géométrie de route.
- `quote-delivery` v11, JWT requis : attend `delivery_latitude` et `delivery_longitude`, utilise Mapbox Directions depuis l’entrepôt actif, puis appelle le RPC `calculate_delivery_fee` et enregistre un devis.
- `quote-delivery-request` v8, JWT requis : attend `delivery_request_id`, lit les coordonnées d’origine et destination de la demande, utilise Mapbox Directions, puis appelle `calculate_delivery_fee`.
- `calculate-delivery-remaining-route` v13, JWT requis : utilise la position récente du coursier et la destination de livraison, puis appelle Mapbox Directions.
- `reverse-geocode-delivery-location` v8, JWT requis : attend latitude/longitude et utilise Mapbox Geocoding inverse pour retourner une adresse lisible.

Aucune de ces fonctions n’a été migrée vers HERE par les changements frontend. Le calcul de distance routière reste distinct du géocodage Discover. Le SDK ou jeton Mapbox n’a pas été supprimé : Mapbox est toujours nécessaire côté serveur pour les fonctions ci-dessus.

## Corrections locales

Fichiers modifiés dans cette tâche :

- `frontend/src/services/orderService.ts` : union `GeocodeSearchMethod` étendue à HERE sans supprimer les anciens types ; ajout du parsing défensif des résultats ; rejet des coordonnées nulles, invalides, hors limites ou (0,0) ; normalisation des champs optionnels ; transmission de proximité conditionnelle ; traduction française des erreurs HERE et des indisponibilités HTTP ; capture des drapeaux du contrat v19.
- `frontend/src/components/shared/AddressAutocompleteInput.tsx` : debounce passé de 350 à 400 ms ; libellé de confiance reformulé en « correspondance estimée ».

Aucun autre fichier frontend n’a été modifié dans cette étape. Le composant cartographique interactif existe déjà dans le commit publié `450ba23`.

## Vérifications et limites

- `npm run build` : réussi (TypeScript, Vite, précache PWA).
- `npm run lint` : réussi.
- `git diff --check` : réussi.
- Appel non authentifié de la fonction de production : HTTP 401, attendu puisque JWT est activé.
- Aucun test automatisé unitaire n’est configuré dans `frontend/package.json`.
- Aucune session utilisateur n’a été disponible pour tester les recherches réelles « Pharmacie Angré », « Marché d’Angré » ou « Carrefour Policier, Azito, Yopougon ».
- Les scénarios de recherche vide, plusieurs candidats, deux recherches rapides, réponse réseau invalide, HTTP 502 et synchronisation manuelle sur une carte n’ont pas été exécutés de bout en bout. Les comportements sont couverts par le code vérifié, mais non prétendus comme tests réussis.
- Le build local utilise Node.js 22.23.4 alors que le dépôt déclare Node.js 24 dans `.nvmrc`; le build est réussi ici, mais la CI prévue sur Node 24 demeure le contrôle de référence.
- La présence effective du secret serveur `HERE_API_KEY` n’a pas été inspectée. Le code de production requiert ce secret et renvoie `here_not_configured` si absent.

## État Git et déploiement

Le dépôt était propre sur `master` à `450ba23` avant les modifications de cette étape. L’état final contient des changements locaux dans les deux fichiers ci-dessus. Ils ne sont ni committés ni poussés. Aucun déploiement frontend ou Supabase n’a été déclenché. La production consultée continue d’indiquer le géocodeur actif en v19.
