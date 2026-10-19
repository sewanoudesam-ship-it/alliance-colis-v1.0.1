# Alliance Colis V1 — Rapport technique de stabilisation et de passage à l’étape suivante

**Date du rapport :** 19 octobre 2026  
**Branche de référence :** `master`  
**Commit frontend/backend de référence :** `34e70cbc0c54b80da471f8ee4433a8c4939f5b70`  
**Frontend :** React / Vite / Cloudflare Pages  
**Backend :** Supabase PostgreSQL, Edge Functions, RPC SQL et RLS  
**Paiements :** FeexPay Sandbox  
**Cartographie :** Mapbox  
**Nature du document :** synthèse technique et plan de certification

> Ce document sépare les éléments déclarés dans les rapports précédents des éléments effectivement vérifiés dans le dépôt et dans la base Supabase. Une fonctionnalité n’est pas considérée comme certifiée uniquement parce que son code ou sa migration existe.

## 1. Conclusion générale

Alliance Colis V1 dispose désormais d’un socle technique avancé couvrant le Marketplace L1, les courses externes L2, le mode boutique-vers-client L3, le calcul Mapbox côté serveur, le dispatch, les wallets et le workflow de payout administrateur.

Le projet ne doit toutefois pas encore être déclaré « go-live certifié ». Deux preuves opérationnelles restent manquantes :

1. une réception réelle et traçable d’un webhook FeexPay Sandbox ;
2. une réconciliation vérifiable du payout de 2 000 FCFA vers Moov CI.

Le nouveau calcul routier est, lui, désormais observable en base. Cinq devis Mapbox ont été enregistrés. Cette constatation corrige l’ancien état d’audit du 16 octobre, qui indiquait zéro devis.

Le verdict actuel est donc : **stabilisation avancée, certification finale non signée, NO-GO commercial maintenu par prudence financière et opérationnelle**.

## 2. État du dépôt et des déploiements

Le clone local a été synchronisé avec `origin/master` le 19 octobre. Le dépôt local et la branche distante pointent sur :

```text
34e70cbc0c54b80da471f8ee4433a8c4939f5b70
fix: grant authenticated execute on payout finalization RPC
```

Les migrations récentes relatives au payout sont présentes dans l’historique Supabase, notamment :

- durcissement des transitions FeexPay ;
- RPC de tentative et de confirmation ;
- workflow administrateur de retrait ;
- exécution authentifiée des RPC `start_feexpay_payout` et `finalize_feexpay_payout`.

Les privilèges actuellement lus en base sont :

```text
start_feexpay_payout(uuid)
  postgres, service_role, authenticated

finalize_feexpay_payout(uuid,text,text,jsonb,text,uuid)
  postgres, service_role, authenticated

sync_order_fulfillment_state(uuid)
  postgres uniquement
```

L’exposition publique précédente de `sync_order_fulfillment_state` a donc été corrigée. L’accès `authenticated` aux RPC payout ne constitue pas à lui seul une autorisation fonctionnelle : les contrôles internes doivent encore exiger un administrateur actif.

## 3. Architecture fonctionnelle

### 3.1 L1 — Marketplace

Le parcours L1 comprend : catalogue, boutique, panier, commande, paiement FeexPay, fulfillment, dispatch et livraison. Les tables historiques `orders`, `payments`, `order_items` et `deliveries` sont en place.

Le nouveau checkout serveur `checkout_cart_with_quote` impose :

- un utilisateur authentifié ;
- une adresse non vide ;
- des coordonnées valides ;
- l’absence du couple `0,0` ;
- un devis serveur non expiré ;
- une correspondance exacte entre les coordonnées de la commande et celles du devis ;
- une tarification provenant du devis serveur, et non du frontend.

Le parcours L1 est techniquement implémenté, mais sa certification E2E complète reste à formaliser avec un compte client, un produit, un paiement Sandbox, un fulfillment et une livraison.

### 3.2 L2 — Course externe

Le module de course externe sépare le déplacement d’un colis du Marketplace. Le parcours prévu comprend :

- départ ;
- arrivée ;
- géocodage ou coordonnées confirmées ;
- devis serveur ;
- paiement séparé ;
- création dans `delivery_requests` ;
- dispatch automatique ou administratif.

