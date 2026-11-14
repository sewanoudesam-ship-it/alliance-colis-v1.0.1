# TODO — Alliance Colis V1/V1.1

## Design premium livré

- [x] Le client, le coursier, le vendeur/livreur et l’administration partagent une direction visuelle premium cohérente, sans modifier leurs flux métier.
- [x] Les boutons primaires, secondaires, danger, ghost, petits formats, états hover, pressé, disabled et focus sont visuellement hiérarchisés et accessibles.
- [x] Les cartes, listes, KPI, badges et formulaires ont des surfaces, espacements, bordures et ombres cohérents sur mobile et desktop.
- [x] Les dashboards client, coursier, vendeur/livreur et admin disposent d’une enveloppe visuelle de rôle adaptée.
- [x] La navigation admin desktop conserve sa sidebar et la navigation mobile conserve son drawer sans duplication métier.
- [x] Le sticker animé de succès paiement reste visible et conserve le respect de `prefers-reduced-motion`.
- [x] Les responsive breakpoints restent utilisables sur téléphone, tablette et grand écran.
- [x] Le lint frontend passe.
- [x] Le build frontend de production passe.
- [ ] Le déploiement Cloudflare/production doit être vérifié visuellement après publication du commit `master`.

## Espace vendeur — commandes prioritaires

- [x] Ouvrir l’espace vendeur sur l’écran Commandes plutôt que Produits.
- [x] Présenter Commandes comme action primaire avec résumé « à traiter / terminées / total affiché ».
- [x] Séparer Produits et Portefeuille comme espaces secondaires sans modifier leurs services métier.
- [x] Regrouper boutique et localisation dans un espace Paramètres dédié.
- [x] Adapter la navigation au mobile Android avec une hiérarchie verticale lisible.
- [x] Masquer la barre basse client dans l’espace professionnel vendeur et coursier.
- [x] Réserver le changement d’espace au menu hamburger, sans mélange des parcours client et professionnel.
- [ ] Vérifier visuellement sur Android réel le nouveau cockpit vendeur et confirmer le commit public servi.

## Intégrité des ventes finalisées — P0

- [x] Interdire côté serveur toute modification vendeur après `served`, départ colis, livraison, terminaison, remboursement ou annulation.
- [x] Rendre l’état `served` terminal pour le vendeur; les corrections passent par l’administration et restent auditées.
- [x] Bloquer l’édition, le masquage et la suppression vendeur d’un produit ayant une vente finalisée.
- [x] Désactiver visuellement les contrôles de fulfillment verrouillés dans l’espace vendeur.
- [ ] Ajouter un scénario de recette négatif avec tentative de rejouer une ancienne mutation vendeur après livraison.

## Pôle digital V1 — Fichiers téléchargeables

- [ ] Séparer les produits digitaux des produits physiques dans le modèle de données et les écrans.
- [ ] Permettre au vendeur de créer un fichier digital avec nom, catégorie, description, prix, prix promotionnel facultatif et couverture.
- [ ] Accepter les fichiers PDF, images, ZIP, MP3 et formats numériques autorisés avec validation serveur de taille, extension et MIME.
- [ ] Stocker les livrables dans un bucket privé sans URL publique permanente.
- [ ] Créer une commande digitale distincte après paiement confirmé, sans stock physique ni course de livraison.
- [ ] Délivrer les fichiers de manière atomique et idempotente uniquement après confirmation serveur du paiement.
- [ ] Afficher les achats digitaux et les fichiers disponibles dans l’espace client.
- [ ] Générer des URLs signées temporaires et journaliser chaque téléchargement.
- [ ] Révoquer l’accès après remboursement ou annulation selon la décision serveur/admin.
- [ ] Ajouter les contrôles d’administration et les journaux nécessaires à la réconciliation des ventes digitales.

## Console administrateur professionnelle

- [x] Remplacer les onglets horizontaux par un shell admin responsive avec bouton hamburger, sections dépliables et sous-rubriques : Vue d’ensemble, Opérations, Catalogue, Comptes et conformité, Finance en lecture contrôlée, Support et Paramètres.
- [ ] Conserver les fonctionnalités existantes : KYC, boutiques, produits, utilisateurs, commandes, livraisons, auto-dispatch et assignation manuelle.
- [ ] Afficher clairement l’état de synchronisation, l’heure du dernier rafraîchissement, les erreurs de chargement et la possibilité de réessayer.
- [x] Rafraîchir les analytics admin toutes les 30 secondes sans créer de double requête concurrente et sans effacer un état d’action en cours.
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

- [x] Valider le schéma réel de `support_tickets`, `support_messages` et `support_history`.
- [x] Implémenter les RPC serveur, RLS, notes internes et historique. Les pièces jointes privées et SLA restent à compléter.
- [x] Ajouter l’écran client de création/suivi et la console admin de recherche/affectation/statut.
- [ ] Ne jamais déclencher un remboursement depuis le frontend.

