# Alliance Colis — Audit professionnel et feuille de route de mise en production

**Date de l’audit :** 25 octobre 2026  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Référence Git auditée :** `origin/master` — `030343a` (`Merge L2 migration version alignment`)  
**Domaine public :** `https://www.alliancecolis.com`  
**Décision actuelle :** **NO-GO paiement Live et ouverture grand public complète**

---

## 1. Résumé exécutif CTO

Alliance Colis dispose maintenant d’un socle fonctionnel avancé : fulfillment par article, entrepôt L1, courses L2/L3, dispatch, présence GPS, suivi client, QR de confirmation, wallet, paiements FeexPay, rapprochement financier, support, avis et parrainage.

Le risque principal n’est plus l’absence de fonctionnalités. Le risque est l’absence de certification opérationnelle complète et la surface de sécurité encore trop large autour des fonctions `SECURITY DEFINER` exposées à `authenticated`.

L’application publique répond et le dépôt est propre côté PR, mais le passage au paiement réel doit rester bloqué jusqu’à la production de preuves reproductibles sur :

- les scénarios Payin FeexPay Sandbox ;
- les workflows E2E L1, L2 et L3 ;
- le payout et le règlement différé ;
- les incidents de livraison ouverts ;
- les contrôles multi-comptes ;
- les RPC administratives et financières ;
- la restauration et le rollback.

### Décision recommandée

1. **Ne pas activer les clés FeexPay Live maintenant.**
2. **Traiter les incidents de livraison ouverts avant toute campagne terrain élargie.**
3. **Lancer immédiatement le lot de certification E2E et de réduction de surface RPC.**
4. **Conserver la production actuelle en mode contrôlé / Sandbox jusqu’à la signature du GO formel.**

---

## 2. État réel vérifié

### 2.1 Git, frontend et déploiement

- `origin/master` est à jour au commit `030343a`.
- Aucune PR ouverte au moment de l’audit.
- Les corrections L2 sont fusionnées et les noms des migrations sont alignés avec les versions réellement enregistrées dans Supabase.
- Le domaine canonique répond avec le HTML de l’application et les métadonnées SEO attendues.
- Cloudflare sert le bundle `index-DpG5TmA1.js` au moment du contrôle.
- Les scripts disponibles sont `build`, `lint` et `preview`.
- Le build et le lint frontend ont déjà été validés sur le dernier lot L2.
- Aucun dispositif E2E navigateur Playwright/Cypress n’est présent dans le dépôt.
- Le dépôt contient un test ciblé FeexPay (`feexpay_test.ts`), mais pas une suite de certification complète des parcours métier.

### 2.2 Production métier observée

Mesure production au moment de l’audit :

| Indicateur | Valeur | Interprétation |
|---|---:|---|
| Livraisons actives | 2 | Activité réelle à surveiller |
| L1 actives | 0 | Aucun E2E L1 actif au moment du contrôle |
| L2 actives | 2 | Les courses de terrain actuelles sont L2 |
| L3 actives | 0 | Aucun E2E L3 actif au moment du contrôle |
| Paiements `pending` / `processing` / `reconciliation_pending` | 0 | Aucun paiement bloqué observé à cet instant |
| Anomalies de parrainage ouvertes | 0 | Aucun signal d’anomalie ouvert observé |
| Incidents de livraison ouverts | 2 | Blocage opérationnel à qualifier et résoudre |
| Dérive `deliveries` / `delivery_requests` | 0 | Synchronisation L2/L3 cohérente après le correctif |

La requête de détail des incidents a utilisé des colonnes qui ne correspondent pas au schéma réel (`incident_type`). Cela révèle également un besoin de documentation et de contrat de schéma plus strict pour l’outillage opérationnel. Le compteur de deux incidents ouverts est néanmoins confirmé par la mesure agrégée et doit être traité avant l’ouverture publique.

### 2.3 Backend et migrations

Les fondations suivantes sont présentes et appliquées :

