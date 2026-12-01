# Alliance Colis — Feuille de route v2 du chantier parrainage

**Révision :** après application des phases 0 à 2  
**Date :** 1er décembre 2026  
**Statut :** feuille de route mise à jour, aucune modification produit ou production autorisée par ce document seul

## 1. Décision stratégique

Le backend permanent Supabase est désormais la source de vérité. Le chantier frontend doit donc évoluer d’un écran de campagnes promotionnelles vers une **console d’administration du réseau permanent**, alimentée par les tables et fonctions actuellement déployées.

Les campagnes et ledgers historiques restent conservés comme archive. Ils ne doivent pas être supprimés ni réactivés. L’ancien moteur ne doit plus être utilisé pour les nouvelles attributions, calculs, wallets ou libérations.

## 2. État de départ validé

Le dépôt est propre sur `master` au commit `3def97e8171bfcd55aba938f38b89e1c750e9cd6`. Le projet Supabase `cyhegnomrlzdbeepfnia` est sain. La production contient un moteur permanent avec codes personnels, réseau immuable, barème à quatre catégories, ledger idempotent, file de libération, wallets dédiés, contrôles antifraude et workers Cron.

Le dépôt et la production ne sont toutefois pas alignés : plusieurs migrations permanentes déployées en production ne sont pas présentes localement, y compris les migrations de retraite de l’ancien moteur. Cette dérive est un gate préalable à toute livraison sérieuse.

Le frontend actuel contient déjà un onglet « Parrainage », mais cet onglet admin pilote des campagnes historiques et appelle des RPC devenues non exécutables pour `authenticated`. Il ne doit pas être traité comme une fondation fonctionnelle du nouveau module.

## 3. Gates obligatoires avant développement

### Gate A — Gouvernance de la dérive

Décider quelle représentation du schéma est canonique :

- récupérer dans le dépôt les migrations réellement déployées ; ou
- documenter officiellement le dépôt comme incomplet et établir une procédure de réconciliation contrôlée.

Aucune nouvelle migration ne doit être écrite avant cette décision.

### Gate B — Contrat d’inscription

Vérifier le comportement final du trigger `handle_new_user` et du helper privé `attach_referral_code_for_signup`. Le frontend doit transmettre le code si le contrat backend le requiert, mais ne doit pas créer un double rattachement après le trigger.

Le fallback vers `register_referral_by_code` est interdit par défaut dans la nouvelle architecture. Sa suppression devra être testée sur les liens existants et décidée sans supprimer les données historiques.

### Gate C — Contrat admin

Pour chaque écran, identifier une RPC ou une vue réellement disponible et autorisée aux administrateurs. Si aucune fonction sûre n’existe, l’écran reste en lecture non disponible ou fait l’objet d’une demande backend additive séparée.

Le masquage d’un bouton n’est pas une sécurité. Toute autorisation sensible doit rester côté Supabase avec `is_admin_user()` ou une fonction serveur équivalente.

## 4. Plan d’exécution révisé

## Phase 3 — Réconciliation du contrat backend

**Objectif :** rendre le dépôt reproductible et établir le contrat technique définitif.

Travaux :

1. Comparer la liste `schema_migrations` de production à `supabase/migrations` local.
2. Récupérer ou documenter les migrations manquantes, sans les appliquer à nouveau.
3. Vérifier les définitions finales des fonctions après les migrations de retraite.
4. Vérifier les contraintes, triggers, Cron et RLS du réseau permanent.
5. Produire un registre RPC/table/permission destiné au frontend.
6. Définir la stratégie de conservation des tables historiques.

**Livrables :** manifeste de drift, contrat SQL final, matrice RPC/RLS, décision sur les fichiers de migration.

**Gate de sortie :** aucun service frontend ne dépend d’une fonction dont le statut de production est incertain.

## Phase 4 — Assainissement du parcours utilisateur

**Objectif :** faire du code permanent le parcours unique des nouvelles attributions.

Travaux :

