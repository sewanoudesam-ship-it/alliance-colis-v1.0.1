ALLIANCE COLIS V1.0.1

CAHIER DES CHARGES ACTUALISÉ — VERSION DE RÉFÉRENCE

Statut : spécification fonctionnelle et technique à appliquer au projet existant.
Périmètre : frontend, backend, base de données Supabase, paiements, livraisons, commissions, wallets et retraits.
Règle fondamentale : aucune divergence entre le présent cahier des charges, les calculs du backend, la base de données et l'interface ne doit subsister après validation du chantier.

Les modifications de base de données doivent passer par des migrations versionnées et testées, selon les recommandations officielles de Supabase. 


---

PARTIE I — OBJECTIF ET PRINCIPES GÉNÉRAUX

1. Objectif de la plateforme

Alliance Colis est une plateforme de commerce et de livraison mettant en relation :

les clients ;

les boutiques et vendeurs ;

les coursiers ;

l'administration.


La V1 doit permettre de gérer le cycle complet d'une opération : inscription, vérification, achat, paiement, préparation, livraison, calcul des revenus, crédit des wallets et retrait des gains.

L'objectif est de fournir une application cohérente, sécurisée, traçable et suffisamment stable pour être exploitée commercialement.

2. Principes obligatoires

1. Une règle métier doit avoir une définition unique.


2. Les calculs financiers sont effectués côté serveur.


3. Les opérations financières doivent être traçables.


4. Les traitements automatiques ne doivent pas créer de doublons.


5. Les autorisations sont vérifiées côté backend et protégées par les politiques RLS.


6. Les modifications du schéma passent par des migrations versionnées.


7. Les anciennes transactions ne sont pas recalculées automatiquement.


8. Aucun déploiement en production ne doit intervenir sans validation des tests et autorisation explicite.




---

PARTIE II — UTILISATEURS, RÔLES ET AUTORISATIONS

3. Rôles de la plateforme

La plateforme comprend les rôles suivants :

Rôle	Fonction

Client	Acheter des articles et suivre ses commandes et livraisons.
Vendeur	Gérer sa boutique, ses produits, ses commandes et ses gains.
Coursier	Accepter ou exécuter des missions et consulter ses gains.
Administrateur	Gérer les utilisateurs, les vérifications, les commandes, les livraisons et les opérations autorisées.


Les statuts existants incluent notamment customer, seller_pending, seller, courier_pending, courier et admin. Ils doivent être conservés ou faire l'objet d'une migration explicite si une évolution est nécessaire.

4. Règles d'attribution des rôles

Un utilisateur peut rester client tout en demandant à devenir vendeur ou coursier.

Les fonctions de vendeur et de coursier ne doivent pas être attribuées simultanément si la règle métier actuelle les rend mutuellement exclusives.

Un vendeur ou un coursier doit satisfaire les exigences KYC correspondantes.

Un administrateur désactivé ne doit pas conserver ses privilèges simplement parce que son jeton d'accès est encore valide.

Toute modification administrative sensible doit être autorisée et journalisée.



---

PARTIE III — BOUTIQUES, PRODUITS ET COMMANDES

5. Gestion des boutiques

Un vendeur peut gérer sa boutique selon les autorisations qui lui sont accordées.

Le système doit empêcher un vendeur d'accéder aux données privées d'une autre boutique ou de modifier des ressources qui ne lui appartiennent pas.

Les transitions importantes de statut doivent être contrôlées côté serveur et laisser une trace exploitable.

6. Gestion des produits

Chaque produit doit être rattaché à une boutique.

Le backend doit vérifier les droits du vendeur sur le produit avant toute modification. Les prix, les stocks et les quantités réservées doivent rester cohérents.

Les valeurs calculées par le système ne doivent pas être modifiables librement par un client ou un vendeur.

7. Panier et commandes

Le parcours d'achat doit garantir :

1. la validation des produits et de leurs prix ;


2. la vérification des stocks ;


3. le calcul du montant des articles ;


4. le calcul des frais de livraison ;


5. la création de la commande ;


6. le paiement ;


7. la préparation et l'attribution à un livreur ;