Le numéro du destinataire et le numéro du payeur sont séparés. Cette séparation est importante pour éviter de débiter le destinataire par erreur.

Le module existe dans le dépôt, mais une certification E2E réelle reste nécessaire.

### 3.3 L3 — Boutique vers client

Le mode L3 utilise une boutique comme origine. La boutique doit posséder une latitude et une longitude valides. Le client doit confirmer le point de livraison. La distance et le prix sont calculés côté serveur.

Le point restant est une validation avec une boutique active réellement géolocalisée, suivie d’un devis, d’un paiement, d’une livraison et d’un dispatch.

## 4. GPS, Mapbox et tarification

### 4.1 Règle tarifaire observée

La règle active en base est :

```text
Distance <= 5 km : 1 000 FCFA
Distance > 5 km  : 1 000 FCFA + 100 FCFA par kilomètre supplémentaire entamé
```

L’entrepôt actif utilisé pour les devis possède les coordonnées :

```text
latitude  : 5.3873874
longitude : -4.0720417
```

### 4.2 Preuve de fonctionnement du devis serveur

La table `delivery_quotes` contient actuellement cinq lignes vérifiées. Les données observées comprennent notamment :

```text
24,145 km -> 3 000 FCFA
2,711 km  -> 1 000 FCFA
0,941 km  -> 1 000 FCFA
```

Le fournisseur enregistré est `mapbox`. Certains devis ont été consommés par une commande et d’autres sont restés disponibles.

Cette preuve confirme que le calcul serveur Mapbox fonctionne au moins pour les appels ayant produit ces cinq devis.

### 4.3 Anomalies historiques GPS

Les anciennes données restent imparfaites :

```text
3 commandes avec latitude = 0 et longitude = 0
8 commandes avec coordonnées absentes
9 livraisons avec route_status = not_calculated
```

La contrainte anti-`0,0` existe mais avait été créée avec `NOT VALID`. Elle ne certifie donc pas automatiquement les anciennes lignes déjà présentes.

Conséquence : les anciennes commandes ne doivent pas être utilisées comme preuve de bon fonctionnement du nouveau parcours GPS. Elles doivent être classées comme historiques, corrigées avec une procédure contrôlée ou isolées dans le module d’incidents.

Aucune correction automatique de ces données ne doit être exécutée sans règle métier validée, car une coordonnée reconstruite serait une donnée financière et logistique sensible.

## 5. FeexPay — paiement client

### 5.1 Ce qui est en place

Le dépôt contient :

- une Edge Function de création de paiement ;
- une Edge Function webhook ;
- une validation de statut fournisseur ;
- une vérification du montant ;
- une vérification de la référence ;
- une protection contre les transitions incohérentes ;
- une clé d’idempotence `event_key` ;
- un index unique partiel sur `payment_webhooks.event_key`.

### 5.2 Ce qui est réellement prouvé

Au dernier contrôle de base disponible :

```text
payments          : 22 lignes
payment_webhooks  : 0 ligne
```

Le paiement peut actuellement être confirmé par un chemin de vérification directe du statut FeexPay dans la fonction de paiement. Cette logique explique qu’un paiement puisse atteindre `paid` sans qu’une ligne webhook ne soit créée.

Cela ne signifie pas que le webhook est inutile. Le webhook reste nécessaire pour la confirmation asynchrone, la résilience aux retours navigateur et la traçabilité fournisseur.

### 5.3 Blocage de certification

Aucun test réel n’a encore produit une ligne dans `payment_webhooks`. La réception effective du callback, son idempotence par répétition et son effet contrôlé sur `payments` restent donc non certifiés.

La validation attendue est :

1. création d’une commande Sandbox ;
2. paiement FeexPay ;
3. réception d’au moins un callback ;
4. présence d’une ligne dans `payment_webhooks` ;
5. validation du montant et de la référence ;
6. passage contrôlé du paiement à `paid` ;
7. répétition du même callback ;
8. absence de doublon et absence de double fulfillment.

## 6. FeexPay — payout administrateur

### 6.1 État réel de la demande

La demande contrôlée est :