1. Vérifier que le code transmis par `AuthGate` est consommé par le trigger serveur.
2. Supprimer le double appel post-inscription si le trigger suffit.
3. Remplacer la logique de visibilité dépendante d’une campagne par la disponibilité du réseau permanent.
4. Utiliser `get_or_create_referral_code()` pour le code personnel partagé.
5. Utiliser `get_my_referral_chain()` pour l’état du rattachement.
6. Ne jamais réactiver les anciennes campagnes.
7. Préserver les historiques promotionnels uniquement en consultation si un besoin métier le justifie.

**Tests de sortie :** inscription avec code permanent, inscription sans code, code invalide, auto-parrainage, tentative de second rattachement, utilisateur non autorisé, reprise après confirmation email.

## Phase 5 — Fondation des services frontend permanents

**Objectif :** isoler les appels Supabase et empêcher tout calcul concurrent dans React.

Services proposés :

```text
referralNetworkService.ts
referralAdminService.ts
referralRateService.ts
referralCommissionService.ts
referralWalletService.ts
referralReleaseService.ts
referralAuditService.ts
```

Chaque service devra être typé, paginé, résilient aux erreurs, limité aux colonnes nécessaires et documenté par RPC/table/permission. Aucun taux, délai ou montant ne devra être codé comme vérité métier dans le frontend.

## Phase 6 — Administration permanente en lecture

Cette phase doit précéder toute action d’écriture.

### Module 1 — Tableau de bord

Alimenter les indicateurs depuis le réseau permanent, le ledger, la queue, les wallets et les anomalies. Afficher explicitement les états « aucune donnée » lorsque les volumes réels sont nuls. Les valeurs observées aujourd’hui sont : 37 codes, zéro relation, zéro ledger permanent, zéro wallet permanent, zéro queue et zéro anomalie.

### Module 2 — Membres

Rechercher un profil selon les données autorisées, afficher son code, sa catégorie, son statut, son parrain direct et indirect, son nombre de filleuls, ses commissions et son wallet permanent. La relation ne doit pas être modifiable depuis l’interface.

### Module 3 — Réseau

Afficher les relations directes, indirectes, générations, membres sans parrain et anomalies structurelles. Le serveur doit fournir la pagination et les contrôles de visibilité ; le navigateur ne doit pas charger une table globale non filtrée si les politiques ne l’autorisent pas.

### Module 4 — Barème

Lire `referral_rate_rules` et afficher les quatre catégories, les deux taux, l’assiette et la source de financement. Toute modification reste désactivée tant qu’une RPC d’administration sécurisée, historisée et non rétroactive n’est pas confirmée.

### Module 5 — Ledger de calcul

Lire `referral_calculation_ledger` avec pagination et filtres par date, catégorie, niveau, statut, membre et source financière. Afficher l’identifiant, la base, le taux, le montant, le niveau et le statut tels que fournis par le serveur.

### Module 6 — Wallets

Lire `referral_wallets` et `referral_wallet_transactions`. Afficher soldes, crédits, inversions, mouvements et rapprochement. Aucun crédit, débit, transfert ou correction ne doit être réalisé depuis le navigateur.

### Module 7 — Libérations

Lire `referral_release_queue`, les entrées retenues, les erreurs et les dates d’éligibilité. Le worker Cron reste l’autorité opérationnelle. L’interface ne doit pas forcer un crédit ni contourner le délai serveur.

### Module 8 — Expiration et promotions

Présenter les anciennes campagnes comme archivées et non réactivables. Afficher le délai et le statut permanent uniquement selon les données backend. Si une grâce promotionnelle de 30 jours n’existe pas dans le backend final, le signaler comme écart et ne pas la simuler.

### Module 9 — Antifraude

Lire `referral_anomalies`, les retenues, les inversions, les conflits d’idempotence et les erreurs de source. Aucune suppression automatique. Toute décision ultérieure devra être justifiée, autorisée et journalisée côté serveur.

### Module 10 — Journal admin

Identifier d’abord la table ou RPC de journalisation réellement prévue pour le parrainage. Ne pas créer de faux journal frontend. Les événements doivent inclure administrateur, horodatage, objet, action, résultat et justification.

## Phase 7 — Backend complémentaire, uniquement si un manque est prouvé

Une migration additive ne pourra être proposée qu’après les phases 3 à 6 et uniquement pour une capacité réellement absente : vue admin sécurisée, RPC de lecture paginée, RPC de modification de taux avec historique, action antifraude non destructive ou journal admin dédié.