8. le suivi de la livraison ;


9. la finalisation de la commande et des mouvements financiers.



Une commande et une livraison sont deux éléments distincts : leurs statuts doivent rester cohérents, sans être confondus.


---

PARTIE IV — LIVRAISONS ET TARIFICATION

8. Types de livraison

L1 — Livraison Alliance Colis

Cette catégorie couvre les commandes de produits dans le circuit logistique Alliance Colis.

Le point de départ dépend du circuit logistique prévu. Le dépôt Alliance Colis actif sert de référence lorsque le scénario l'exige.

Une commande issue d'une seule boutique peut également relever de L1 si elle suit ce circuit.

L2 — Livraison d'un colis externe

Cette catégorie concerne une mission de livraison d'un colis qui ne correspond pas à une commande classique de boutique.

Le point de départ est défini par les coordonnées de collecte de la mission.

L3 — Livraison directe depuis une boutique

Cette catégorie concerne une livraison partant d'une boutique déterminée.

Le point de départ est défini par les coordonnées de cette boutique.

9. Tarification de livraison

La règle de tarification à respecter est :

de 0 à 5 km : 1 000 FCFA ;

au-delà de 5 km : ajout de 100 FCFA par kilomètre supplémentaire.


La règle exacte d'arrondi doit être identique dans le backend et dans l'interface. La politique actuellement utilisée doit être vérifiée et formellement conservée ou validée avant modification.

Le montant de livraison facturé doit être enregistré afin que les calculs financiers ultérieurs utilisent le montant de référence de la transaction.


---

PARTIE V — COMMISSIONS OFFICIELLES

10. Répartition des frais de livraison

La répartition officielle est désormais fixée à :

Bénéficiaire	Pourcentage

Coursier	81 %
Alliance Colis	19 %
Total	100 %


Exemple

Pour des frais de livraison de 1 000 FCFA :

Bénéficiaire	Montant

Coursier	810 FCFA
Alliance Colis	190 FCFA
Total	1 000 FCFA


Exigences techniques

Le partage 81/19 doit être appliqué uniformément aux nouvelles opérations concernées.

Toute ancienne fonction utilisant 75/25 doit être identifiée et corrigée lorsqu'elle intervient dans ce calcul.

Les paramètres de configuration, les fonctions SQL, les triggers et les Edge Functions doivent être cohérents.

La part du coursier et celle d'Alliance Colis doivent être enregistrées de manière traçable.

Le total réparti doit correspondre exactement au montant de référence, selon une règle d'arrondi monétaire déterministe.

Les anciennes transactions ne doivent pas être modifiées rétroactivement.


Aucune source de calcul ne doit continuer à appliquer 75/25 aux nouvelles opérations après validation de la migration.

11. Commissions officielles des vendeurs

Les commissions des vendeurs sont fixées définitivement selon le nombre de ventes retenu par la règle métier.

Nombre de ventes du vendeur	Commission Alliance Colis	Part revenant au vendeur avant autres retenues applicables

De 0 à 9 ventes	5 %	95 %
De 10 à 24 ventes	8 %	92 %
25 ventes et plus	10 %	90 %


Ces seuils constituent la règle de référence obligatoire.

11.1. Suppression de toute divergence

La configuration précédemment observée dans Supabase — 0 à 5 ventes à 5 %, 6 à 10 ventes à 8 %, puis 11 ventes et plus à 10 % — ne correspond pas à la règle officielle.

Le chantier doit donc :

1. inventorier les tables, fonctions, triggers, Edge Functions et composants frontend qui calculent ou affichent la commission vendeur ;


2. identifier les anciennes règles et les valeurs codées en dur ;


3. établir une seule définition des seuils officiels ;


4. préparer une migration versionnée qui corrige les règles actives ;


5. vérifier que tous les calculs et affichages utilisent les mêmes seuils ;


6. vérifier que le passage d'un seuil à l'autre est exact ;


7. contrôler les données existantes et signaler les éventuelles incohérences historiques ;


8. produire un rapport de validation démontrant qu'aucune règle concurrente ne subsiste dans les chemins de calcul actifs.



11.2. Définition du nombre de ventes

