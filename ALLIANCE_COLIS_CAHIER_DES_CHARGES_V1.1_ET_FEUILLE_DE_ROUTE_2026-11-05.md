# Alliance Colis V1.1 — Cahier des charges actualisé, audit complet et feuille de route

**Date de référence :** 5 novembre 2026 — UTC
**Statut :** document de référence fonctionnelle, technique et opérationnelle
**Décision actuelle :** **NO-GO pour l’activation Live des paiements et payouts**
**Projet Supabase :** `cyhegnomrlzdbeepfnia`
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`
**Branche :** `master`
**Commit audité :** `546cf46`
**Site :** https://www.alliancecolis.com
**Contact :** contact@alliancecolis.com

Ce document remplace, pour la conduite de la recette et de la mise en production, les éléments de feuille de route qui ne correspondent plus à l’état observé le 5 novembre 2026. Le cahier des charges métier historique reste la référence pour les règles commerciales non modifiées. Lorsqu’un écart est découvert entre le code, la base et le présent document, aucune interprétation silencieuse ne doit être faite : l’écart doit être traité par une correction versionnée et approuvée.

---

## 1. Décision de direction

Alliance Colis possède désormais un socle V1 avancé : marketplace, comptes clients, rôles vendeur/coursier, KYC, panier, commandes, pay-in FeexPay, wallets, retraits, support, notifications, géolocalisation, présence coursier, dispatch, suivi de livraison et console administrative.

L’audit du 5 novembre confirme que le site public sert des chunks différés qui contiennent notamment :

- l’appel automatique `feexpay-create-payout` depuis le wallet ;
- le mode de rapprochement payout depuis l’administration ;
- la lecture `list_admin_wallet_withdrawal_history` ;
- la logique d’idempotence des retraits ;
- les modules administratifs et coursier séparés.

Cette constatation corrige le diagnostic précédent selon lequel le bundle public était entièrement ancien. Elle ne constitue toutefois pas une certification de production. Le marqueur public `deployment-marker.txt` indique encore `pending-cache-fix` et une date du 16 octobre 2026, tandis que le dépôt est au commit `546cf46`. La provenance exacte du déploiement public n’est donc pas suffisamment traçable.

La CI construit et contrôle le frontend, mais son workflow visible déploie explicitement une Edge Function de navigation et non le frontend lui-même. Le lien entre GitHub, l’hébergement public et le commit effectivement servi doit donc rester une porte de validation obligatoire.

**Verdict actuel :** préproduction avancée, site exploitable pour démonstration et recette contrôlée, mais **pas de GO Live financier** tant que le payout Sandbox, la certification E2E, l’egress FeexPay, les permissions et le rollback ne sont pas clôturés.

---

## 2. Périmètre obligatoire de la V1.1

La V1.1 couvre les domaines suivants :

1. marketplace publique et recherche ;
2. panier et commandes multi-boutiques ;
3. paiement entrant et confirmation serveur ;
4. livraison Alliance Colis, colis externe et livraison directe boutique ;
5. GPS, suivi, présence et dispatch coursier ;
6. KYC vendeur et coursier ;
7. wallets, disponibilité des gains et retraits ;
8. payout FeexPay et rapprochement ;
9. support, réclamations et notes internes ;
10. notifications email et notifications applicatives ;
11. administration, comptabilité et audit ;
12. performance PWA et chargement compartimenté ;
13. sécurité, RLS, secrets, observabilité et rollback.

Les fonctions de parrainage, avis, promotions et facturation existent partiellement dans le schéma ou le dépôt, mais ne sont pas considérées comme prêtes pour une activation commerciale générale sans recette dédiée.

---

## 3. Audit du site public

### 3.1 Disponibilité et sécurité HTTP

Le domaine `https://www.alliancecolis.com/` répond actuellement avec HTTP 200. Les contrôles observés incluent :

- `X-Frame-Options: DENY` ;
- `X-Content-Type-Options: nosniff` ;
- `Referrer-Policy: strict-origin-when-cross-origin` ;
- `Permissions-Policy` limitant caméra, géolocalisation et microphone à l’origine ;
- cache court pour l’HTML ;
- assets versionnés avec cache immuable ;
- HTTPS via Cloudflare.

Le site fournit également un manifest PWA, des icônes et un service worker. La politique de cache est adaptée aux assets hashés, mais elle exige que chaque publication produise bien de nouveaux noms d’assets et que l’HTML pointe vers ces noms.

### 3.2 Routes publiques déclarées

`/manus-routes.json` déclare actuellement :

```json
{
  "routes": [
    {"path": "/", "title": "Marketplace"},
    {"path": "/reset-password", "title": "Réinitialisation du mot de passe"},
    {"path": "/admin", "title": "Administration"}
  ]
}
```