```text
ID interne              a383e469-fec4-449a-906d-aa5a690926ea
Montant                 2 000 FCFA
Réseau                  Moov CI
Statut demande          processing
Tentative               e84043a2-ed21-4172-8eb9-55b330239b92
Statut tentative        reconciliation_pending
Nombre de tentatives    1
Référence fournisseur   NULL
Dernière erreur         provider_reference_missing
processed_at            NULL
```

Les tables réellement utilisées par le schéma actuel sont `wallet_withdrawal_requests` et `feexpay_payout_attempts`.

### 6.2 Interprétation technique

Le système a créé une tentative interne. Il n’existe toutefois aucune preuve enregistrée qu’une référence FeexPay a été attribuée.

L’identifiant `a383e469-...` est un identifiant interne Alliance Colis. Il ne peut pas être utilisé comme référence FeexPay sur l’endpoint de statut fournisseur. Le code payout attend une `provider_reference`, qui est absente.

La clé API Sandbox n’était pas disponible dans l’environnement d’audit. Aucun appel direct authentifié à FeexPay n’a donc été exécuté depuis cet environnement et aucun nouveau payout n’a été déclenché.

La décision correcte reste :

- ne pas relancer automatiquement ;
- vérifier FeexPay Sandbox avec les outils du fournisseur ;
- rechercher l’opération par montant, réseau, numéro et fenêtre temporelle ;
- conserver une seule tentative jusqu’à conclusion ;
- documenter la décision administrative.

## 7. Fulfillment, dispatch et wallet

Le dépôt contient les fondations nécessaires au fulfillment et au dispatch pour L1, L2 et L3. Les règles prévues séparent :

- origine entrepôt ;
- origine boutique ;
- destination client ;
- affectation automatique ;
- proposition administrative ;
- disponibilité du coursier ;
- état de mission ;
- événements de livraison.

La présence du code et des migrations ne suffit pas à certifier que le wallet du coursier est crédité une seule fois. Il faut vérifier un cycle réel avec :

- paiement validé ;
- fulfillment créé ;
- mission créée ;
- acceptation coursier ;
- livraison terminée ;
- événement de settlement ;
- une seule écriture financière ;
- répétition ou rejeu de l’événement ;
- absence de second crédit.

## 8. Sécurité et autorisations

### 8.1 Corrections confirmées

La fonction `sync_order_fulfillment_state(uuid)` n’est plus accessible publiquement. Les RPC de démarrage et de finalisation payout sont accessibles à `authenticated`, mais le code prévoit un contrôle administrateur dans l’Edge Function et une vérification interne dans les RPC.

Les migrations de sécurité et de privilèges sont présentes sur `master` et enregistrées dans l’historique Supabase.

### 8.2 Points à certifier

Les points suivants nécessitent encore une preuve de test :

- rejet d’un utilisateur non administrateur ;
- rejet d’un JWT absent ou expiré ;
- rejet du rôle `anon` ;
- protection des secrets FeexPay et Mapbox ;
- accès RLS client, vendeur, coursier et administrateur ;
- absence d’accès croisé aux commandes et wallets ;
- expiration de session pendant checkout ou payout ;
- protection contre double clic et rejeu de requête.

L’activation de RLS ne doit pas être considérée comme suffisante sans test d’accès avec des comptes distincts.

## 9. Tableau de certification

| Domaine | État technique | Preuve actuelle | Verdict de certification |
|---|---|---|---|
| Frontend principal | Déployé sur `master` | Commit `34e70cb` | À vérifier sur le domaine public |
| Authentification et rôles | Implémenté | Code, RPC et profils | Tests multi-comptes requis |
| Marketplace L1 | Implémenté | Tables, RPC et fonctions | E2E requis |
| Course L2 | Implémenté | Module et migrations présents | E2E requis |
| Boutique L3 | Implémenté | Localisation boutique et devis | Test avec boutique réelle requis |
| Mapbox geocoding | Intégré | Fonctions et parcours | Test réel requis |
| Devis serveur | Fonctionnel observé | 5 devis en base | Partiellement certifié |
| Tarification | Cohérente | 1 000 / 5 km / 100 | Certifiable après E2E |
| Paiement client | Déployé | Paiements présents | Webhook non certifié |
| Webhook FeexPay | Déployé dans le code | 0 ligne reçue | Non certifié |
| Payout FeexPay | Déployé | Tentative en réconciliation | Non certifié |
| Fulfillment | Implémenté | Code et données historiques | E2E requis |
| Dispatch | Implémenté | RPC et fonctions | E2E requis |
| Wallet coursier | Implémenté | Workflow présent | Settlement idempotent à prouver |
| RLS | Présente | Migrations et policies | Audit multi-comptes requis |
| Données historiques GPS | Incomplètes | 3 `0,0`, 8 absentes | À isoler ou corriger |

