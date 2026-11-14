# Plan — Alliance Colis V1/V1.1 et refonte design premium

## Référence produit et contraintes

La feuille de route du 23 octobre 2026 reste la référence. Le développement et les tests avec l’argent fictif FeexPay Sandbox sont autorisés et doivent avancer. Le statut NO-GO concerne uniquement l’ouverture de l’argent réel Live tant que la certification FeexPay, les scénarios L1/L2/L3, le pilote Android GPS/dispatch, les mesures PWA et les runbooks de rollback ne sont pas prouvés.

Les lots métier restent indépendants : sécurité et cohérence P0, console admin et opérations P1, observabilité P1, réclamations Lot A, avis Lot B et parrainage Lot C. Aucun changement design ne doit modifier les services Supabase, les statuts métier, les appels FeexPay/Mapbox, les RLS ou les règles financières.

## État métier déjà livré au 24 octobre 2026

- La console admin avec navigation responsive, rubriques dépliables, analytics et shell opérationnel est fusionnée dans `master`.
- Le support et les avis disposent d’une base serveur, de RLS, de RPC et d’écrans dédiés selon les lots déjà fusionnés.
- La fondation du parrainage R0 est présente en Sandbox, sans campagne active et sans bonus versé.
- Les recettes Android GPS/dispatch, les scénarios FeexPay Sandbox, l’écran Avis après livraison, l’activation contrôlée d’une campagne et les tests de compensation restent à exécuter.

## Direction design retenue : Premium logistics editorial

### Trois pistes évaluées

- **Premium logistics editorial** — probabilité 0,07 : cockpit opérationnel inspiré des maisons de livraison premium, avec ivoire chaud, encre nuit, orange signature et données très lisibles.
- **Neo-commerce radiant** — probabilité 0,04 : interface plus lumineuse, plus colorée, centrée sur la marketplace et les cartes produits.
- **Quiet glass operations** — probabilité 0,08 : surfaces translucides, bleu froid et ambiance SaaS plus neutre.

La direction retenue est **Premium logistics editorial**.

### Design Movement

Un croisement entre l’éditorial premium, le design de cockpit logistique et les codes de signalétique postale contemporaine : peu d’effets décoratifs, beaucoup de hiérarchie, des actions évidentes et une identité orange/noir immédiatement reconnaissable.

### Principes

1. **Clarté opérationnelle** : une action primaire par bloc, statuts lisibles, informations secondaires atténuées.
2. **Densité maîtrisée** : plus d’air dans les dashboards, cartes structurées et meilleure lecture desktop sans perdre le mobile.
3. **Confiance** : paiements, livraison, GPS et wallet affichés comme des signaux fiables, jamais comme des décorations.
4. **Signature locale** : orange Alliance Colis, motif diagonal discret et micro-détails inspirés de l’étiquette colis.

### Palette, layout et composants

L’ivoire est la toile de fond chaleureuse. L’encre nuit porte la navigation et les décisions importantes. L’orange `#F06A18` est la couleur propriétaire des actions et de la progression. Le vert menthe confirme les événements réussis ; le bleu est réservé à l’information et au GPS.

Les espaces professionnels adoptent un workspace en deux niveaux : barre d’identité compacte, puis sections organisées en cartes et rails horizontaux. L’admin conserve sa sidebar desktop et son drawer mobile. Client, vendeur et coursier utilisent des onglets segmentés et des blocs d’action empilés sur mobile.

Les signatures visuelles sont un halo orange léger autour des surfaces actives, des badges avec point lumineux, des boutons avec profondeur courte et une bande diagonale Alliance Colis réservée aux headers et confirmations.

### Interaction et animation

Chaque interaction donne un retour tactile : survol discret, pression courte, loading visible et focus accessible. Transitions de 160–240 ms sur transform, opacity, border-color et box-shadow. Les succès conservent le sticker animé existant. Toutes les animations respectent `prefers-reduced-motion`.

### Typographie et voix

