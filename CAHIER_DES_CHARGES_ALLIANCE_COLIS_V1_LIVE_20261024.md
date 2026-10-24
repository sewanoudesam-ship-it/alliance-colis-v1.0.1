# Cahier des charges Alliance Colis V1 — Paiement Live et ouverture grand public

**Version :** 1.2 — dossier de passage Sandbox vers Live  
**Date :** 24 octobre 2026  
**Statut :** spécification de certification, NO-GO tant que les critères de sortie ne sont pas prouvés

## 1. Objet

Ce cahier des charges définit les conditions techniques, financières, logistiques, sécurité et exploitation nécessaires pour :

1. certifier Alliance Colis avec FeexPay Sandbox ;
2. autoriser un pilote limité avec argent réel ;
3. ouvrir ensuite le site au grand public.

Il remplace une logique de « fonctionnalité présente » par une logique de « fonctionnalité prouvée par recette, journalisation et rollback ».

## 2. Périmètre V1 Live

Le périmètre Live comprend :

- marketplace et paiement d’une commande L1 ;
- livraison L1 groupée par entrepôt Alliance Colis ;
- service L2 de transport d’un colis externe ;
- livraison L3 depuis une boutique vers le client ;
- devis serveur et route Mapbox ;
- dispatch automatique et assignation manuelle contrôlée ;
- présence GPS coursier et suivi client ;
- confirmation de réception par le client uniquement ;
- wallets, commissions, règlements différés et retraits contrôlés ;
- console admin opérationnelle et financière en lecture contrôlée ;
- Support client et historique des réclamations ;
- avis après livraison ;
- sauvegarde, monitoring, rollback et gestion incident.

Le parrainage reste hors périmètre d’activation Live tant que le Lot R0 n’est pas complété par la compensation, les créances, les campagnes et la recette financière.

## 3. Acteurs et droits

### Client

Le client peut créer un panier, payer, suivre une livraison, voir la position du coursier pendant la mission, confirmer la réception et créer un avis après une livraison éligible.

Le client ne peut pas :

- changer un statut financier fournisseur ;
- clôturer une livraison au nom du coursier ;
- lire le wallet d’un autre utilisateur ;
- déclencher un remboursement depuis le frontend ;
- consulter les notes internes Support.

### Vendeur

Le vendeur peut gérer ses produits autorisés et valider chaque article préparé. Il ne peut pas déclarer une livraison client terminée ni créditer son propre wallet directement.

### Coursier

Le coursier peut gérer sa disponibilité, transmettre sa position selon les permissions, accepter une offre et mettre à jour les étapes logistiques autorisées. Il ne peut jamais clôturer une livraison comme reçue.

### Administrateur

L’administrateur actif peut gérer KYC, boutiques, produits, utilisateurs, commandes, livraisons, dispatch, incidents, Support, modération Avis et lecture financière. Toute mutation sensible doit être auditée et protégée par une RPC serveur.

### Service serveur

Les Edge Functions et triggers peuvent exécuter les transitions techniques nécessaires, notamment webhook fournisseur, fulfillment idempotent, payout vérifié et journalisation append-only.

## 4. Contrats logistiques non négociables

### L1 — Achat marketplace

- Le client peut acheter auprès d’une ou plusieurs boutiques.
- Chaque boutique valide ses propres articles.
- Les articles sont regroupés à l’entrepôt Alliance Colis.
- Le départ du coursier est la position de l’entrepôt Alliance Colis.
- Les coordonnées de boutique ne doivent pas modifier l’origine L1 groupée.
- L’administration valide le regroupement avant passage en livraison.

### L2 — Colis externe

- Le colis n’est pas acheté sur Alliance Colis.
- Le client paie uniquement le service de livraison.
- L’origine vient de l’adresse et des coordonnées saisies/confirmées.
- Le devis et l’état de paiement de la demande sont séparés du paiement marketplace.

### L3 — Boutique vers client

- Une seule boutique émettrice peut servir d’origine.
- Si plusieurs articles viennent d’une seule boutique, l’origine reste cette boutique.
- Le départ du coursier est la position de la boutique émettrice.
- Une origine `0,0`, absente ou fictive est refusée.

## 5. Contrat de paiement Payin

### 5.1 Configuration Sandbox obligatoire

Avant tout Live :

