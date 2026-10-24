# TODO — Alliance Colis V1/V1.1

## Console administrateur professionnelle

- [ ] Remplacer les onglets horizontaux par un shell admin responsive avec bouton hamburger, sections dépliables et sous-rubriques : Vue d’ensemble, Opérations, Catalogue, Comptes et conformité, Finance en lecture contrôlée, Support et Paramètres.
- [ ] Conserver les fonctionnalités existantes : KYC, boutiques, produits, utilisateurs, commandes, livraisons, auto-dispatch et assignation manuelle.
- [ ] Afficher clairement l’état de synchronisation, l’heure du dernier rafraîchissement, les erreurs de chargement et la possibilité de réessayer.
- [ ] Rafraîchir les données opérationnelles toutes les 30 secondes sans créer de double requête concurrente et sans effacer un état d’action en cours.
- [ ] Afficher uniquement des indicateurs calculés à partir des données réellement chargées et signaler leur périmètre.

## P0 sécurité et argent

- [ ] Certifier FeexPay Payin Sandbox pour succès, refus, annulation, timeout, webhook rejoué, montant incohérent, référence absente et fulfillment unique.
- [ ] Certifier FeexPay Payout Sandbox avec secret webhook, rejet sans secret, idempotence, reversal et rapprochement wallet.
- [ ] Maintenir le statut NO-GO uniquement pour l’argent réel Live tant que les preuves E2E et le pilote contrôlé ne sont pas disponibles.

## P1 opérations GPS et dispatch

- [ ] Recetter avec deux coursiers de test sur Android réel : présence, précision, fraîcheur, exclusion du coursier occupé, offre la plus proche, expiration à 180 secondes et rotation.
- [ ] Vérifier navigation live, recalcul Mapbox, perte temporaire du GPS, reprise et refus de permission.
- [ ] Certifier les parcours L1, L2 et L3 sans correction manuelle de base de données.

## Lot A — Réclamations

- [ ] Valider le schéma réel de `support_tickets`, `support_messages` et `support_history`.
- [ ] Implémenter les RPC serveur, RLS, notes internes, historique, pièces jointes privées et SLA.
- [ ] Ajouter l’écran client de création/suivi et la console admin de recherche/affectation/statut.
- [ ] Ne jamais déclencher un remboursement depuis le frontend.

## Lot B — Avis

- [ ] Valider le modèle de relation produit, boutique, vendeur ou livraison.
- [ ] Implémenter la preuve d’achat/livraison, l’anti-doublon, le signalement et la modération historisée.
- [ ] Ajouter les écrans client et la console de modération admin.

## Lot C — Parrainage

- [ ] Obtenir les décisions écrites sur commission acquise, éligibilité, validation admin, annulation source, perte de rôle, plafond, fuseau et clôture.
- [ ] Concevoir les tables et invariants financiers.
- [ ] Ne rien appliquer avant validation comptable.

## Exploitation

- [ ] Formaliser rollback Cloudflare et restauration Supabase.
- [ ] Conserver commit, migration, CI, fonctions Edge, logs et preuve de recette pour chaque déploiement.
- [ ] Mesurer le panier, checkout, marketplace, dashboard coursier et dashboard admin sur Android réel.