Space Grotesk est utilisé pour les titres et chiffres ; Inter pour les données et contrôles. Les CTA restent directs : « Lancer la livraison », « Confirmer la préparation », « Voir le suivi ». Les microcopies sont sobres : « Tout est prêt pour la prochaine étape. » et « Votre position est synchronisée. »

## Implémentation design

- `frontend/src/index.css` porte le système de design premium global : couleurs, surfaces, boutons, badges, formulaires, cartes, listes, onglets et responsive.
- `frontend/src/AdminApp.tsx`, `frontend/src/PublicApp.tsx`, `frontend/src/components/layout/RoleRouter.tsx`, `frontend/src/components/courier/CourierDashboard.tsx` et `frontend/src/components/seller/SellerDashboard.tsx` portent uniquement des enveloppes CSS de rôle.
- Aucun service métier ni aucune mutation financière n’est dupliqué dans le frontend.
- Le lint et le build frontend doivent rester verts avant chaque publication.

## Refonte UX vendeur — commandes en priorité

L’espace vendeur adopte une architecture opérationnelle à deux niveaux : les **Commandes** deviennent l’écran d’entrée et l’action principale; **Produits**, **Portefeuille** et **Paramètres** sont des espaces secondaires. La boutique et sa localisation ne sont plus mélangées à la navigation métier quotidienne : elles sont regroupées dans Paramètres.

La navigation principale utilise une carte d’action sombre pour Commandes, un compteur de commandes chargées et une navigation secondaire compacte. L’écran Commandes affiche un résumé « à traiter / terminées / total affiché » avant les cartes de commande. Le mobile conserve une hiérarchie verticale lisible, avec trois accès secondaires compacts et sans changement des contrats backend, des statuts, des RPC ou des règles financières.

Le shell applicatif distingue aussi explicitement `customer` et `professional`. Dans l’espace professionnel, la barre basse client et les entrées de parcours client ne sont pas rendues. Le changement d’espace se fait uniquement depuis le menu hamburger via « Espace client » ou « Espace vendeur/coursier ».

Les états de fulfillment `served` et les commandes ayant quitté la préparation sont des états protégés. Une RPC vendeur ne peut plus réécrire une ligne servie, expédiée, livrée, terminée, remboursée ou annulée. Les produits ayant une vente finalisée ne peuvent plus être édités, masqués ou supprimés par le vendeur; toute correction exceptionnelle relève d’un workflow administrateur audité.

## Pôle produits digitaux — V1 Fichiers

Le pôle digital V1 est limité aux fichiers téléchargeables, sans cours, licences, bundles, coaching ni communauté. Il est séparé du catalogue physique par un modèle dédié : `digital_products`, `digital_product_files`, `digital_orders` et `digital_download_logs`. Le catalogue physique conserve son stock, sa livraison et son fulfillment; le catalogue digital utilise une délivrance après paiement confirmé.

Les vendeurs créent un produit digital avec nom, catégorie, description, prix, prix promotionnel facultatif, couverture, statut et un à plusieurs fichiers privés. Les fichiers sont stockés dans un bucket privé; aucune URL publique permanente n’est exposée. Le serveur vérifie le propriétaire vendeur, la taille, le MIME autorisé et l’extension avant de créer le livrable.

Le paiement digital réutilise le parcours FeexPay existant mais produit une commande digitale séparée. La délivrance est atomique et idempotente après confirmation serveur. Le client voit ses achats digitaux dans Suivi et obtient une URL signée temporaire. Chaque génération de téléchargement est journalisée. Une commande remboursée ou annulée ne donne plus accès au fichier.

Le design reprend Alliance Colis : cockpit vendeur professionnel, cartes compactes, statut explicite et navigation client séparée. L’expérience digitale ajoute une fiche produit orientée téléchargement, un espace « Mes fichiers » et un état visible « paiement confirmé / téléchargement disponible ».

## Structure métier

- `frontend/src/AdminApp.tsx` : protection admin et shell global.
- `frontend/src/components/admin/AdminDashboard.tsx` : orchestration des données et actions métier.
- `frontend/src/components/admin/AdminNavigation.tsx` et `AdminOverview.tsx` : navigation et indicateurs admin.
- `frontend/src/services/` : appels Supabase et RPC existants, sans logique financière côté navigateur.
- `supabase/migrations/` : DDL, ACL et RLS versionnés avant consommation frontend.

