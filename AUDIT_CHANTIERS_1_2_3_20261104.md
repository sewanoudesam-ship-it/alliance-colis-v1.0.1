# Alliance Colis V1 — Audit vérifié des chantiers 1, 2 et 3

**Date :** 4 novembre 2026  
**Projet Supabase :** `cyhegnomrlzdbeepfnia`  
**Dépôt :** `sewanoudesam-ship-it/alliance-colis-v1.0.1`  
**Branche :** `master`  
**Commit contrôlé :** `546cf46543558bac2430f524090dfc4806f9e871`

## Chantier 1 — Payout FeexPay en attente

La demande de retrait `838889b5-c548-462c-853d-288a8adde71d` est toujours `processing` pour **5 000 XOF**. La tentative FeexPay `c86786d4-c61d-4ae2-b53c-d03820184206` est toujours `processing`, avec `attempt_count = 1`, sans `provider_reference`. Aucun second payout n’a été créé et aucun renvoi n’a été effectué pendant cet audit.

La cause technique de l’erreur `admin_required` a été isolée : la fonction Edge passait bien l’identifiant de l’administrateur, mais la fonction SQL de finalisation déployée n’acceptait pas correctement ce contexte `SECURITY DEFINER/service_role`. Le correctif versionné `20261104011500_fix_payout_finalize_admin_authorization.sql` est maintenant appliqué dans Supabase. Les privilèges vérifiés sont : `anon = false`, `authenticated = false`, `service_role = true` pour la RPC de finalisation.

**Résultat :** le blocage d’autorisation est corrigé, mais le statut fournisseur FeexPay n’est pas encore certifié dans cette session car la tentative n’a pas été renvoyée et aucune référence fournisseur n’est enregistrée. L’action sûre suivante est un clic manuel sur le rapprochement avec le compte administrateur : cette opération doit consulter FeexPay, puis finaliser `successful`, `failed` ou `reconciliation_pending` sans créer de nouvel envoi.

## Chantier 2 — Publication Cloudflare Pages

Cloudflare Pages confirme le projet `alliance-colis-v1-0-1`, connecté au dépôt GitHub attendu, avec :

- branche de production : `master` ;
- racine de build : `/frontend` ;
- commande : `npm run build` ;
- sortie : `dist` ;
- déploiement de production : `ea49db34-87bd-4d18-a0fc-6555fa8fefb7` ;
- commit du déploiement : `546cf46543558bac2430f524090dfc4806f9e871` ;
- build et déploiement Cloudflare : `success` ;
- domaine : `alliancecolis.com` et alias associés.

Le build local du même commit passe avec succès. Le bundle public contient bien les marqueurs des fonctions attendues : analytics, GPS, QR, Finance et Rapprochement. Le nom de chunk public peut différer du chunk local (`AdminApp-Sqt5-YAp.js` contre `AdminApp-B5L7DOks.js`) sans invalider le contrôle : la preuve de référence est le `commit_hash` du déploiement Cloudflare, qui correspond exactement au commit master contrôlé.

**Résultat :** chantier 2 validé. Aucun redéploiement supplémentaire n’est nécessaire.

## Chantier 3 — Recette E2E avec quatre comptes

La recette complète n’a pas été simulée avec de faux comptes pendant cet audit, conformément à la décision de la réaliser avec les comptes réels. Le code, le schéma et les fonctions nécessaires sont présents, mais la certification métier reste ouverte tant que les quatre rôles n’ont pas exécuté le parcours réel :

1. administrateur : contrôle KYC, préparation et dispatch ;
2. vendeur : catalogue approuvé, préparation et remise ;
3. coursier : présence en ligne, offre, acceptation, GPS et étapes de livraison ;
4. client : panier, paiement FeexPay, suivi, QR/code manuel et confirmation finale.

Le parcours doit conserver les preuves suivantes : identifiant de commande, identifiant de paiement, statut webhook, livraison créée, offre acceptée, événements GPS, code/QR de confirmation et écriture wallet coursier. Une commande ou un payout ambigu ne doit jamais être rejoué automatiquement.

**Résultat :** recette prête mais non certifiée. Le statut commercial reste **NO-GO** jusqu’à l’exécution réelle et à la conservation des preuves.

## Conclusion

- **Chantier 1 :** correctif d’autorisation appliqué ; payout toujours en attente, aucun renvoi ; rapprochement manuel FeexPay encore requis.
- **Chantier 2 :** validé ; Cloudflare sert le commit `546cf46` avec build réussi.
- **Chantier 3 :** prêt pour la recette réelle, non encore validé.
- **V1 Live :** reste **NO-GO commercial** tant que le payout n’est pas réconcilié et que le cycle authentifié complet n’est pas validé avec les quatre comptes réels.
