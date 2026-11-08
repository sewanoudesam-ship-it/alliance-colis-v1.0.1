# Alliance Colis V1 — Rapport technique de test terrain

**Version :** 1.0  
**Date de préparation :** 8 novembre 2026  
**Fenêtre cible :** semaine prochaine — dates exactes à confirmer avec les participants  
**Périmètre :** L1 Marketplace, L2 course externe A → B, L3 boutique → client, GPS/HERE/Mapbox, paiements FeexPay, wallets, dispatch, suivi et administration  
**Environnement actuellement documenté :** Supabase Sandbox `cyhegnomrlzdbeepfnia`  
**Référence code :** `master`, après fusion de la PR #92 et déploiement CI réussi  

---

## 1. Objet et verdict de départ

Ce document définit la méthode de recette terrain à exécuter avant tout lancement commercial élargi. Il sépare strictement les essais Sandbox des opérations financières réelles et fournit une matrice de tests, les preuves à conserver, les critères d’arrêt et les responsabilités de chaque participant.

Le dernier audit disponible conclut :

- **Sandbox technique : GO contrôlé** pour le périmètre audité ;
- **Live commercial : GO conditionnel uniquement** ;
- la configuration Live FeexPay, le webhook Live et un test financier Live contrôlé restent à prouver séparément ;
- la consommation atomique des résolutions GPS est maintenant déployée après fusion de la PR #92 ;
- le workflow `master` a terminé avec succès, notamment le frontend, les fonctions de devis L1/L2/L3 et la navigation live coursier.

Ce rapport ne transforme pas automatiquement le verdict Sandbox en autorisation d’encaisser de l’argent réel. Le passage Live doit être signé après production des preuves décrites au chapitre 12.

---

## 2. Règles impératives de sécurité

1. **Ne jamais mélanger les environnements.** Un compte, une clé, un Shop ID, une URL API et des webhooks Sandbox doivent rester Sandbox. Les identifiants Live ne doivent jamais être collés dans le frontend, le dépôt Git, Cloudflare Pages, un ticket ou un message.
2. **Ne jamais utiliser un vrai numéro client pour simuler un paiement Sandbox** tant que FeexPay n’a pas explicitement confirmé que ce numéro est autorisé dans son environnement de test.
3. **Ne jamais utiliser le bouton administratif “Confirmer payé” pour fabriquer une réussite FeexPay.** Une réussite doit venir de la réponse fournisseur ou du webhook vérifié.
4. **Ne jamais relancer un payout dont le statut est `PENDING`, `processing` ou `reconciliation_pending`.** Il faut d’abord rapprocher la référence et le statut auprès de FeexPay.
5. **Ne jamais modifier manuellement un montant, un statut de paiement, une référence fournisseur ou une livraison pour faire passer un test.** Les corrections de données de test doivent être documentées et validées par l’administrateur de recette.
6. **Un seul opérateur déclenche une action financière à la fois.** Les autres observateurs ne cliquent pas en parallèle.
7. **Capturer les preuves avant toute suppression des données de test.** Exporter les identifiants, horodatages, statuts, réponses et journaux avant nettoyage.
8. **Arrêter immédiatement** en cas de double débit, double crédit wallet, montant incohérent, accès à une donnée d’un autre utilisateur, webhook non authentifié, statut local différent du statut fournisseur ou absence de trace d’idempotence.

---

## 3. Numéros et comptes autorisés pour le Sandbox

### 3.1 Ce qui est effectivement documenté

Le dépôt contient la configuration suivante, qui doit être vérifiée dans Supabase Edge Functions Secrets :

```text
FEEXPAY_ENVIRONMENT=sandbox
FEEXPAY_BASE_URL=https://sandbox-api.feexpay.me
FEEXPAY_API_KEY=<clé privée Sandbox non publiée>
FEEXPAY_SHOP_ID=<Shop ID du même compte Sandbox>
FEEXPAY_NETWORKS=mtn_ci,moov_ci,orange_ci,wave_ci
```

Les webhooks Sandbox documentés sont :

```text
Payin  : https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-webhook
Payout : https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/feexpay-payout-webhook
```

### 3.2 Aucun numéro de téléphone Sandbox ne doit être inventé

