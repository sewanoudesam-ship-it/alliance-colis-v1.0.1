# Plan — Alliance Colis V1/V1.1

## Décisions d’implémentation

La feuille de route du 23 octobre 2026 reste la référence. Le développement et les tests avec l’argent fictif FeexPay Sandbox sont autorisés et doivent avancer. Le statut NO-GO concerne uniquement l’ouverture de l’argent réel Live tant que la certification FeexPay, les scénarios L1/L2/L3, le pilote Android GPS/dispatch, les mesures PWA et les runbooks de rollback ne sont pas prouvés.

Les travaux sont séparés en lots indépendants :

1. **P0 sécurité et cohérence** : conserver les privilèges de devis Mapbox déjà corrigés, auditer les ACL et ne pas toucher aux secrets ni aux workflows financiers sans preuve.
2. **P1 opérations** : rendre la console administrateur exploitable pour contrôler KYC, boutiques, produits, utilisateurs, commandes, livraisons, dispatch et blocages logistiques.
3. **P1 observabilité** : ajouter un rafraîchissement automatique contrôlé toutes les 30 secondes, l’heure de dernière synchronisation et des messages d’erreur explicites, sans inventer de métriques non disponibles.
4. **P2 Lot A** : implémenter réclamations et service client uniquement après validation des tables, RLS et workflow de statuts existants.
5. **P2 Lot B** : implémenter avis et modération uniquement après validation du modèle d’expérience et de la preuve d’achat/livraison.
6. **P2 Lot C** : ne pas développer ni activer le parrainage rémunéré avant validation écrite des décisions comptables listées dans la feuille de route.

## Design admin retenu

- **Mouvement** : console d’opérations logistiques professionnelle, dense mais lisible, inspirée des back-offices de paiement et de dispatch ; pas de gros boutons décoratifs.
- **Principes** : hiérarchie claire, actions dangereuses séparées, état réel toujours visible, priorité aux blocages et à la traçabilité.
- **Palette** : indigo nuit pour la navigation et la confiance, ivoire pour la surface de travail, orange Alliance Colis pour les actions principales, rouge réservé aux actions irréversibles.
- **Layout** : shell admin pleine largeur avec barre supérieure compacte, menu hamburger latéral dépliable, sections et sous-sections repliables, contenu principal responsive.
- **Signature** : badges d’état, compteurs de file, barre de dernière synchronisation et panneaux opérationnels compacts.
- **Interaction** : les rubriques se déplient sans perdre l’onglet actif ; les actions de mutation restent confirmables et non ambiguës ; le rafraîchissement automatique est visible et suspendable en cas d’erreur.
- **Animation** : transitions courtes uniquement pour le drawer et les panneaux ; respect de `prefers-reduced-motion`.
- **Typographie** : Space Grotesk pour les titres et Inter pour les données et contrôles.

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
