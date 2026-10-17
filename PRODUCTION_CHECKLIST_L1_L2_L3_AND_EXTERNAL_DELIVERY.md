# Checklist de passage en production — Alliance Colis V1

**Objectif :** valider de façon démontrable les parcours L1, L2 et L3 avant de considérer Alliance Colis V1 comme opérationnelle.  
**Principe de production :** chaque modification poussée sur `master` peut être publiée automatiquement par Cloudflare Pages ; aucun push ne doit donc être effectué tant que la porte de validation correspondante n’est pas verte.

## 0. Règle de gouvernance

La V1 ne doit pas être déclarée opérationnelle sur la seule base d’un build frontend réussi. Un parcours est validé uniquement lorsqu’un scénario complet a été exécuté avec des données réelles de test contrôlées, depuis la création de la mission jusqu’au suivi et à la clôture.

Les huit livraisons historiques ne doivent pas être recalculées en masse. Elles doivent être classées par statut et traitées selon une règle explicite : aucune modification rétroactive du tarif confirmé ; recalcul de route seulement pour une mission active et seulement si son origine, sa destination et sa position GPS sont valides.

---

## 1. Porte 0 — état du code et du déploiement

- [ ] Vérifier le commit exact actuellement déployé sur Cloudflare Pages.
- [ ] Vérifier que le projet local est synchronisé avec `origin/master`.
- [ ] Séparer les changements locaux non publiés des changements déjà audités.
- [ ] Faire passer `npm ci --ignore-scripts`.
- [ ] Faire passer `npm run lint`.
- [ ] Faire passer `npm run build`.
- [ ] Exécuter `git diff --check`.
- [ ] Vérifier que les Edge Functions modifiées sont bien celles qui seront déployées.
- [ ] Vérifier la présence et la version de chaque migration dans l’ordre chronologique.
- [ ] Interdire le push si une migration dépend d’un champ absent en production.

**Critère de sortie :** le build, le lint, le diff et la liste de déploiement sont propres et documentés.

---

## 2. Porte 1 — configuration et sécurité Mapbox/Supabase

- [ ] Confirmer que `MAPBOX_ACCESS_TOKEN` est configuré uniquement dans les Edge Functions.
- [ ] Vérifier qu’aucun token Mapbox n’apparaît dans le bundle frontend, les journaux ou les réponses d’erreur.
- [ ] Vérifier que les erreurs Mapbox renvoient un code fonctionnel sans secret ni URL complète contenant le token.
- [ ] Vérifier les droits de `delivery_quotes` et l’exécution de `checkout_cart_with_quote`.
- [ ] Vérifier que les clients ne peuvent pas insérer ou modifier un devis directement.
- [ ] Vérifier que la clé de service n’est jamais utilisée dans le navigateur.
- [ ] Vérifier les politiques RLS des tables `deliveries`, `courier_presence`, `delivery_quotes` et des futurs champs de route restante.
- [ ] Vérifier que le client ne peut lire que la position du coursier de sa propre livraison.
- [ ] Vérifier que le coursier ne peut écrire que sa propre présence et une mission qui lui est assignée.

**Critère de sortie :** secrets protégés, RLS intactes, accès client/coursier/admin démontrés par tests négatifs et positifs.

---

## 3. Porte 2 — contrat tarifaire unique

La règle validée est : **1 000 FCFA de 0 à 5 km, puis 100 FCFA par kilomètre entamé au-delà de 5 km**.

| Distance routière Mapbox | Prix attendu |
|---:|---:|
| 0 km | 1 000 FCFA |
| 5 km | 1 000 FCFA |
| 5,1 km | 1 100 FCFA |
| 5,5 km | 1 100 FCFA |
| 6 km | 1 100 FCFA |
| 8 km | 1 300 FCFA |