Aucun numéro de téléphone de test FeexPay n’est enregistré de manière fiable dans le dépôt audité. Le présent rapport ne publie donc aucun numéro fictif et ne recommande pas de tester avec un numéro réel par défaut.

La liste autorisée doit être récupérée directement depuis le tableau de bord ou la documentation FeexPay Sandbox du compte Alliance Colis, puis inscrite dans le procès-verbal de recette sous les identifiants suivants :

| Identifiant de recette | Numéro Sandbox autorisé | Réseau | Usage | Preuve d’autorisation |
|---|---|---|---|---|
| `SANDBOX-PAY-01` | À renseigner depuis FeexPay | Moov CI ou réseau autorisé | Payin succès | Capture ou export FeexPay |
| `SANDBOX-PAY-02` | À renseigner depuis FeexPay | Moov CI ou réseau autorisé | Payin refus/annulation | Capture ou export FeexPay |
| `SANDBOX-PAYOUT-01` | À renseigner depuis FeexPay | Moov CI | Payout contrôlé | Référence/confirmation FeexPay |
| `SANDBOX-REPLAY-01` | Même compte de test que ci-dessus | Même réseau | Rejeu idempotence | Journal du webhook |

**Action obligatoire avant J1 :** l’administrateur du compte FeexPay doit confirmer par écrit les numéros ou comptes Sandbox utilisables, les réseaux disponibles, les scénarios simulables et les éventuelles restrictions de montant. Tant que cette confirmation n’est pas obtenue, seuls les tests non financiers peuvent être exécutés.

### 3.3 Identifiants de test internes

Les numéros ci-dessous sont des identifiants de scénarios, pas des numéros de téléphone :

- `T-GPS-01` à `T-GPS-08` : recherche, précision et consommation GPS ;
- `T-L1-01` à `T-L1-10` : Marketplace ;
- `T-L2-01` à `T-L2-10` : course externe A → B ;
- `T-L3-01` à `T-L3-08` : boutique → client ;
- `T-PAY-01` à `T-PAY-08` : Payin et webhook ;
- `T-PAYOUT-01` à `T-PAYOUT-06` : retrait et rapprochement ;
- `T-SEC-01` à `T-SEC-12` : rôles, RLS et accès négatifs ;
- `T-REG-01` à `T-REG-10` : réseau, reprise, double clic et régression mobile.

---

## 4. Organisation du test terrain

### Rôles minimums

| Rôle | Responsabilité |
|---|---|
| Responsable recette | Autorise le démarrage, attribue les tests, signe les résultats et décide GO/NO-GO |
| Administrateur Alliance Colis | Gère les comptes, le dispatch manuel, les incidents, les remboursements et les logs |
| Client testeur | Exécute les parcours client et ne modifie jamais les données serveur |
| Vendeur testeur | Exécute L1/L3 côté boutique et vérifie ses droits de visibilité |
| Coursier testeur 1 | Utilise Android, active le GPS, passe en ligne et exécute la navigation live |
| Coursier testeur 2 | Sert de second appareil pour vérifier la séparation des missions et des positions |
| Observateur technique | Surveille Supabase, Edge Functions, Cloudflare, Mapbox/HERE et FeexPay |
| Témoin financier | Vérifie les montants, références, états et absence de doublon sans intervenir dans l’interface |

### Matériel recommandé

- deux téléphones Android physiques pour les coursiers ;
- un téléphone Android pour le client ;
- un poste administrateur ;
- une connexion Wi-Fi et un réseau mobile distinct ;
- localisation précise activée ;
- batterie supérieure à 60 % ou batterie externe ;
- captures d’écran et enregistrement des heures en UTC ;
- compte utilisateur distinct pour chaque rôle ;
- aucun partage de session entre testeurs.

### Données de test

Préparer avant la semaine de recette :

- un compte client dédié ;
- un compte vendeur dédié ;
- deux comptes coursiers dédiés ;
- un compte administrateur dédié ;
- un produit Sandbox à faible valeur ;
- une boutique active et géolocalisée ;
- un entrepôt Alliance Colis actif et géolocalisé ;
- deux points GPS de test connus à Yopougon, dont un point d’intérêt et une adresse résidentielle ;
- un compte ou numéro FeexPay Sandbox autorisé ;
- une demande de payout de faible montant uniquement si le fournisseur confirme le scénario.

