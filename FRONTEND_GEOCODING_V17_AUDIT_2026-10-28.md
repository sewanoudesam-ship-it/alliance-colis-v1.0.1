# Audit frontend / géolocalisation Supabase v17 — Alliance Colis

**Date :** 28 octobre 2026
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`, branche `master`
**Projet Supabase :** `cyhegnomrlzdbeepfnia` (`Alliance Colis 's Project`)
**Périmètre :** recherche d’adresse, sélection GPS, carte, calcul d’itinéraire et devis.

## Conclusion

Le frontend appelait correctement les fonctions de géocodage et de devis pour les contrats JSON vérifiés. Il transmettait une adresse sous `query`, une proximité sous `proximity.latitude` et `proximity.longitude`, puis les coordonnées de destination sous `delivery_latitude` et `delivery_longitude`. Les coordonnées Mapbox sont en ordre longitude/latitude dans les requêtes d’itinéraire serveur, tandis que le frontend conserve l’ordre latitude/longitude ; les conversions examinées sont cohérentes.

La lacune d’interface confirmée était l’absence de carte de sélection/correction du point GPS dans le checkout et dans la demande de course externe. Le client pouvait sélectionner un résultat puis confirmer des chiffres, sans voir le marqueur sur une carte. Une carte Leaflet interactive est maintenant ajoutée localement aux deux parcours, avec marqueur déplaçable et correction au toucher/clic. Toute correction réinitialise la confirmation GPS. Les suggestions affichent aussi les coordonnées et le motif de confiance lorsque ces données sont présentes.

Les vérifications de code ne démontrent pas encore un parcours complet en production : aucun test avec un utilisateur authentifié, les services Gemini/Google Maps/Mapbox et un tarif réel n’a été effectué. Aucun changement n’a été poussé sur GitHub ni déployé.

## Code examiné

Frontend :

- `frontend/src/services/orderService.ts` — contrat de géocodage, gestion des erreurs, `quote-delivery` et création de commande.
- `frontend/src/components/shared/AddressAutocompleteInput.tsx` — recherche, présentation et sélection des candidats.
- `frontend/src/components/customer/Checkout.tsx` — GPS navigateur, confirmation, envoi du devis et checkout.
- `frontend/src/components/customer/ExternalDelivery.tsx` — points A/B, géocodage et demande de devis externe.
- `frontend/src/services/deliveryRequestService.ts` — RPC de création de demande et contrat `quote-delivery-request`.
- `frontend/src/services/deliveryService.ts` — appel frontend de calcul de route pour une livraison existante.

Supabase production : code lu dans le projet ci-dessus pour `geocode-delivery-address` v17, `calculate-delivery-route` v14, `quote-delivery` v10 et `quote-delivery-request` v7. Les quatre fonctions ont `verify_jwt: true`.

Code Supabase versionné dans le dépôt : `supabase/functions/geocode-delivery-address/index.ts`, ainsi que les sources de `calculate-delivery-route` et `quote-delivery`.

## Contrats réellement constatés

`geocode-delivery-address` accepte une requête POST dont le champ d’adresse est `query` (3 à 180 caractères). `proximity` est facultatif et accepte `latitude` et `longitude`. La fonction valide un bearer token par `auth.getUser`. Elle retourne notamment `success`, `results`, `interpreted_query`, `search_method`, `gemini_interpretation_used`, `google_maps_grounding_used`, `gemini_ranking_used`, `attempted_queries`, `candidates_count` et `no_confident_match`. Les candidats Mapbox portent `place_name`, `latitude`, `longitude`, `relevance`, `feature_type`, `matched_query` et, après classement, `match_confidence` et `match_reason`. Les erreurs comprennent notamment `unauthorized` (401), `invalid_json` / `address_query_invalid` (400), et des erreurs de configuration ou d’indisponibilité (502–504/503).

Le frontend envoie bien `{ query, proximity }` avec `supabase.functions.invoke`. En cas de 401, il tente un rafraîchissement de session et réessaie. Il interprète les noms et les coordonnées des candidats, mais n’expose pas encore le booléen `google_maps_grounding_used` aux composants. Certains échecs HTTP restent traduits par un message général. Dans le backend v17, une recherche Mapbox vide ou en erreur peut aboutir à `success: true` avec une liste vide ; le frontend ne peut donc pas distinguer de manière fiable « aucun lieu » d’un fournisseur Mapbox indisponible.

`quote-delivery` attend exactement `{ delivery_latitude, delivery_longitude }` et retourne le `quote_id`, la distance Mapbox, la durée, les frais et l’expiration. La fonction valide les coordonnées, calcule une route `driving` à partir de la première entrepôt active et appelle le RPC `calculate_delivery_fee`. Le tarif est calculé côté serveur, non dans le frontend. La fonction vérifie aussi une configuration de tarifs active unique et des valeurs attendues de base dans son code ; aucune règle commerciale n’a été modifiée.

`calculate-delivery-route` est une fonction de suivi d’une livraison déjà créée : elle attend `delivery_id`, vérifie l’accès utilisateur/propriétaire, choisit l’origine selon le mode de livraison et écrit les résultats de route dans `deliveries`. Ce n’est pas le contrat appelé directement par le checkout pour obtenir un prix.

Pour une demande externe, le frontend appelle ensuite `quote-delivery-request` avec `{ delivery_request_id }`. Le serveur lit les coordonnées enregistrées, demande un itinéraire Mapbox routier, puis utilise le RPC de calcul des frais. La sélection et le calcul des distances restent ainsi distincts du frontend.

## Gemini et Google Maps Grounding