L’application est une SPA. Les espaces client, vendeur et coursier sont des espaces internes sélectionnés par l’état de session et du profil, et non des routes publiques distinctes. Cette architecture est acceptable pour la V1, mais le cahier des charges doit exiger que chaque espace interne dispose d’un état de chargement, d’une protection d’accès et d’une reprise de navigation après rafraîchissement.

### 3.3 Bundle public observé

Le HTML public référence notamment :

```text
/assets/index-VSnZDuou.js
/assets/index-BoR1bdFb.css
```

Le bundle principal référence des chunks différés pour :

```text
AdminApp
Cart
CourierDashboard
DeliveryLocationMap
ExternalDelivery
LiveTracking
Marketplace
OrderTracking
SellerDashboard
WalletPanel
Leaflet
```

Les chunks téléchargés depuis le site public contiennent les marqueurs fonctionnels suivants :

- `feexpay-create-payout` en mode `automatic` dans le wallet ;
- `feexpay-create-payout` en mode `reconcile` dans l’administration ;
- `list_admin_wallet_withdrawal_history` ;
- logique `withdrawal_idempotency` ;
- références aux offres de dispatch ;
- support et historique administratif dans le chunk admin.

La présence de chaînes minifiées dans un bundle ne prouve pas que le scénario complet fonctionne avec une session réelle. Elle prouve seulement que le code est présent dans l’asset servi.

### 3.4 Défaut de traçabilité de publication

Le fichier public `deployment-marker.txt` indique encore :

```text
Source branch: master
Source commit: pending-cache-fix
Created: 2026-10-16T10:43:20Z
```

Ce marqueur est incompatible avec le commit actuellement audité. Il doit être généré automatiquement à chaque publication avec :

```text
commit SHA
branche
date UTC
identifiant du déploiement
nom du projet d’hébergement
hash de l’asset principal
```

**Exigence V1.1 :** une publication ne sera considérée comme vérifiable que si le marqueur public correspond au commit testé et au bundle réellement référencé par l’HTML.

---

## 4. État Git, CI et déploiement

### 4.1 Référence actuelle

Le dépôt est propre et synchronisé sur `master` :

```text
546cf46 Merge remote-tracking branch 'origin/master'
ab064d1 fix: authorize admin payout finalization
99e2043 ci: confirm live navigation deployment non-interactively
b8668c4 docs: sync payment audit publication status
c53d964 fix: count only confirmed payments in admin sales
be6b562 feat: enable automatic wallet payouts
78d86df fix: stop admin support refresh loop
ca6ec27 feat: enable support replies and admin withdrawal traceability
86c0902 feat: expose auditable wallet withdrawal history
```

Les contrôles locaux précédemment exécutés ont réussi : build TypeScript/Vite, lint frontend et vérification Git.

### 4.2 Limite actuelle de la CI

Le workflow `.github/workflows/ci.yml` :

- installe les dépendances verrouillées ;
- exécute lint et build frontend ;
- contrôle et teste les fonctions FeexPay ;
- déploie explicitement `calculate-delivery-remaining-route` sur `master`.

Il ne constitue pas à lui seul une preuve de publication du frontend sur le domaine public. Le cahier des charges V1.1 ajoute donc l’exigence suivante :

> Le pipeline de release doit publier le frontend ou produire une preuve externe explicite de publication, puis vérifier que l’HTML public référence l’asset du commit testé.

### 4.3 Signal de dépendance à traiter

Lors de la publication du commit `2a02afe`, GitHub a signalé une vulnérabilité Dependabot de niveau modéré sur la branche par défaut. Le paquet et la version concernés doivent être lus dans le rapport Dependabot avant de décider d’une mise à jour. Cette alerte ne doit pas être ignorée, mais aucune correction de dépendance ne doit être appliquée automatiquement sans vérifier la compatibilité du build, de la PWA et des Edge Functions.

**Exigence V1.1 :** le signal Dependabot doit être qualifié, corrigé ou accepté formellement avec une justification et une date d’expiration avant le GO grand public.

### 4.4 Compatibilité des migrations

La base Supabase contient des migrations plus récentes que la copie locale visible dans Git, notamment :

```text
20261104040747 remove_obsolete_payout_rpc_overload
20261104034136 fix_payout_finalize_admin_authorization
20261104011520 fix_payout_finalize_admin_authorization
```

La migration locale `20261104011500_fix_payout_finalize_admin_authorization.sql` existe également. Cette situation crée une dérive de versionnement à traiter avant une nouvelle modification SQL. La base live ne doit pas être supposée identique au dépôt uniquement parce que `master` est propre.

**Exigence V1.1 :** avant toute nouvelle migration, produire un inventaire des migrations appliquées, comparer les noms et les fonctions concernées, puis versionner dans Git les différences déjà présentes ou les documenter comme migrations distantes approuvées.