## 10. Plan d’exécution prioritaire

### Étape 1 — Fermer le payout sans relance

Vérifier dans FeexPay Sandbox si une transaction existe pour :

```text
montant : 2 000 FCFA
réseau  : Moov CI
numéro  : 0140317901
fenêtre : autour du 19 octobre 2026, entre 09:55 et 10:02 UTC
```

Si aucune transaction n’existe, faire valider par un administrateur la décision de clôture ou de nouvelle tentative contrôlée. Si une transaction existe, récupérer sa référence et utiliser uniquement la procédure de réconciliation prévue.

### Étape 2 — Certifier le webhook client

Réaliser un paiement Sandbox complet avec suivi simultané de :

```text
payment_webhooks
payments
orders
deliveries
```

Le test doit conserver les références, les statuts, les heures et les réponses HTTP, sans enregistrer de secret.

### Étape 3 — Certifier L1

Effectuer un parcours Marketplace complet avec un compte client, une boutique approuvée et un produit disponible. Vérifier : devis, commande, paiement, fulfillment, dispatch, acceptation et livraison.

### Étape 4 — Certifier L2

Créer une course externe avec deux points réels. Vérifier : géocodage des deux points, devis serveur, paiement séparé, création de `delivery_requests`, dispatch et clôture.

### Étape 5 — Certifier L3

Utiliser une boutique réellement géolocalisée. Vérifier : origine boutique, destination GPS confirmée, distance Mapbox, tarif serveur, paiement, livraison et dispatch.

### Étape 6 — Certifier le wallet

Contrôler qu’un événement de livraison ou de settlement ne crédite jamais deux fois le wallet du coursier. Rejouer l’événement dans un environnement Sandbox et vérifier l’idempotence.

### Étape 7 — Finaliser sécurité et exploitation

Terminer :

- test RLS avec comptes séparés ;
- audit des fonctions `SECURITY DEFINER` ;
- vérification des secrets ;
- journaux Edge et alertes ;
- sauvegarde et restauration ;
- procédure de rollback ;
- nettoyage des fichiers locaux ;
- procès-verbal de certification.

## 11. Critères objectifs de passage au GO

Le projet pourra sortir du NO-GO uniquement lorsque les conditions suivantes seront prouvées :

1. Un paiement Sandbox réussi est confirmé par le chemin serveur attendu.
2. Au moins un webhook FeexPay réel est présent dans `payment_webhooks`.
3. Le rejeu du même webhook ne crée ni doublon ni double fulfillment.
4. Le paiement passe à `paid` uniquement après validation du montant, de la référence et du statut fournisseur.
5. L1 est terminé de bout en bout.
6. L2 est terminé avec deux coordonnées réelles et un devis serveur.
7. L3 est terminé avec une boutique géolocalisée.
8. Une livraison est créée et dispatchée après paiement selon la règle métier.
9. Le wallet du coursier est crédité une seule fois.
10. Le payout de 2 000 FCFA est réconcilié ou clôturé selon une décision administrative tracée.
11. Les tests RLS avec comptes distincts ne montrent aucun accès croisé.
12. Les données GPS historiques invalides sont isolées et ne peuvent pas être utilisées comme route ou base tarifaire.

## 12. Décision finale actuelle

Alliance Colis V1 est techniquement avancé et peut poursuivre sa phase de certification contrôlée. Il ne faut pas annoncer le lancement commercial complet tant que le webhook FeexPay et le payout ne sont pas prouvés par des données fournisseur vérifiables.

La prochaine action la plus sûre n’est pas de modifier encore le code. C’est de réaliser les vérifications financières contrôlées, de documenter les résultats, puis de corriger uniquement les écarts démontrés.