Le système doit utiliser une définition unique et documentée du nombre de ventes.

Il faut notamment déterminer, à partir du fonctionnement existant, quels statuts de commande comptent comme une vente et éviter de compter les commandes annulées, échouées ou dupliquées.

Le compteur doit être fiable et ne doit pas pouvoir être modifié librement par le vendeur.

Important : corriger les règles actives ne signifie pas recalculer automatiquement toutes les anciennes commissions ou tous les paiements déjà exécutés. Les écarts historiques doivent être analysés séparément et corrigés uniquement dans le cadre d'une procédure validée et auditée.


---

PARTIE VI — WALLETS ET DISPONIBILITÉ DES GAINS

12. Structure des wallets

Chaque wallet doit distinguer au minimum :

le solde en cours ;

le solde disponible ;

les montants réservés pour des retraits en cours ;

l'historique des mouvements.


Les gains en cours ne sont pas retirables.

Les gains disponibles peuvent faire l'objet d'une demande de retrait, sous réserve des contrôles applicables.

Les montants réservés ne doivent pas être réutilisables pour une autre opération.

13. Wallet des coursiers

13.1. Crédit initial

Lorsque la livraison commence, le système attribue au coursier ses gains en cours, correspondant à 81 % des frais de livraison concernés.

Ce crédit doit être rattaché à une livraison déterminée et ne peut être créé qu'une seule fois.

13.2. Transfert vers le solde disponible

Lorsque la livraison se termine avec succès :

1. le backend enregistre l'heure effective de fin ;


2. le système calcule l'échéance de disponibilité à dix minutes après cette heure ;


3. un traitement automatique vérifie que la livraison est toujours admissible ;


4. les gains concernés sont transférés vers le solde disponible ;


5. l'opération est inscrite dans l'historique comptable.



Le coursier peut ensuite demander le retrait de son solde disponible.

13.3. Livraison annulée ou échouée

Une livraison annulée ou échouée ne doit pas rendre les gains disponibles.

Les gains en cours associés doivent être annulés ou traités selon une procédure métier contrôlée. Toute correction manuelle doit être autorisée et journalisée.

Le traitement d'une livraison échouée ne doit jamais provoquer un double crédit ou un solde négatif.

14. Wallet des vendeurs

14.1. Crédit initial

Lorsque la commande est validée et attribuée à un livreur, le système crédite les gains concernés dans le solde en cours du vendeur.

Le montant doit être calculé selon la commission officielle applicable :

5 % de commission de 0 à 9 ventes ;

8 % de commission de 10 à 24 ventes ;

10 % de commission à partir de 25 ventes.


Le calcul doit respecter les règles commerciales existantes relatives au montant servant de base à la commission.

14.2. Transfert vers le solde disponible

Après la fin réussie de la livraison :

1. le backend enregistre l'heure effective de fin ;


2. l'échéance est fixée à vingt-quatre heures après cette heure ;


3. un traitement automatique vérifie l'admissibilité de la commande et des gains ;


4. les gains concernés sont transférés vers le solde disponible ;


5. le mouvement est inscrit dans l'historique comptable.



Le vendeur peut ensuite demander le retrait des gains disponibles.

14.3. Commande annulée ou livraison échouée

Une commande annulée ou une livraison échouée ne doit pas déclencher automatiquement le transfert des gains vers le solde disponible.

Les gains en cours associés doivent être traités conformément au statut réel de la commande et à une procédure comptable contrôlée.


---

PARTIE VII — RETRAITS

15. Règles générales

Les coursiers et les vendeurs peuvent demander le retrait de leurs gains disponibles.

Le backend doit :

1. authentifier le propriétaire du wallet ;


2. vérifier son statut et les conditions d'accès ;


3. calculer le solde disponible réel ;


4. réserver le montant demandé ;


5. créer une demande de retrait avec une référence unique ;


6. suivre son statut jusqu'à sa résolution ;


7. débiter définitivement les fonds si le paiement est réussi ;


8. traiter les échecs sans risque de double paiement.



16. Gestion des retraits échoués

Un retrait échoué doit suivre un parcours sécurisé.

