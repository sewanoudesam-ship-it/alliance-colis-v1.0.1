# Audit read-only — Centre administrateur Parrainage

Date de l’audit : 1 décembre 2026
Projet Supabase : `cyhegnomrlzdbeepfnia`
Branche auditée : `fix/mobile-client-surface-mapbox-push`
Commit de référence : `b186263`

## Périmètre et méthode

Audit limité au menu administrateur **Parrainage**. Aucun fichier applicatif n’a été modifié, aucune migration n’a été appliquée en production et aucune écriture métier n’a été exécutée. Les vérifications ont porté sur `AdminReferrals.tsx`, `referralService.ts`, `AdminApp.tsx`, `AdminDashboard.tsx`, les migrations locales de parrainage, puis sur les colonnes, contraintes, politiques RLS, fonctions PostgreSQL et volumes réels du projet Supabase.

## Constat frontend actuel

`frontend/src/components/admin/AdminReferrals.tsx` ne fournit actuellement qu’une vue de campagnes, quelques indicateurs et la création/activation/clôture de campagnes. Il n’existe pas de sous-navigation dédiée aux treize compartiments demandés. La page affiche aussi le texte « plafond de cinq filleuls directs », alors que le cahier des charges demande de ne pas introduire de plafond artificiel dans l’explorateur du réseau. Le plafond actuellement imposé est une règle du moteur historique de campagnes (`max_direct_referrals = 5`) et doit donc être distingué de l’exploration et de la supervision du réseau.

`frontend/src/services/referralService.ts` utilise principalement les tables/RPC historiques `referral_campaigns`, `referral_relationships`, `referral_bonus_ledger` et `admin_referral_overview()`. Il n’expose aucune lecture administrative paginée des tables modernes, aucune action sécurisée de traitement d’anomalie, de rapprochement, de libération, de reprise de lot ou d’historisation administrative.

L’intégration dans `AdminDashboard.tsx` et `AdminApp.tsx` se limite à un seul onglet `referrals`. Les autres compartiments administratifs n’ont pas été modifiés pendant cet audit.

## Schéma Supabase réel observé

Les tables modernes demandées existent en production :

- `referral_member_codes` : 37 lignes ;
- `referral_network` : 0 ligne ;
- `referral_rate_rules` : 4 lignes ;
- `referral_calculation_ledger` : 0 ligne ;
- `referral_wallets` : 0 ligne ;
- `referral_wallet_transactions` : 0 ligne ;
- `referral_release_queue` : 0 ligne.

Les tables historiques/compatibilité existent également : `referral_campaigns` (2 lignes), `referral_relationships` (0), `referral_bonus_ledger` (0), `referral_bonus_events`, `referral_receivables`, `referral_anomalies` (0) et `referral_invite_codes`.

Les quatre barèmes actifs réellement configurés sont :

| Catégorie | Direct | Indirect | Assiette | Financement |
|---|---:|---:|---|---|
| `courier` | 2 % | 1 % | Montant de livraison payé éligible | Commission plateforme |
| `digital_seller` | 1 % | 0,5 % | Part plateforme de la vente digitale | Commission plateforme |
| `ordinary_customer` | 0,5 % | 0,25 % | Montant d’achat client éligible | Budget marketing plateforme |
| `physical_shop` | 0,75 % | 0,25 % | Commission boutique fixe de 5 % | Commission plateforme |

Ces quatre lignes constituent la source de vérité actuelle et ne doivent pas être dupliquées dans le frontend.

## Lacunes backend bloquantes avant refonte complète

Aucune RPC publique/admin dédiée n’a été trouvée pour :

1. lister les membres/parrains avec recherche, filtres et pagination ;
2. explorer `referral_network` par génération, origine et relations manquantes ;
3. lire le registre complet `referral_calculation_ledger` avec les profils, sources, statuts et filtres ;
4. lister les portefeuilles et leurs transactions pour un administrateur ;
5. effectuer un rapprochement contrôlé et audité ;
6. superviser les lots mensuels ou relancer une opération en erreur ;
7. lire et traiter `referral_release_queue` via une règle d’échéance serveur ;
8. contrôler explicitement promotions/période de grâce de 30 jours sans réactiver l’ancien système ;
9. rechercher, prendre en charge, résoudre ou rejeter une anomalie avec justification ;
10. exposer l’état des automatisations/Cron sans SQL arbitraire ;
11. écrire un journal administratif spécialisé et traçable ;
12. produire les rapports agrégés journaliers, hebdomadaires, mensuels et les exports autorisés ;
13. modifier `referral_rate_rules` via une fonction serveur historisée.

La recherche exacte des fonctions admin dédiées a renvoyé zéro résultat. Les fonctions existantes concernent surtout les campagnes, les codes, l’attachement d’une relation et la génération automatique d’un bonus historique.

## RLS et droits observés

Le RLS est activé sur les tables modernes, mais la couverture est incomplète pour un centre administrateur :

