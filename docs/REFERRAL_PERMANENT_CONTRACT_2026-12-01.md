# Alliance Colis — Contrat permanent du parrainage

**Date :** 1er décembre 2026  
**Projet Supabase vérifié :** `cyhegnomrlzdbeepfnia` (`ACTIVE_HEALTHY`)  
**Méthode :** inspection SQL en lecture seule via Supabase MCP. Aucune migration, écriture ou suppression n’a été exécutée.

## Décisions frontend appliquées

- L’inscription transmet `raw_user_meta_data.referral_code` à `supabase.auth.signUp`.
- Le frontend ne rappelle plus le rattachement après `signUp` ou après connexion.
- Le frontend n’appelle plus `register_referral_by_code`.
- Le frontend n’appelle plus les RPC d’écriture des campagnes (`admin_upsert_referral_campaign`, `admin_activate_referral_campaign`, `close_referral_campaign`).
- La visibilité utilisateur repose sur un profil actif portant un rôle participant (`customer`, `seller` ou `courier`), pas sur une fenêtre de campagne.
- Le code personnel, la chaîne et les relations utilisateur utilisent exclusivement le réseau permanent.

## RPC permanentes confirmées

| Objet | Signature observée | Usage autorisé dans le frontend |
| --- | --- | --- |
| `public.get_or_create_referral_code` | `()` → `text` | Charger le code personnel permanent ; opération idempotente côté serveur. |
| `public.attach_referral_code` | `(p_code text)` → `uuid` | Rattachement volontaire d’un utilisateur non encore attribué. |
| `public.get_my_referral_chain` | `()` → `direct_referrer_id`, `indirect_referrer_id`, `attributed_at` | Lecture du rattachement de l’utilisateur courant. |
| `private.attach_referral_code_for_signup` | `(p_referred_user_id uuid, p_code text)` → `uuid` | Appelé par le trigger signup, jamais directement par le navigateur. |

Les RPC permanentes utilisent `search_path` vide ou contrôlé, les contrôles serveur et les protections contre auto-parrainage, cycles et double attribution restent l’autorité métier.

## Tables permanentes consommées en lecture

- `referral_member_codes` : code unique par membre.
- `referral_network` : relation immuable `referrer_id → referred_user_id`.
- `referral_rate_rules` : catégories, taux directs/indirects, assiette et financement.
- `referral_calculation_ledger` : calculs idempotents, niveau, base, taux, montant et statut.
- `referral_release_queue` : éligibilité, statut, retenue et libération.
- `referral_wallets` et `referral_wallet_transactions` : solde et mouvements serveur.
- `referral_anomalies` et `referral_receivables` : contrôle antifraude et créances.

Les services frontend sélectionnent explicitement les colonnes nécessaires et paginent par lots de 50. Aucun taux, délai, montant ou solde n’est recalculé dans React.

## Limites backend constatées

### Fallback interne du trigger signup

La définition de production de `public.handle_new_user` appelle d’abord `private.attach_referral_code_for_signup`. En cas d’échec, elle tente encore `public.attach_referral_signup_code` et journalise le résultat dans `private.referral_signup_attribution_audit`. Cette compatibilité est un comportement backend existant ; elle n’est plus doublée ni réactivée par le frontend.

La suppression ou la conservation définitive de ce fallback nécessite une décision backend séparée, des tests des liens existants et une migration contrôlée. Elle n’a pas été lancée dans cette branche.

### Wallets non exposés aux administrateurs

La RLS production observée est propriétaire pour `referral_wallets` (`user_id = auth.uid()`) et pour `referral_wallet_transactions` via le wallet propriétaire. Contrairement à `referral_anomalies`, `referral_member_codes` et `referral_network`, aucune politique admin de lecture n’a été observée pour ces deux tables.

La console admin affiche donc explicitement l’indisponibilité du compartiment wallet lorsqu’elle est renvoyée par Supabase. Elle ne contourne pas la RLS et n’utilise aucune clé `service_role`.

## Conservation de l’historique

Les tables promotionnelles (`referral_campaigns`, `referral_invite_codes`, `referral_relationships`, `referral_bonus_ledger`, `referral_bonus_events`) sont conservées. La branche n’ajoute aucune activation, clôture, attribution ou calcul legacy. La console ne les présente que comme archive en lecture lorsque la RLS le permet.

## Source et reproductibilité

- Source de production : projet Supabase `cyhegnomrlzdbeepfnia`, inspection `pg_proc`, `pg_policies`, `information_schema.columns` et `supabase_migrations.schema_migrations`, effectuée via Supabase MCP le 1er décembre 2026.
- Dernières versions de migration observées en production : `20261201001730`, `20261201001701`, `20261201000024`, puis plusieurs versions `20261130*` et antérieures non présentes sous les mêmes noms dans le dépôt local.
- La branche ne réapplique pas ces versions. La récupération complète des fichiers manquants et la réconciliation de l’historique restent un chantier de gouvernance distinct.