Il ne doit pas être possible de restituer les fonds au wallet puis de relancer l'ancien retrait et de payer une seconde fois sans nouvelle réservation valide.

Chaque tentative de paiement doit être identifiable et rapprochable de son résultat réel.

Lorsqu'un paiement externe a un résultat incertain, le système doit prévoir une étape de réconciliation avant d'autoriser une nouvelle tentative.


---

PARTIE VIII — PAIEMENTS ET FEEXPAY

17. Création et validation des paiements

La plateforme utilise FeexPay selon l'intégration configurée dans le projet.

L'URL de base sandbox communiquée et validée pour le projet est :

https://sandbox-api.feexpay.me

Les routes et paramètres exacts doivent correspondre à la documentation officielle et à la version réellement utilisée. Aucun endpoint ni paramètre ne doit être inventé.

17.1. Exigences obligatoires

La demande de paiement doit être rattachée à une commande.

Le backend doit enregistrer la référence du paiement.

Le montant et la devise doivent être contrôlés.

La confirmation doit être validée côté serveur.

Un webhook ne doit pas pouvoir finaliser deux fois le même paiement.

Un paiement non confirmé ne doit pas être considéré comme réussi.

Une réponse réseau incertaine ne doit pas déclencher automatiquement une nouvelle demande sans vérification préalable.

Les erreurs doivent être journalisées sans exposer les secrets.


18. Idempotence des paiements

Le système doit empêcher la création de plusieurs paiements pour une même intention de paiement, sauf si une nouvelle tentative est autorisée et correctement identifiée.

En cas de résultat inconnu, une étape de réconciliation doit vérifier l'état du paiement auprès du prestataire avant de décider de la suite.

Les garanties réellement proposées par FeexPay en matière d'idempotence doivent être vérifiées dans sa documentation et dans les tests sandbox.


---

PARTIE IX — KYC ET ADMINISTRATION

19. Vérification KYC

Les demandes de vérification doivent être traitées selon un parcours cohérent.

Les transitions de statut doivent être autorisées côté serveur, enregistrer l'administrateur responsable et conserver une trace de la décision.

L'approbation d'un dossier KYC doit mettre à jour les éléments nécessaires sans laisser la boutique, le profil et le statut du dossier dans des états contradictoires.

Un utilisateur ne doit pas pouvoir obtenir le rôle vendeur ou coursier par une simple modification directe de son profil si les conditions de vérification ne sont pas satisfaites.

20. Sécurité des administrateurs

Les fonctions privilégiées doivent vérifier :

que l'utilisateur possède le rôle requis ;

que son compte est actif ;

que l'opération demandée est autorisée ;

que la transition de statut est valide.


Un compte administrateur désactivé ne doit pas conserver ses privilèges via une session encore valide.

Les actions sensibles doivent être journalisées.


---

PARTIE X — CARTOGRAPHIE ET COORDONNÉES

21. Gestion des coordonnées

Les coordonnées doivent être validées en fonction du type de livraison.

Les missions L1, L2 et L3 doivent utiliser leur origine métier respective.

Les valeurs manquantes ou manifestement invalides, notamment des coordonnées 0,0 non justifiées, doivent être détectées avant de confirmer une livraison nécessitant un calcul de distance.

L'application doit prévoir un parcours de correction ou de confirmation des coordonnées.

La tarification doit utiliser une distance calculée selon une règle unique, identique pour le backend, l'affichage et les historiques.


---

PARTIE XI — SÉCURITÉ, AUDIT ET INTÉGRITÉ

22. Exigences de sécurité

Le projet doit maintenir :

des politiques RLS adaptées ;

des autorisations serveur explicites ;

une séparation stricte des données entre utilisateurs et boutiques ;

une protection des secrets ;

une validation des données reçues ;

une limitation des accès aux fonctions sensibles ;

une journalisation des opérations importantes ;

des contrôles contre les doubles traitements ;

une procédure de sauvegarde et de restauration adaptée.


23. Intégrité financière

Chaque mouvement de wallet doit pouvoir être expliqué par une opération métier identifiable.

Le système doit pouvoir rapprocher :