---

## 5. État backend Supabase

### 5.1 Tables principales observées

Les tables importantes sont présentes et RLS est activé sur les tables auditées, notamment :

- `profiles`, `shops`, `products` ;
- `carts`, `cart_items`, `orders`, `order_items` ;
- `payments`, `payment_webhooks`, `payment_event_history` ;
- `wallets`, `wallet_transactions` ;
- `wallet_withdrawal_accounts`, `wallet_withdrawal_requests`, `wallet_withdrawal_audit` ;
- `feexpay_payout_attempts` ;
- `support_tickets`, `support_messages`, `support_history` ;
- `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews` ;
- `courier_presence`, `delivery_dispatch_offers` ;
- `delivery_requests`, `deliveries`, `delivery_quotes`, `delivery_incidents` ;
- `order_item_fulfillment`, `delivery_confirmation_tokens` ;
- `scheduled_wallet_payouts`, `wallet_email_notifications` ;
- fondations de parrainage et d’anomalies.

Le schéma contient aussi des tables historiques ou parallèles, par exemple `payment_transactions` et `financial_transactions`. Elles ne doivent pas devenir une deuxième source d’écriture financière sans plan de réconciliation explicite.

### 5.2 Volumétrie observée

Au moment de l’audit :

- 8 commandes, dont 7 avec un statut opérationnel ;
- 12 paiements, dont 12 au statut `paid` dans la lecture agrégée ;
- 6 demandes de retrait, dont 4 dans des états opérationnels ;
- 13 offres de dispatch, dont 10 en attente ou acceptées ;
- 3 tickets support, aucun marqué résolu ou fermé dans l’agrégat contrôlé.

Ces chiffres sont des instantanés d’audit. Ils ne constituent pas des indicateurs de performance ni un historique financier complet.

### 5.3 Edge Functions actives

Les fonctions actives importantes comprennent notamment :

```text
automatic-order-fulfillment v46
reject-kyc-and-notify v37
reject-product-and-notify v29
resend-receiving-forward v28
feexpay-create-payment v42
feexpay-webhook v39
send-kyc-status-email v32
geocode-delivery-address v23
calculate-delivery-remaining-route v14
feexpay-create-payout v18
feexpay-payout-webhook v12
send-wallet-available-email v4
```

La présence et la version d’une fonction ne prouvent pas que les secrets, l’URL fournisseur, le shop ID, l’environnement déclaré et le webhook sont correctement configurés. Ces éléments doivent être vérifiés sans afficher leurs valeurs.

---

## 6. Cahier des charges fonctionnel V1.1

### 6.1 Identité, rôles et droits

La plateforme doit conserver quatre responsabilités fonctionnelles : client, vendeur, coursier et administrateur.

Un client conserve ses privilèges d’achat et de suivi lorsqu’il devient vendeur ou coursier. Un même compte ne doit pas cumuler vendeur et coursier si cette exclusivité est maintenue par la règle métier. La décision d’activation du rôle doit venir du KYC validé côté serveur.

Un administrateur désactivé ne doit pas conserver ses droits à cause d’une session encore valide. Toute action administrative sensible doit être journalisée avec acteur, date, objet, état avant et état après.

### 6.2 KYC

Le système doit :

- proposer vendeur ou coursier lorsqu’aucun dossier n’a été soumis ;
- masquer l’autre parcours dès qu’un rôle est soumis ;
- permettre la correction et la resoumission du même rôle après rejet ;
- maintenir l’accès au suivi du dossier ;
- afficher clairement attente, approbation et rejet ;
- ne pas demander une resoumission après approbation ;
- relire l’état dans Supabase au chargement et après soumission ;
- envoyer le motif de rejet à l’adresse email active du profil ;
- conserver les pièces et décisions dans des chemins privés et audités.

### 6.3 Marketplace, boutique et produits

Une boutique validée ne suffit pas à rendre automatiquement chaque produit visible. Chaque produit doit avoir un état de validation propre. L’administration doit pouvoir voir les produits en attente, approuver, rejeter avec motif et notifier le propriétaire.

La marketplace publique doit afficher uniquement les produits et boutiques autorisés. Les recherches produit, boutique et catégorie doivent être paginées, annulables et limitées au contexte affiché.

### 6.4 Panier et commande

Le panier doit :

- utiliser l’utilisateur authentifié réel ;
- retrouver le panier actif avant d’en créer un nouveau ;
- éviter les doublons d’articles ;
- vérifier produit, boutique, prix, stock et quantité côté serveur ;
- afficher l’erreur Supabase utile sans exposer de données sensibles.

La commande doit suivre la séquence :

```text
panier → validation serveur → réservation de stock → création de commande → paiement → confirmation → préparation → dispatch → livraison → clôture financière
```