## Contraintes de sécurité et de livraison

- Aucun changement direct non versionné sur les données métier.
- Aucun nouveau privilège API large.
- Aucune métrique calculée à partir d’un échantillon sans le signaler.
- Les lots financiers peuvent être développés et testés en Sandbox ; leur activation Live reste séparée et bloquée tant que les critères de sortie ne sont pas prouvés.
- Toute activation financière ultérieure doit être précédée d’une recette Sandbox, d’une vérification des écritures append-only et d’un plan de rollback documenté.


## Règles métier du programme de parrainage — lot R2

Le programme de parrainage est une fonctionnalité réservée à l’espace client. Les comptes ayant pour rôle primaire `seller`, `seller_pending`, `courier` ou `courier_pending` ne doivent jamais voir son entrée de menu, son écran, son lien ou ses données, même si une URL de navigation est saisie manuellement. Le backend ne doit exposer comme campagne opérationnelle qu’une campagne `active` dont `starts_at <= now()` et dont `closes_at` est nul ou strictement supérieur à `now()`.

L’administration peut programmer une campagne avec un calendrier et une heure de début et de fin. Les valeurs sont converties en `timestamptz` avec le fuseau explicite `Africa/Abidjan` (UTC en Côte d’Ivoire), puis la base décide de l’état temporel avec son horloge serveur. Une campagne future reste enregistrée mais ne crée aucun code, aucune relation et aucun bonus. Une campagne clôturée disparaît immédiatement de la visibilité opérationnelle ; les écritures historiques restent conservées pour l’audit financier.

Le calcul financier reste exclusivement serveur : bonus fixe de 2 %, plafond de cinq filleuls directs, idempotence sur `source_commission_id`, ledger append-only et aucune rémunération calculée à partir de l’horloge ou d’un montant fourni par le navigateur.

## Règles métier du programme de parrainage — lot R2

Le programme de parrainage est une fonctionnalité réservée à l’espace client. Les comptes ayant pour rôle primaire `seller`, `seller_pending`, `courier` ou `courier_pending` ne doivent jamais voir son entrée de menu, son écran, son lien ou ses données, même si une URL de navigation est saisie manuellement. Le backend ne doit exposer comme campagne opérationnelle qu’une campagne `active` dont `starts_at <= now()` et dont `closes_at` est nul ou strictement supérieur à `now()`.

L’administration peut programmer une campagne avec un calendrier et une heure de début et de fin. Les valeurs sont converties en `timestamptz` avec le fuseau explicite `Africa/Abidjan` (UTC en Côte d’Ivoire), puis la base décide de l’état temporel avec son horloge serveur. Une campagne future reste enregistrée mais ne crée aucun code, aucune relation et aucun bonus. Une campagne clôturée disparaît immédiatement de la visibilité opérationnelle ; les écritures historiques restent conservées pour l’audit financier.

Le calcul financier reste exclusivement serveur : bonus fixe de 2 %, plafond de cinq filleuls directs, idempotence sur `source_commission_id`, ledger append-only et aucune rémunération calculée à partir de l’horloge ou d’un montant fourni par le navigateur.

## Règles complémentaires R3 — création unique et activation différée

La création d’une campagne produit d’abord une campagne unique en statut `draft`. Le système refuse une seconde campagne ouverte (`draft` ou `active`) tant que la précédente n’est pas clôturée. L’administration ne peut activer la campagne qu’avec l’action dédiée « Activer », lorsque sa date de début est encore future selon l’horloge PostgreSQL. L’activation conserve exactement le code, le nom et les fenêtres temporelles déjà enregistrés ; elle ne recrée pas une campagne et ne modifie aucun montant financier. Une campagne dont la date de début est dépassée ne présente pas d’action d’activation et doit être archivée ou corrigée selon le workflow d’administration.

## Notifications partenaires — lot R4