La fonction de production appelle `POST https://generativelanguage.googleapis.com/v1beta/interactions`, avec le modèle `gemini-3.8-flash` et `tools: [{ type: "google_maps" }]`. Cette route, ce modèle et la forme de base de l’outil correspondent à la documentation Google actuelle ; les coordonnées de proximité sont transmises comme latitude et longitude distinctes [1]. La clé est lue depuis `GEMINI_API_KEY` côté Edge Function, pas depuis le bundle frontend. La recherche Mapbox demeure la source des coordonnées, ce qui évite d’utiliser une coordonnée fabriquée par Gemini.

Une réserve de preuve demeure : la fonction marque `google_maps_grounding_used` vrai lorsqu’elle obtient du texte non vide. Elle ne vérifie pas la présence d’une annotation `place_citation` ni d’une preuve de grounding dans la réponse. Or la documentation montre les citations de lieu comme métadonnées des blocs texte et précise que Grounding peut ne pas être utilisé dans une réponse donnée [1]. La présence du tool dans la requête et une réponse textuelle ne suffisent donc pas à confirmer son exécution effective. Le code v17 journalise les échecs Maps, mais n’expose pas de statut d’erreur détaillé au frontend.

La documentation limite actuellement les prompts et réponses Grounding with Google Maps à l’anglais [1]. La requête de grounding v17 est principalement rédigée en anglais, mais l’adresse d’origine peut rester en français. Ce comportement doit être validé sur des requêtes réelles à Abidjan avant de conclure que les lieux locaux sont couverts.

Le code de production limite à cinq les recherches Mapbox dans le parcours géocodage multi-requête, en plus des requêtes de directions pour les devis. Pour Gemini 3 et les modèles ultérieurs, Google indique un quota gratuit partagé de 5 000 recherches Maps par mois, puis 14 USD par 1 000 recherches, chaque recherche déclenchée par le modèle étant comptée [1]. Les appels actuels peuvent donc produire un coût variable ; les volumes réels ne sont pas accessibles dans cet audit.

## Écarts de version serveur

Le code local versionné dans `supabase/functions/geocode-delivery-address/index.ts` ne contient pas `groundWithGoogleMaps` et ne renvoie pas les champs `google_maps_grounding_used` et `no_confident_match` comme la source récupérée de la v17 déployée. Il s’agit d’une dérive significative entre GitHub et production. Redéployer le code local tel quel pourrait supprimer la fonctionnalité Grounding actuellement présente en production. Le code local n’a pas été synchronisé ni déployé dans le cadre de cet audit.

Les fonctions de calcul de devis utilisent bien Mapbox Directions pour la distance routière. Les résultats de route et les prix ne sont pas calculés par le navigateur. Les clés Gemini et Mapbox requises sont référencées côté serveur. L’accès de lecture disponible ne permettait pas d’inspecter les valeurs des secrets ni de certifier leur configuration effective.

## Modifications locales

Fichiers modifiés :

- `frontend/src/components/shared/DeliveryLocationMap.tsx` — nouveau composant Leaflet réutilisable. Il centre la carte sur les coordonnées choisies, affiche un marqueur déplaçable et permet une correction par clic/toucher.
- `frontend/src/components/customer/Checkout.tsx` — affiche la carte une fois que les coordonnées sont valides ; toute correction remet la confirmation à faux et marque la source comme confirmation manuelle.
- `frontend/src/components/customer/ExternalDelivery.tsx` — affiche la carte pour les points de collecte et de livraison lorsque les coordonnées sont valides ; les corrections passent par l’état existant qui invalide la confirmation et le devis.
- `frontend/src/components/shared/AddressAutocompleteInput.tsx` — affiche dans les suggestions les coordonnées et le motif de correspondance renvoyés par le backend.

Aucune logique de tarification, règle RLS, clé de sécurité, table, fonction en production ou donnée n’a été modifiée. Aucun push GitHub ni déploiement Supabase n’a été réalisé.

## Tests et limites

- `npm ci` : réussi, zéro vulnérabilité signalée. Avertissement de moteur : ce projet exige Node.js `>=24 <25`, alors que l’environnement d’audit utilise Node.js `22.23.4`.
- `npm run build` : réussi (TypeScript, Vite et précache PWA).
- `npm run lint` : réussi sans erreur.
- `git diff --check` : réussi.
- Tests unitaires/intégration : aucun script de test n’est déclaré dans `frontend/package.json`.
- Test utilisateur JWT : non exécuté ; aucune session utilisateur d’Alliance Colis n’était disponible dans cet environnement.
- Adresses de test (Azito, Niangon, Angré, Abobo et repères) : aucun candidat ni résultat n’est affirmé. Elles nécessitent une session authentifiée et les appels réels aux fournisseurs.
- Sessions expirées, absence de résultats, ambiguïté et indisponibilité fournisseur : pas de tests de bout en bout effectués.
- Affichage sur navigateur/mobile : build compilé, mais interaction tactile et rendu de carte non validés dans un navigateur utilisateur.

## État de livraison

Le dépôt local est sur `master`, aligné sur `origin/master` avant les changements. Les quatre fichiers frontend listés ci-dessus sont modifiés ou non suivis localement. Il n’y a eu ni commit, ni push, ni déploiement. La production Supabase continue d’indiquer `geocode-delivery-address` ACTIVE v17 avec JWT activé. Le statut du site frontend en production n’a pas été vérifié.

## Références

[1]: https://ai.google.dev/gemini-api/docs/maps-grounding "Documentation Gemini Grounding with Google Maps"