Une commande non payée ne doit pas être comptée comme une vente encaissée. Un paiement confirmé ne doit produire qu’un seul effet métier.

### 6.5 Livraisons L1, L2 et L3

Les types de livraison sont maintenus :

- **L1 :** circuit Alliance Colis ;
- **L2 :** colis externe avec origine de collecte saisie ;
- **L3 :** livraison directe depuis la boutique émettrice.

Les coordonnées d’origine doivent suivre le type de livraison. L1 ne doit pas utiliser arbitrairement les coordonnées d’une boutique. Les statuts de commande et de livraison doivent rester distincts.

La livraison doit contrôler : devis, distance, coordonnées, téléphone de collecte, destination, paiement, dispatch, confirmation client et clôture.

### 6.6 GPS et dispatch

Le coursier doit pouvoir passer en ligne ou hors ligne, indiquer sa disponibilité et transmettre sa position uniquement avec permission et session valide.

Le système doit gérer :

- `watchPosition()` ;
- fraîcheur et précision de la position ;
- présence Realtime ;
- offres de dispatch ;
- expiration et rotation des offres ;
- acceptation unique ;
- coursier déjà occupé ;
- rayon maximal configuré ;
- perte GPS et reprise ;
- refus de permission ;
- absence réseau ;
- journal des transitions.

Le coursier ne doit pas pouvoir clôturer seul une livraison si la confirmation client est requise par le cahier métier. Le paiement et les crédits wallet doivent dépendre de la transition serveur admissible.

### 6.7 Paiement entrant FeexPay

Toute intention de paiement doit être rattachée à une commande ou une course. Le backend doit contrôler montant, devise, référence, environnement et propriétaire.

Le webhook doit être authentifié, idempotent et capable de gérer les rejeux. Un état réseau inconnu ne doit pas créer de seconde intention automatiquement. Un paiement non confirmé ne doit pas libérer la commande comme payée.

Les scénarios obligatoires sont : succès, échec, expiration, timeout, référence absente, montant incohérent, webhook répété et confirmation unique.

### 6.8 Payout et retraits

Le retrait doit réserver le solde disponible avant tout appel fournisseur. Chaque tentative possède un identifiant unique, un montant, un canal, un bénéficiaire, un état, une réponse et une référence fournisseur lorsque celle-ci existe.

Les états métier sont notamment :

```text
pending
processing
reconciliation_pending
paid
failed
rejected
```

Un état incertain exige une réconciliation et interdit une relance aveugle. Le recrédit après échec confirmé doit être idempotent. L’administration doit voir le bénéficiaire, la référence, les transitions et le dernier motif sans exposer les secrets.

Le payout Live doit passer par un gateway ou proxy à IP fixe si FeexPay impose une allowlist. Les Edge Functions Supabase ne doivent pas être considérées comme possédant une IP egress fixe.[1]

### 6.9 Wallet et commissions

Le wallet distingue solde en cours, solde disponible, montant réservé et historique des mouvements.

La livraison est répartie selon la règle officielle 81 % coursier et 19 % Alliance Colis, avec arrondi déterministe et somme exacte. La disponibilité coursier intervient 10 minutes après une livraison admissible et réussie. La disponibilité vendeur intervient 24 heures après une livraison admissible et réussie.

Les commissions vendeur restent :

- 0 à 9 ventes : 5 % Alliance Colis ;
- 10 à 24 ventes : 8 % ;
- 25 ventes et plus : 10 %.

La définition du nombre de ventes doit être unique et exclure les commandes annulées, échouées, non confirmées et dupliquées selon la source financière retenue.

### 6.10 Support et notifications

L’administration doit pouvoir :

- lire les tickets ;
- répondre publiquement ;
- ajouter une note interne ;
- modifier le statut ;
- attribuer le ticket ;
- consulter l’historique ;
- ne jamais exposer une note interne au client.

Les emails de rejet KYC et de rejet produit doivent transmettre le motif fourni par l’administration à l’adresse email active du profil, avec l’expéditeur validé `contact@alliancecolis.com`. Les messages d’approbation doivent accueillir le nouveau collaborateur sans demander de nouvelle soumission.

### 6.11 Administration et comptabilité

Les indicateurs financiers doivent utiliser les paiements confirmés comme preuve de revenu. Le statut logistique seul ne suffit pas.

L’administration doit séparer :

- commandes créées ;
- paiements en attente ;
- ventes encaissées ;
- remboursements et échecs ;
- retraits en attente ;
- retraits payés ;
- commissions ;
- wallets disponibles et en cours.

Les retraits ne doivent jamais être intégrés au chiffre d’affaires.

### 6.12 Performance et PWA