- [ ] Vérifier `public.calculate_delivery_fee(distance)`.
- [ ] Vérifier `quote-delivery` et l’appel du calcul tarifaire serveur.
- [ ] Vérifier `delivery_quotes.delivery_fee`.
- [ ] Vérifier `checkout_cart_with_quote` : le montant vient du devis serveur.
- [ ] Vérifier `orders.delivery_fee` et `total_amount` après checkout.
- [ ] Vérifier `deliveries.delivery_fee` après création de la livraison.
- [ ] Vérifier qu’une modification du prix envoyée par le frontend est ignorée ou refusée.
- [ ] Vérifier qu’un échec Mapbox n’aboutit jamais à une distance nulle ou à un tarif bas artificiel.
- [ ] Vérifier qu’une mise à jour GPS ne modifie jamais le prix confirmé.

**Critère de sortie :** un seul résultat serveur est utilisé pour le devis et la commande ; les valeurs attendues sont observées en base.

---

## 4. Porte 3 — données communes d’une mission

Pour chaque scénario, contrôler avant l’appel Mapbox :

- [ ] mode logistique présent et limité à `L1`, `L2` ou `L3` ;
- [ ] origine et destination stockées dans les colonnes prévues ;
- [ ] latitude et longitude valides, non nulles et différentes de `0,0` ;
- [ ] destination client présente pour L1/L3 ;
- [ ] destination propre à la course présente pour L2 ;
- [ ] `route_status`, métriques et fournisseur séparés de `remaining_route_*` ;
- [ ] aucun fallback silencieux vers l’entrepôt ou une boutique ;
- [ ] erreur fonctionnelle claire lorsqu’une coordonnée est absente.

---

## 5. Porte 4 — scénario L1 : achat Marketplace → client

**Origine obligatoire :** entrepôt Alliance Colis actif.  
**Destination :** coordonnées GPS confirmées du client.

- [ ] Créer ou sélectionner un panier client avec produits approuvés.
- [ ] Vérifier qu’un entrepôt actif et géolocalisé existe.
- [ ] Vérifier que les coordonnées des boutiques sont absentes ou volontairement non utilisées.
- [ ] Demander le devis Mapbox.
- [ ] Vérifier distance routière, durée et tarif affichés avant validation.
- [ ] Vérifier la ligne `delivery_quotes` et son fournisseur `mapbox`.
- [ ] Finaliser `checkout_cart_with_quote`.
- [ ] Vérifier en base la concordance devis/commande : origine, distance, tarif et coordonnées.
- [ ] Vérifier qu’un devis expiré ou dont les coordonnées ont changé est refusé.
- [ ] Payer via FeexPay sans modifier le flux existant.
- [ ] Vérifier la création logistique du colis puis de la livraison L1.
- [ ] Vérifier que l’assignation du coursier ne change pas le tarif.
- [ ] Vérifier la route initiale entre entrepôt et client.
- [ ] Vérifier le suivi GPS et la distance restante.
- [ ] Confirmer la livraison et vérifier la clôture normale.

**Échecs obligatoires :** aucun entrepôt actif, coordonnées client absentes, token Mapbox absent, réponse Mapbox invalide, tentative de prix arbitraire.

---

## 6. Porte 5 — scénario L2 : course externe A → B

**Origine obligatoire :** point de récupération propre à la course.  
**Destination :** point de livraison propre à la course.

Le dépôt actuel contient des branches de résolution L2 dans le dispatch, mais pas encore un parcours client complet de création, devis et paiement d’une course externe. Ce point est donc **bloquant pour une promesse V1 L2**.

Avant validation, il faut démontrer :

- [ ] formulaire client : départ, destination, téléphone et instructions ;
- [ ] géocodage/confirmation GPS des deux points ;
- [ ] devis Mapbox A → B ;
- [ ] tarif serveur calculé avec la règle unique ;
- [ ] création atomique d’une mission L2 ;
- [ ] absence de dépendance à `orders` Marketplace ou à un produit ;
- [ ] absence de fallback vers l’entrepôt ou une boutique ;
- [ ] disponibilité de la mission dans la file admin/coursier ;
- [ ] suivi GPS et route restante ;
- [ ] preuve de livraison et clôture ;
- [ ] commissions et montant coursier conformes au contrat métier validé.

