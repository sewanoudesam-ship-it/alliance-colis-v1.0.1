# Alliance Colis V1 — Feuille de route applicable

**Date de référence :** 13 novembre 2026 — mise à jour après déploiement du chantier produits digitaux
**Branche :** `master`  
**Commit fonctionnel de référence vérifié :** `d018c73` (détails admin, visuels et aperçu digital sécurisé publiés; CI push réussie)
**Décision actuelle :** **NO-GO Live financier**  
**Mode de travail :** préproduction contrôlée, changements versionnés et réversibles

Cette feuille de route transforme les audits récents en actions directement exécutables. Elle ne prévoit aucune suppression immédiate de table, fonction, trigger ou historique. La priorité est de faire converger le code, le schéma Supabase, les Edge Functions et le site public vers les mêmes contrats.

---

## 1. Règles d’exécution obligatoires

1. Une seule source de vérité par fonction métier.
2. Aucun dual-write vers un modèle legacy.
3. Aucune suppression avant inventaire des lecteurs, écrivains, triggers, RPC, RLS, jobs et consommateurs externes.
4. Toute modification Supabase passe par une migration horodatée.
5. Aucune migration financière destructive en période de payout ambigu.
6. Toute modification frontend doit passer par build, lint et vérification du bundle public.
7. Tout paiement ou payout incertain doit être rapproché avant nouvelle tentative.
8. Les données historiques sont conservées ; les anciennes tables sont d’abord gelées, puis archivées seulement après preuve.
9. Un échec d’une porte P0 maintient automatiquement le NO-GO.

---

## 2. État de départ confirmé

Les modèles canoniques actuellement retenus sont :

- **KYC :** `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews` ;
- **Paiements :** `payments` ;
- **Webhooks :** `payment_webhooks` ;
- **Historique paiement :** `payment_event_history` ;
- **Wallet :** `wallets`, `wallet_transactions` ;
- **Retraits :** `wallet_withdrawal_accounts`, `wallet_withdrawal_requests`, `wallet_withdrawal_audit`, `feexpay_payout_attempts` ;
- **Panier :** `carts`, `cart_items` ;
- **Commandes :** `orders`, `order_items`, `order_item_fulfillment` ;
- **Livraison :** `delivery_requests` puis `deliveries` ;
- **Notifications :** `notifications`, `notification_logs`, préférences et files spécialisées.

Les objets legacy à protéger et examiner sont :

```text
kyc_documents
kyc_reviews
payment_transactions
payment_status_history
withdrawal_accounts
withdrawals
financial_transactions
product_media
```

Ils ne doivent pas recevoir de nouvelles écritures tant que leur rôle historique n’est pas justifié.

---

## 3. Phase 0 — Stabiliser et figer la base

**Priorité : P0 — immédiate**  
**Objectif : empêcher une divergence supplémentaire.**

**État au 5 novembre 2026 : CLÔTURÉE pour le périmètre documentaire.** L’inventaire Git/Supabase est réalisé, le dépôt est propre et aucune suppression ni écriture financière supplémentaire n’a été appliquée. Le détail des preuves figure dans `PHASE_0_1_ETAT_EXECUTION_2026-11-05.md`.

### Actions

- geler toute suppression de table ou de fonction ;
- geler toute nouvelle tentative de payout non rapprochée ;
- sauvegarder l’état Git et la liste des migrations appliquées ;
- comparer les migrations Supabase live aux migrations locales ;
- documenter les migrations payout appliquées après le 4 novembre ;
- vérifier que `master` reste propre et synchronisé.

### Livrables

- inventaire migrations Git/Supabase ;
- liste des écarts de version ;
- copie du cahier des charges V1.1 ;
- journal de décision approuvé.

### Critère de sortie

Aucune migration ou suppression ne peut être proposée sans connaître la version réelle de Supabase et les fonctions actives.

---

## 4. Phase 1 — Rapprocher le payout existant

**Priorité : P0 — bloque tout nouveau payout**  
**Objet :** tentative `c86786d4-c61d-4ae2-b53c-d03820184206`.

**État au 5 novembre 2026 : BLOQUÉE EN SÉCURITÉ.** La demande et la tentative sont présentes en statut `processing`, mais aucune référence fournisseur ni réponse FeexPay n’est persistée. Aucun appel fournisseur, changement de statut ou recrédit n’a été exécuté. Il faut d’abord obtenir la référence FeexPay dans le tableau Sandbox ou l’historique fournisseur.

**Mise à jour vérifiée le 7 novembre 2026 :** le défaut de formatage Wave CI a été corrigé et déployé. Un nouveau retrait Sandbox contrôlé de 180 XOF avec le numéro `0700000000` a été accepté par FeexPay, puis confirmé `SUCCESSFUL` dans le dashboard FeexPay avec la référence `4OIJfy7pzOAr`, la référence opérateur `sbx_tx_4OIJfy7pzAr` et le numéro fournisseur `2250700000000`. Le chemin sortant, le réseau Wave et le solde du canal sont donc validés. La finalisation locale reste toutefois bloquée car l’unique webhook `payout.successful` reçu par Supabase a obtenu `HTTP 401 unauthorized`. FeexPay affiche le webhook Payout correct, le type d’en-tête `Bearer` et les événements `payout.failed` / `payout.successful` activés ; la valeur effective du secret d’autorisation ne correspond donc pas encore à `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION` dans Supabase, ou son format `Bearer` est incohérent.

### Actions

1. Rechercher la tentative dans FeexPay Sandbox avec le callback interne et la description fournisseur.
2. Comparer montant, réseau, bénéficiaire, date et référence externe.
3. Si le fournisseur répond `SUCCESSFUL`, enregistrer la référence et finaliser de façon idempotente.
4. Si le fournisseur répond `FAILED`, finaliser l’échec et vérifier le recrédit unique.
5. Si le fournisseur répond `PENDING`, conserver le rapprochement et interdire tout renvoi.
6. Si aucune correspondance n’est trouvée, ne pas conclure à un échec avant vérification de l’environnement, du compte et de l’allowlist IP.
7. Pour la nouvelle tentative `4OIJfy7pzOAr`, synchroniser le secret du webhook Payout et son format `Bearer`, puis rapprocher la référence existante sans recréer ni renvoyer le payout.

### Interdictions

- ne pas cliquer une deuxième fois sur « envoyer » ;
- ne pas recréer une demande de retrait ;
- ne pas marquer manuellement le retrait comme payé ;
- ne pas supprimer la tentative existante.

### Critère de sortie

La tentative possède un état fournisseur prouvé et un état local cohérent, ou une décision de réconciliation formellement documentée.