Les modules lourds doivent rester séparés : administration, marketplaces, dashboards, cartes et suivi. Les pages ne doivent pas charger toutes les données au démarrage.

Le site doit respecter :

- pagination ;
- requêtes limitées à l’écran actif ;
- annulation des requêtes inutiles ;
- absence de boucle de polling ;
- cache cohérent avec les assets hashés ;
- service worker versionné ;
- navigation mobile fluide ;
- contrôle de la taille gzip des chunks.

---

## 7. Feuille de route actualisée

### Porte P0.1 — Réconciliation de la tentative payout existante

**État : ouvert.**

La tentative `c86786d4-c61d-4ae2-b53c-d03820184206` ne doit pas être relancée avant vérification externe. Rechercher FeexPay avec le callback interne et la description Alliance Colis, puis rapprocher montant, réseau et bénéficiaire.

La sortie de porte exige un état final ou une décision de rapprochement documentée. Aucun retrait ne doit être marqué payé sans référence fournisseur et statut `SUCCESSFUL` confirmé.

### Porte P0.2 — Synchronisation migrations Git/Supabase

**État : ouvert.**

Comparer les migrations Supabase récentes aux fichiers locaux, notamment les trois migrations payout appliquées après le 4 novembre. Identifier les doublons de correction, supprimer les ambiguïtés de versionnement et ne créer aucune nouvelle migration sans inventaire préalable.

### Porte P0.3 — Provenance de publication frontend

**État : ouvert.**

Mettre à jour `deployment-marker.txt` automatiquement à chaque release. Ajouter une vérification de l’HTML public, du manifest, des chunks et du commit attendu. Documenter le fournisseur d’hébergement, le projet, la branche, la commande de build et le rollback.

### Porte P0.4 — Certification pay-in Sandbox

**État : partiellement validé.**

Un paiement Sandbox confirmé a été observé, mais la matrice complète reste à exécuter : succès, refus, expiration, timeout, webhook répété, référence incohérente et absence de double fulfillment.

### Porte P0.5 — Certification payout Sandbox

**État : bloqué par la tentative existante.**

Après rapprochement de la tentative actuelle, effectuer une preuve contrôlée par canal supporté. Documenter succès, échec avec recrédit, attente, timeout et rejeu. Aucun scénario ne doit produire deux payouts ou deux mouvements wallet.

### Porte P0.6 — Egress FeexPay Live

**État : non clôturé.**

Choisir un gateway VPS à IP réservée ou une architecture NAT Gateway/Elastic IP. Vérifier l’adresse réellement sortante, l’enregistrer dans FeexPay, déplacer la clé fournisseur côté gateway et appeler le gateway avec une signature interne.

### Porte P1.1 — Recette rôles et KYC

Créer des comptes client, vendeur, coursier et administrateur séparés. Vérifier l’exclusivité vendeur/coursier, la conservation des droits client, la resoumission après rejet, le blocage de l’autre rôle et les emails de décision.

### Porte P1.2 — Recette panier, commande et stocks

Tester panier existant, panier vide, double clic, produit supprimé, stock insuffisant, prix modifié, commande multi-boutiques, annulation avant paiement et paiement confirmé. Contrôler les réservations et libérations de stock.

### Porte P1.3 — Recette L1/L2/L3 et GPS

Tester les trois types de livraison avec deux appareils Android réels pour la présence coursier, la permission GPS, la fraîcheur de position, l’offre de course, la perte réseau, la reprise et la confirmation client.

### Porte P1.4 — Recette support et notifications

Créer un ticket client, répondre publiquement, ajouter une note interne, vérifier les vues client/admin, tester les motifs KYC/produit rejetés et confirmer l’expéditeur `contact@alliancecolis.com`.

### Porte P1.5 — Revue sécurité

Produire une matrice des rôles et des RPC. Vérifier RLS, fonctions `SECURITY DEFINER`, secrets, webhooks, stockage privé, comptes désactivés et séparation des environnements. Activer la protection contre les mots de passe compromis si elle reste désactivée.

### Porte P1.6 — Performance et publication mobile

Mesurer chargement initial, navigation entre chunks, cache, service worker, consommation réseau et comportement Android. Vérifier qu’aucune page ne recharge les données en boucle.

### Porte P1.7 — Dépendances et vulnérabilités

Ouvrir le rapport Dependabot signalé sur la branche par défaut, identifier le paquet vulnérable, vérifier si la vulnérabilité concerne le frontend, la chaîne de build ou une fonction serveur, puis appliquer une mise à jour contrôlée. Rejouer build, lint, tests FeexPay, vérification PWA et déploiement de préproduction. Si la correction est différée, enregistrer le risque, le périmètre exposé, la mesure compensatoire et une date de réexamen.

### Porte P2.1 — Exploitation

Mettre en place :