Ne pas utiliser les données personnelles d’un client réel pour la recette.

---

## 5. Plan de recette sur la semaine

### J-2 à J-1 — préparation sans argent

- confirmer les versions frontend et Edge Functions ;
- confirmer les secrets Sandbox sans afficher leurs valeurs ;
- confirmer les numéros FeexPay autorisés ;
- créer les comptes de test ;
- vérifier les autorisations de géolocalisation Android ;
- vérifier que le frontend public correspond bien à `master` ;
- préparer le tableau de preuves et les identifiants de test ;
- effectuer un smoke test non financier de connexion, recherche d’adresse et carte.

### Jour 1 — GPS, HERE et carte

- exécuter `T-GPS-01` à `T-GPS-08` ;
- mesurer la distance entre le point sélectionné et le lieu réellement observé ;
- vérifier le rayon maximal cible inférieur à 1 km pour les suggestions contrôlées ;
- confirmer manuellement le point GPS ;
- vérifier l’apparition d’un `resolutionId` ;
- vérifier qu’une résolution consommée ne peut pas être réutilisée ;
- conserver les coordonnées, précision, fournisseur, heure et résultat.

### Jour 2 — L1 Marketplace

- panier, devis, paiement Sandbox, fulfillment, dispatch, navigation, livraison ;
- exécuter les cas positifs et négatifs ;
- vérifier le calcul tarifaire serveur et les droits de visibilité ;
- vérifier qu’un second clic ou une reprise réseau ne crée pas une seconde commande.

### Jour 3 — L2 course externe A → B

- création d’une demande indépendante d’un panier Marketplace ;
- confirmation GPS du départ et de la destination ;
- devis, paiement Sandbox, dispatch administrateur, navigation et preuve de remise ;
- test d’absence de point A, absence de point B, route indisponible et résolution déjà consommée.

### Jour 4 — L3 boutique → client

- boutique active, origine boutique correcte, destination client confirmée ;
- devis, paiement Sandbox, dispatch, navigation et clôture ;
- vérifier que l’entrepôt n’est jamais utilisé comme origine de secours ;
- vérifier la séparation entre prix produit, frais de livraison et total administrateur.

### Jour 5 — sécurité, régression et décision

- rôles client/vendeur/coursier/admin ;
- double clic, session expirée, réseau interrompu, GPS désactivé, retour arrière ;
- rejeu de webhook Sandbox ;
- rapprochement payout si le fournisseur l’autorise ;
- revue de tous les incidents et preuves ;
- décision GO Sandbox, GO Live contrôlé ou NO-GO.

---

## 6. Matrice de tests GPS et cartographie

| ID | Scénario | Résultat attendu | Preuve obligatoire |
|---|---|---|---|
| `T-GPS-01` | Saisie d’une adresse connue | Suggestions HERE pertinentes et ordonnées | Requête, suggestion sélectionnée, coordonnées |
| `T-GPS-02` | Recherche « Yopougon Azito carrefour policier » | Résultat dans le périmètre géographique attendu, sans lieu éloigné incohérent | Texte saisi, résultat, distance contrôlée |
| `T-GPS-03` | Sélection d’une suggestion | Adresse et coordonnées conservées avec source HERE | `provider`, `result_id`, adresse, lat/lng |
| `T-GPS-04` | Déplacement manuel du repère | Nouvelle résolution serveur créée | `resolutionId`, méthode `manual_pin` |
| `T-GPS-05` | Confirmation du point | Point confirmé une seule fois | statut de résolution et horodatage |
| `T-GPS-06` | Deux devis avec la même résolution | Le second est refusé comme non consommable | deux réponses serveur et état final |
| `T-GPS-07` | Résolution expirée | Devis refusé avec erreur fonctionnelle claire | réponse Edge Function |
| `T-GPS-08` | Carte indisponible | L’utilisateur reçoit une erreur lisible sans secret et peut corriger/retry | capture et log sans token |

**Critère GPS recommandé :** pour chaque point de référence terrain, mesurer la distance entre le point réellement confirmé et la position attendue avec un outil indépendant. Une suggestion ne doit pas être déclarée précise uniquement parce qu’elle contient le bon nom de quartier.

---

## 7. Matrice L1 — Marketplace → client