**Preuve actuelle :** la tentative historique `c86786d4-c61d-4ae2-b53c-d03820184206` reste non clôturée et sans référence fournisseur. La nouvelle tentative `fdb47cfc-b3e4-48f7-bdc6-b312f8004c98` possède une preuve fournisseur `SUCCESSFUL`, mais reste `processing` / `reconciliation_pending` dans Supabase à cause du webhook `401`. Ne pas utiliser le mode `launch` et ne relancer aucun payout existant.

### Porte de sortie mise à jour

- synchroniser exactement le secret d’autorisation du webhook entre FeexPay Sandbox et Supabase ;
- vérifier qu’un nouvel événement `payout.successful` n’obtient plus `401` ;
- rapprocher idempotemment `4OIJfy7pzOAr` et vérifier le crédit wallet unique ;
- conserver le NO-GO Live tant que le webhook et le ledger local ne sont pas cohérents ;
- qualifier séparément l’allowlist IP et l’architecture d’egress fixe avant la production.

---

## 5. Phase 2 — Basculer le KYC vers le modèle canonique

**Priorité : P0/P1**  
**Modèle cible :** `kyc_cases`, `kyc_case_documents`, `kyc_case_reviews`.

**État au 5 novembre 2026 : FRONTEND ET WORKER EMAIL BASCULÉS.** `profileService.ts`, `kycService.ts`, la file KYC admin et `send-kyc-status-email` utilisent désormais uniquement `kyc_cases`. Le build et le lint frontend sont passés. Le worker Edge a été redéployé en version 33 avec JWT conservé. Les tables et triggers legacy restent conservés, car la migration SQL de gel et la réconciliation des trois historiques legacy ne sont pas encore exécutées.

### Actions frontend

- supprimer les lectures `kyc_documents` de `profileService.ts` ;
- supprimer les lectures legacy de la file KYC admin ;
- afficher les statuts depuis `kyc_cases` uniquement ;
- afficher les motifs depuis `kyc_cases.decision_reason` et `kyc_case_reviews.reason` ;
- conserver la correction et la resoumission sur le même rôle ;
- vérifier qu’un KYC approuvé ne propose plus de resoumission ;
- vérifier que vendeur et coursier restent mutuellement exclusifs.

### Actions backend

- faire pointer les notifications KYC vers `kyc_cases` ;
- ajouter, si nécessaire, un mapping contrôlé des anciennes décisions ;
- empêcher les nouvelles insertions legacy après validation ;
- conserver temporairement les anciennes tables en lecture seule ;
- vérifier les triggers d’activation de rôle avant désactivation.

### Tests de sortie

- aucun dossier moderne absent de la file admin ;
- aucune décision moderne perdue ;
- aucun rôle activé deux fois ;
- email de rejet reçu avec le motif ;
- email d’approbation reçu sans demande de resoumission ;
- ancien modèle non utilisé pour une nouvelle soumission.

### Preuve de l’étape exécutée

- les lectures frontend legacy ont été retirées ;
- les types frontend legacy inutilisés ont été retirés ;
- le fallback `kyc_documents` a été retiré du worker email ;
- le worker `send-kyc-status-email` est actif en version 33 ;
- `pnpm --dir frontend run build` : PASS ;
- `pnpm --dir frontend run lint` : PASS ;
- `git diff --check` : PASS ;
- aucune migration Supabase n’a été appliquée dans cette étape.

### Reste à faire avant clôture complète de la Phase 2

- vérifier les emails KYC modernes sur un compte de test ;
- confirmer le mapping des 3 lignes historiques legacy ;
- empêcher les nouvelles insertions legacy ;
- désactiver les triggers legacy uniquement après cette preuve ;
- publier le build frontend et vérifier le chunk public réellement servi.

---

## 6. Phase 3 — Unifier paiements et historiques

**Priorité : P0/P1**  
**Source de statut :** `payments`.

### Contrat cible

```text
payments              = état financier courant
payment_webhooks      = événements bruts fournisseur
payment_event_history = transitions canoniques idempotentes
```

### Actions

- confirmer que toutes les Edge Functions FeexPay écrivent dans `payments` ;
- confirmer l’idempotence de la clé webhook ;
- rechercher les consommateurs de `payment_transactions` ;
- révoquer les nouvelles écritures vers `payment_transactions` ;
- conserver `payment_status_history` uniquement comme archive si aucune dépendance ne subsiste ;
- vérifier que le revenu admin utilise uniquement les paiements confirmés ;
- tester un webhook répété, un paiement expiré et une réponse fournisseur ambiguë.

### Critère de sortie

Une commande ne peut avoir qu’une confirmation financière effective et un seul fulfillment déclenché par cette confirmation.

---

## 7. Phase 4 — Unifier les retraits et le payout

**Priorité : P0/P1**  
**Modèle cible :** wallet withdrawal V1.

### Contrat cible

```text
wallet_withdrawal_accounts = bénéficiaires
wallet_withdrawal_requests = demandes métier
feexpay_payout_attempts    = tentatives fournisseur
wallet_withdrawal_audit    = journal des transitions
wallet_transactions        = ledger wallet
```

### Actions

- confirmer que le frontend utilise uniquement `create_wallet_withdrawal_v2` ;
- confirmer que chaque demande possède une clé d’idempotence ;
- révoquer les RPC legacy après inventaire des grants ;
- conserver les tables `withdrawals` et `withdrawal_accounts` sans écriture ;
- vérifier l’affichage admin du bénéficiaire, statut, référence et transitions ;
- contrôler le recrédit unique en cas d’échec confirmé.

### Critère de sortie

Aucun nouveau retrait ne peut être créé dans le modèle legacy et aucune tentative ambiguë ne peut être relancée automatiquement.

### Mise à jour opérationnelle du 7 novembre 2026 — test FeexPay Wave

Le contrat backend multi-réseaux est maintenant appliqué en production. Les RPC `start_feexpay_payout(uuid, uuid)` et `start_feexpay_payout_automatic(uuid, uuid)` acceptent `mtn`, `moov` et `wave`. L’Edge Function `feexpay-create-payout` est publiée en version 23 et route Wave vers `/api/payouts/public/wave_ci`.

Le test contrôlé suivant a atteint FeexPay : demande `a5aa99f9-89ac-4970-86da-ad7222f26920`, montant 180 XOF, Wave, tentative `3575f674-291c-4fd2-ac3c-f435dc7c5b2d`. La tentative locale est `reconciliation_pending`, sans référence fournisseur. FeexPay a répondu HTTP 400 ; le corps persisté ne contient aucun code ni message, uniquement `http_status: 400`. Aucun double débit, remboursement ou retry n’a été exécuté.

Le routage et le code réseau ne sont donc plus les blocages démontrés. La qualification fournisseur reste ouverte entre un solde Wave CI insuffisant et une restriction d’IP payout. La documentation FeexPay indique qu’un payout doit être financé par le solde du canal concerné et documente `400 Low Balance`; le tableau de bord Sandbox affichait également auparavant l’absence d’IP autorisée.

