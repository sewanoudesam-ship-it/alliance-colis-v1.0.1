# Alliance Colis — Rapport technique Digital Files V1

**Date :** 14 novembre 2026  
**Périmètre arrêté :** fichiers digitaux uniquement — PDF, EPUB, ZIP, documents, images et archives autorisées.

## 1. État de production constaté

Le schéma digital était déjà actif dans Supabase Production. L’audit a confirmé les tables `digital_products`, `digital_product_files`, `digital_previews`, `digital_orders`, `digital_order_items`, `digital_purchases`, `digital_download_logs`, `digital_financial_entries` et `digital_payout_schedule`, ainsi que les RPC `create_digital_order`, `claim_digital_feexpay_payment`, `confirm_digital_feexpay_payment` et `submit_digital_product_for_review`.

Le dépôt `master` contient déjà le cockpit vendeur, l’upload signé, le contrôle de taille et de type MIME, la génération d’aperçu PDF, la modération administrative et la publication des produits digitaux dans la Marketplace. Le lot livré ci-dessous complète le parcours client qui affichait auparavant « bientôt disponible ».

## 2. Fonctionnalités livrées dans ce lot

### Côté client

- Affichage des produits digitaux publiés dans la Marketplace.
- Création directe d’une commande digitale par la RPC serveur `create_digital_order`.
- Choix du réseau Mobile Money FeexPay : MTN CI, Moov CI, Orange CI ou Wave CI.
- Création atomique d’une tentative de paiement par la RPC `claim_digital_feexpay_payment`.
- Nouvelle Edge Function `digital-create-payment` avec authentification JWT, validation du réseau, validation du numéro ivoirien, contrôle du montant et rapprochement fournisseur.
- Confirmation webhook FeexPay routée vers `confirm_digital_feexpay_payment` lorsque `payments.digital_order_id` est renseigné.
- Espace **Mes achats digitaux** dans **Suivi**.
- Nouvelle Edge Function `digital-download-url` : droit d’achat actif obligatoire, fichier courant obligatoire, journalisation de chaque demande et URL signée valable 120 secondes.

### Sécurité et intégrité

- Les fichiers complets restent dans le bucket privé `digital-files`.
- Aucun téléchargement direct client n’est autorisé par Storage.
- Le navigateur ne reçoit jamais la clé service Supabase.
- Le fichier n’est délivré qu’après validation du couple client/achat/fichier côté serveur.
- Les téléchargements sont historisés dans `digital_download_logs` avec un identifiant de requête unique.
- Le paiement digital reste séparé des flux Marketplace physique et L2/L3.
- Le webhook conserve le routage historique pour les paiements physiques et courses.

## 3. Vérifications réalisées

- `npm run lint` : validé.
- `npm run build` : validé avec TypeScript et Vite.
- `git diff --check` : validé.
- `deno fmt --check` sur les trois Edge Functions modifiées : validé après formatage.
- Vérification de l’alignement avec les RPC et tables réellement actives en production : validée en lecture seule.

## 4. Limites et tests restant obligatoires

Ce lot n’a pas encore exécuté un paiement réel ni un téléchargement réel avec un compte client vendeur de recette. Avant ouverture commerciale, réaliser dans l’ordre :

1. créer un brouillon PDF avec un compte vendeur de recette ;
2. téléverser le PDF et vérifier l’empreinte, la métadonnée et l’aperçu pages 1–2 ;
3. soumettre puis valider le produit avec un compte administrateur ;
4. acheter avec un numéro Sandbox FeexPay autorisé et vérifier `digital_orders`, `payments` et `digital_purchases` ;
5. vérifier l’arrivée dans **Suivi → Mes achats digitaux** ;
6. télécharger deux fois et vérifier deux lignes d’audit distinctes ;
7. tester une URL signée expirée et vérifier le refus ;
8. tester un autre compte client et vérifier le refus d’accès ;
9. tester un paiement échoué, interrompu et réconcilié ;
10. vérifier qu’aucune donnée du fichier privé n’est accessible par une URL publique.

## 5. Verdict

**Verdict technique du lot : PRÊT POUR CI ET DÉPLOIEMENT, mais pas encore certifié pour le go-live commercial digital.** Le socle vendeur, la validation administrative, le paiement serveur et la délivrance privée sont désormais raccordés. La certification finale dépend d’un test Sandbox avec les numéros FeexPay autorisés puis d’un test réel contrôlé, sans utiliser de numéro personnel non autorisé.
