# Rapport complet — Alliance Colis V1 vers production live

**Date du rapport :** 15 octobre 2026  
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Branche publiée :** `master`  
**Dernier commit publié :** `91f2cf1` — `feat: publish courier presence and live tracking`  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`

## 1. Synthèse exécutive

La V1 possède désormais une base fonctionnelle importante : marketplace public, authentification, rôles séparés, KYC versionné, paiements FeexPay en Sandbox, notifications email, suivi de livraison, administration et préparation du suivi GPS coursier.

Le code frontend a été compilé et linté avec succès, puis les dernières modifications GPS/Realtime ont été poussées sur `master`. Le dépôt local et `origin/master` sont synchronisés.

Cependant, **la V1 ne doit pas encore être déclarée pleinement live en production**. Les contrôles réels montrent plusieurs éléments bloquants :

1. Le site public n’est pas confirmé comme servi avec le dernier bundle après le push vers `master`.
2. Le parcours métier a progressé : Supabase contient maintenant 4 livraisons, dont une `delivered`, deux `accepted` et une `assigned`. Le parcours complet authentifié n’est toutefois pas encore certifié.
3. Le flux paiement réel FeexPay Sandbox n’a pas encore été validé avec un paiement mobile réellement accepté puis confirmé par webhook.
4. La présence GPS est techniquement préparée, mais aucune présence ou position réelle n’existe encore en base.
5. Le contrat dispatch est maintenant présent dans Supabase, mais doit encore être exercé avec un compte administrateur et un compte coursier réels.
6. Une divergence de signature GPS a été trouvée dans le service frontend historique et corrigée vers `p_accuracy_m` et `p_delivery_id`.

**Conclusion :** la V1 est en phase de préproduction avancée, pas encore en validation finale de production live.

---

## 2. État du dépôt et publication Git

### Réalisé

- Les changements récents ont été réconciliés avec les commits distants arrivés sur `master`.
- Le conflit du `CourierDashboard` a été résolu en conservant :
  - les fonctionnalités de dispatch présentes dans le master distant ;
  - le suivi GPS continu intégré dans le dashboard ;
  - le portefeuille, l’historique et les missions existantes.
- Le commit suivant est publié sur GitHub :

```text
91f2cf1 feat: publish courier presence and live tracking
```

- Vérification finale effectuée :

```text
master = origin/master
working tree propre
```

- Le frontend passe les contrôles :

```text
npm run build : réussi
npm run lint  : réussi
```

### Limite actuelle

Le dépôt ne contient pas de workflow frontend Cloudflare Pages actif et observable. Le push GitHub est réalisé, mais la fin du build Cloudflare et la version effectivement servie par le domaine public ne sont pas confirmées par le dépôt.

**Action restante :** vérifier dans Cloudflare Pages que le projet est bien connecté à `master`, que le répertoire de build est `frontend`, que la commande est `npm run build`, que le dossier de sortie est `frontend/dist`, et que les variables publiques Supabase sont présentes.

---

## 3. Marketplace public et expérience utilisateur

### Réalisé

- La racine `/` expose le marketplace sans connexion obligatoire.
- Les visiteurs peuvent consulter les produits approuvés.
- Les privilèges SQL nécessaires à la lecture publique des produits approuvés ont été ajoutés.
- Le design global a été modernisé avec une direction visuelle Orange/Indigo.
- Les composants principaux ont été harmonisés :
  - cartes ;
  - boutons ;
  - formulaires ;
  - onglets ;
  - états vides ;
  - responsive mobile.
- Les corrections de cache et de routage SPA ont été intégrées dans l’historique Git pour les routes publiques et administratives.

### À confirmer avant production finale

- Vérifier sur le domaine public que le catalogue invité retourne réellement les produits approuvés.
- Vérifier l’ajout au panier, l’authentification au moment nécessaire et la conservation du panier.
- Vérifier les routes `/admin` et les routes protégées après publication Cloudflare.
- Vérifier l’invalidation du service worker sur un appareil ayant déjà visité l’ancienne version.

---

## 4. Séparation des rôles et sécurité applicative

### Réalisé

- Le rôle administratif est séparé du rôle client.
- La règle qui forçait un administrateur à devenir client a été supprimée.
- Les transitions sensibles de livraison sont protégées par des fonctions serveur/RPC.
- Les accès administratifs ont été durcis par RLS et fonctions de contrôle.
- Les flux vendeur, client, administrateur et coursier sont traités par des espaces distincts.
- Le coursier ne choisit pas librement toutes les missions : le dispatch et les affectations doivent venir du serveur ou de l’administration.

### À faire

- Auditer chaque profil existant pour vérifier qu’un administrateur n’a pas simultanément un rôle client indésirable.
- Tester les tentatives d’accès croisé : client vers espace admin, vendeur vers données d’un autre vendeur, coursier vers mission d’un autre coursier.
- Vérifier que toutes les anciennes fonctions de mise à jour directe de livraison ne sont plus utilisées par le frontend.

---

## 5. KYC

### Réalisé

Le KYC a été refondu autour de dossiers versionnés :

- table `kyc_cases` active dans Supabase ;
- documents multiples par dossier ;
- versions de documents ;
- resoumission ciblée après refus ;
- motif de refus conservé ;
- rôles demandés séparés, notamment vendeur et coursier ;
- dashboard administratif adapté aux dossiers modernes et aux anciennes demandes ;
- compatibilité de lecture entre le flux moderne et l’ancien flux historique ;
- correction de l’ambiguïté SQL `notification_id` lors de la soumission ;
- notifications de changement de statut préparées via une file idempotente ;
- décision humaine conservée comme principe : aucune validation KYC automatique ne doit remplacer l’administrateur.

### État mesuré dans Supabase

Au moment de l’audit :

```text
kyc_cases : 2
approved  : 2
```

Aucun dossier KYC non approuvé n’a été relevé dans cette extraction.

### À faire

- Tester une resoumission réelle d’un document refusé avec motif.
- Vérifier qu’un document corrigé ne remplace pas l’historique précédent.
- Vérifier les permissions de lecture des fichiers KYC avec un compte client, vendeur, coursier et administrateur.
- Tester l’email après approbation et après refus sur une adresse réelle de test.
- Vérifier les anciennes demandes KYC encore présentes en base et leur traitement administratif.

---

## 6. Notifications email

### Réalisé

- File d’attente email KYC idempotente ajoutée.
- Worker `send-kyc-status-email` déployé et actif.
- Cron Supabase prévu toutes les cinq minutes.
- Correctif appliqué pour l’erreur SQL :

```text
column reference "notification_id" is ambiguous
```

- Des fonctions Edge de notification sont actives, notamment les notifications KYC et les notifications produit.

### À faire

- Vérifier les envois réels reçus dans les boîtes de test.
- Vérifier les échecs, les retries et l’absence de doublons.
- Vérifier que la file ne reste pas bloquée avec des éléments `pending` ou `processing` trop anciens.
- Vérifier les secrets Resend et les domaines expéditeurs avant la production commerciale.

---

## 7. Paiement FeexPay

### Réalisé

- Sélecteur frontend multi-réseaux intégré pour MTN, Moov, Orange et Wave.
- Fonctions Edge actives :
  - `feexpay-create-payment` ;
  - `feexpay-webhook`.
- Reprise d’une commande `payment_pending` sans recréer la commande.
- Idempotence de la création de paiement renforcée.
- Messages frontend améliorés pour remplacer les erreurs génériques non-2xx.
- Privilèges serveur et transitions de paiement corrigés.
- Contrôles de clés Sandbox et de refus fournisseur ajoutés.

### État mesuré dans Supabase

```text
payments : 8
paid     : 5
failed   : 3
orders   : 6
paid orders : 5
payment_pending orders : 1
```

### Ce qui n’est pas encore prouvé

Le système n’a pas encore été validé de manière complète avec :

1. commande client réelle ;
2. initiation FeexPay Sandbox ;
3. validation mobile avec un numéro de test documenté ;
4. retour ou notification fournisseur ;
5. réception du webhook ;
6. passage du paiement à `paid` côté serveur ;
7. déclenchement du fulfillment ;
8. création de la livraison ;
9. suivi jusqu’à `delivered`.

### À faire impérativement

- Effectuer au moins trois scénarios Sandbox documentés : succès, refus et reprise.
- Conserver pour chaque test l’identifiant de paiement et la réponse fournisseur, sans exposer les secrets.
- Vérifier que le webhook est idempotent en cas de notification répétée.
- Vérifier que le client revient bien sur la commande après le paiement.
- Vérifier qu’une commande payée ne peut pas être marquée à tort comme non payée.
- Avant le live FeexPay, remplacer les secrets et l’URL Sandbox par les paramètres live validés par FeexPay.
- Tester la signature/authentification du webhook live avant d’autoriser les paiements commerciaux.

**Le passage Sandbox vers Live ne doit pas être fait tant que le cycle complet n’est pas prouvé.**

---

## 8. Commandes, fulfillment et livraisons

### Réalisé

- Création de commande via le flux panier/checkout.
- Commande conservée lorsqu’un paiement est en attente.
- Reprise de paiement depuis le suivi client.
- Fonctions de fulfillment et de transitions de livraison présentes.
- Protection serveur des transitions de livraison ajoutée.
- Préparations, colis, entrepôts et livraison font partie du modèle V1.
- La fonction Edge `automatic-order-fulfillment` est active dans Supabase.

### État réel préoccupant

Au moment du contrôle :

```text
orders : 6
payment_pending : 1
in_delivery : 3
preparing : 1
delivered : 1
deliveries : 4
```

Le passage **commande payée → livraison créée** existe désormais dans les données, mais il reste à démontrer de manière contrôlée sur une nouvelle commande authentifiée et à suivre jusqu’à la confirmation client et au wallet coursier.

### À faire en priorité 1

- Vérifier les logs de `automatic-order-fulfillment` sur la nouvelle commande de test.
- Vérifier les triggers SQL liés au paiement et à la préparation.
- Vérifier les états des `shop_preparations`, `packages` et `warehouses`.
- Rejouer le fulfillment de manière idempotente pour une commande de test.
- Ajouter une alerte ou une file d’exception lorsqu’une commande `paid` reste sans livraison.
- Ne pas créer manuellement une livraison de production sans comprendre la cause serveur.

---

## 9. Présence coursier et GPS

### Réalisé

Les objets suivants existent dans Supabase :

- table `courier_presence` ;
- RPC `courier_update_presence(...)` ;
- colonne `deliveries.courier_position_updated_at` ;
- publication Realtime de `public.deliveries`.

Le frontend contient :

- bouton En ligne/Hors ligne ;
- état Disponible/Indisponible ;
- `navigator.geolocation.watchPosition` ;
- envoi périodique contrôlé des coordonnées ;
- arrêt du suivi lorsque le coursier passe hors ligne ;
- mise à jour de la livraison active ;
- suivi client par Realtime via `LiveTracking`.

Les fichiers ont été compilés et lintés avec succès.

### État réel mesuré

```text
courier_presence : 2 lignes
livraisons avec position GPS : à valider par une session coursier réelle
```

Le fonctionnement réel avec un coursier et une livraison active n’a donc pas encore été prouvé.

### Point de cohérence à traiter

Le dépôt contient la migration historique `20261014140000_logistics_traceability_presence_dispatch.sql`, puis la migration GPS canonique `20261014151500_courier_presence_gps.sql`. La base active utilise désormais `accuracy_m`.

Or la base actuellement active utilise :

```text
accuracy_m
courier_update_presence(boolean, boolean, double precision, double precision, double precision, uuid)
```

Les objets de dispatch suivants sont maintenant présents dans Supabase :

- `delivery_dispatch_offers` ;
- `admin_logistics_queue()` ;
- `admin_auto_dispatch_delivery()`.

**Action restante :** exécuter un test authentifié du dispatch avec une position GPS récente et vérifier l’acceptation réelle d’une offre.

### Test nécessaire

- Compte coursier actif et KYC validé.
- Livraison réellement assignée avec statut `accepted`, `picked_up` ou `in_progress`.
- Autorisation GPS mobile.
- Vérification de la ligne `courier_presence`.
- Vérification des colonnes GPS de `deliveries`.
- Réception côté client sans rechargement.
- Passage hors ligne et arrêt du partage.

---

## 10. Realtime et LiveTracking

### Réalisé

- `public.deliveries` est bien dans `supabase_realtime`.
- Le composant `LiveTracking` écoute les changements de la livraison concernée.
- Le build contient bien le composant de suivi et le nouveau dashboard.

### À faire

- Tester une vraie mise à jour SQL de position depuis une session coursier authentifiée.
- Vérifier que le client propriétaire reçoit uniquement les événements autorisés.
- Vérifier le comportement lorsque la position est trop ancienne.
- Vérifier la reconnexion après perte réseau mobile.
- Vérifier le nettoyage des canaux Realtime lors du changement de page.

---

## 11. Branding, visuels et absence de références indésirables

### Réalisé

- Les visuels existants n’ont pas été supprimés.
- Les assets ont été renommés selon un format classique.
- Le catalogue `brandVisuals.ts` remplace l’ancien nommage visuel.
- Les références visibles liées à Manus ou à une identité IA ont été retirées dans les éléments traités.
- Les composants utilisent le branding Alliance Colis.

### À faire

- Exécuter un scan final global du dépôt sur les termes interdits et les anciens noms d’assets.
- Vérifier les métadonnées HTML, les noms de chunks, les commentaires, les URLs et les fichiers publics.
- Vérifier que les noms d’images renommées correspondent aux chemins réellement servis par Cloudflare.
- Ne supprimer aucun visuel pendant cette phase de nettoyage.

---

## 12. Fonctions Edge actuellement actives

Les fonctions Supabase relevées comme actives comprennent notamment :

- `automatic-order-fulfillment` ;
- `send-web-push` ;
- `reject-kyc-and-notify` ;
- `reject-product-and-notify` ;
- `resend-receiving-forward` ;
- `feexpay-create-payment` ;
- `feexpay-webhook` ;
- `send-kyc-status-email`.

La présence d’une fonction active ne prouve pas à elle seule que son parcours métier est validé. Les logs et un test réel restent nécessaires, surtout pour le fulfillment et le paiement.

---

## 13. Priorités restantes avant déclaration V1 live

### Bloquant P0 — à traiter avant ouverture commerciale

1. Réaliser le test FeexPay Sandbox complet jusqu’au webhook et au fulfillment.
2. Tester une livraison réelle avec coursier actif et client connecté.
3. Exécuter le dispatch avec les comptes admin et coursier réels.
4. Confirmer que Cloudflare Pages sert le commit `91f2cf1`.

### Important P1

1. Tester les retries et doublons du webhook.
2. Tester les emails KYC reçus et non dupliqués.
3. Tester les resoumissions KYC ciblées.
4. Tester les droits croisés des rôles.
5. Vérifier la reconnexion Realtime sur réseau mobile instable.
6. Ajouter une surveillance des commandes payées sans livraison.

### Finalisation P2

1. Scan branding/anciens assets complet.
2. Vérification des performances du bundle et du cache navigateur.
3. Vérification des pages légales, contact et confidentialité.
4. Vérification mobile sur Android réel pour GPS et paiement.
5. Documentation opérationnelle pour administrateur, vendeur et coursier.

---

## 14. Critères objectifs de Go Live

La V1 pourra être déclarée **Live Production** uniquement lorsque les points suivants seront tous vrais :

- le domaine public sert le commit frontend attendu ;
- un visiteur non connecté voit les produits approuvés ;
- un client crée une commande ;
- le paiement Sandbox est reçu et confirmé par webhook ;
- la commande passe à `paid` sans intervention manuelle ;
- le fulfillment crée effectivement une livraison ;
- l’administrateur peut affecter la livraison à un coursier ;
- le coursier actif partage sa position ;
- le client reçoit la position via Realtime ;
- la livraison passe proprement jusqu’à `delivered` ;
- les refus, erreurs, reprises et doublons ne créent pas d’état incohérent ;
- le KYC reste soumis à une décision humaine ;
- aucune donnée sensible ou clé serveur n’est exposée dans le frontend ;
- le rollback frontend est documenté et testable.

---

## 15. Verdict final

**Avancement estimé : préproduction avancée, mais non certifiée live.**

### Déjà solide

- structure React/TypeScript ;
- design et marketplace public ;
- séparation des rôles ;
- architecture KYC versionnée ;
- notifications KYC préparées ;
- fonctions de paiement déployées ;
- sécurité RLS et fonctions serveur renforcée ;
- GPS et Realtime préparés ;
- code compilé, linté et publié sur `master`.

### Non encore suffisamment démontré

- fulfillment réel après paiement ;
- création automatique de livraison ;
- paiement FeexPay accepté en Sandbox avec webhook ;
- livraison complète jusqu’à `delivered` ;
- suivi GPS avec coursier réel ;
- propagation Cloudflare du dernier bundle ;
- test authentifié du dispatch et de la présence GPS avec les comptes réels.

**Recommandation :** ne pas passer en production commerciale avant d’exécuter un parcours E2E documenté avec un client, un vendeur, un administrateur et un coursier réels, puis de confirmer la commande `delivered` et le crédit du wallet.