### Actions obligatoires avant le prochain payout

1. Vérifier dans FeexPay Sandbox le solde disponible spécifiquement sur le canal Wave CI, frais compris.
2. Ajouter et valider l’IP autorisée exigée par la section Payout API, ou confirmer explicitement que le Sandbox n’applique pas cette restriction au compte.
3. Améliorer la conservation de la réponse fournisseur en environnement de test afin de persister uniquement les champs non sensibles `code`, `message`, `reason` et `statusCode`.
4. Ne pas relancer automatiquement la tentative `3575f674-291c-4fd2-ac3c-f435dc7c5b2d` et ne pas créer une nouvelle demande avant la qualification FeexPay.
5. Rejouer un seul test Wave avec un numéro Sandbox se terminant par `00`, puis produire la preuve `SUCCESSFUL` ou `Low Balance`/`IP_NOT_AUTHORIZED`.

**État de la porte payout : BLOQUÉE — NO-GO financier maintenu.** Le système atteint désormais le fournisseur, mais aucune preuve de payout Wave confirmé n’est encore disponible.

---

## 8. Phase 5 — Clarifier le cycle commande/livraison

**Priorité : P1**

Ne pas supprimer `delivery_requests` ni `deliveries` : ils représentent deux étapes différentes.

### Cycle cible

```text
delivery_requests : demande → devis → paiement → admissibilité
          ↓
deliveries        : création → attribution → prise en charge → livraison → confirmation
```

### Actions

- documenter chaque transition autorisée ;
- empêcher deux `deliveries` pour la même demande ;
- empêcher une livraison sans demande admissible ;
- conserver `orders` comme source de commande Marketplace ;
- vérifier les liens `order_id`, `delivery_request_id` et `delivery_id` ;
- tester L1, L2 et L3 avec leurs origines respectives ;
- tester le dispatch, le GPS, la confirmation client et la clôture financière.

### Critère de sortie

Chaque opération de livraison possède une demande ou une commande source, une livraison d’exécution au maximum et une clôture financière unique.

---

## 9. Phase 6 — Sécurité et contrats RPC

**Priorité : P0/P1**

### Actions

- produire la matrice RPC : appelant, rôle, tables touchées, effet financier ;
- vérifier les fonctions `SECURITY DEFINER` ;
- révoquer les grants publics inutiles ;
- vérifier RLS sur tables canoniques et legacy ;
- supprimer les surcharges RPC inutilisées uniquement après vérification frontend/Edge Functions ;
- contrôler les triggers qui écrivent dans les modèles legacy ;
- activer la protection contre les mots de passe compromis si elle est encore désactivée ;
- qualifier l’alerte Dependabot modérée.

### Mise à jour vérifiée le 7 novembre 2026 — ACL du dispatcher

**Porte P0 ciblée : CORRIGÉE ET VÉRIFIÉE EN PRODUCTION.** L’audit read-only avait confirmé que `authenticated` pouvait exécuter directement `public.dispatch_next_courier(uuid, integer)`, fonction `SECURITY DEFINER` sans garde admin interne. Le commit `ceb2736` a retiré les privilèges directs à `PUBLIC`, `anon`, `authenticated` et `service_role` au moyen de la migration `20261107232631_restrict_dispatch_next_courier_direct_execute.sql` (`restrict_dispatch_next_courier_direct_execute`).

Après application, le contrôle Supabase read-only confirme : accès direct refusé à `anon`, `authenticated` et `service_role`; wrapper `admin_dispatch_next_courier` toujours exécutable par `authenticated` avec contrôle `is_admin_user()`; worker et trigger toujours `SECURITY DEFINER`, propriétaires `postgres`, et trigger actif. Aucun enregistrement de livraison, paiement ou wallet n’a été modifié par cette correction. La CI master (frontend, Deno, type-check) et le job automatique de navigation coursier ont réussi.

### Critère de sortie

Chaque RPC exposée possède une justification, un contrôle d’autorisation et un test de privilège négatif.

---

## 10. Phase 7 — Publication frontend vérifiable

**Priorité : P0**

### Actions

- générer `deployment-marker.txt` depuis le commit réel ;
- publier SHA, branche, date, projet et asset principal ;
- vérifier que l’HTML public pointe vers le build testé ;
- télécharger les chunks Admin, Wallet, Courier et Tracking ;
- rechercher les marqueurs fonctionnels ;
- vérifier le service worker et son cache ;
- documenter le rollback vers le build précédent.

### Critère de sortie

Le site public sert exactement le commit testé, sans dépendre d’un ancien marqueur ou d’un cache non identifié.

---

## 11. Phase 8 — Recette E2E contrôlée

La recette doit être exécutée avec des comptes de test séparés et des montants Sandbox maîtrisés.

### Parcours à valider

1. Inscription client.
2. Panier et commande multi-boutiques.
3. Paiement Sandbox confirmé.
4. Webhook répété sans double effet.
5. Préparation vendeur.
6. Dispatch coursier.
7. Position GPS sur Android.
8. Confirmation client.
9. Crédit wallet différé.
10. Retrait idempotent.
11. Rapprochement payout.
12. Support public et note interne.
13. Rejet KYC avec email.
14. Rejet produit avec email.
15. Reprise après erreur réseau.

### Preuve attendue pour chaque scénario

```text
identifiant du scénario
heure UTC
compte utilisé
référence commande ou demande
référence paiement ou payout
état fournisseur
état local avant/après
effet wallet
notification reçue
résultat PASS/FAIL
```

---

## 12. Ordre exact d’exécution

```text
J1 — Geler les suppressions et inventorier le drift migrations.
J1 — Rapprocher la tentative payout existante.
J2 — Fermer le contrat de publication frontend.
J2 — Remplacer les lectures KYC legacy du frontend.
J3 — Tester KYC moderne, emails et rôles.
J3 — Verrouiller les écritures payment legacy.
J4 — Verrouiller les écritures withdrawal legacy.
J4 — Vérifier RPC, RLS, grants et triggers.
J5 — Tester L1/L2/L3, GPS et dispatch.
J5 — Exécuter la matrice pay-in Sandbox.
J6 — Qualifier le solde Wave CI et l’IP payout FeexPay avant tout nouveau payout.
J7 — Exécuter la matrice payout Sandbox après qualification du fournisseur.
J8 — Qualifier Dependabot et produire le rapport de sécurité.
J9 — Rejouer build, lint, CI, bundle et rollback.
J10 — Décider GO pilote limité ou maintien NO-GO.
```

Les jours sont des séquences de travail et non une promesse de durée. Une porte bloquée arrête la séquence suivante.

---

## 13. Décision de mise en production

### NO-GO automatique

Le Live reste interdit si :