- rapprochement quotidien des paiements et payouts ;
- alertes `reconciliation_pending` ;
- corrélation par `request_id`, `attempt_id` et référence fournisseur ;
- registre des incidents ;
- sauvegarde et restauration testées ;
- rollback frontend et Edge Functions ;
- responsables d’astreinte et procédure d’arrêt financier.

---

## 8. Critères de GO

### Aucun GO Live si l’un des points suivants reste ouvert

- payout existant non rapproché ;
- secret Live non vérifié ou exposé ;
- paiement Sandbox incomplet ;
- payout Sandbox incomplet ;
- webhook non authentifié ou non idempotent ;
- double paiement ou double fulfillment possible ;
- frontend public non corrélé au commit testé ;
- migrations live divergentes et non documentées ;
- RLS/RPC non testées par rôle ;
- GPS/dispatch non observé sur Android réel ;
- rollback non testé ;
- restauration non testée ;
- email de décision non distribué ou motif perdu.
- vulnérabilité de dépendance modérée non qualifiée ou non traitée sans décision formelle.

### GO pilote limité

Un pilote limité peut être envisagé seulement après fermeture des P0, avec plafond de volume, comptes de test, surveillance manuelle, liste de bénéficiaires autorisés et désactivation immédiate documentée.

### GO grand public

Le grand public exige en plus : support opérationnel, politiques légales publiées, monitoring actif, capacité de rapprochement quotidienne, procédure de remboursement, performances Android validées et responsable financier désigné.

---

## 9. Ordre d’exécution recommandé

```text
1. Rapprocher la tentative payout existante.
2. Synchroniser l’historique des migrations Supabase avec Git.
3. Corriger le marqueur et la preuve de publication frontend.
4. Certifier le pay-in Sandbox.
5. Certifier le payout Sandbox sans doublon.
6. Valider les rôles, KYC et emails.
7. Valider panier, commande, stocks et comptabilité.
8. Valider GPS, dispatch et confirmation client sur Android.
9. Fermer la revue RLS, RPC, secrets et webhooks.
10. Déployer le gateway FeexPay à IP fixe.
11. Tester la chaîne complète en préproduction.
12. Décider GO pilote ou maintien NO-GO.
```

Aucune fonctionnalité secondaire ne doit passer devant les portes financières, de publication et de sécurité.

---

## 10. Registre des preuves de l’audit du 5 novembre

- Site public : réponse HTTP 200 et headers de sécurité observés.
- Manifest de routes : `/`, `/reset-password`, `/admin`.
- Bundle public : `index-VSnZDuou.js` avec chunks différés Admin, Wallet, Courier, Tracking et Leaflet.
- Chunk Admin public : présence de `feexpay-create-payout` en mode `reconcile` et de `list_admin_wallet_withdrawal_history`.
- Chunk Wallet public : présence de `feexpay-create-payout` en mode `automatic` et de l’idempotence retrait.
- Dépôt Git : `master` propre sur `546cf46`.
- Build et lint : réussis dans l’état précédent vérifié.
- Supabase : tables financières, support, KYC, dispatch et payout présentes avec RLS activé.
- Supabase : versions Edge Functions et migrations relevées le 5 novembre.
- Données agrégées : 8 commandes, 12 paiements, 6 retraits, 13 offres dispatch et 3 tickets support au moment du contrôle.

---

## Conclusion

Alliance Colis a franchi le stade de prototype fonctionnel et dispose d’une base V1 exploitable pour une préproduction sérieuse. L’audit actuel confirme que les fonctionnalités récentes sont maintenant visibles dans les chunks publics, mais il révèle une dette de traçabilité de release et une dérive de migrations qui doivent être traitées avec la même rigueur que les paiements.

La priorité n’est pas d’ajouter encore des modules. La priorité est de prouver que le code servi, le backend actif, la base live, les règles financières et les effets fournisseur correspondent exactement au cahier des charges.

**Décision : poursuivre la recette contrôlée et maintenir le NO-GO Live jusqu’à la clôture des portes P0.**

---

## Références

[1]: https://supabase.com/docs/guides/troubleshooting/why-supabase-edge-functions-cannot-provide-static-egress-ips-for-whitelisting-3d78b0 "Why Supabase Edge Functions cannot provide static egress IPs for allow listing"

[2]: https://docs.feexpay.me/?section=sandbox&version=v2 "FeexPay Sandbox environment and payout API"

[3]: https://www.alliancecolis.com/ "Alliance Colis — site public audité"

[4]: https://www.alliancecolis.com/manus-routes.json "Alliance Colis — manifest public des routes"

---
## 11. Mise à jour de certification — audit complet du 10 novembre 2026

**Commit audité :** `a212176`
**Projet Supabase :** `cyhegnomrlzdbeepfnia`
**Décision :** **NO-GO commercial maintenu**