## Lot B — Avis

- [x] Valider le modèle de relation produit, boutique, vendeur ou livraison côté base.
- [x] Implémenter la preuve d’achat/livraison et l’anti-doublon côté RPC. Le signalement et la modération historisée complète restent à compléter.
- [ ] Ajouter l’écran client après livraison et la console de modération admin.

## Lot C — Parrainage

- [x] Obtenir et verrouiller les décisions écrites sur commission acquise, validation automatique, annulation source, compensation et créance.
- [x] Concevoir et appliquer en Sandbox les tables et invariants financiers du Lot R0.
- [ ] Brancher le calcul sur l’événement serveur exact de commission acquise, sans activer de campagne avant recette.
- [ ] Implémenter les compensations futures, créances et décisions administratives avec tests SQL positifs/négatifs.
- [ ] Créer une campagne Sandbox de test uniquement après validation du scénario E2E.

## Exploitation

- [ ] Formaliser rollback Cloudflare et restauration Supabase.
- [ ] Conserver commit, migration, CI, fonctions Edge, logs et preuve de recette pour chaque déploiement.
- [ ] Mesurer le panier, checkout, marketplace, dashboard coursier et dashboard admin sur Android réel.


## Lot R2 — visibilité et programmation du parrainage

- [ ] Le programme de parrainage est visible uniquement dans l’espace client ; il disparaît totalement des comptes `seller`, `seller_pending`, `courier` et `courier_pending`, y compris lorsqu’une URL de section est saisie manuellement.
- [ ] Lorsqu’aucune campagne serveur n’est actuellement ouverte, aucun bouton, écran, code d’invitation, bonus ou lien de parrainage n’est présenté dans les espaces opérationnels non concernés.
- [ ] Une campagne `active` n’est opérationnelle que lorsque `starts_at <= now()` et que `closes_at` est nul ou strictement supérieur à `now()` selon l’horloge PostgreSQL ; une campagne future ne génère ni code, ni relation, ni bonus.
- [ ] Le dashboard administrateur affiche un calendrier et une heure de début ainsi qu’un calendrier et une heure de fin, avec le fuseau `Africa/Abidjan` clairement indiqué et une validation empêchant une fin antérieure au début.
- [ ] La désactivation/clôture d’une campagne la retire immédiatement de la visibilité opérationnelle sans supprimer les relations, le ledger, les événements, les créances ou les anomalies historiques.
- [ ] Le calcul financier reste serveur, idempotent sur `source_commission_id`, limité à 2 % et cinq filleuls directs, sans dépendre de l’horloge ou de montants fournis par le navigateur.

## Lot R2 — visibilité et programmation du parrainage

- [ ] Le programme de parrainage est visible uniquement dans l’espace client ; il disparaît totalement des comptes `seller`, `seller_pending`, `courier` et `courier_pending`, y compris lorsqu’une URL de section est saisie manuellement.
- [ ] Lorsqu’aucune campagne serveur n’est actuellement ouverte, aucun bouton, écran, code d’invitation, bonus ou lien de parrainage n’est présenté dans les espaces opérationnels non concernés.
- [ ] Une campagne `active` n’est opérationnelle que lorsque `starts_at <= now()` et que `closes_at` est nul ou strictement supérieur à `now()` selon l’horloge PostgreSQL ; une campagne future ne génère ni code, ni relation, ni bonus.
- [ ] Le dashboard administrateur affiche un calendrier et une heure de début ainsi qu’un calendrier et une heure de fin, avec le fuseau `Africa/Abidjan` clairement indiqué et une validation empêchant une fin antérieure au début.
- [ ] La désactivation/clôture d’une campagne la retire immédiatement de la visibilité opérationnelle sans supprimer les relations, le ledger, les événements, les créances ou les anomalies historiques.
- [ ] Le calcul financier reste serveur, idempotent sur `source_commission_id`, limité à 2 % et cinq filleuls directs, sans dépendre de l’horloge ou de montants fournis par le navigateur.

## Lot R3 — création unique et activation différée

- [ ] La section de création produit une seule campagne ouverte à la fois ; une campagne `draft` ou `active` empêche toute nouvelle création jusqu’à sa clôture.
- [ ] La création enregistre d’abord la campagne en `draft`, sans rendre le programme visible ni générer de bonus.
- [ ] Une campagne `draft` dont la date de début est encore future affiche un bouton **Activer** dédié.
- [ ] L’activation est exécutée par un RPC serveur qui vérifie l’administration, la date future selon `now()` et l’absence d’une autre campagne ouverte.
- [ ] L’activation ne recrée pas la campagne et ne modifie ni son code, ni son nom, ni ses dates, ni les règles financières.
- [ ] Une campagne dont la date de début est passée ne peut pas être activée ; elle peut être archivée/clôturée sans supprimer son historique.

## Lot R4 — notifications de lancement