- le payout existant n’est pas rapproché ;
- une table legacy reçoit encore des écritures non justifiées ;
- le frontend public ne correspond pas au commit testé ;
- une confirmation de paiement peut produire deux effets ;
- un retrait ambigu peut être renvoyé ;
- le GPS/dispatch n’est pas testé sur Android réel ;
- les emails de rejet ne sont pas distribués ;
- les grants ou RLS ne sont pas vérifiés ;
- la vulnérabilité Dependabot n’est pas qualifiée ;
- le rollback ou la restauration n’ont pas été testés.

### GO pilote limité

Autorisé uniquement après fermeture de toutes les portes P0, avec comptes approuvés, plafonds de montant, surveillance manuelle, rapprochement quotidien et arrêt financier immédiat documenté.

### GO grand public

Nécessite en plus le support opérationnel, les politiques légales, le monitoring actif, le remboursement documenté, la restauration testée et la validation de performance mobile.

---

## 14. Prochaine action immédiate

**Mise à jour du 8 novembre 2026 :** les actions pré-fusion de la PR #89 ont été traitées et la correction de liaison de référence Payin est maintenant fusionnée et déployée (preuves détaillées en §17). Le NO-GO financier reste toutefois en vigueur : le payout ambigu n’a pas été relancé ni rapproché pendant cette revue. Ne pas présenter les tests unitaires ou le déploiement comme une certification E2E.

La prochaine séquence est : (1) rapprocher le payout existant avec une preuve fournisseur et une configuration webhook confirmée par canal sécurisé, sans nouvelle soumission; (2) exécuter les scénarios Payin/fulfillment sur Sandbox et base isolée; (3) terminer la recette L1/L2/L3 et GPS sur Android réel; (4) clôturer les contrôles RLS et l’alignement du registre des migrations. Les responsabilités et portes sont reprises en §17.

---

## 15. Phase 9 — Précision cartographique et expérience proche de Yango

**Priorité : P0 — bloque la validation Live de paiement et la certification livraison**

### Lot 9.1 — Moteur de recherche contextualisé

**État au 7 novembre 2026 : DÉPLOYÉ ET CONTRÔLÉ.**

La fonction `geocode-delivery-address`, version Supabase 24, applique désormais :

- normalisation de la saisie ;
- enrichissement avec `Côte d’Ivoire` ;
- restriction HERE `countryCode:CIV` ;
- HERE Autocomplete puis fallback HERE Discover ;
- classement par type, pertinence et distance ;
- classification `high`, `medium` ou `low` ;
- retour de `feature_type`, `match_confidence` et `match_reason` ;
- avertissement visible dans l’interface pour les résultats généraux ;
- conservation de `verify_jwt=true`.

### Preuves du lot 9.1

- build frontend : PASS ;
- `git diff --check` : PASS ;
- fonction active : version 24 ;
- appel non authentifié : HTTP 401 ;
- paquet de déploiement import map : corrigé ;
- aucune modification destructive de données ;
- aucune clé HERE exposée au frontend.

### Lot 9.2 — Métadonnées de confiance et validation serveur

**État au 7 novembre 2026 : IMPLÉMENTÉ DANS MASTER ET MIGRATION SQL APPLIQUÉE; RECETTES TERRAIN À FAIRE.** La migration live correspondante est enregistrée sous `20261107223612` (`geocode_confidence_metadata_and_server_gate`). Le code master contient les métadonnées, les contrôles de confiance côté serveur et la limite de précision déclarée. Cela ne prouve ni la version exacte des Edge Functions effectivement servies, ni les recettes Android/L1/L2/L3.

- [x] Ajouter aux commandes, demandes L2/L3 et devis l’identifiant fournisseur, le type de résultat, le score, la requête et le niveau de confiance (code + migration appliquée).
- [x] Transmettre ces métadonnées du géocodage vers le devis puis le checkout (code master; recette de bout en bout à archiver).
- [x] Refuser côté serveur les résultats généraux non confirmés selon le contrat de confiance (code master; tests négatifs à compléter).
- [x] Imposer la limite de précision maximale de 1 km déclarée pour les positions GPS non corrigées (code master; cohérence avec le seuil présence/dispatch encore à traiter).
- [x] Conserver les lignes historiques sans réécriture destructive.

**Reste à valider avant clôture :** confirmer les versions Edge réellement servies, tester la provenance/confirmation du pin sans possibilité de contournement, couvrir les frontières tarifaires et les erreurs Mapbox/HERE, puis réussir les recettes réelles L1/L2/L3 sur Android.

### Lot 9.3 — Base locale de points d’intérêt Alliance Colis

**État : À FAIRE.**

- créer une table de POI vérifiés ;
- prévoir noms officiels, alias locaux, catégorie, commune, coordonnées, source et statut de vérification ;
- enrichir progressivement Yopougon, Azito et les communes desservies ;
- importer une base initiale OSM/HOTOSM après contrôle des licences et des doublons ;
- réserver la validation et la correction des POI à l’administration.

### Lot 9.4 — Confirmation cartographique obligatoire

**État : PARTIELLEMENT DISPONIBLE — À DURCIR.**

- conserver la carte Leaflet et le marqueur déplaçable existants ;
- exiger le déplacement ou la confirmation du pin pour les résultats `medium` et `low` ;
- afficher l’adresse inverse après déplacement ;
- empêcher devis et paiement si la position n’est pas confirmée ;
- appliquer le même contrat à L1, L2 et L3.

### Porte de sortie Phase 9

La phase sera clôturée seulement lorsque :

1. `Yopougon Azito Carrefour policier` retourne des résultats contextualisés en Côte d’Ivoire ;
2. un résultat général ne peut plus être validé silencieusement ;
3. un pin manuel confirmé est utilisé pour le devis ;
4. la qualité de chaque résolution est conservée ;
5. les tests réels L1, L2 et L3 passent sur Android ;
6. aucun paiement Live n’est activé avant la preuve complète.

### Prochaine action technique

Le lot 9.2 est déjà implémenté dans master et sa migration est enregistrée en production : ne pas le refaire. Confirmer les versions Edge réellement servies, terminer les tests de provenance/confirmation et réaliser la recette Android L1/L2/L3. La priorité de correction de code reste le risque financier L3 de la section 14; le payout demeure bloqué séparément.


## 16. Audit comparatif du 7 novembre 2026 — photographie historique avant PR #89

### État vérifié