Toute fonction sensible devra :

- vérifier `is_admin_user()` côté serveur ;
- utiliser `SECURITY DEFINER` avec `search_path` maîtrisé si nécessaire ;
- contrôler les paramètres ;
- être idempotente ;
- préserver l’historique ;
- refuser les crédits directs et les mutations arbitraires ;
- être couverte par des tests positifs et négatifs.

## Phase 8 — Tests et recette

Les tests obligatoires seront organisés par matrice de permissions : administrateur autorisé, utilisateur ordinaire, utilisateur déconnecté et session invalide.

Le périmètre inclura le dashboard, les quatre catégories, la recherche membre, le réseau, le ledger, le wallet, la queue, les retenues, les anomalies, le journal, l’absence de double opération, l’absence d’appel aux anciennes RPC, le responsive mobile et les états vides.

Les validations techniques resteront obligatoires :

```bash
npm run lint
npm run build
git diff --check
```

Les tests SQL devront vérifier les privilèges, les RLS, l’immutabilité, les cycles, l’idempotence et l’impossibilité pour un utilisateur ordinaire d’accéder aux données admin.

## Phase 9 — Documentation et captures

Avant toute livraison, fournir :

- rapport d’audit initial ;
- tableau d’écarts ;
- manifeste de drift ;
- architecture des composants ;
- inventaire des RPC avec signatures ;
- inventaire des tables ;
- rapport RLS ;
- résultats de tests ;
- liste des fichiers modifiés ;
- migrations complémentaires justifiées ;
- captures des modules admin ;
- limites backend restantes.

Les captures ne devront être produites qu’après implémentation réelle. Aucun écran simulé ne doit être présenté comme connecté à la production.

## Phase 10 — Livraison contrôlée

Cette phase nécessitera une autorisation explicite distincte. Elle comprendra une revue du diff, la validation des migrations, un plan de retour arrière, le commit, le push, la CI frontend, le build Android et les tests de fumée.

La livraison Android ne sera considérée complète que lorsque les artefacts APK attendus seront effectivement produits et vérifiés selon le processus du projet. Rien dans cette feuille de route ne déclenche automatiquement une mise en production.

## 5. Priorités révisées

### P0 — Bloquants immédiats

1. Réconcilier le dépôt avec la production.
2. Cesser de considérer l’écran de campagnes comme l’administration de référence.
3. Décider du retrait du fallback `register_referral_by_code`.
4. Définir le contrat admin permanent réellement disponible.
5. Éviter tout double rattachement à l’inscription.

### P1 — Consultation fiable

1. Services permanents typés.
2. Dashboard réel.
3. Membres et réseau.
4. Taux.
5. Ledger.
6. Wallets.
7. Queue et retenues.

### P2 — Gouvernance et contrôle

1. Antifraude.
2. Journal admin.
3. Gestion sécurisée des taux.
4. Rapprochement.
5. Expiration et archive historique.

### P3 — Qualité et livraison

1. Tests RLS et permissions.
2. Tests fonctionnels et responsive.
3. Lint, build et diff check.
4. Captures.
5. Commit et déploiement autorisés.
6. Vérification CI et APK.

## 6. Critère de fin révisé

Le chantier sera terminé lorsque l’administration pourra consulter les compartiments permanents avec les vraies données, que les actions sensibles seront protégées par Supabase, que les anciennes RPC opérationnelles ne seront plus appelées, que les campagnes historiques seront conservées sans être réactivées, que le dépôt sera reproductible par rapport à la production, et que les tests de sécurité, de build et de livraison seront documentés.

L’existence d’un onglet « Parrainage » ou d’un écran qui affiche zéro ne suffira pas : la conformité exige la preuve du contrat RPC, de la RLS, de la pagination, des états d’erreur, des droits et de la traçabilité.

## 7. Prochaine étape autorisée

La prochaine étape logique est la phase 3 de réconciliation du contrat backend, en lecture seule. Elle doit produire le manifeste complet des migrations manquantes et la matrice finale `écran → service → RPC/table → permission → statut`.

Aucune correction frontend, suppression de fallback, migration ou déploiement ne doit être lancé sur la seule base de cette feuille de route sans autorisation explicite.
