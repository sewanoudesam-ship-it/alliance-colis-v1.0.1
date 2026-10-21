# Alliance Colis V1 — Inventaire Phase 0

Date : 21 octobre 2026
Projet Supabase : `cyhegnomrlzdbeepfnia`

## Point de retour Git

- Référence : `origin/master`
- Commit : `45d58f4ba5dc2537fd806e5517ad68cd3c22a1fb`
- Tag local : `v1-p0-baseline-20261021`
- Empreinte archive frontend de référence : `8722f423ba3ec03ed2e5da5e779deb19a1986b53a51db222abf7af4d5912c2d3`

Le tag est une référence de rollback du code P0. Aucune modification frontend ou Supabase n'a été appliquée pendant cette phase.

## Déploiement public observé

- `https://www.alliancecolis.com/` : HTTP 200
- `https://www.alliancecolis.com/admin` : HTTP 200
- `https://www.alliancecolis.com/reset-password` : HTTP 200
- Bundle JavaScript public : `/assets/index-DeZG_u6R.js`
- Bundle CSS public : `/assets/index-Ck8GR_gI.css`
- Hash HTML public observé : `54b504590f3c193b4e1343b44c828d074e52393503dc6f1fa77c368c0734c656`

Le domaine public sert correctement un shell SPA. La correspondance exacte entre le bundle public et le commit Cloudflare doit encore être confirmée par l'API ou le dashboard Cloudflare.

## État Supabase observé

- Projet : actif et sain
- PostgreSQL : 17.6.1.111
- Dernière migration Git : `20261021040000_admin_financial_control_p0.sql`
- Dernière migration exposée par Supabase : `20261021031329_admin_financial_control_p0_v3`

### Drift à réconcilier

La version/nom de la migration P0 diffère entre Git et l'historique Supabase. Cela peut provenir d'une application via un nom/version généré, mais ne doit pas être supposé. Il faut comparer le contenu SQL et l'état des fonctions avant toute migration P0.1. Ne pas réappliquer automatiquement la migration P0.

## Contrat financier observé

La table `public.payments` est annotée comme source canonique du statut de paiement du checkout actuel. Elle contient notamment :

- `transaction_reference`
- `amount`
- `status`
- `provider_response`
- `paid_at`
- `order_id`
- `delivery_request_id`

`payment_transactions` et `payment_status_history` existent également et référencent le modèle historique séparé. La réconciliation P0.1 doit donc être additive et préserver les deux contrats jusqu'à décision formelle.

## Advisors Supabase observés

### Sécurité

- 5 tables RLS activées sans policy détectée : tokens QR, payouts différés, comptes de retrait, audit des retraits, demandes de retrait.
- 1 fonction SECURITY DEFINER exécutable par `anon` : `trigger_auto_dispatch_new_delivery()`.
- 54 fonctions SECURITY DEFINER exécutables par `authenticated` ; elles doivent être classées selon leur intention métier avant toute révocation.
- Protection contre les mots de passe compromis Supabase Auth désactivée.

### Performance

- 15 clés étrangères sans index couvrant.
- 51 policies avec réévaluation non optimisée de `auth.*`/`current_setting()`.
- 21 tables d'archives `maintenance_backup` sans clé primaire ; elles sont historiques et ne doivent pas être modifiées sans besoin.

## Règles de suite

1. Ne pas réappliquer la migration P0.
2. Ne pas commencer P0.1 avant comparaison Git/Supabase du contrat financier.
3. Traiter séparément le risque `anon` sur `trigger_auto_dispatch_new_delivery`.
4. Ne pas révoquer en masse les fonctions SECURITY DEFINER : les écrans et RPC existants doivent être cartographiés.
5. Conserver le NO-GO paiement réel.
6. Toute correction backend sera additive, appliquée directement en production selon la gouvernance du projet, puis versionnée dans Git.