| ID | Action | Résultat attendu |
|---|---|---|
| `T-L1-01` | Sélectionner un produit approuvé | Produit visible et achetable |
| `T-L1-02` | Confirmer destination GPS | Résolution confirmée et non réutilisable |
| `T-L1-03` | Obtenir un devis | Distance, durée et frais calculés côté serveur |
| `T-L1-04` | Modifier le prix dans la requête navigateur | Modification ignorée ou refusée |
| `T-L1-05` | Finaliser le panier | Commande créée avec devis cohérent |
| `T-L1-06` | Paiement Sandbox succès | Paiement confirmé par le serveur, jamais par l’interface seule |
| `T-L1-07` | Webhook rejoué | Aucun double paiement, aucune double livraison, aucun double crédit |
| `T-L1-08` | Dispatch automatique/admin | Client ne peut pas valider le dispatch |
| `T-L1-09` | Navigation coursier | Route active vers la destination correcte |
| `T-L1-10` | Confirmation livraison | Une seule clôture et un seul règlement différé |

Contrôler particulièrement que le vendeur ne comptabilise que sa commande, que le coursier ne voit que le prix de livraison et que seul l’administrateur voit le total complet.

---

## 8. Matrice L2 — course externe A → B

| ID | Action | Résultat attendu |
|---|---|---|
| `T-L2-01` | Ouvrir « Envoyer un colis » | Flux indépendant de Marketplace |
| `T-L2-02` | Confirmer point A | Résolution A créée et confirmée |
| `T-L2-03` | Confirmer point B | Résolution B créée et confirmée |
| `T-L2-04` | Obtenir le devis A → B | Tarif serveur selon la distance routière |
| `T-L2-05` | Créer la demande | Demande L2 sans produit ni faux panier |
| `T-L2-06` | Paiement Sandbox | Paiement rattaché à la demande L2 |
| `T-L2-07` | Dispatch | Uniquement automatique ou administrateur |
| `T-L2-08` | Navigation | Coursier suit A → B en temps réel |
| `T-L2-09` | Reprise réseau/double clic | Pas de double demande ni double paiement |
| `T-L2-10` | Livraison | Preuve de remise et clôture historisée |

Échecs obligatoires : point A absent, point B absent, coordonnées invalides, route indisponible, résolution déjà consommée, tentative de modifier le tarif côté client.

---

## 9. Matrice L3 — boutique → client

| ID | Action | Résultat attendu |
|---|---|---|
| `T-L3-01` | Sélectionner une boutique active | Boutique et coordonnées source identifiées |
| `T-L3-02` | Confirmer destination client | GPS client confirmé |
| `T-L3-03` | Obtenir le devis | Route boutique → client, jamais entrepôt → client |
| `T-L3-04` | Vérifier le prix | Produit séparé des frais de livraison |
| `T-L3-05` | Paiement Sandbox | Paiement rattaché au bon service |
| `T-L3-06` | Dispatch admin/automatique | Pas de validation de dispatch par le client |
| `T-L3-07` | Navigation coursier | Route vers le client correct |
| `T-L3-08` | Clôture | Historique client, boutique, coursier et admin cohérent |

---

## 10. Matrice paiement, wallet et payout

### Payin Sandbox

1. Vérifier l’environnement et le numéro Sandbox autorisé.
2. Créer une commande ou une demande de livraison de faible valeur de test.
3. Déclencher le paiement une seule fois.
4. Capturer la référence interne et la référence FeexPay.
5. Vérifier le statut fournisseur et la confirmation serveur.
6. Vérifier la ligne de webhook et son statut HTTP.
7. Rejouer le webhook uniquement après export de la preuve initiale.
8. Vérifier qu’il n’existe ni double confirmation, ni double fulfillment, ni double mouvement wallet.

### Scénarios Payin obligatoires

- succès ;
- refus ;
- annulation ;
- timeout ou réponse ambiguë ;
- callback rejoué ;
- montant incohérent ;
- référence inconnue ;
- session expirée avant retour utilisateur.

### Payout Sandbox

Le payout ne doit être exécuté que si FeexPay confirme explicitement le scénario et le numéro de bénéficiaire Sandbox. La procédure autorisée est :