- Le snapshot audité avant correction était `origin/master` `ca607c4`; le correctif ACL est maintenant publié sur `master` au commit `ceb2736`.
- Au moment de cette photographie (7 novembre), la PR #89 (`5d14d65`) était ouverte. Elle a depuis été fusionnée; consulter le §17 pour l’état courant et les contrôles post-déploiement.
- Le socle L2/L3, le devis et la tarification serveur, le géocodage, le dispatch, les règles financières et les RPC de paiement/fulfillment sont déjà présents dans master. Ne pas recréer ces fondations : traiter les écarts et preuves ci-dessous.
- Le correctif direct du dispatcher est clos : migration `20261107232631` appliquée, ACL refusée à `anon`, `authenticated` et `service_role`, wrapper admin conservé avec contrôle `is_admin_user()`, worker/trigger actifs. Le contrat de test read-only est versionné dans `supabase/tests/dispatch_next_courier_acl.sql`. Aucun paiement, livraison, wallet ni transaction historique n’a été modifié.

### Blocages identifiés à l’époque avant fusion de la PR #89 — historique; statut actualisé en §17

1. **Intégrité financière L3 :** l’audit du code PR signale qu’un `p_order_id` peut être associé à une course L3 sans preuve suffisante que la commande est payée et que toutes ses lignes correspondent à `origin_shop_id`. Fermer ce chemin ou imposer ces invariants côté serveur; tester qu’aucune commission ni aucun règlement vendeur indu ne peut en résulter.
2. **Ordre des migrations :** la migration de PR #89 porte actuellement le numéro `20261107224700`, antérieur à la migration ACL déjà enregistrée en production `20261107232631`. Reversionner la migration PR #89 au-dessus de `20261107232631` avant application pour conserver une séquence locale/live cohérente.
3. **Couverture :** les tests PR sont des tests unitaires de helpers; ils ne couvrent pas l’exécution réelle de la migration, les grants/overloads, les RPC SQL, les webhooks rejoués, les effets du ledger ni l’idempotence complète du fulfillment. Ajouter ou exécuter ces tests sur une base isolée lorsqu’elle est autorisée; à défaut, ne pas présenter les tests unitaires comme preuve E2E.
4. **Contrat L2 et cartographie :** la checklist exige nom/téléphone du destinataire et une description minimale du colis, alors que les interfaces observées n’exposent pas encore l’ensemble de ces champs. De plus, la confirmation manuelle et certaines métadonnées de provenance sont fournies par le client; les lier à un état serveur persistant avant de considérer la confirmation de pin comme non contournable.

### Boucle proposée à l’époque — historique; ordre actuel en §17

1. Corriger le lien L3 commande/boutique/paiement et ajouter les régressions financières; préserver les règles existantes et ne recalculer aucun historique.
2. Réordonner la migration PR, relancer CI et revue SQL/ACL; ne fusionner ni appliquer la PR avant la validation de ces points et la non-régression L1.
3. Rendre la provenance et la confirmation cartographique non contournables côté serveur, puis harmoniser les seuils GPS présence/dispatch/route et rejeter `(0,0)`.
4. Aligner le formulaire et le modèle L2 sur les champs destinataire/colis exigés par la checklist, sans changer la règle métier, puis ajouter les tests d’accès négatifs des RPC dispatch.
5. Exécuter les recettes contrôlées L1/L2/L3, paiements/fulfillment Sandbox, dispatch et navigation sur Android, avec preuves datées des IDs de demande/livraison, références fournisseur, états et notifications.

**Décision globale : NO-GO Live financier maintenu.** Le payout ambigu, le webhook payout en échec de rapprochement, la matrice multi-rôles et les preuves E2E/terrain restent des portes indépendantes; la fermeture de l’ACL dispatch ne les clôt pas.

---

## 17. Audit et état de rollout vérifiés le 8 novembre 2026

### Corrections déjà appliquées — ne pas dupliquer