- contrat d’origine L1/L2/L3 ;
- fulfillment par article ;
- présence et GPS coursier ;
- dispatch et rotation des offres ;
- devis serveur et route restante ;
- demandes de livraison L2/L3 ;
- paiement dédié des courses externes ;
- historique canonique des paiements ;
- réconciliation financière ;
- wallet et payouts ;
- QR et confirmation client ;
- workflow L2 collecte point A puis livraison point B ;
- parrainage jusqu’aux lots runtime et réconciliation ;
- support, incidents et avis.

Le backend est donc fonctionnellement large, mais la largeur du périmètre augmente le besoin de tests contractuels, de matrice d’autorisations et de supervision.

---

## 3. Risques critiques révélés

### P0 — Sécurité des RPC `SECURITY DEFINER`

L’advisor Supabase signale :

- 1 table avec RLS activé sans policy : `public.claim_shop_reserves` ;
- 1 fonction `SECURITY DEFINER` exécutable par `anon` : `get_public_referral_campaign_window()` ;
- 74 fonctions `SECURITY DEFINER` exécutable par `authenticated`.

Toutes ces alertes ne sont pas nécessairement des vulnérabilités : certaines RPC sont volontairement destinées aux utilisateurs connectés. En revanche, leur exposition doit être explicitement classifiée.

**Action obligatoire :** créer une matrice RPC indiquant pour chaque fonction : rôle autorisé, appelant attendu, contrôle interne, tables touchées, données retournées, et droit `EXECUTE` attendu. Révoquer tout droit non justifié. Les RPC financières, administratives, wallet, payout, KYC et dispatch doivent être traitées en priorité.

### P0 — Incidents de livraison ouverts

Deux incidents de livraison sont actuellement ouverts dans les métriques production. Tant que leur cause, impact et résolution ne sont pas documentés, le système ne peut pas être déclaré prêt pour une ouverture grand public.

**Action obligatoire :** identifier les deux lignes avec le schéma réel de `delivery_incidents`, documenter la cause, rattacher chaque incident à une livraison, appliquer la résolution ou l’escalade, puis vérifier que le compteur ouvert revient à zéro ou qu’une exception approuvée est documentée.

### P0 — Certification E2E manquante

Le projet possède des validations de build/lint et des tests ciblés, mais pas de certification automatisée ou semi-automatisée complète des parcours client, vendeur, admin et coursier.

**Action obligatoire :** exécuter des parcours avec comptes de test isolés et conserver les preuves SQL, captures d’écran, références de paiement et horodatages.

### P0 — Paiement Live non certifié

Le contrat et les garde-fous FeexPay sont avancés, mais la feuille de route existante indique encore un environnement Sandbox. L’absence de paiements bloqués à l’instant T ne prouve pas la réussite des scénarios de paiement.

**Action obligatoire :** terminer la certification Sandbox avant toute activation Live. Un retour navigateur ne doit jamais être utilisé comme preuve de paiement.

### P1 — Performance et structure de schéma

L’advisor performance signale notamment :

- 13 clés étrangères sans index couvrant ;
- 13 policies RLS avec réévaluation ligne par ligne de `auth.*` ;
- environ 100 index non utilisés ;
- 21 tables de sauvegarde sans clé primaire, dans `maintenance_backup`.

Ces alertes ne justifient pas une refonte massive immédiate. Elles doivent être traitées par lots : index FK utiles, optimisation des policies à fort trafic, puis revue des index inutilisés avec mesure avant suppression.

### P1 — Documentation et outillage opérationnel

L’écart entre le nom demandé dans la requête d’incident et le schéma réel montre que les runbooks et scripts d’exploitation ne sont pas encore suffisamment contractuels.

**Action obligatoire :** ajouter un catalogue de schéma opérationnel versionné et des scripts de diagnostic testés sur le schéma réel, avec lecture seule par défaut.

---

## 4. Feuille de route cible

## Lot 0 — Gel contrôlé et preuves de référence

**Objectif :** empêcher toute régression pendant la certification.

Actions :