1. créer une demande de retrait de faible montant ;
2. vérifier le PIN, le solde disponible et l’idempotency key ;
3. faire passer la demande en traitement depuis l’administration ;
4. lancer une seule tentative FeexPay ;
5. enregistrer `attempt_id`, `provider_reference`, callback et statut fournisseur ;
6. ne jamais relancer en cas de `PENDING`, timeout ou `reconciliation_pending` ;
7. vérifier `SUCCESSFUL` ou `FAILED` depuis la réponse fournisseur ;
8. contrôler le remboursement unique en cas d’échec ;
9. vérifier l’absence de doublon dans `feexpay_payout_attempts` et `wallet_transactions`.

**Point de prudence :** les audits précédents ont montré que des payouts Sandbox pouvaient rester sans preuve fournisseur complète. Un payout local en statut `processing` ne constitue pas une preuve de virement FeexPay.

---

## 11. Tests de sécurité et d’exploitation

Exécuter les tests avec quatre sessions distinctes :

- client ;
- vendeur ;
- coursier ;
- administrateur.

Contrôles positifs :

- chaque rôle voit uniquement son périmètre ;
- l’administrateur voit les incidents, décisions et totaux ;
- le coursier voit la mission et le prix de livraison, jamais le prix du produit ;
- le vendeur voit sa commande et ses montants autorisés ;
- le client voit son propre suivi et sa propre position de coursier.

Contrôles négatifs :

- client tentant de lire une autre commande ;
- coursier tentant de modifier un prix ;
- client tentant de dispatcher une course ;
- vendeur tentant de consulter le total global ;
- utilisateur authentifié non admin appelant une fonction `admin_*` ;
- requête sans JWT vers une fonction protégée ;
- résolution GPS appartenant à un autre utilisateur ;
- double soumission d’un même formulaire ;
- réutilisation d’un même devis ou `resolutionId`.

---

## 12. Procédure spécifique pour le test réel Live

Le test réel ne doit commencer qu’après signature d’une porte Live distincte. Il doit être limité à un montant faible, un compte interne autorisé et un seul scénario contrôlé.

### Porte Live obligatoire

- `FEEXPAY_ENVIRONMENT=production` vérifié dans l’environnement Live ;
- clé API Live et Shop ID issus du même compte ;
- URL API Live confirmée ;
- webhook Payin Live déclaré et testé ;
- webhook Payout Live déclaré uniquement si le payout est autorisé ;
- `FEEXPAY_PAYOUT_WEBHOOK_AUTHORIZATION` présente dans le gestionnaire de secrets Live ;
- aucun secret Live dans le frontend ou le dépôt ;
- sauvegarde et plan de rollback disponibles ;
- responsable financier présent pendant le test ;
- plafond de test écrit avant le clic ;
- compte bénéficiaire et numéro de destination vérifiés deux fois.

### Séquence Live minimale

1. annoncer le test dans le canal de recette ;
2. noter l’heure UTC, l’opérateur, l’environnement et le plafond ;
3. créer un seul achat ou une seule demande de livraison ;
4. vérifier le montant affiché côté serveur ;
5. lancer un seul paiement ;
6. capturer référence, callback, statut fournisseur et statut local ;
7. vérifier la commande, le fulfillment, la livraison et le suivi ;
8. confirmer la livraison une seule fois ;
9. vérifier un seul crédit wallet selon les règles différées ;
10. ne réaliser un payout réel qu’après validation séparée de l’encaissement et accord financier explicite ;
11. surveiller les logs pendant au moins 30 minutes ;
12. produire le procès-verbal signé.

### Arrêt immédiat Live

Arrêter et ne pas retenter si :

- le montant fournisseur ne correspond pas au montant serveur ;
- le fournisseur répond en attente mais l’interface affiche payé ;
- le webhook est absent ou non authentifié ;
- une seconde tentative est générée ;
- le wallet est crédité deux fois ;
- une commande est livrée sans paiement confirmé ;
- une référence fournisseur est inconnue ;
- le numéro de destination est différent de celui validé ;
- une donnée client ou GPS fuit vers un autre compte.

---

## 13. Preuves à archiver pour chaque test

Pour chaque identifiant de test, archiver :

