# Audit de l’intégration Mapbox — Alliance Colis

**Date :** 16 octobre 2026  
**Dépôt audité :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Commit audité :** `21ad175` (`master`, synchronisé avec `origin/master`)  
**Projet Supabase vérifié en lecture seule :** `cyhegnomrlzdbeepfnia` (`ACTIVE_HEALTHY`, `eu-west-1`)

## 1. Périmètre et méthode

L’audit a été réalisé avant toute modification, conformément à la mission demandée :

- lecture du code frontend, des Edge Functions, des migrations et des contrats SQL ;
- recherche de tous les calculs de distance, tarif, durée, route et GPS ;
- inspection en lecture seule du projet Supabase réel ;
- compilation du frontend ;
- vérification de la présence de tests automatisés dédiés.

**Aucune migration, insertion, mise à jour ou suppression n’a été exécutée.** Le dépôt local est propre et aucun fichier applicatif n’a été modifié.

## 2. Résumé exécutif

Mapbox est bien intégré comme fournisseur de routage côté serveur pour le checkout L1 et pour un calcul de route de livraison. La clé n’est pas exposée dans le frontend : les Edge Functions lisent `MAPBOX_ACCESS_TOKEN` côté serveur.

Cependant, l’intégration actuelle n’est pas encore le moteur central complet demandé pour L1/L2/L3 et le suivi du livreur :

1. **Le devis avant commande est limité à L1** : `quote-delivery` sélectionne directement le premier entrepôt actif et ne reçoit aucun mode logistique ni origine L2/L3.
2. **Le calcul tarifaire Mapbox et la fonction tarifaire historique divergent** : le devis Mapbox facture `ceil(distance - 5)` kilomètres supplémentaires, alors que `calculate_delivery_fee(distance)` facture la fraction exacte.
3. **Le calcul de route de livraison n’est pas relié au suivi GPS restant** : `calculate-delivery-route` calcule `pickup -> destination`, pas `position GPS actuelle du coursier -> destination`.
4. **Le calcul de route n’est pas appelé par l’interface** : la fonction frontend existe, mais aucune composante ne l’invoque actuellement.
5. **L’itinéraire n’est pas retourné** : les appels Directions utilisent `overview=false` et la réponse ne persiste ni ne renvoie de géométrie.
6. **L’état réel confirme l’absence d’exécution du nouveau flux** : `delivery_quotes` est vide et les 8 livraisons présentes ont `route_status = not_calculated`.
7. **Le suivi GPS réel repose sur `courier_presence`, sans recalcul Mapbox de distance/durée restante**. Le RPC déployé ne met pas à jour de snapshot dans `deliveries`; le client récupère uniquement latitude/longitude/précision/date via RPC.
8. **L2 et L3 sont représentés dans le contrat de dispatch, mais aucune création métier complète de course L2/L3 ni aucun devis Mapbox correspondant n’a été trouvé dans le dépôt.**

## 3. Ce qui est déjà correct

### 3.1 Mapbox côté serveur

Les Edge Functions suivantes lisent le secret côté serveur :

- `supabase/functions/quote-delivery/index.ts`
- `supabase/functions/calculate-delivery-route/index.ts`
- `supabase/functions/geocode-delivery-address/index.ts`
- `supabase/functions/reverse-geocode-delivery-location/index.ts`

Le frontend appelle Supabase Functions et ne contient pas de token Mapbox.

### 3.2 Devis L1 avant paiement

`quote-delivery` :

- valide latitude/longitude ;
- recherche l’entrepôt actif géolocalisé ;
- appelle Mapbox Directions `mapbox/driving` ;
- lit `routes[0].distance` en mètres et `routes[0].duration` en secondes ;
- convertit la distance en kilomètres ;
- calcule le prix côté serveur ;
- persiste le devis dans `delivery_quotes` avec expiration et fournisseur `mapbox`.

`checkout_cart_with_quote` :

- exige un devis ;
- verrouille le devis ;
- vérifie son propriétaire, son expiration et la concordance des coordonnées ;
- reprend `delivery_fee` et `route_distance_km` depuis le devis serveur ;
- interdit l’ancien RPC `checkout_cart` aux utilisateurs authentifiés.

Cela protège correctement le prix contre une simple modification côté téléphone pour le flux checkout couvert.

### 3.3 Origines de dispatch

La migration `20261015190000_fix_dispatch_origin_coordinates.sql` distingue explicitement :

| Mode | Origine codée dans le dispatch |
|---|---|
| L1 | entrepôt actif référencé par `origin_warehouse_id` |
| L2 | `pickup_latitude` / `pickup_longitude` de la mission |
| L3 | boutique référencée par `origin_shop_id`, avec `shop_lat` / `shop_lng` |

Le RPC `resolve_delivery_origin` en production applique aussi des erreurs explicites lorsque l’origine obligatoire manque. C’est une bonne base de contrat, mais elle n’est pas réutilisée par les fonctions Mapbox de devis et de calcul de route.

### 3.4 Suivi GPS côté serveur