1. conserver le tag de baseline existant ;
2. établir une nouvelle empreinte `master` et du bundle Cloudflare ;
3. interdire les nouvelles fonctionnalités non essentielles pendant la certification ;
4. isoler toutes les données de test par préfixe et comptes dédiés ;
5. ouvrir un journal unique des preuves de certification.

**Critères de sortie :** baseline publiée, environnement de test identifié, aucune donnée de test ambiguë en production.

## Lot 1 — Résolution des incidents et runbook opérationnel

**Objectif :** ramener le risque opérationnel à un niveau contrôlé.

Actions :

1. inventorier les deux incidents ouverts avec le schéma exact ;
2. documenter cause, livraison, rôle concerné, impact financier et résolution ;
3. vérifier le suivi GPS, l’assignation et la confirmation client des livraisons concernées ;
4. créer les runbooks : coursier invisible, mission bloquée, QR invalide, paiement ambigu, payout en attente, rollback ;
5. définir les délais d’escalade et le responsable de chaque incident.

**Critères de sortie :** aucun incident non qualifié ; compteur ouvert nul ou exception CTO documentée.

## Lot 2 — Matrice de sécurité RPC et RLS

**Objectif :** fermer les expositions non justifiées sans casser les workflows.

Ordre de traitement :

1. `get_public_referral_campaign_window` et `claim_shop_reserves` ;
2. fonctions admin financières et rapprochement ;
3. fonctions wallet, retrait et payout ;
4. fonctions dispatch et assignment ;
5. fonctions KYC, support et fulfillment ;
6. fonctions client/coursier conservées avec vérification d’identité interne.

Pour chaque fonction :

- vérifier `search_path` ;
- vérifier le contrôle de rôle dans le corps ;
- vérifier les paramètres et bornes ;
- vérifier les tables accessibles ;
- révoquer `anon`/`authenticated` si non requis ;
- tester refus anon, refus utilisateur non autorisé et succès du rôle attendu.

**Critères de sortie :** zéro exposition `anon` non justifiée ; toutes les fonctions `authenticated` classifiées ; `claim_shop_reserves` possède une policy ou une décision service-role documentée ; aucun test de régression métier.

## Lot 3 — Certification Payin FeexPay Sandbox

Scénarios obligatoires :

1. succès ;
2. refus ;
3. annulation ;
4. webhook rejoué ;
5. timeout ou réponse ambiguë ;
6. montant incohérent ;
7. référence absente ;
8. double clic frontend ;
9. paiement L2 ;
10. paiement L1.

**Critères de sortie :** chaque scénario possède une preuve fournisseur, une ligne `payments`, un historique canonique, un résultat fulfillment attendu et une preuve d’absence de double effet.

## Lot 4 — E2E L1 complet

```text
client
→ panier multi-boutiques
→ devis
→ paiement Sandbox
→ préparation article par article
→ tous les vendeurs valident
→ regroupement entrepôt
→ validation admin
→ départ entrepôt
→ dispatch
→ acceptation coursier
→ GPS
→ QR/code manuel
→ confirmation client
→ delivered
→ settlement idempotent
```

**Règle absolue :** le départ L1 est l’entrepôt Alliance Colis, jamais la localisation d’une boutique.

**Critères de sortie :** un dossier de preuve complet sans double fulfillment, double commission, double payout ni clôture coursier.

## Lot 5 — E2E L2 terrain

```text
client
→ point A + point B + coordonnées
→ devis serveur
→ numéro à débiter
→ paiement course
→ dispatch
→ acceptation
→ navigation vers A
→ bouton colis récupéré
→ navigation vers B
→ in_progress
→ QR affiché coursier
→ confirmation client
→ delivered
```

**Critères de sortie :** `delivery_requests.status` et `deliveries.status` synchronisés à chaque étape ; client L2 autorisé sans `order_id` ; QR à usage unique ; impossible pour le coursier de clôturer.

## Lot 6 — E2E L3

Vérifier une course boutique-client avec :