**Échecs obligatoires :** départ manquant, destination manquante, coordonnées invalides, route introuvable, position GPS obsolète, tentative de changer le prix côté navigateur.

### Décision d’architecture recommandée pour L2

Ne pas fabriquer une fausse commande Marketplace pour représenter une course externe. Le modèle actuel des commandes est orienté produits et paiement de panier. Il faut un agrégat métier distinct, par exemple `delivery_requests`, relié à une livraison opérationnelle, avec un contrat précis pour le client, le coursier, le tarif confirmé, le statut et la preuve de remise.

---

## 7. Porte 6 — scénario L3 : boutique → client

**Origine obligatoire :** boutique d’origine.  
**Destination :** coordonnées GPS confirmées du client.

- [ ] Créer une commande ou une mission rattachée à une boutique identifiable.
- [ ] Vérifier que `origin_shop_id` correspond à la boutique source réelle.
- [ ] Vérifier que `shops.shop_lat/shop_lng` sont présents et valides.
- [ ] Vérifier que l’entrepôt Alliance Colis n’est jamais utilisé comme fallback.
- [ ] Calculer la route Mapbox boutique → client.
- [ ] Calculer le tarif serveur à partir de cette route.
- [ ] Vérifier la persistance de l’origine, de la destination, de la distance, du tarif et de la durée.
- [ ] Vérifier le dispatch à partir de la bonne origine.
- [ ] Vérifier le suivi et la clôture.

**Échecs obligatoires :** boutique absente, coordonnées boutique absentes, boutique non géolocalisée, destination client absente, route Mapbox indisponible.

---

## 8. Porte 7 — suivi GPS et distance restante

- [ ] Autoriser le coursier à passer en ligne.
- [ ] Vérifier `courier_presence.latitude`, `longitude`, `accuracy_m`, `last_seen_at`.
- [ ] Vérifier l’utilisation de `watchPosition()` pendant une mission active.
- [ ] Vérifier la fréquence d’écriture et l’absence d’appels excessifs.
- [ ] Calculer la route restante entre GPS actuel et destination effective.
- [ ] Vérifier la distance en mètres et la durée en secondes.
- [ ] Vérifier la géométrie GeoJSON affichée sur la carte.
- [ ] Vérifier le rejet d’une position de plus de 120 secondes.
- [ ] Vérifier le statut `stale` sans effacer le tarif confirmé.
- [ ] Vérifier qu’un échec Mapbox ne remplace pas la dernière donnée valide par zéro.
- [ ] Vérifier que le client ne voit pas la position d’une autre livraison.
- [ ] Vérifier l’arrêt du suivi à la fin de la mission.

---

## 9. Porte 8 — paiements, rôles et régressions

- [ ] Exécuter un paiement FeexPay Sandbox de bout en bout sur L1.
- [ ] Vérifier qu’aucune modification Mapbox ne change le montant envoyé à FeexPay.
- [ ] Vérifier les statuts paiement et commande après succès, échec et retry.
- [ ] Vérifier client, vendeur, coursier et admin séparément.
- [ ] Vérifier que les commissions existantes sont inchangées.
- [ ] Vérifier le stock et le fulfillment Marketplace.
- [ ] Vérifier les transitions de livraison déjà protégées par RPC.
- [ ] Vérifier les RLS après chaque migration.
- [ ] Vérifier les journaux pour absence de token Mapbox et absence de données GPS d’un autre client.

---

## 10. Porte 9 — production et monitoring