### 11.1 Portes fermées ou techniquement solides

- Frontend : lint et build réussis ; la revue produit admin permet désormais d’ouvrir une fiche détaillée avant validation.
- Edge Functions : format, lint et type-check contrôlés ; 18 tests métier/sécurité passent sans échec.
- Migrations : production et dépôt local sont alignés jusqu’à `20261109232725_enable_payments_realtime`.
- Géolocalisation : résolution courte liée à l’utilisateur, confirmation serveur et consommation atomique en place.
- Catalogue : transitions produit et boutique protégées par RPC compare-and-set, avec audit et motif de rejet produit.
- Publication : le marqueur public contrôlé le 10 novembre sert `a2121769d08f7cd51f185c5de728e257cc63c048`.

### 11.2 Bloqueurs P0 encore ouverts

1. **Payout FeexPay non certifié.** Le paramètre live `feexpay_payouts_operational` est toujours `enabled=false`, sans `verified_at` ni référence de vérification. Plusieurs tentatives sont `reconciliation_pending` sans référence fournisseur et une tentative historique de 5 000 FCFA reste `processing` sans référence. Aucun crédit wallet ne doit être activé sur cette base.
2. **Recette terrain Android non exécutée.** Les scénarios L1, L2 et L3, GPS, dispatch, perte réseau, reprise, double clic et confirmation client n’ont pas encore de matrice de preuves signée.
3. **Tests négatifs RLS/RPC non archivés.** Les protections sont présentes dans le code et le schéma, mais les refus avec comptes client, vendeur, coursier, administrateur et compte désactivé ne sont pas encore certifiés en environnement réel.

### 11.3 Risques P1 à traiter avant pilote

- Finaliser la fiche professionnelle de revue des boutiques et afficher l’historique des décisions `shop_status_audit` et `product_status_audit`.
- Vérifier les emails réellement reçus pour KYC, produit, wallet et payout avec identifiant de file et réponse fournisseur.
- Produire un registre SHA reliant chaque Edge Function active à un commit Git testé.
- Qualifier les données legacy : `kyc_documents` contient 3 lignes ; `withdrawals` et `payment_transactions` contiennent 0 ligne. Les tables restent conservées tant que la rétention et l’absence de dépendance ne sont pas formellement décidées.
- Mesurer le chargement Android : le chunk Mapbox atteint environ 1,88 Mo non compressé, soit environ 525 Ko gzip.
- Rejouer la CI normative sous Node 24 ; le Sandbox local audité utilise Node 22 et n’est pas la preuve normative du runtime projet.

### 11.4 Nouvel ordre obligatoire

```text
A — Rapprocher les payouts ambigus sans relance
B — Tester un payout Sandbox neuf, authentifié et idempotent
C — Maintenir le verrou wallet jusqu’à preuve fournisseur complète
D — Exécuter les tests négatifs RLS/RPC par rôle
E — Exécuter la recette Android L1/L2/L3 + GPS/dispatch
F — Prouver les emails de décision et de wallet reçus
G — Finaliser la revue admin boutiques et l’historique d’audit
H — Mesurer performance mobile, CI Node 24 et rollback
I — Décider GO pilote limité ou maintien NO-GO sur procès-verbal signé
```

Le rapport détaillé est versionné dans `ALLIANCE_COLIS_V1_AUDIT_TECHNIQUE_COMPLET_2026-11-10.md`.


---
## 12. Mise à jour financière — Payin, règlements internes et cash-out — 11 novembre 2026

### 12.1 Règle financière canonique validée

- Chaque paiement client confirmé par FeexPay est comptabilisé comme une recette `payment` dans le grand livre `financial_transactions`, rattaché au compte général Alliance Colis.
- Un Payin ne crédite jamais directement le wallet d'un vendeur ou d'un coursier.
- À la confirmation de livraison, les gains calculés côté serveur sont enregistrés dans `scheduled_wallet_payouts` et apparaissent en **solde en cours**.
- Le gain coursier devient disponible après **10 minutes** ; le gain vendeur après **24 heures**.
- Le worker interne crédite ensuite le **solde disponible** sans dépendre de FeexPay.
- FeexPay intervient uniquement après une demande de retrait, avec PIN, compte bénéficiaire validé, idempotence et débit atomique du solde disponible.
- Un retrait supérieur au solde disponible est refusé côté serveur ; le solde en cours ne peut jamais être retiré.

### 12.2 Corrections déployées