les frais de livraison ;

la part du coursier ;

la part d'Alliance Colis ;

la commission vendeur ;

les crédits en cours ;

les transferts vers les soldes disponibles ;

les montants réservés ;

les retraits réussis ou échoués.


La table ou le mécanisme de journalisation financière existant doit être audité avant de créer une nouvelle architecture. L'objectif est de corriger les incohérences sans multiplier inutilement les systèmes comptables.


---

PARTIE XII — MISE À JOUR DE LA BASE SUPABASE

24. Objectif : supprimer les divergences

Le schéma et les fonctions actives de Supabase doivent respecter les règles suivantes.

Élément	Règle obligatoire

Partage des frais de livraison	81 % coursier / 19 % Alliance Colis
Commission vendeur, de 0 à 9 ventes	5 %
Commission vendeur, de 10 à 24 ventes	8 %
Commission vendeur, à partir de 25 ventes	10 %
Disponibilité des gains du coursier	10 minutes après livraison réussie
Disponibilité des gains vendeur	24 heures après livraison réussie
Retrait	Solde disponible uniquement
Anciennes transactions	Aucun recalcul automatique
Historique comptable	Traçabilité obligatoire


24.1. Audit préalable

Manus doit examiner :

la structure des tables ;

les contraintes et index ;

les fonctions SQL ;

les triggers ;

les Edge Functions ;

les règles RLS ;

les tâches planifiées ;

les calculs du frontend ;

les historiques de commissions et de wallets ;

les opérations de retrait.


Il doit rechercher les anciens pourcentages et seuils dans toutes les sources actives, pas seulement dans la table de configuration.

24.2. Migration

La correction doit être réalisée au moyen d'une migration versionnée, testée hors production puis validée avant déploiement.

La migration doit :

1. appliquer les seuils vendeurs officiels ;


2. appliquer la répartition 81/19 ;


3. aligner toutes les fonctions actives ;


4. supprimer les règles concurrentes qui peuvent encore influencer les nouveaux calculs ;


5. préserver les données historiques ;


6. vérifier les permissions et les politiques RLS ;


7. fournir des tests qui prouvent la conformité des calculs.



Une ancienne valeur ne doit pas être supprimée aveuglément si elle est nécessaire à l'interprétation des transactions historiques. Il faut distinguer les règles de calcul actives des données historiques.


---

PARTIE XIII — PLAN DE TESTS OBLIGATOIRE

25. Tests des commissions vendeurs

Les tests doivent vérifier au minimum :

Nombre de ventes	Commission attendue

0	5 %
1	5 %
9	5 %
10	8 %
24	8 %
25	10 %
26	10 %


Les tests doivent utiliser la définition officielle du nombre de ventes et vérifier les limites de chaque tranche.

26. Tests du partage des livraisons

Pour une livraison de 1 000 FCFA, le test doit vérifier :

coursier : 810 FCFA ;

Alliance Colis : 190 FCFA ;

total : 1 000 FCFA.


Les tests doivent aussi couvrir les montants dont la répartition produit des fractions de franc, selon une règle d'arrondi validée.

27. Tests des wallets

Scénarios obligatoires :

1. Démarrage d'une livraison.


2. Crédit initial du coursier.


3. Livraison terminée avec succès.


4. Transfert après 10 minutes.


5. Commande attribuée à un livreur et crédit du vendeur.


6. Transfert du vendeur après 24 heures.


7. Livraison annulée.


8. Livraison échouée.


9. Traitement automatique exécuté plusieurs fois.


10. Interruption puis reprise du traitement.


11. Demandes de retrait simultanées.


12. Retrait échoué et réconciliation.


13. Tentative de double paiement.


14. Tentative d'accès au wallet d'un autre utilisateur.



28. Critères de validation

Le chantier n'est accepté que si :

tous les tests des seuils vendeurs passent ;

toutes les nouvelles distributions utilisent 81/19 ;

les gains ne deviennent disponibles qu'à l'échéance autorisée ;

aucun traitement répété ne double un mouvement ;

aucun retrait ne permet de dépenser deux fois les mêmes fonds ;

les historiques sont réconciliables ;