Le projet possède une table `courier_presence` et un RPC `courier_update_presence` contrôlé par rôle, coordonnées, précision et appartenance à la mission. Le frontend utilise `watchPosition()` et limite les envois à environ 15 secondes.

Le RPC client `get_customer_delivery_courier_position` limite l’accès au client propriétaire et renvoie la présence du coursier concerné.

## 4. Anomalies et écarts confirmés

### A — Sévérité critique : le moteur de devis ne couvre que L1

**Preuve :** `supabase/functions/quote-delivery/index.ts`, lignes 26–38.

La fonction accepte uniquement :

```text
delivery_latitude
delivery_longitude
```

Puis elle choisit directement :

```text
warehouses where active = true ... limit(1)
```

Elle ne reçoit pas `delivery_id`, `delivery_mode`, `origin_shop_id` ou des coordonnées L2. Elle ne peut donc pas calculer :

- L2 : point de récupération de la mission → point de livraison ;
- L3 : boutique d’origine → client.

**Risque :** une future utilisation de cette fonction pour L2/L3 facturerait une origine d’entrepôt par défaut, contrairement à la règle métier.

### B — Sévérité critique : le calcul de route ne recalcule pas la distance restante

**Preuve :** `supabase/functions/calculate-delivery-route/index.ts`, lignes 54–82.

La fonction reçoit uniquement `delivery_id`, lit `deliveries.pickup_latitude/pickup_longitude`, puis calcule :

```text
pickup -> orders.delivery_latitude/delivery_longitude
```

Elle ne lit pas la position courante du coursier dans `courier_presence` et ne reçoit pas de coordonnées GPS actuelles. Elle produit donc une route initiale ou pickup-to-client, pas une distance restante.

**Conséquence :** la distance facturée et la distance restante ne sont pas encore séparées par deux flux Mapbox réellement opérationnels.

### C — Sévérité haute : aucune géométrie d’itinéraire n’est disponible

Les deux appels Directions utilisent :

```text
overview=false&steps=false
```

De plus, les types de réponse ne lisent que `distance` et `duration`. La carte client affiche actuellement un marqueur Leaflet/OpenStreetMap, mais aucun itinéraire Mapbox retourné par le serveur.

### D — Sévérité haute : fonction de route non raccordée à l’interface

`frontend/src/services/deliveryService.ts` expose `calculateDeliveryRoute()`, mais la recherche d’usages ne trouve aucun appel depuis un composant frontend.

Donc, même pour L1 où la fonction existe, aucun parcours frontend connu ne déclenche actuellement la persistance `route_distance_km`, `route_duration_seconds` et `route_status = calculated`.

### E — Sévérité haute : règles tarifaires contradictoires

La règle active en base est :

```text
base_distance_km = 5.00
base_price = 1000.00 FCFA
extra_price_per_km = 100.00 FCFA
```

Le devis Mapbox applique :

```text
extraKm = ceil(distanceKm - baseDistance)
```

La fonction SQL historique `calculate_delivery_fee(distance numeric)` applique :

```text
1000 + ((distance - 5) * 100)
```

Résultats vérifiés en base :

| Distance | Fonction historique | Intention du devis Mapbox |
|---:|---:|---:|
| 4,9 km | 1 000 FCFA | 1 000 FCFA |
| 5,0 km | 1 000 FCFA | 1 000 FCFA |
| 5,1 km | 1 010 FCFA | 1 100 FCFA avec `ceil` |
| 8,0 km | 1 300 FCFA | 1 300 FCFA |
| 8,4 km | 1 340 FCFA | 1 400 FCFA avec `ceil` |

La règle d’arrondi doit être décidée et centralisée avant de couvrir L2/L3. Aucun nouveau tarif ne doit être inventé.

### F — Sévérité haute : preuve d’absence d’exécution en production

Lecture Supabase du 16 octobre 2026 :

- `delivery_quotes` : **0 ligne** ;
- `deliveries` : **8 lignes**, toutes `route_status = not_calculated` ;
- un entrepôt actif géolocalisé est présent ;
- une règle tarifaire active globale est présente.

La configuration n’est donc pas absente, mais le nouveau flux de devis/route n’est pas prouvé par les données métier actuelles.

### G — Sévérité haute : suivi GPS sans route restante Mapbox

Le RPC actuellement déployé `courier_update_presence` écrit dans `courier_presence` mais ne met pas à jour `deliveries.courier_lat/courier_lng`. Le schéma réel de `deliveries` ne possède pas ces deux colonnes ; il possède seulement `courier_position_updated_at` parmi les colonnes de position/route.

Le frontend est cohérent avec le correctif récent : `LiveTracking.tsx` appelle `get_customer_delivery_courier_position()` toutes les 15 secondes et affiche le marqueur de présence. En revanche, aucune fonction ne prend cette position pour appeler Mapbox et enregistrer :

- distance restante ;
- durée restante ;
- géométrie de l’itinéraire ;
- date du dernier calcul ;
- statut stale/unavailable spécifique à ce recalcul.

