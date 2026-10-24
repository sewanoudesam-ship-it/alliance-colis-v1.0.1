# Plan — Alliance Colis V1/V1.1

## Décisions d’implémentation

La feuille de route du 23 octobre 2026 reste la référence. Le développement et les tests avec l’argent fictif FeexPay Sandbox sont autorisés et doivent avancer. Le statut NO-GO concerne uniquement l’ouverture de l’argent réel Live tant que la certification FeexPay, les scénarios L1/L2/L3, le pilote Android GPS/dispatch, les mesures PWA et les runbooks de rollback ne sont pas prouvés.

Les travaux sont séparés en lots indépendants :

1. **P0 sécurité et cohérence** : conserver les privilèges de devis Mapbox déjà corrigés, auditer les ACL et ne pas toucher aux secrets ni aux workflows financiers sans preuve.
2. **P1 opérations** : rendre la console administrateur exploitable pour contrôler KYC, boutiques, produits, utilisateurs, commandes, livraisons, dispatch et blocages logistiques.
3. **P1 observabilité** : ajouter un rafraîchissement automatique contrôlé toutes les 30 secondes, l’heure de dernière synchronisation et des messages d’erreur explicites, sans inventer de métriques non disponibles.
4. **P2 Lot A** : implémenter réclamations et service client uniquement après validation des tables, RLS et workflow de statuts existants.
5. **P2 Lot B** : le socle avis et la modération serveur sont fondés ; l’écran client après livraison et la console de modération complète restent à finaliser.
6. **P2 Lot C** : les décisions comptables sont validées et le Lot R0 de fondation du parrainage est appliqué en Sandbox ; aucune campagne ni rémunération n’est active.

## Design admin retenu

- **Mouvement** : console d’opérations logistiques professionnelle, dense mais lisible, inspirée des back-offices de paiement et de dispatch ; pas de gros boutons décoratifs.
- **Principes** : hiérarchie claire, actions dangereuses séparées, état réel toujours visible, priorité aux blocages et à la traçabilité.
- **Palette** : indigo nuit pour la navigation et la confiance, ivoire pour la surface de travail, orange Alliance Colis pour les actions principales, rouge réservé aux actions irréversibles.
- **Layout** : shell admin pleine largeur avec barre supérieure compacte, menu hamburger latéral dépliable, sections et sous-sections repliables, contenu principal responsive.
- **Signature** : badges d’état, compteurs de file, barre de dernière synchronisation et panneaux opérationnels compacts.
- **Interaction** : les rubriques se déplient sans perdre l’onglet actif ; les actions de mutation restent confirmables et non ambiguës ; le rafraîchissement automatique est visible et suspendable en cas d’erreur.
- **Animation** : transitions courtes uniquement pour le drawer et les panneaux ; respect de `prefers-reduced-motion`.
- **Typographie** : Space Grotesk pour les titres et Inter pour les données et contrôles.

## État livré au 24 octobre 2026

- **PR #71 — Console admin** : navigation avec hamburger, rubriques dépliables, rafraîchissement analytics à 30 secondes et shell opérationnel fusionnés dans `master`.
- **PR #72 — Support/Avis** : tickets, messages, historique, notes internes protégées, RLS, RPC et écran Support client/admin fusionnés dans `master`.
- **PR #73 — Parrainage R0** : campagnes, relations, ledger append-only, événements, créances, anomalies, règles 2 %/5 filleuls/idempotence et RPC sécurisées fusionnés dans `master` et appliqués dans Supabase Sandbox.
- **Aucune campagne active et aucun bonus** : la fondation financière est inactive par défaut et aucun wallet n’a été modifié.
- **Tests réels encore nécessaires** : recettes Android GPS/dispatch, scénarios FeexPay Sandbox, écran Avis après livraison, activation contrôlée d’une campagne de parrainage et tests de compensation.

## Structure

- `frontend/src/AdminApp.tsx` : protection admin et shell global.
- `frontend/src/components/admin/AdminDashboard.tsx` : orchestration des données et des actions métier.
- `frontend/src/components/admin/AdminNavigation.tsx` : navigation latérale, sections et sélection d’onglet.
- `frontend/src/components/admin/AdminOverview.tsx` : indicateurs et file opérationnelle.
- `frontend/src/services/` : appels Supabase et RPC existants, sans logique financière côté navigateur.
- `supabase/migrations/` : DDL, ACL et RLS versionnés avant consommation frontend.

## Contraintes

- Aucun changement direct non versionné sur les données métier.
- Aucun nouveau privilège API large.
- Aucun écran ne doit afficher une métrique calculée à partir d’un échantillon sans le signaler.
- Les lots financiers peuvent être développés et testés en Sandbox ; leur activation Live reste séparée et bloquée tant que les critères de sortie ne sont pas prouvés.
- Toute activation financière ultérieure doit être précédée d’une recette Sandbox, d’une vérification des écritures append-only et d’un plan de rollback documenté.