les politiques d'accès sont testées ;

aucune ancienne transaction n'a été recalculée sans autorisation ;

les migrations et résultats des tests sont documentés.



---

PARTIE XIV — PLAN D'EXÉCUTION POUR LA V1

29. Ordre de priorité

Priorité	Chantier	Résultat

P0	Préparation et sauvegarde	Environnement de travail sécurisé
P1	Corrections des seuils vendeurs	5 % / 8 % / 10 % selon les tranches officielles
P1	Correction de la répartition de livraison	81 % / 19 %
P1	Sécurisation des wallets	Crédits et transferts sans doublons
P1	Sécurisation des retraits	Pas de double paiement
P1	Sécurisation des rôles et du KYC	Pas de privilège indu
P1	Fiabilisation de FeexPay	Paiements vérifiés et réconciliables
P2	Contrôles de livraison et de cartographie	Coordonnées et tarifs cohérents
P2	Tests complets	Validation avant production
P2	Déploiement contrôlé	Mise en production autorisée après validation



---

PARTIE XV — INSTRUCTION FERME À MANUS

Le texte ci-dessous constitue l'instruction de travail à appliquer.

> MISSION : aligner entièrement Alliance Colis V1 sur le cahier des charges officiel.

Règles financières non négociables

Livraisons :

81 % des frais de livraison pour le coursier.

19 % pour Alliance Colis.


Commissions vendeurs :

De 0 à 9 ventes : 5 %.

De 10 à 24 ventes : 8 %.

À partir de 25 ventes : 10 %.


Ces seuils sont définitifs pour la spécification V1. Ne conserve aucune règle active concurrente et ne laisse aucun calcul frontend ou backend appliquer d'autres seuils.

Wallets des coursiers :

Crédit du solde en cours au démarrage de la livraison.

Transfert automatique vers le solde disponible 10 minutes après la fin réussie.


Wallets des vendeurs :

Crédit du solde en cours lorsque la commande est validée et attribuée à un livreur.

Transfert automatique vers le solde disponible 24 heures après la fin réussie de la livraison.


Retraits :

Retrait possible uniquement depuis le solde disponible.

Réservation des fonds pendant le traitement.

Protection contre les doublons, les soldes négatifs et les doubles paiements.


Méthode obligatoire

1. Audite les tables, fonctions SQL, triggers, Edge Functions, politiques RLS, tâches planifiées et calculs frontend.


2. Recherche toutes les occurrences des anciennes valeurs 75/25, des seuils 0–5/6–10/11+, et de toute autre règle contradictoire dans les calculs actifs.


3. Vérifie la définition exacte du nombre de ventes avant de corriger le calcul.


4. Prépare une migration versionnée, sans toucher directement à la production.


5. Ne modifie pas les anciennes transactions et ne recalcule pas les anciens paiements.


6. Ajoute les tests des limites 9/10 et 24/25 ventes, du partage 81/19, des délais de disponibilité et des retraits.


7. Teste les scénarios d'échec, de concurrence et de répétition des traitements.


8. Produis un rapport listant les règles corrigées, les fichiers modifiés, les migrations créées, les tests réussis et les risques restants.


9. Attends une validation explicite avant tout déploiement en production.



Livrable final : une base et un backend dont les règles financières actives correspondent exactement au présent cahier des charges, sans divergence entre la configuration, les fonctions, les wallets et l'interface.




---

STATUT FINAL DU CAHIER DES CHARGES

Les règles officielles sont désormais fixées comme suit :

Coursiers : 81 % des frais de livraison.

Alliance Colis : 19 % des frais de livraison.

Vendeurs : 5 % de 0 à 9 ventes, 8 % de 10 à 24 ventes, 10 % à partir de 25 ventes.

Coursiers : disponibilité des gains 10 minutes après une livraison réussie.

Vendeurs : disponibilité des gains 24 heures après une livraison réussie.

Retraits : uniquement à partir du solde disponible.


Le cahier des charges est actualisé. La conformité effective de Supabase reste à démontrer par l'audit, les migrations et les tests ; elle ne doit pas être considérée comme acquise avant leur validation.