L’activation serveur d’une campagne déclenche une notification in-app `system` ciblée vers les profils actifs portant le rôle `seller` ou `courier`. La notification utilise `reference_type = referral_campaign` et l’identifiant de la campagne pour assurer l’idempotence. Le système réutilise le realtime et le push Web déjà branchés sur la table `notifications`. Cette information n’ajoute aucune entrée de menu ni aucun accès au programme pour les vendeurs et coursiers, conformément au cloisonnement de la fonctionnalité.

## Boucle actuelle — Mapbox et précision d’adresse

Cette boucle est développée sur `feat/mapbox-precise-location`. Elle remplace les cartes Leaflet/OpenStreetMap par Mapbox GL JS, utilise Mapbox Geocoding côté serveur pour les villes, quartiers, rues, pharmacies, hôtels, ruelles et POI, refuse les résultats trop larges et ajoute une garde serveur de 3 km autour de l’entrepôt de référence du checkout marketplace. Les migrations GPS déjà appliquées dans Supabase seront réconciliées avant fusion, sans réapplication aveugle.


## Extension Alliance Colis Digital — première vague du 12 novembre 2026

La branche `alliancecolisdigital` part du `origin/master` actuel. La première vague est strictement additive : elle prépare le modèle Digital, son Storage privé et ses RLS sans toucher aux tables, triggers ou flux physiques. Les paiements, wallets et téléchargements effectifs restent désactivés jusqu’à validation des RPC serveur dédiées.

Migration préparée : `supabase/migrations/20261112235000_digital_foundation_rls.sql`.

## Preuves d’exécution de la vague D1

La migration `digital_foundation_rls_20261112` a été appliquée dans Supabase Sandbox le 12 novembre 2026, puis durcie par `harden_digital_product_mutations_20261112`. Les tables Digital ont le RLS actif, les buckets `digital-files` et `digital-previews` sont privés, et la policy vendeur interdit désormais la publication directe depuis PostgREST. Le lint et le build frontend passent sur la branche. Les alertes Supabase consultées ne signalent pas de nouvelle alerte liée aux objets Digital ; les alertes existantes du projet restent hors périmètre de cette vague.

## Extension Digital — vague 2 upload sécurisé et aperçu PDF

Deux Edge Functions sont actives dans Sandbox : `digital-upload-init` et `digital-upload-finalize`. L’initialisation vérifie le propriétaire vendeur, le statut du produit, le MIME et la limite de 50 MiB avant de générer une URL d’upload signée vers `digital-files`. La finalisation retélécharge le fichier depuis le bucket privé, vérifie le chemin, la taille, la signature PDF et le SHA-256 optionnel, écrit les métadonnées, puis génère un aperçu privé contenant exactement les pages 1 et 2 dans `digital-previews`. Aucun secret service role ne quitte le serveur.

## Extension Digital — vague 3 interface vendeur

Le dashboard vendeur contient désormais un onglet `Digital` isolé du catalogue physique. Le vendeur peut créer un brouillon avec titre, description, prix et type de fichier, sélectionner ce brouillon, demander une URL signée, téléverser le fichier vers `digital-files`, puis déclencher la finalisation serveur avec SHA-256. La liste affiche les statuts, la présence du fichier et de l’aperçu. Une URL signée temporaire permet au propriétaire de visualiser uniquement l’aperçu PDF des pages 1–2. La V1 reste sans streaming et sans paiement Digital.

## Extension Digital — vague 4 console administrateur

La console administrateur Digital est branchée dans la rubrique Validation. Elle utilise `admin-digital-products`, une Edge Function JWT réservée aux profils actifs portant le rôle `admin`. La fonction liste les produits, fichiers courants, aperçus et décisions antérieures. Les transitions serveur autorisées sont `pending_review → published|rejected`, `published → suspended|archived`, `suspended → published|archived` et archivage des autres états non archivés. Un motif est obligatoire pour refus, suspension et archivage. Chaque décision écrit `digital_product_status_audit` et tente une notification vendeur. La migration est appliquée dans Sandbox sous la version `20261113090813`.