- date et heure UTC ;
- environnement ;
- version frontend et commit ;
- rôle et identifiant anonymisé du testeur ;
- identifiant de commande, demande, devis, livraison et résolution ;
- coordonnées GPS et précision ;
- distance et durée retournées ;
- tarif attendu et tarif observé ;
- référence FeexPay si applicable ;
- statut fournisseur et statut local ;
- captures d’écran avant/après ;
- journaux Edge Function pertinents ;
- résultat `PASS`, `FAIL`, `BLOCKED` ou `NOT RUN` ;
- anomalie, sévérité, responsable et action corrective.

Ne jamais archiver une clé API, un token JWT complet, un PIN, un mot de passe ou un numéro personnel non nécessaire.

### Sévérité des anomalies

- **S0 critique :** double débit, double crédit, fuite de données, paiement sans commande ou commande sans paiement confirmé. Stop total.
- **S1 bloquante :** L1/L2/L3 impossible, GPS faux au-delà du seuil accepté, navigation inutilisable, payout non maîtrisable. Pas de GO commercial.
- **S2 majeure :** fonctionnalité disponible avec contournement manuel documenté. GO limité possible uniquement avec accord écrit.
- **S3 mineure :** texte, affichage ou confort sans impact financier, sécurité ou parcours principal.

---

## 14. Critères de décision finale

### GO Sandbox

Accorder uniquement si :

- les tests GPS principaux passent ;
- L1, L2 et L3 passent au moins sur un scénario positif ;
- chaque flux possède au moins un scénario négatif ;
- les résolutions GPS sont consommées une seule fois ;
- les tarifs viennent du serveur ;
- la navigation coursier est utilisable sur Android ;
- aucun S0 ou S1 ouvert ;
- les tests Payin Sandbox sont prouvés par les statuts serveur et fournisseur.

### GO Live contrôlé

Accorder uniquement si le GO Sandbox est signé et si toutes les conditions du chapitre 12 sont prouvées dans l’environnement Live.

### NO-GO

Déclarer NO-GO si un test financier est simulé manuellement, si les numéros Sandbox ne sont pas autorisés, si un payout reste non rapproché, si la CI ou le déploiement ne sont pas verts, ou si une preuve importante manque.

---

## 15. Actions immédiates avant la semaine prochaine

### Responsable technique

- [ ] synchroniser le poste sur `origin/master` ;
- [ ] vérifier le commit déployé par Cloudflare Pages ;
- [ ] vérifier les versions actives des Edge Functions ;
- [ ] préparer l’export des logs et la feuille de preuves ;
- [ ] vérifier le fonctionnement Android de la navigation live ;
- [ ] vérifier le flux L2 complet indépendamment de Marketplace.

### Responsable FeexPay / financier

- [ ] confirmer par écrit les numéros ou comptes Sandbox autorisés ;
- [ ] confirmer les scénarios Payin disponibles ;
- [ ] confirmer si le payout Sandbox est réellement activé ;
- [ ] confirmer le numéro bénéficiaire Sandbox et le réseau ;
- [ ] préparer les URLs webhook Sandbox ;
- [ ] ne fournir les informations Live qu’au moment de la porte Live signée.

### Responsable opérations

- [ ] désigner les testeurs et leurs rôles ;
- [ ] préparer les appareils Android et la connectivité ;
- [ ] choisir les points terrain à tester à Yopougon ;
- [ ] préparer les comptes de test séparés ;
- [ ] planifier les créneaux J1 à J5 ;
- [ ] interdire les commandes clients réelles pendant la recette Sandbox.

---

## 16. Conclusion

Alliance Colis dispose désormais d’une base technique suffisamment structurée pour organiser une recette terrain professionnelle. La priorité de la semaine prochaine n’est pas de multiplier les clics, mais de produire des preuves traçables sur les flux L1, L2, L3, GPS, navigation, paiement et sécurité.

Le point le plus important concernant les numéros de test est le suivant : **aucun numéro FeexPay Sandbox ne doit être deviné ou inventé**. Les numéros autorisés doivent venir directement du compte ou de la documentation FeexPay Sandbox, être inscrits dans le procès-verbal, puis être utilisés exclusivement dans l’environnement Sandbox.

La mise en production commerciale complète sera déclarée uniquement après réussite de la recette Sandbox, vérification de la configuration Live et exécution d’un test Live faible montant, contrôlé et réconcilié de bout en bout.