- [ ] Commit explicite avec résumé et migration identifiée.
- [ ] Revue du diff avant push.
- [ ] Push sur `master` uniquement après checklist verte.
- [ ] Vérifier le workflow Cloudflare Pages et son commit déployé.
- [ ] Déployer les Edge Functions concernées avec leurs variables serveur.
- [ ] Exécuter un smoke test L1 après déploiement.
- [ ] Exécuter un smoke test L2 et L3 après leur implémentation complète.
- [ ] Vérifier les erreurs Supabase Edge Functions.
- [ ] Vérifier les erreurs Mapbox, le volume des appels et les timeouts.
- [ ] Prévoir un plan de rollback : commit précédent, migration réversible ou correctif ciblé.
- [ ] Ne pas recalculer automatiquement les 8 livraisons historiques sans décision métier documentée.

**Critère final :** L1, L2 et L3 ont chacun un scénario réel réussi, un scénario négatif vérifié, un tarif contrôlé côté serveur, une route correcte et un suivi GPS validé.

---

# Futur module client — « Envoyer un colis »

## Position dans la navigation

La navigation client actuelle comporte quatre onglets :

1. Accueil ;
2. Marketplace ;
3. Panier ;
4. Suivi.

Le cinquième onglet recommandé est :

> **Envoyer un colis** — icône colis/flèche, identifiant technique `services` ou `external_delivery`.

Il doit ouvrir un espace client dédié aux courses externes A → B, sans mélanger les commandes Marketplace et les livraisons de produits.

## MVP fonctionnel du cinquième onglet

### Client

- [ ] choisir le point A de récupération ;
- [ ] choisir le point B de livraison ;
- [ ] confirmer les deux positions GPS ;
- [ ] renseigner contact, type de colis, instructions et éventuellement valeur déclarée ;
- [ ] obtenir un devis routier Mapbox ;
- [ ] accepter le tarif ;
- [ ] payer selon le moyen de paiement validé ;
- [ ] suivre le statut et la position du coursier ;
- [ ] recevoir la preuve de remise.

### Coursier

- [ ] recevoir une mission L2 ;
- [ ] voir A et B ;
- [ ] accepter ou refuser ;
- [ ] partager sa position pendant la mission ;
- [ ] passer par les statuts assignée, acceptée, récupérée, en cours, livrée ;
- [ ] obtenir la preuve de remise ;
- [ ] recevoir le montant/commission calculé par le serveur.

### Administration

- [ ] voir les demandes externes ;
- [ ] vérifier origine, destination, tarif et état Mapbox ;
- [ ] assigner ou réassigner ;
- [ ] voir les positions obsolètes et erreurs ;
- [ ] traiter les incidents et annulations ;
- [ ] auditer le tarif confirmé et les événements de la mission.

## Architecture recommandée

Le module doit être développé comme un domaine de **course externe L2**, pas comme un simple nouvel onglet visuel. Il faut prévoir un contrat serveur et une persistance dédiés, par exemple `delivery_requests`, avec :

- client propriétaire ;
- origine et destination ;
- coordonnées confirmées ;
- tarif et distance initiale confirmés ;
- statut de paiement ;
- statut logistique ;
- coursier assigné ;
- snapshot de route initiale ;
- route restante ;
- preuve de récupération et de livraison ;
- historique d’audit.

La navigation peut être ajoutée dès que le contrat fonctionnel est arrêté, mais le bouton ne doit pas être publié comme fonction opérationnelle tant que le parcours serveur n’existe pas.

## Ordre recommandé de réalisation

1. Finaliser la checklist et rendre L1 complètement vérifiable.
2. Concevoir et implémenter le domaine L2 externe avec tarif, paiement, dispatch et preuve de livraison.
3. Finaliser L3 avec une source boutique réelle et un scénario complet.
4. Ajouter l’onglet « Envoyer un colis » et ses écrans.
5. Réaliser la validation croisée client/coursier/admin.
6. Pousser sur `master` uniquement après validation des trois modules.
