# Audit d’alignement Frontend / Supabase — Alliance Colis

**Date :** 26 octobre 2026  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Branche d’audit :** `fix/frontend-supabase-alignment-20261026`  
**Périmètre :** alignement frontend sur les index FK et l’optimisation RLS `auth.uid()` appliqués dans Supabase.

## Conclusion

L’audit n’a pas révélé de requête frontend incompatible avec les 13 relations indexées. Les index sont une optimisation PostgreSQL transparente : le frontend utilise les noms de tables et colonnes existants, et PostgreSQL choisit lui-même les index.

L’optimisation des policies RLS est également interne à PostgreSQL. Les opérations frontend utilisent le client Supabase officiel et ne tentent pas de reproduire ou de contourner les policies.

Une incompatibilité concrète a toutefois été trouvée dans le formulaire de campagne admin : l’interface permettait une date de fin vide, alors que les RPC opérationnels `list_current_referral_campaigns`, `get_or_create_referral_invite_code` et `register_referral_by_code` exigent tous une date de fin non nulle. Cette situation pouvait créer un brouillon activable mais jamais visible ni utilisable par les clients. Le formulaire impose maintenant une date de fin obligatoire.

## Preuves du schéma réel

Les 13 index FK annoncés sont présents dans PostgreSQL : `claim_financial_cases.customer_id`, `decided_by`, `delivery_id`, `claim_shop_reserves.shop_id`, les trois FK de `referral_anomalies`, `referral_bonus_events.actor_id`, les deux FK concernées de `referral_bonus_ledger`, `referral_receivables.referrer_id` et les deux FK de `referral_relationships`.

Les relations utilisées par les services frontend correspondent aux FK réelles. Les tables de parrainage utilisent notamment `campaign_id`, `referrer_id`, `referred_user_id`, `relationship_id`, `bonus_id` et `source_commission_id` avec les types UUID attendus.

`claim_shop_reserves` est réellement protégée par RLS et possède actuellement zéro policy. Le frontend ne la lit ni ne l’écrit directement. L’écran admin passe par `admin_list_claim_financial_cases`, qui agrège les réserves côté serveur, et par `admin_decide_claim`, qui exécute la décision côté serveur. Aucune clé `service_role` n’est utilisée dans le navigateur.

Les policies RLS des tables de parrainage limitent les lectures aux administrateurs ou aux participants propriétaires. Les expressions `auth.uid()` observées dans les policies ciblées sont déjà sous forme d’initplan `(SELECT auth.uid() AS uid)` dans Supabase. Le frontend ne modifie aucune policy.

## Requêtes frontend auditées

### Réclamations financières

`frontend/src/services/supportService.ts` utilise uniquement les RPC `admin_list_claim_financial_cases` et `admin_decide_claim` pour les données et décisions financières. Les deux fonctions sont `SECURITY DEFINER` et vérifient le rôle administrateur côté serveur. Les erreurs Supabase sont propagées à l’interface ; aucune réussite n’est affichée lorsque l’appel échoue.

### Parrainage client

`frontend/src/services/referralService.ts` utilise les RPC serveur pour lister la campagne courante, créer le code et rattacher un filleul. Les listes de relations et de bonus utilisent des sélections limitées à 100 lignes, avec traitement explicite des erreurs. Les colonnes sélectionnées existent dans le schéma réel et correspondent aux types frontend.

### Parrainage administrateur

La liste admin sélectionne uniquement les colonnes existantes de `referral_campaigns`, avec une limite de 100. La création, l’activation et la clôture passent par les RPC serveur. La correction apportée au formulaire empêche maintenant d’envoyer `p_closes_at = null`, ce qui aligne l’interface sur les RPC opérationnels et sur la policy de campagne active.

## Modification réalisée

**Fichier :** `frontend/src/components/admin/AdminReferrals.tsx`

**Correction :** la fin de campagne est maintenant obligatoire dans le formulaire de création. Le bouton de création reste désactivé tant que la date de fin n’est pas renseignée. Le contrôle frontend refuse également une fin antérieure ou égale au début.

**Justification :** les fonctions SQL réellement déployées exigent `closes_at IS NOT NULL` pour exposer une campagne courante, créer un code ou enregistrer une relation. Il s’agit d’une correction d’alignement, sans changement de règle financière, de RLS, de permission ou de schéma.

Aucune modification n’a été apportée pour les index FK ou l’optimisation RLS, car aucune incompatibilité frontend n’a été confirmée pour ces deux optimisations.

## Résultats des tests

| Vérification | Résultat | Preuve |
|---|---|---|
| TypeScript | Réussi | Inclus dans `npm run build` via `tsc -b`. |
| Build | Réussi | Build Vite terminé ; precache PWA injecté. |
| ESLint | Réussi avec avertissement préexistant | 0 erreur ; un avertissement `useEffect` préexistant dans `AdminSupport.tsx`. |
| Tests unitaires/intégration | Non disponibles dans `package.json` | Aucun script de test déclaré. |
| Index FK | Réussi | Requête Supabase : `targeted_fk_indexes = 13`. |
| Relations FK | Réussi | Les FK réelles correspondent aux colonnes utilisées par les services. |
| RLS | Vérifié en lecture seule | Policies et privilèges inspectés ; aucune policy supprimée ou modifiée. |
| Réserves boutiques | Fonctionnalité frontend directe absente | RLS actif, 0 policy, 0 ligne ; accès prévu par RPC admin côté serveur. |
| Secrets frontend | Aucun `service_role` trouvé | Le frontend utilise `VITE_SUPABASE_ANON_KEY` et le client Supabase officiel. |

## Éléments restant à traiter

`claim_shop_reserves` reste une table RLS sans policy. Ce n’est pas une erreur frontend dans l’état actuel, car aucun écran ne la lit directement. Si une future interface doit afficher ou modifier ces réserves, elle devra utiliser une RPC serveur autorisée et auditée ; il ne faut pas ajouter une clé `service_role` au navigateur ni ouvrir une policy générale.

L’avertissement ESLint existant dans `frontend/src/components/admin/AdminSupport.tsx` doit être traité dans un lot séparé afin de ne pas mélanger cet audit d’alignement avec une refactorisation non nécessaire.

L’audit n’inclut pas de déploiement production, de test utilisateur connecté, de paiement FeexPay ou de modification de règles SQL métier.

## État Git

La correction est préparée sur la branche dédiée `fix/frontend-supabase-alignment-20261026`. Aucun push sur `master` n’a été effectué dans le cadre de cette mission, conformément au prompt d’audit. Le fichier de feuille de route locale `ALLIANCE_COLIS_V1_FEUILLE_DE_ROUTE_BREVE_2026-10-25.md` était déjà non suivi au début de la mission et n’a pas été modifié ni inclus dans la correction.