- clé `test_key_` vérifiée ;
- hôte Sandbox autorisé ;
- shop ID Sandbox correspondant à la clé ;
- quatre réseaux configurés et testés selon la disponibilité fournisseur ;
- callback et webhook documentés ;
- secrets absents du frontend et des logs ;
- allowlist d’hôtes FeexPay fusionnée ou décision équivalente validée.

### 5.2 Transitions autorisées

```text
pending
→ processing
→ paid
```

Chemins d’échec :

```text
pending/processing
→ failed
→ cancelled
→ reconciliation_pending
```

Un paiement `paid` est terminal pour la confirmation fournisseur. Aucun événement tardif ne doit le dégrader ni déclencher un second fulfillment.

### 5.3 Scénarios de certification

| ID | Test | Preuve exigée |
|---|---|---|
| PAY-01 | Payin réussi | statut local, référence, webhook, fulfillment unique |
| PAY-02 | Payin refusé | aucun fulfillment, aucune écriture wallet indue |
| PAY-03 | Payin annulé | statut terminal et commande non livrable |
| PAY-04 | Timeout fournisseur | `reconciliation_pending`, aucune confirmation aveugle |
| PAY-05 | Webhook rejoué | événement dédoublonné et aucun second effet |
| PAY-06 | Montant incohérent | refus et anomalie rapprochable |
| PAY-07 | Référence absente | attente contrôlée et visible admin |
| PAY-08 | Paiement concurrent | une seule tentative active par commande |
| PAY-09 | Réseau non autorisé | rejet avant appel fournisseur |
| PAY-10 | Expiration commande | panier restauré ou verrouillé selon contrat, sans débit fantôme |

## 6. Contrat Payout

Un payout ne peut être déclaré réussi que si :

- la demande est autorisée ;
- le compte réseau et le numéro sont validés ;
- le PIN wallet est vérifié ;
- l’Edge Function appelle le fournisseur ;
- une référence fournisseur est reçue ;
- le statut fournisseur est `SUCCESSFUL`, `SUCCESS` ou `PAID` selon le mapping documenté ;
- l’écriture est idempotente.

Un échec doit rembourser le wallet au maximum une fois. Un timeout devient `reconciliation_pending` et ne doit pas lancer une seconde opération externe automatiquement.

Tests obligatoires : `PAY-OUT-01` succès, `PAY-OUT-02` échec, `PAY-OUT-03` timeout, `PAY-OUT-04` webhook sans secret, `PAY-OUT-05` rejeu, `PAY-OUT-06` référence contradictoire.

## 7. Fulfillment et preuve de livraison

Le fulfillment doit suivre :

```text
paiement confirmé
→ préparation article par boutique
→ tous les articles servis
→ regroupement admin
→ livraison en cours
→ acceptation coursier
→ suivi GPS
→ QR/code de confirmation client
→ confirmation client
→ delivered/completed
```

Critères :

- chaque transition est autorisée par rôle ;
- les quantités servies ne dépassent pas les quantités commandées ;
- aucun double fulfillment ;
- le coursier ne clôture jamais la livraison ;
- le QR et le code manuel sont à usage unique et liés à la livraison ;
- la confirmation client déclenche le règlement prévu ;
- les événements critiques sont historisés.

## 8. GPS et dispatch

La recette Android doit utiliser au minimum deux appareils réels et deux comptes coursier.

Tests :

1. permission GPS accordée ;
2. permission refusée ;
3. précision insuffisante ;
4. coursier disponible ;
5. coursier occupé exclu ;
6. candidat le plus proche proposé ;
7. offre expirée à 180 secondes ;
8. rotation vers le candidat suivant ;
9. perte réseau ;
10. reprise réseau ;
11. position obsolète marquée stale ;
12. client voit la position sans voir de données d’un autre trajet.

Une livraison L1 doit utiliser l’entrepôt, et une L3 doit utiliser la boutique. Ce contrôle doit être démontré par données de test et non uniquement par inspection de code.

## 9. Sécurité et gouvernance des RPC

Avant Live, chaque `SECURITY DEFINER` doit être classé dans une matrice :

| Classe | Appelant | Exemple | Contrôle obligatoire |
|---|---|---|---|
| Public contrôlé | anon/authenticated | catalogue public | RLS et aucune mutation sensible |
| Client | authenticated | checkout, confirmation | `auth.uid()` et propriété métier |
| Rôle métier | authenticated avec rôle | vendeur/coursier | rôle, mission, état attendu |
| Admin | authenticated admin | console admin | `is_admin_user()` au début de la RPC |
| Serveur | service_role/trigger | payout, webhook, ledger | hors navigateur, secret ou trigger |
| Interne | aucun API | fonction trigger | EXECUTE révoqué à PUBLIC/anon/authenticated |