### H — Sévérité moyenne : anciens calculs ou contrats concurrents

Le dépôt conserve `calculate_delivery_fee(distance numeric)` avec exécution publique `anon` et `authenticated`. Même si le checkout moderne ne l’utilise plus d’après le code audité, sa présence crée un risque de divergence pour tout ancien appel ou futur appel SQL.

Le frontend contient aussi `haversineDistanceKm()` documenté comme utilitaire d’affichage uniquement. Aucun usage de cette fonction n’a été trouvé dans le calcul du checkout, ce qui est correct, mais il faut conserver cette séparation explicitement documentée.

### I — Sévérité moyenne : absence de tests dédiés

Aucun fichier `test` ou `spec` dédié n’a été trouvé pour les Edge Functions, le calcul tarifaire, les modes L1/L2/L3, les erreurs Mapbox ou le suivi GPS.

## 5. Matrice des quatre fonctions demandées

| Fonction demandée | État constaté | Conclusion |
|---|---|---|
| A. Prix réel par distance routière Mapbox | Partiel, L1 checkout uniquement | Fonctionne dans le nouveau flux L1 si l’Edge Function est déployée, mais règles d’arrondi non unifiées et absence de preuve de données en production |
| B. Distance restante livreur → client | Non implémenté | GPS de présence disponible, mais aucun recalcul Mapbox à partir de la position courante |
| C. Course simple L2 | Contrat d’origine préparé, calcul Mapbox absent | Aucun devis/route L2 complet trouvé |
| D. L1/L2/L3 sans confusion | Partiel | Dispatch distingue les modes ; quote/route Mapbox ne consomment pas encore un résolveur d’origine commun |

## 6. Tests exécutés et résultats

### Vérifications réussies

- `git status --short --branch` : dépôt propre sur `master`.
- Recherche statique des références Mapbox, Directions, tarifs, distances, GPS et modes logistiques : exécutée.
- Inspection des Edge Functions, migrations, types et services frontend : exécutée.
- Inspection Supabase en lecture seule du projet `cyhegnomrlzdbeepfnia` : exécutée.
- `npm ci --ignore-scripts` : réussi.
- `npm run build` : réussi, TypeScript et Vite terminés sans erreur.

### Tests non exécutés ou impossibles à certifier

Les scénarios métier suivants n’ont pas été déclarés réussis car ils nécessitent une implémentation/test harness ou des données contrôlées qui n’existent pas dans le dépôt :

1. L1 avec entrepôt actif et sans coordonnées boutique ;
2. L1 sans entrepôt actif ;
3. L2 valide ;
4. L2 sans départ ;
5. L3 valide ;
6. L3 sans boutique ;
7. seuils tarifaires avec règle d’arrondi validée ;
8. timeout/échec Mapbox ;
9. position GPS obsolète ;
10. tentative de modification du prix depuis le frontend ;
11. suivi Mapbox recalculé jusqu’au client.

Aucun appel Mapbox de production n’a été déclenché pendant cet audit afin de ne pas créer de devis ou de données métier.

## 7. Recommandations avant modification

1. **Choisir et documenter la règle d’arrondi tarifaire** (`ceil` des kilomètres supplémentaires ou facturation fractionnaire), puis supprimer la divergence entre Edge Function et SQL historique.
2. **Créer un résolveur d’origine unique réutilisable** pour Mapbox, couvrant L1, L2 et L3 et retournant une erreur explicite sans fallback silencieux.
3. **Séparer définitivement deux concepts :**
   - snapshot facturé immuable après confirmation (`delivery_quotes` / commande) ;
   - route restante recalculable pendant la mission.
4. **Créer un endpoint serveur de route restante** prenant la position GPS actuelle autorisée du coursier et la destination de la mission, avec limitation de fréquence et gestion stale.
5. **Décider si la géométrie doit être persistée ou seulement renvoyée**, puis activer l’option Mapbox adéquate (`overview=full` ou `simplified`, selon le besoin).
6. **Raccorder le calcul de route à un parcours réel**, côté coursier/admin/client selon le produit, sans recalculer le prix confirmé.
7. **Ajouter des tests unitaires et d’intégration** sur les 11 scénarios obligatoires, avec réponses Mapbox simulées pour les erreurs et timeouts.
8. **Vérifier le déploiement effectif des Edge Functions et migrations** dans Supabase avant toute conclusion de mise en production.
9. **Ne pas modifier FeexPay, commissions, rôles ou RLS** sauf nécessité démontrée par les tests ciblés.

## 8. Verdict

**Ne pas déployer de nouvelle modification en production à ce stade.**

L’intégration Mapbox existante doit être conservée et renforcée, pas remplacée. Le socle L1 de devis serveur est présent, mais la couverture complète demandée — en particulier L2/L3, la distance restante recalculée à partir du GPS courant, la géométrie de route et l’unification tarifaire — manque encore.

La prochaine étape recommandée est une implémentation ciblée après validation de la règle d’arrondi, suivie des tests obligatoires et d’une revue avant déploiement.