- **L2/L3 (PR #89) :** fusionnée le 8 novembre à `0bdb418`. Le parcours L3 V1 est volontairement autonome : `p_order_id` non nul est refusé (`l3_order_link_not_supported`), l’origine provient d’une boutique approuvée et les coordonnées/adresse sont lues côté serveur. L’ancien overload est fail-closed et privé d’EXECUTE. Cette règle empêche l’association non vérifiée d’une commande/commission, mais ne constitue pas encore un fulfillment marketplace L3 par commande.
- **Référence Payin (PR #90) :** fusionnée à `8cbffb8` le 8 novembre. Le webhook ne lie plus une référence tirée d’un callback public avant la vérification FeexPay. La liaison est faite après validation provider de la référence, du montant et du callback; l’UPDATE exige une référence locale encore NULL, accepte une course idempotente sur la même référence et refuse une référence concurrente différente.
- **Dispatcher :** le verrou ACL reste clos depuis la migration `20261107232631`; l’exécution directe demeure refusée aux rôles applicatifs non autorisés.

### Preuves de validation et de déploiement

- Master courant : `8cbffb804fca449741b8717ccbf4b904c2bb960a`.
- PR #89 : CI master réussie (`42429395749`); le contrôle SQL en lecture seule confirme le refus du lien L3 commande non pris en charge, ainsi que l’index unique `deliveries(delivery_request_id)`.
- PR #90 : deux runs CI de PR réussis (`42431446431`, `42431442054`). Validations locales : Node 24 lint/build PASS, format/lint/type-check Deno PASS, 18 tests Deno PASS, `git diff --check` PASS.
- Run master après PR #90 : `42431541572` PASS; les jobs Frontend CI, « Deploy L2/L3 delivery Edge Functions » et « Deploy live courier navigation » sont réussis.
- Supabase après déploiement : `feexpay-webhook` actif v46 (`verify_jwt=false`, contrôle du statut provider conservé); `quote-delivery-request` actif v10 et `feexpay-create-delivery-payment` actif v18 (`verify_jwt=true`). Le source live du webhook contient le garde nouvellement fusionné.
- Cloudflare : `https://www.alliancecolis.com/deployment-marker.txt` répond HTTP 200 et annonce `master` / `8cbffb804fca449741b8717ccbf4b904c2bb960a`, identique au commit testé.
- Aucun paiement FeexPay, payout, écriture de wallet, livraison de test ou modification de ligne métier n’a été effectué pendant cette boucle.

### Écarts et portes toujours ouvertes

1. **Payout / argent : NO-GO.** Le dernier état des demandes/tentatives ambiguës et l’erreur d’authentification webhook sont ceux consignés précédemment; ils n’ont pas été relus ici. Aucune relance n’est autorisée tant que les preuves fournisseur et l’authentification du webhook ne sont pas confirmées par un canal sécurisé. La PR #87 « relancer le versement » est toujours ouverte, basée sur un ancien master et ses deux runs CI visibles échouent; ne pas fusionner ni exposer son bouton avant rebase, CI verte et fermeture de la porte opérationnelle.
2. **Historique migrations à aligner :** le fichier Git de la garde L2/L3 porte le préfixe `20261108001500`, tandis que Supabase l’enregistre en live sous la version `20261108002329` (`harden_l2_l3_delivery_origin`). Ne pas rejouer le DDL et ne pas exécuter un `db push` aveugle; réconcilier le registre avec la procédure Supabase approuvée avant la prochaine migration.
3. **L3 lié à une commande marketplace :** toujours non implémenté et refusé par le serveur. Avant ouverture de ce parcours, spécifier atomiquement la preuve de paiement, les lignes de la boutique, le fulfillment, les commissions et l’idempotence du ledger.
4. **Tests d’intégration :** les 18 tests Deno sont des tests existants/unitaires; la liaison conditionnelle doit encore être couverte par des tests de handler avec provider/PostgREST simulés, notamment statut provider invalide, retries et deux callbacks concurrents.
5. **Recette terrain/mobile :** aucun résultat Android réel à Abidjan n’a été produit dans cette boucle. Les cibles d’ouverture <2 s et d’interaction <1 s restent à mesurer sur appareil; L1/L2/L3, confirmation du pin, GPS et dispatch restent à certifier.
6. **Autres portes :** matrice RLS multi-rôles, tables sans policy, écritures legacy, emails opérationnels, qualification Dependabot, restauration/rollback et recette Sandbox des quatre réseaux restent à clôturer selon les sections correspondantes.

### Ordre exact de la prochaine boucle

1. **Payout :** ne pas créer de tentative ni relancer une tentative ambiguë; faire confirmer par l’opérateur FeexPay, hors chat, l’authentification webhook attendue et l’état fournisseur de chaque tentative existante; rapprocher ensuite uniquement sur preuve.
2. **Environnement isolé :** établir/valider un environnement de test distinct avant toute écriture de recette; si indisponible, rester en tests unitaires/mockés et ne pas utiliser les lignes réelles.
3. **Payin :** ajouter les tests de handler/mock PostgREST pour la liaison tardive puis dérouler MTN, Moov, Orange et Wave en Sandbox (succès, échec, annulation, doublon et reprise).
4. **Livraison :** certifier L1/L2 et le L3 autonome sur Android; garder le lien L3 à une commande désactivé tant que son contrat financier n’est pas conçu et testé.
5. **Exploitation :** aligner le registre migrations, clôturer RLS/legacy et vérifier rollback/publication; réévaluer le NO-GO seulement sur preuves datées.

**Décision au 8 novembre : NO-GO pour les paiements Live maintenu.** La publication vérifiable et deux corrections de sécurité sont closes; elles ne remplacent ni le rapprochement payout ni les recettes terrain/intégration.

---

## 18. Phase 10 — Recette terrain planifiée pour la semaine prochaine

**Priorité : P0 — porte obligatoire avant tout GO Live financier**
**État au 8 novembre 2026 : PLAN DE TEST PUBLIÉ — EXÉCUTION À PLANIFIER.**

Le rapport opérationnel détaillé est disponible dans `RAPPORT_TEST_TERRAIN_ALLIANCE_COLIS_V1_2026-11-08.md` et couvre les scénarios GPS/HERE/Mapbox, L1, L2, L3, Payin, Payout, rôles, RLS, navigation Android, reprise réseau et décision GO/NO-GO.

### 18.1 Règles Sandbox

- conserver `FEEXPAY_ENVIRONMENT=sandbox` et `FEEXPAY_BASE_URL=https://sandbox-api.feexpay.me` pendant toute la recette Sandbox ;
- utiliser uniquement une clé et un Shop ID issus du même compte FeexPay Sandbox ;
- confirmer avant J1 les numéros ou comptes téléphoniques Sandbox autorisés par FeexPay ;
- ne pas inventer ni déduire un numéro de test à partir d’un numéro réel ;
- renseigner dans le procès-verbal les identifiants `SANDBOX-PAY-01`, `SANDBOX-PAY-02`, `SANDBOX-PAYOUT-01` et `SANDBOX-REPLAY-01` avec la preuve d’autorisation fournisseur ;
- ne jamais utiliser le bouton administratif de confirmation manuelle pour simuler un paiement ;
- ne jamais relancer un payout `PENDING`, `processing` ou `reconciliation_pending` sans rapprochement fournisseur.

### 18.2 Séquence d’exécution

1. **J-2/J-1 :** préparer les comptes séparés client, vendeur, deux coursiers et administrateur; confirmer les appareils Android, les secrets Sandbox et les numéros autorisés.
2. **J1 :** tester la recherche HERE, le point d’intérêt, le pin manuel, la précision cible inférieure à 1 km et la consommation unique des résolutions GPS.
3. **J2 :** certifier L1 Marketplace → client : panier, devis, Payin Sandbox, fulfillment, dispatch, navigation et clôture.
4. **J3 :** certifier L2 A → B : deux points GPS, devis, demande indépendante de Marketplace, Payin, dispatch administrateur/automatique, navigation et preuve de remise.
5. **J4 :** certifier L3 boutique → client : origine boutique, destination client, prix séparé, dispatch, navigation et historique.
6. **J5 :** exécuter sécurité, RLS, double clic, expiration de session, GPS désactivé, reprise réseau, webhook rejoué et décision formelle.

### 18.3 Matrice minimale à exécuter

| Domaine | Scénarios obligatoires | Porte de sortie |
|---|---|---|
| GPS/HERE | recherche contextualisée, pin manuel, résultat général, expiration, résolution réutilisée | aucun devis avec résolution déjà consommée |
| L1 | succès, prix altéré côté navigateur, Payin succès/échec, webhook rejoué, livraison | une seule commande, un seul fulfillment |
| L2 | A/B confirmé, route indisponible, double clic, paiement, dispatch, navigation | aucune dépendance à un faux panier Marketplace |
| L3 | origine boutique, absence de fallback entrepôt, montant séparé, livraison | boutique et destination correctes côté serveur |
| Payout | uniquement si FeexPay confirme le scénario Sandbox | référence fournisseur et état local cohérents |
| Sécurité | client/vendeur/coursier/admin et accès négatifs | aucune fuite de données ni action interdite |

### 18.4 Preuves obligatoires

Pour chaque scénario, archiver l’identifiant, l’heure UTC, le compte utilisé, les références de commande/demande/devis/livraison/résolution, les coordonnées et leur précision, la distance, le tarif, la référence FeexPay, les statuts fournisseur et locaux, les captures, les logs pertinents et le résultat `PASS`, `FAIL`, `BLOCKED` ou `NOT RUN`.

Les secrets, PIN, JWT complets et données personnelles non nécessaires sont exclus des preuves.

### 18.5 Porte Live après la recette terrain

Le test réel ne sera autorisé qu’après :

- clôture du GO Sandbox ;
- confirmation de `FEEXPAY_ENVIRONMENT=production`, de l’URL Live, du Shop ID et de la clé Live correspondants ;
- configuration et test du webhook Live ;
- validation du secret payout et de l’allowlist IP/egress fixe si un payout Live est envisagé ;
- sauvegarde, rollback et monitoring prêts ;
- plafond financier écrit et test faible montant approuvé ;
- signature du responsable métier, du responsable technique et du responsable financier.

### 18.6 Critères d’arrêt

Tout double débit, double crédit wallet, montant incohérent, fuite de donnée, paiement sans commande, commande sans paiement confirmé, webhook non authentifié, référence fournisseur inconnue ou GPS attribué au mauvais utilisateur provoque un arrêt immédiat et maintient le NO-GO.

**Livrables attendus :** rapport terrain signé, matrice de preuves, liste d’incidents, décision Sandbox, puis — si toutes les portes sont vertes — procès-verbal du test Live contrôlé.


## 19. Clôture technique du chantier Mapbox — 8 novembre 2026

Le chantier cartographique ciblé est techniquement clôturé et publié sur `master` au commit `38643435894e535b8b5709a3aae8811637571da0`.

- la carte de sélection et la carte de routage utilisent Mapbox GL JS ;
- `VITE_MAPBOX_PUBLIC_TOKEN` est configuré pour Preview et Production Cloudflare Pages ;
- la recherche d’adresse passe par l’Edge Function `geocode-delivery-address`, déployée en version 27, avec authentification utilisateur ;
- les résultats Mapbox créent une `location_resolution` courte, liée à l’utilisateur, au but métier et à un identifiant fournisseur ;
- les confirmations et consommations restent serveur, atomiques et à usage unique ;
- le cercle de 3 km reste un repère visuel et ne bloque pas une livraison routable ;
- CI GitHub et Preview Cloudflare sont verts ; `alliancecolis.com`, `www` et `app` servent le commit `3864343` ;
- le bundle public contient le token `pk...` attendu, aucun token `sk...` et aucun secret Supabase.

Cette clôture ne modifie pas les portes financières : le statut Live reste **NO-GO** jusqu’à la recette Sandbox complète, au rapprochement payout documenté, à la recette terrain Android et aux signatures prévues en section 18.5.


## 20. Incident recherche d’adresse — diagnostic et correction — 8 novembre 2026

Le test Android sur le parcours « Course » a confirmé une erreur de recherche pour `Yopougon AZITO`. L’analyse des logs Supabase a montré plusieurs appels authentifiés vers `geocode-delivery-address` en HTTP 502, sur la version 27, sans création de `location_resolutions` dans la base pendant la fenêtre observée.

La cause racine était dans la requête Mapbox générée par l’Edge Function : elle envoyait `street` dans le paramètre `types`. Mapbox Geocoding v5 refuse ce type et répond HTTP 422 avec le message `Type "street" is not a known type`. Notre fonction convertissait ensuite cette réponse fournisseur en HTTP 502, ce qui produisait dans l’application le message générique « La recherche d’adresse Mapbox est temporairement indisponible ».

La correction consiste à limiter les types envoyés à Mapbox à `address`, `poi`, `neighborhood`, `locality` et `place`. L’appel corrigé avec `Yopougon AZITO` répond HTTP 200 et renvoie un résultat `locality`. L’Edge Function `geocode-delivery-address` a été redéployée en version 28, puis le correctif a été versionné sur `master` au commit `b6e952aa845249e7d8a55203cc935e68f26aae22`.

La recherche est donc corrigée côté Supabase et Mapbox. Après actualisation complète de l’application, une nouvelle recherche doit créer les résolutions de localisation liées à l’utilisateur dans `location_resolutions`. Si un échec persiste, la prochaine preuve à contrôler est l’apparition de cette résolution et du statut HTTP exact dans les logs, sans relancer ni contourner les contrôles serveur.

Cette correction technique ne modifie pas le **NO-GO financier** : la recette Sandbox complète, le payout, la recette terrain Android et les signatures de mise en production restent obligatoires.


## 21. Mise à jour opérationnelle HERE/Mapbox et chemin restant — 8 novembre 2026

Cette section **remplace les constats antérieurs des sections 19 et 20 concernant le fournisseur de recherche**. Les sections précédentes sont conservées comme historique d’audit, mais ne constituent plus l’état courant.

### 21.1 Incident réellement observé en recette PWA

Le test Android du 8 novembre a montré deux symptômes : aucun lieu proposé et aucune carte visible au premier affichage. Les preuves live ont établi le parcours suivant :

```text
PWA Android                         = appel authentifié reçu
geocode-delivery-address v29       = exécutée
HERE_API_KEY                        = présente dans Supabase
HERE Discover                       = atteint
location_resolutions                = écriture refusée
réponse finale                      = HTTP 503
suggestions visibles                = aucune
carte initiale                      = non montée car aucune coordonnée n’était encore disponible
```

L’erreur précise relevée dans les logs était :

```text
location_resolution_persist_failed
permission denied for table location_resolutions
GRANT SELECT, INSERT ON public.location_resolutions TO service_role
```

La cause n’était donc ni le nom de la clé HERE, ni le token public Mapbox, ni l’absence de résultats HERE.

### 21.2 Corrections appliquées et vérifiées

1. La migration `20261108030000_grant_location_resolutions_service_access.sql` a été appliquée en production.
2. Les droits vérifiés sont maintenant :

```text
service_role → SELECT
service_role → INSERT
service_role → UPDATE
```

3. Aucun droit supplémentaire n’a été accordé à `anon` ou `authenticated`.
4. La carte Mapbox s’affiche désormais dès l’ouverture du checkout et de la course externe, avec un centre initial Abidjan `5.36, -4.0`.
5. Le pin rouge reste déplaçable et renseigne les coordonnées GPS après déplacement.
6. Le message d’erreur HERE est explicite si une configuration serveur future manque.
7. Le frontend public sert le commit `df7a364`.
8. La fonction HERE reste active en version 29 et la permission SQL est vérifiée en production.

### 21.3 État courant par composant

| Composant | État | Preuve | Suite nécessaire |
|---|---|---|---|
| Recherche HERE | Corrigée côté code et droits SQL | `HERE_API_KEY` présente; fonction v29; droits service_role vérifiés | Refaire la recherche dans la PWA et obtenir HTTP 200 |
| Résolution serveur | Corrigée | migration `20261108030000` appliquée | Vérifier un `location_resolutions.id` créé après un test réel |
| Carte Mapbox checkout | Corrigée | token public présent dans le chunk; carte initiale ajoutée | Confirmer affichage et déplacement du pin sur Android |
| Carte Mapbox course externe | Corrigée | centre Abidjan ajouté avant coordonnées | Confirmer pickup et dropoff séparément |
| Frontend public | Publié | `deployment-marker.txt` = `df7a364` | Vider le cache PWA avant recette |
| Paiements Live | Bloqué | portes payout/pay-in non clôturées | Maintenir NO-GO financier |

### 21.4 Chemin restant, dans l’ordre obligatoire

#### Étape A — Recette PWA de la correction cartographique

- fermer complètement l’ancienne PWA et la rouvrir depuis `https://www.alliancecolis.com` ;
- vérifier que la carte apparaît avant toute recherche ;
- déplacer le pin rouge et vérifier la mise à jour latitude/longitude ;
- rechercher `Yopougon`, `Cocody`, `marché de Treichville` et `Abidjan` ;
- sélectionner un résultat HERE ;
- vérifier que la suggestion, le pin, le `resolution_id` et la confirmation GPS sont présents ;
- conserver l’heure UTC et une capture de chaque résultat.

#### Étape B — Vérification technique après le test

- confirmer un `POST 200` sur `geocode-delivery-address` ;
- confirmer un événement `here_discover_completed` ;
- confirmer une insertion dans `location_resolutions` ;
- confirmer qu’aucune écriture directe client n’est possible ;
- confirmer qu’une résolution consommée ne peut pas être réutilisée pour un autre devis.

#### Étape C — Recette livraison Android

- L1 Marketplace : panier, paiement Sandbox, fulfillment, dispatch et suivi ;
- L2 A → B : pickup, dropoff, devis et pin indépendant du panier ;
- L3 boutique → client : origine boutique contrôlée côté serveur ;
- GPS coursier, présence, dispatch et navigation ;
- reprise réseau et GPS désactivé ;
- contrôle des rôles client, vendeur, coursier et administrateur.

#### Étape D — Portes financières encore ouvertes

- rapprocher les payouts Sandbox ambigus ;
- corriger l’authentification du webhook payout ;
- produire une preuve fournisseur `SUCCESSFUL` ou `FAILED` avec état local idempotent ;
- exécuter les tests Payin Sandbox MTN, Moov, Orange et Wave ;
- tester doublons, expirations, annulations et reprise ;
- ne pas activer les clés Live avant validation écrite.

### 21.5 Décision de sortie

La correction HERE/Mapbox peut passer de **TECHNIQUEMENT CORRIGÉE** à **RECETTÉE** uniquement après une recherche Android réussie avec HTTP 200 et création d’une résolution serveur.

La décision globale demeure :

```text
Recherche HERE/Mapbox       = correction appliquée, recette PWA restante
GPS et livraison            = recette terrain restante
Payin Sandbox               = preuves E2E restantes
Payout Sandbox              = rapprochement et webhook restants
Paiement Live               = NO-GO
```


---

## 22. Mise à jour du 13 novembre 2026 — modération des produits digitaux

**Priorité : P1 — chantier administratif**
**État : CORRIGÉ, TESTÉ ET PUBLIÉ SUR `master`.**

Le chantier produits digitaux est maintenant raccordé de bout en bout entre l’interface vendeur, les tables Supabase, les fonctions Edge et l’interface d’administration. La file admin ne se limite plus à un nom, un statut et un identifiant : l’administrateur peut examiner le contenu avant de prendre une décision.

### Fonctionnalités livrées

- consultation des détails complets du produit avant validation ou refus ;
- affichage de la couverture ou du visuel fourni par le vendeur ;
- affichage de la description, du prix, du type de fichier et de la catégorie ;
- affichage du nom du fichier, du type MIME, de la taille et de l’empreinte SHA-256 lorsqu’elle existe ;
- affichage du nombre de pages de l’aperçu et de la date de mise à jour ;
- ouverture d’un aperçu PDF sécurisé depuis l’administration ;
- URL d’aperçu signée et temporaire, sans exposition publique du bucket privé ;
- accès à l’aperçu réservé au propriétaire ou à un administrateur actif ;
- maintien des transitions contrôlées : publication, refus, suspension et archivage ;
- motif obligatoire pour un refus, une suspension ou un archivage ;
- conservation de l’historique des décisions, de l’administrateur et du motif ;
- notification métier du vendeur après une décision administrative.

### Contrôles de sécurité

La fonction `digital-preview-url` vérifie désormais l’authentification, le compte actif, le rôle administrateur ou la propriété du produit, l’existence de l’aperçu courant et la génération d’une URL signée limitée à 600 secondes. Le fichier digital source demeure dans un bucket privé et n’est pas rendu téléchargeable par la simple consultation de la file admin.

### Preuves techniques

- commit frontend et Edge Functions : `d018c73` ;
- commit fonctionnel précédent du module digital : `17f6379` ;
- commit de formatage upload : `f70d096` ;
- build frontend : PASS ;
- lint frontend : PASS ;
- formatage et lint Deno : PASS ;
- type-check des quatre fonctions digitales : PASS ;
- tests CI paiement/livraison : PASS ;
- run CI push production : `43416253850` — SUCCESS ;
- fonctions déployées par le workflow : `admin-digital-products`, `digital-preview-url`, `digital-upload-init`, `digital-upload-finalize` ;
- dépôt local : propre et aligné avec `origin/master`.

### Recette fonctionnelle restant à exécuter

1. ouvrir `/admin` après vidage contrôlé du cache PWA ;
2. ouvrir **Administration → Produits Digital** ;
3. vérifier qu’un produit soumis apparaît dans la file ;
4. ouvrir **Détails** et confirmer la présence de la couverture, de la description et des métadonnées ;
5. ouvrir **Voir l’aperçu** et confirmer l’ouverture du PDF signé ;
6. confirmer qu’un compte non administrateur ne peut pas ouvrir l’aperçu d’un produit qui ne lui appartient pas ;
7. tester un refus avec motif et vérifier la transition, l’audit et la notification vendeur ;
8. tester une publication et vérifier que le produit apparaît ensuite dans le catalogue public ;
9. conserver les identifiants du produit, l’heure UTC et le résultat PASS/FAIL dans le procès-verbal de recette.

### Décision de la feuille de route

Le chantier produits digitaux passe de **fonctionnalité partielle** à **TECHNIQUEMENT LIVRÉE — RECETTE ADMINISTRATIVE À CONFIRMER**. Cette livraison ne clôt pas les portes financières ni la décision générale de mise en production.

```text
Produits digitaux admin       = détails, visuels et aperçu sécurisé publiés
Historique de modération      = actif et conservé
Upload et aperçu privé        = contrôlés par fonctions Edge
Payin Sandbox                 = portes E2E restantes
Payout Sandbox                = rapprochement/webhook restant
GPS et livraison Android     = recette terrain restante
Paiement Live                = NO-GO maintenu
```

### Prochaine action prioritaire

Effectuer la recette administrative digitale décrite ci-dessus, puis reprendre dans l’ordre les portes P0 non clôturées : rapprochement payout, webhook payout, Payin Sandbox multi-réseaux, RLS/legacy, GPS/dispatch Android et rollback/publication vérifiable.