Les 63 warnings actuels ne doivent pas être supprimés mécaniquement. Chaque avertissement doit recevoir une décision `exposé volontairement`, `à restreindre` ou `à retirer` avec test positif/négatif.

La protection Supabase contre les mots de passe compromis doit être activée avant l’ouverture publique.

## 10. Console admin et exploitation

La console doit afficher :

- dernier rafraîchissement ;
- état de synchronisation ;
- erreurs et bouton réessayer ;
- périmètre temporel des indicateurs ;
- file logistique ;
- paiements en rapprochement ;
- payouts bloqués ;
- incidents GPS/dispatch ;
- tickets Support avec SLA ;
- avis à modérer.

Aucune métrique ne doit être affichée si la requête source n’a pas réussi. Un échantillon doit être signalé comme tel.

## 11. Données, confidentialité et obligations d’ouverture

Avant l’ouverture grand public, le produit doit publier et faire accepter :

- conditions générales ;
- politique de confidentialité ;
- règles de livraison L1/L2/L3 ;
- politique d’annulation et de remboursement ;
- traitement des litiges ;
- conservation des données GPS ;
- contact Support et délai de réponse ;
- limites de responsabilité et preuve de réception.

Les logs ne doivent pas contenir de clé fournisseur, PIN, token QR brut, mot de passe ou donnée personnelle non nécessaire.

## 12. Plan de certification et critères de sortie

### Lot L0 — Configuration et sécurité

- clore ou intégrer la PR #48 après validation ;
- vérifier les variables Sandbox sans exposer les secrets ;
- activer la protection des mots de passe compromis ;
- produire la matrice `SECURITY DEFINER` ;
- tester les quatre rôles : anon, client, vendeur/coursier, admin ;
- documenter les fonctions service-only.

**Sortie :** aucune anomalie de sécurité critique ouverte.

### Lot L1 — Payin Sandbox

- exécuter PAY-01 à PAY-10 ;
- archiver les preuves ;
- vérifier `payment_event_history`, `payment_webhooks`, orders, fulfillment et wallets ;
- valider la RPC de rapprochement admin.

**Sortie :** 100 % des scénarios passés sans correction manuelle SQL.

### Lot L2 — Payout Sandbox

- exécuter PAY-OUT-01 à PAY-OUT-06 ;
- prouver l’idempotence et le reversal ;
- vérifier les secrets webhook.

**Sortie :** aucune divergence wallet et aucune déclaration de succès sans référence fournisseur.

### Lot L3 — Opérations réelles simulées

- recette Android GPS/dispatch ;
- E2E L1 ;
- E2E L2 ;
- E2E L3 ;
- confirmation QR/code ;
- support et avis après livraison.

**Sortie :** parcours complet répété au moins deux fois, avec comptes et données de test isolés.

### Lot L4 — Préparation Live

- créer une configuration Live séparée ;
- valider l’hôte, shop ID et clés Live par empreinte contrôlée ;
- réduire les plafonds et activer le monitoring ;
- préparer le rollback ;
- définir le pilote autorisé ;
- obtenir la décision GO.

**Sortie :** pilote limité autorisé, mais pas encore grand public.

### Lot L5 — Ouverture grand public

- clôturer le pilote sans incident critique ;
- rapprocher quotidiennement paiements, webhooks, fulfillment et wallets ;
- activer support et incident management ;
- confirmer restauration et rollback ;
- publier les documents légaux ;
- augmenter progressivement les limites.

**Sortie :** GO grand public signé.

## 13. Décision actuelle

Alliance Colis peut continuer le développement et les recettes avec l’argent fictif FeexPay Sandbox. Le projet ne doit pas encore :

- basculer `FEEXPAY_ENVIRONMENT` vers Live ;
- installer une clé Live dans le projet courant ;
- autoriser les payouts réels ;
- lancer une campagne de parrainage ;
- annoncer une ouverture grand public complète.

Le prochain livrable prioritaire est le **dossier de certification Payin Sandbox**, suivi de la certification Payout Sandbox et de la recette Android L1/L2/L3.