- origine exclusivement boutique émettrice ;
- coordonnées boutique valides ;
- devis routier serveur ;
- paiement séparé ;
- dispatch ;
- GPS ;
- confirmation client ;
- règlement différé.

**Critères de sortie :** aucune donnée d’entrepôt utilisée comme origine L3 et aucune donnée boutique utilisée comme origine L1.

## Lot 7 — Payout et règlement financier

Scénarios :

- payout réussi avec référence fournisseur ;
- payout refusé ;
- timeout ;
- webhook rejoué ;
- référence absente ;
- tentative concurrente ;
- wallet insuffisant ;
- règlement différé après confirmation fournisseur.

**Critères de sortie :** aucun wallet crédité sans statut fournisseur vérifié `SUCCESSFUL`, aucun double settlement et rapprochement admin lisible.

## Lot 8 — Observabilité et support de production

Mettre en place :

- alerte paiement `reconciliation_pending` ;
- alerte webhook absent ;
- alerte payout sans référence ;
- alerte wallet négatif ;
- alerte GPS obsolète ;
- alerte livraison bloquée par statut ;
- métrique dispatch sans offre ;
- suivi incidents et SLA ;
- journal de déploiement Cloudflare et Edge Functions.

**Critères de sortie :** chaque alerte possède un propriétaire, un seuil, une procédure et un test de déclenchement.

## Lot 9 — Performance ciblée

Traiter uniquement après les lots P0 :

1. indexer les clés étrangères à forte utilisation ;
2. corriger les policies RLS `auth.*` à fort trafic avec `(select auth.uid())` ou équivalent ;
3. mesurer les index inutilisés avant suppression ;
4. isoler les tables `maintenance_backup` du bruit advisor ou les documenter ;
5. mesurer p95 des listes orders, deliveries, payments et referrals.

**Critères de sortie :** aucune régression de latence sur les dashboards et amélioration mesurée sur les requêtes ciblées.

## Lot 10 — Go/No-Go paiement Live et ouverture publique

Le GO n’est autorisé que si toutes les conditions suivantes sont prouvées :

- incidents ouverts qualifiés et traités ;
- matrice RPC/RLS signée ;
- tests anon/authenticated/admin/courier/customer passés ;
- Payin Sandbox succès/refus/annulation/ambiguïté passés ;
- E2E L1 passé ;
- E2E L2 passé ;
- E2E L3 passé ;
- payout Sandbox passé ;
- QR et confirmation manuelle passés ;
- settlement idempotent ;
- sauvegarde et restauration testées ;
- alertes actives ;
- rollback Cloudflare documenté ;
- secrets vérifiés et absents du frontend/Git ;
- décision formelle GO signée.

---

## 5. Ordre d’exécution recommandé

```text
Lot 0 — Gel et baseline
→ Lot 1 — Incidents et runbooks
→ Lot 2 — RPC/RLS SECURITY DEFINER
→ Lot 3 — Payin FeexPay Sandbox
→ Lot 4 — E2E L1
→ Lot 5 — E2E L2 terrain
→ Lot 6 — E2E L3
→ Lot 7 — Payout et settlement
→ Lot 8 — Observabilité
→ Lot 9 — Performance ciblée
→ Lot 10 — Décision GO/NO-GO
```

### Prochaine action immédiate

Le prochain chantier doit être **Lot 1 + Lot 2 en parallèle contrôlé** : qualifier les deux incidents ouverts et produire la matrice des fonctions `SECURITY DEFINER`. Aucun déploiement fonctionnel supplémentaire ne doit précéder cette étape, sauf correction P0 directement liée à un incident ou à une faille d’accès.

---

## 6. Verdict CTO

**Alliance Colis est techniquement avancé mais non encore certifié pour le paiement Live et l’ouverture grand public complète.**

Le système peut poursuivre des tests terrain limités, avec données isolées et surveillance humaine. Il ne doit pas encore être présenté comme une plateforme de paiement réel pleinement ouverte.

**Décision : NO-GO maintenu jusqu’à la clôture documentée des lots 1 à 7 minimum.**