- [ ] Lorsqu’un administrateur active une campagne, une notification in-app est créée automatiquement pour chaque vendeur et coursier actif.
- [ ] La notification réutilise le canal realtime et le push Web existants ; elle ne donne pas accès à une section de parrainage aux vendeurs/coursiers.
- [ ] La notification est idempotente par utilisateur et campagne et ne doit pas être dupliquée lors d’une nouvelle tentative technique.

## Boucle Mapbox — 8 novembre 2026

- [ ] Remplacer les cartes Leaflet/OpenStreetMap par Mapbox GL JS.
- [ ] Ajouter marqueur rouge, cercle 3 km et clamp tactile.
- [ ] Remplacer HERE Discover par Mapbox Geocoding structuré.
- [ ] Refuser les résultats d’adresse trop larges.
- [ ] Ajouter la garde serveur 3 km au devis marketplace.
- [ ] Ajouter la garde SQL à la consommation du devis.
- [ ] Valider lint, type-check et build sous Node 24.
- [ ] Réconcilier les migrations Supabase du 7–8 novembre avant fusion.


## Alliance Colis Digital — vague 1 D1

- [ ] Créer les tables Digital isolées des commandes physiques.
- [ ] Garantir par RLS qu’un client ne lit que ses commandes et achats numériques.
- [ ] Garantir par RLS qu’un vendeur ne gère que ses produits et sa boutique.
- [ ] Créer les buckets privés `digital-files` et `digital-previews` sans modifier les buckets physiques.
- [ ] Bloquer les écritures directes client sur achats, téléchargements, finances et payouts.
- [ ] Préparer l’idempotence par contraintes uniques.
- [ ] Appliquer et vérifier la migration D1 uniquement dans Supabase Sandbox.

## Alliance Colis Digital — vague 2 upload sécurisé et aperçus

- [x] Exposer une initialisation d’upload signée uniquement pour le vendeur propriétaire d’un produit `draft` ou `pending_review`.
- [x] Limiter les fichiers à 50 MiB et à une liste MIME explicite.
- [x] Finaliser uniquement un chemin appartenant au produit demandé.
- [x] Vérifier la taille réellement téléchargée, la signature PDF et l’empreinte SHA-256 optionnelle.
- [x] Enregistrer les métadonnées dans `digital_product_files` sans exposer la clé service.
- [x] Générer un aperçu PDF privé de deux pages exactement pour les PDF de deux pages ou plus.
- [x] Rendre les appels Edge protégés par JWT et tester les requêtes sans authentification.
- [ ] Ajouter l’écran vendeur d’upload et l’appel client de l’URL signée.
- [ ] Ajouter une recette avec un vrai PDF Sandbox, un PDF d’une page, un faux PDF, un fichier trop volumineux et un hash erroné.

## Alliance Colis Digital — vague 3 interface vendeur

- [x] Ajouter l’onglet vendeur `Digital` sans modifier les onglets commandes, produits physiques, portefeuille et paramètres.
- [x] Permettre la création d’un brouillon Digital avec titre, description, prix et type de fichier.
- [x] Connecter l’écran vendeur à l’URL d’upload signée, au Storage privé et à la finalisation serveur SHA-256.
- [x] Afficher les statuts du catalogue et la présence du fichier courant.
- [x] Afficher dans l’interface vendeur l’aperçu PDF signé des pages 1–2, sans exposer le fichier original.
- [x] Ajouter une fonction Edge JWT qui délivre l’URL d’aperçu uniquement au propriétaire du produit.
- [x] Conserver explicitement la V1 sans streaming et sans achat Digital.
- [ ] Ajouter les contrôles administrateur de validation, suspension et archivage Digital.
- [ ] Réaliser la recette Sandbox avec un vrai compte vendeur et les cas négatifs d’upload.

## Alliance Colis Digital — vague 4 console administrateur

- [x] Ajouter la rubrique dépliable « Produits Digital » dans la navigation administrateur.
- [x] Réserver la liste et les mutations à un profil actif avec rôle `admin`, côté route et côté Edge Function.
- [x] Lister le statut, le vendeur, le fichier courant, la taille du fichier et l’aperçu PDF.
- [x] Autoriser la validation `pending_review → published`.
- [x] Autoriser le refus `pending_review → rejected` avec motif obligatoire.
- [x] Autoriser la suspension d’un produit publié avec motif obligatoire.
- [x] Autoriser la remise en publication d’un produit suspendu.
- [x] Autoriser l’archivage avec motif obligatoire.
- [x] Conserver chaque décision dans un historique serveur non lisible directement par les utilisateurs authentifiés.
- [x] Notifier le vendeur après la décision, avec retour explicite si la notification n’est pas confirmée.
- [x] Appliquer la migration additive dans Sandbox et déployer `admin-digital-products`.
- [ ] Tester le flux avec un compte administrateur réel et un produit `pending_review`.
- [ ] Ajouter ultérieurement la pagination et les filtres avancés si le volume Digital augmente.