- Migration `internal_wallet_settlement_boundary` appliquée : le règlement interne différé est indépendant de l'état opérationnel du cash-out FeexPay ; les lignes `failed` restent visibles dans le solde en cours et peuvent être retraitées.
- Migration `record_payin_general_accounting` appliquée : trigger idempotent sur les Payin FeexPay `paid` et backfill des paiements historiques.
- Rapprochement production : **22 Payin**, **122 800 FCFA** dans `payments`, **22 écritures**, **122 800 FCFA** dans le grand livre général, **0 écriture Payin** dans les wallets individuels.
- Interface wallet : refus immédiat d'un montant supérieur au solde disponible et libellé explicite indiquant que FeexPay intervient uniquement au retrait.

### 12.3 Porte restante

La certification du cash-out FeexPay reste une porte distincte : elle concerne uniquement l'envoi des retraits vers les comptes Mobile Money, le webhook payout, l'idempotence fournisseur et le recrédit en cas d'échec. Elle ne doit plus bloquer les règlements internes vendeur/coursier déjà acquis.

**Décision commerciale inchangée : NO-GO tant que les recettes Android, RLS/RPC, emails, performance Node 24 et cash-out FeexPay ne sont pas documentés par des preuves de recette signées.**


---
## 13. Nettoyage des wallets historiques — 11 novembre 2026

Le nettoyage transactionnel `cleanup_legacy_system_wallets` a été appliqué en production après confirmation explicite. Les deux anciens wallets `system` rattachés à des comptes clients contenaient 12 600 FCFA de commissions de livraison historiques. Leurs 15 écritures ont été transférées au wallet système du compte général Alliance Colis, avec conservation des montants et de l'historique. Le solde du compte général est désormais de 12 600 FCFA pour ce périmètre.

Les trois wallets `system` vides rattachés à des profils ayant le rôle vendeur ou coursier ont été convertis en wallets `seller` ou `courier`. Les 14 wallets `system` restants, rattachés à des comptes clients, étaient vides et sans dépendance dans les transactions, règlements différés, comptes de retrait ou demandes de retrait ; ils ont été supprimés dans la même transaction.

Le contrôle post-migration confirme qu'il ne reste **aucun wallet `system` rattaché à un profil non administrateur** et qu'aucun wallet vendeur/coursier existant n'a été supprimé ou débité.


---
## 14. Décision de mise en production — GO-LIVE confirmé — 11 novembre 2026

Le client confirme officiellement la mise en production de la plateforme Alliance Colis V1. La décision est enregistrée comme **GO-LIVE opérationnel contrôlé**. Les flux Payin FeexPay, la comptabilisation du compte général, le règlement interne différé des vendeurs et coursiers, le contrôle du solde disponible et le cash-out protégé restent soumis à leurs garde-fous serveur respectifs.

La surveillance post-lancement doit porter prioritairement sur les statuts Payin/Payout, les webhooks FeexPay, les crédits différés à 10 minutes et 24 heures, les notifications email et in-app, le dispatch dans un rayon maximal de 10 km, la précision GPS inférieure à 1 km et les erreurs RLS/RPC. Toute anomalie financière ou divergence de solde doit entraîner une suspension contrôlée du flux concerné, sans modification manuelle non tracée.

**Décision : GO-LIVE opérationnel contrôlé confirmé par le client.**


---
## 15. Aperçus de partage personnalisés par boutique — 14 novembre 2026

### 15.1 Incident constaté

Le partage d’un lien public tel que `/boutique/houndevi-shop` dans WhatsApp affichait le logo, le titre et la description génériques d’Alliance Colis. La page boutique était rendue côté navigateur par la SPA, alors que WhatsApp lit uniquement le HTML initial et ses balises Open Graph/Twitter.

### 15.2 Correction déployée

- Une RPC publique contrôlée `get_public_shop_share_metadata()` expose uniquement les métadonnées non sensibles des boutiques ayant le statut `approved` et un lien public courant : slug, nom, description, logo et bannière.
- Le pipeline de build génère automatiquement une page HTML de partage pour **chaque boutique approuvée**, avec son propre `title`, `description`, `og:title`, `og:description`, `og:url`, `og:image`, canonical et métadonnées Twitter.
- Le rendu applicatif normal est conservé après l’ouverture du lien ; la correction ne modifie ni les droits d’accès, ni le catalogue, ni les données privées.
- Une boutique nouvellement approuvée est intégrée à ses métadonnées de partage lors de la prochaine publication frontend.

### 15.3 Preuves et état

- Migration Supabase appliquée : `public_shop_share_metadata`.
- La RPC retourne actuellement les boutiques approuvées `houndevi-shop` et `vision-dafrique01` avec leurs logos propres.
- Build frontend validé avec génération de la page `/boutique/houndevi-shop/`.
- Commit de généralisation : `fbdfcab` (`fix(seo): generate previews for every approved shop`).

**État :** correction versionnée et backend appliqué ; propagation du build frontend à contrôler sur le domaine public avant de considérer la porte de partage comme totalement fermée.
