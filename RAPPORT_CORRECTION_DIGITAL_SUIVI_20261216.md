# Rapport de correction — Digital, FeexPay et suivi client

Date : 16 décembre 2026

## Décision technique

Le problème « Aucun service pour le moment » ne provenait pas d’une suppression des données. La base de production contient 19 commandes, 15 demandes de course, 5 commandes Digital et 51 paiements.

Deux défauts frontend ont été corrigés :

- `listCustomerServiceHistory()` transformait toute erreur RPC, RLS, session ou réseau en tableau vide.
- Le suivi global ne présentait pas les achats Digital.

La RPC active en production retourne aussi `payment_status` et filtre les commandes et courses qui ne possèdent aucune tentative de paiement. Le frontend conserve maintenant les commandes appartenant au client comme source de secours lorsque la RPC est indisponible. Il affiche aussi une erreur explicite au lieu de présenter un faux historique vide.

## Corrections appliquées

### Suivi client

- Une erreur de `list_customer_service_history` est désormais propagée au composant.
- Le composant `OrderTracking` utilise `Promise.allSettled` pour ne pas perdre les commandes déjà lisibles lorsqu’une source échoue.
- Les commandes client non renvoyées par la RPC sont ajoutées dans l’affichage de secours.
- Le champ `payment_status` retourné par la RPC live est conservé dans le type frontend et affiché sans modifier le statut financier.
- Les achats Digital sont affichés dans un bloc séparé dans Suivi.
- Un bouton ouvre le module Digital sans mélanger ses tables, son téléchargement ou ses règles avec Marketplace et Courses.

### Parcours Digital

- Le bouton de retry reprend le même `digital_order_id`.
- Une nouvelle commande Digital n’est plus créée lors d’une nouvelle tentative de paiement.
- Le téléchargement reste protégé par la confirmation serveur et les quotas existants.
- La prévisualisation client utilise `digital-preview-url` et son URL signée temporaire.
- Le fichier original n’est pas exposé avant paiement confirmé.
- Les PDF sont affichés dans une prévisualisation intégrée. Les images sont affichées comme image. Les autres formats utilisent un lien temporaire sécurisé.

### Retour FeexPay Digital

- Une route de retour Digital distincte a été ajoutée.
- Elle utilise `digital_order_id`, `digital_payment_return` et `digital_payment_cancelled`.
- Elle ne réutilise pas `PaymentReturn`, qui reste réservé aux commandes physiques.
- Le composant relit le paiement par `digital_order_id` côté serveur avant d’afficher un résultat.
- Une redirection seule ne peut pas transformer un paiement en succès.
- La fonction `feexpay-create-digital-payment` transmet désormais à FeexPay des URL `return_url` et `cancel_url` propres au parcours Digital.

## Vérifications réalisées

- `npm --prefix frontend run lint` : réussi.
- `npm run build` : réussi.
- `git diff --check` : réussi.
- Vérification Supabase en lecture seule : projet `cyhegnomrlzdbeepfnia`, état `ACTIVE_HEALTHY`.
- Vérification des privilèges : les RPC d’historique sont accessibles à `authenticated`, pas à `anon`.
- Vérification des RPC de paiement Digital : les fonctions de claim et de confirmation restent réservées au service role.

## Points non certifiés

Aucun paiement réel n’a été lancé. Le retour Wave, le retour Djamo, le webhook FeexPay, la notification unique, l’acquisition Digital et le téléchargement après confirmation ne sont donc pas certifiés de bout en bout.

La fonction Edge Digital modifiée n’a pas encore été déployée en production. Le code n’est pas poussé sur `master` dans cette étape.

Le contrôle Deno exact n’a pas été exécuté, car Deno n’est pas installé dans le sandbox.

Le build local utilise Node 22 alors que le dépôt recommande Node 24. La compilation reste passée.

## Plan de validation avant publication

1. Vérifier le contrat exact accepté par l’API FeexPay pour `return_url` et `cancel_url` dans l’environnement de test.
2. Déployer uniquement `feexpay-create-digital-payment` dans l’environnement prévu.
3. Tester un paiement Wave réussi et un paiement Wave échoué.
4. Tester un paiement Djamo réussi et un paiement Djamo échoué.
5. Vérifier le retour dans Alliance Colis, la relecture serveur, le webhook et la notification unique.
6. Vérifier qu’un retry réutilise le même `digital_order_id` et ne crée pas une commande supplémentaire.
7. Vérifier que le téléchargement est refusé avant confirmation et autorisé après acquisition active.
8. Exécuter de nouveau lint, build, diff et formatage Deno avec la version CI.
9. Seulement après ces preuves, créer le commit puis pousser sur `master`.