- `referral_member_codes` et `referral_network` ont une politique de lecture propriétaire ou administrateur ;
- `referral_wallets` et `referral_wallet_transactions` ont une lecture propriétaire, avec une exception administrateur seulement sur la politique des transactions ; la politique du portefeuille ne couvre pas explicitement `is_admin_user()` ;
- aucune politique de lecture administrateur n’a été exposée pour `referral_rate_rules`, `referral_calculation_ledger` ou `referral_release_queue` dans l’état observé ;
- plusieurs tables modernes ne donnent aucun droit `authenticated` de lecture directe, ce qui confirme que le futur frontend doit passer par des RPC `SECURITY DEFINER` contrôlées, et non par des contournements RLS ;
- aucune écriture directe frontend ne doit être ajoutée : les corrections financières doivent rester dans des fonctions serveur autorisées et journalisées.

## Risques et incohérences à traiter dans une migration additive

### 1. Dérive entre dépôt Git et production

Les tables modernes (`referral_member_codes`, `referral_network`, `referral_rate_rules`, `referral_calculation_ledger`, `referral_wallets`, `referral_wallet_transactions`, `referral_release_queue`) sont présentes dans la base réelle mais aucune définition correspondante n’a été retrouvée dans les migrations locales de la branche auditée. Il faut d’abord récupérer ou reconstituer une migration additive documentée, sans écraser l’état de production.

### 2. Deux moteurs de données

Les migrations locales et le frontend utilisent encore les tables promotionnelles historiques, tandis que la demande impose le moteur moderne. Il faut définir une frontière claire : lecture opérationnelle moderne pour le nouveau centre, conservation des tables historiques uniquement pour l’historique/compatibilité tant qu’une migration contrôlée n’est pas validée.

### 3. Absence de traçabilité admin dédiée

`audit_logs` existe en production, mais aucune fonction spécialisée de journalisation du parrainage n’a été identifiée. Le futur design doit appeler une primitive serveur qui enregistre au minimum l’administrateur, l’action, la cible, la justification, le résultat et les métadonnées non sensibles.

### 4. Automatisations non exposées

Aucune table ou RPC dédiée au suivi des exécutions Cron du moteur de parrainage n’a été trouvée dans la recherche ciblée. L’interface doit afficher « non disponible côté serveur » tant qu’une source réelle n’est pas fournie ; elle ne doit pas simuler des états.

### 5. Promotions et période de grâce

Aucune structure/règle serveur dédiée à une période de grâce de 30 jours n’a été identifiée dans le périmètre de parrainage observé. Il ne faut pas réactiver les anciennes promotions depuis l’interface. Une migration additive séparée est nécessaire si cette décision métier doit devenir administrable.

## Proposition d’architecture additive avant implémentation

La prochaine étape devrait être une migration serveur additive, revue avant application, comprenant :

- RPC de lecture admin paginée par domaine, chacune validant `is_admin_user()` et renvoyant uniquement les colonnes nécessaires ;
- RPC serveur de détail membre/réseau, sans autoriser la modification directe des relations permanentes ;
- RPC de rapports agrégés et exportables, avec bornes de période et pagination ;
- RPC de traitement d’anomalie avec statut, justification obligatoire et écriture d’audit ;
- RPC de rapprochement en lecture/prévisualisation puis exécution contrôlée, sans crédit arbitraire, transfert ou retrait cash ;
- RPC de libération/reprise uniquement lorsque l’échéance et l’état serveur l’autorisent ;
- structure de lots mensuels si elle n’existe pas déjà dans une migration source fiable ;
- source contrôlée de statut Cron ;
- fonction d’écriture historisée des barèmes, avec autorisation renforcée et conservation de l’ancienne valeur ;
- politiques RLS et `GRANT EXECUTE` minimaux pour les RPC, sans `service_role` dans le navigateur.

Ces RPC doivent être ajoutées avant de construire les écrans d’action. Le frontend pourra toutefois préparer les états « non disponible côté serveur » pour les fonctions qui restent volontairement bloquées.

## Décision d’audit

**Aucune implémentation complète du centre Parrainage ne doit commencer sur la base des seules RPC actuelles.** Une simple extension de `AdminReferrals.tsx` avec des lectures directes des tables modernes serait incomplète ou bloquée par RLS, et exposerait un risque de simulation fonctionnelle. Le prochain jalon recommandé est la préparation et la revue d’une migration additive dédiée, puis son application contrôlée en production après validation.

## Preuves collectées

- Projet Supabase interrogé : `cyhegnomrlzdbeepfnia`, état déclaré `ACTIVE_HEALTHY` dans le contexte de mission.
- Schéma, contraintes, RLS, droits, signatures RPC et volumes interrogés en lecture seule le 1 décembre 2026.
- Dépôt inchangé pendant l’audit ; branche et commit : `fix/mobile-client-surface-mapbox-push` / `b186263`.
