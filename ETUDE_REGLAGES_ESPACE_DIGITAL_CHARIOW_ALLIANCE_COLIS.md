# Étude des réglages de l’espace produits digitaux Chariow

**Date de recherche : 14 novembre 2026**
**Périmètre :** fonctionnalités publiques documentées par Chariow et premier audit du dépôt Alliance Colis.

## Conclusion opérationnelle

Chariow organise son espace digital autour d’un modèle de produit polymorphe. Le créateur choisit d’abord un type de produit, puis configure une fiche commerciale, le contenu livré, l’accès client, la sécurité, le référencement et les options de conversion. Le parcours public documenté commence par **Products → création d’un produit → choix du type → Continue**, puis ouvre une configuration spécialisée selon le type choisi [1].

Pour Alliance Colis, le premier périmètre à reproduire professionnellement est le produit **Fichier**. Il couvre directement les PDF, images, ZIP, MP3 et autres fichiers numériques avec paiement puis livraison sécurisée. Les **Cours**, **Licences** et **Bundles** doivent ensuite être ajoutés comme modules spécialisés et non comme de simples variantes d’un produit physique.

L’audit initial du dépôt ne fait pas apparaître de module frontend, service ou table Supabase explicitement dédié aux produits digitaux, aux cours, aux licences, aux bundles, aux fichiers livrables, aux chapitres ou aux leçons. Le modèle actuel est principalement celui du catalogue Marketplace physique. Il faudra donc concevoir un sous-système digital séparé, avec ses propres droits d’accès, livrables et journaux.

## 1. Types de produits à prévoir

### Fichiers téléchargeables

Le type **Files** est destiné aux produits livrés immédiatement après confirmation du paiement. Chariow documente les PDF, ZIP, MP3 et formats standards, avec téléchargement automatique et protection anti-piratage [1] [2]. La documentation de taille indique jusqu’à cinq fichiers pour un produit payant, un fichier pour un produit gratuit, avec une limite annoncée de 1 Go par fichier. Le dernier fichier ne peut pas être supprimé sans en ajouter un autre [12].

Pour Alliance Colis, ce type doit gérer au minimum : PDF, JPG, PNG, ZIP, MP3, WAV, MP4, DOCX, XLSX, PPTX et fichiers texte. La liste exacte des extensions et des limites devra être contrôlée côté serveur, et non seulement dans le composant d’upload.

### Cours

Le type **Courses** organise le contenu en chapitres et leçons. Chariow documente trois types de leçons : vidéo, audio et texte. Une vidéo peut être téléversée, reliée par une URL YouTube/Vimeo ou intégrée par code iframe. Une leçon audio peut être téléversée directement et une leçon texte utilise un éditeur riche [5] [6].

La publication est conditionnée à la présence d’au moins une leçon. Les chapitres et leçons doivent être activés pour devenir accessibles aux clients. Chariow prévoit également le suivi de progression des apprenants dans l’espace membre [1] [6].

### Licences

Le type **Licenses** est conçu pour vendre des clés d’activation ou des accès logiciels. Deux modes sont documentés : génération automatique par la plateforme ou import d’un stock existant, manuellement, par fichier TXT ou par CSV [9].

Pour la génération automatique, Chariow prévoit un format alphanumérique avec longueur configurable de 8 à 32 caractères et préfixe facultatif, ainsi qu’un format UUID de 36 caractères. Chaque clé peut avoir une durée de validité et un nombre maximal d’activations [9] [10].

### Bundles

Le type **Bundles** regroupe plusieurs fichiers, cours ou licences déjà créés. La plateforme calcule la valeur totale, permet d’appliquer une remise rapide ou un prix final manuel, puis affiche l’économie réalisée par le client [7].

La composition peut être réorganisée. Chariow documente aussi la possibilité d’accorder automatiquement aux anciens acheteurs l’accès à un nouveau produit ajouté au bundle [8]. Cette option nécessite une règle d’accès et un journal d’attribution dans Alliance Colis.

### Types complémentaires visibles publiquement

Chariow présente également les types Coaching, Services et Community. Ils ne relèvent pas tous du premier périmètre de vente de fichiers, mais ils montrent une architecture extensible : réservation de créneaux et synchronisation calendrier pour le coaching, commande personnalisée et messagerie pour les services, espace membre récurrent pour la communauté [1].

## 2. Réglages communs d’un produit digital

### Identité commerciale

Chaque produit possède au minimum un nom, une catégorie, un modèle de tarification et un prix. Les modèles publics documentés sont le paiement unique, le produit gratuit et le paiement libre (« pay what you want »). Un prix promotionnel peut être affiché en parallèle du prix normal [3] [5].

### Description et assistance IA

Le créateur rédige une description de vente dans un éditeur. Chariow propose une assistance IA pour générer ou améliorer le texte, ainsi que des recommandations avant publication concernant les visuels, le SEO, la FAQ et le prix [3] [5] [7].

Pour Alliance Colis, l’IA doit rester une aide facultative. Elle ne doit jamais publier seule, modifier un prix sans validation ou remplacer les contrôles administratifs.

### Visuels et page de vente

Chariow distingue une miniature carrée, annoncée avec un minimum de 600 × 600 px, et une bannière horizontale annoncée avec un minimum de 702 × 260 px [3] [7] [9].

La page de vente doit donc prévoir : titre, catégorie, description, miniature, bannière, prix, réduction, bouton d’achat, FAQ et informations de livraison digitale.

### Tarification avancée

Chariow prévoit des variantes de prix dans l’onglet Pricing. Elles permettent de vendre plusieurs niveaux d’accès pour un même produit, par exemple Standard et Commercial, avec un nom, un prix et éventuellement un prix promotionnel distincts [4] [6] [10].

Pour Alliance Colis, une variante doit être un objet commercial immuable après commande, afin de conserver le prix, les droits et le livrable réellement achetés.

## 3. Contrôle d’accès et sécurité

### Instructions après achat

Le créateur peut définir des instructions affichées immédiatement après le paiement. Elles peuvent expliquer comment télécharger un fichier, rejoindre un cours ou activer une licence [4] [6] [10].

### URL et redirection

Chaque produit peut disposer d’une URL personnalisée. Une redirection après paiement peut envoyer le client vers une page de bienvenue, un espace membre ou une procédure d’activation [4] [6] [10].

### Protection par mot de passe

Chariow documente une protection par mot de passe pour sécuriser l’accès au contenu. Dans Alliance Colis, le mot de passe doit être stocké sous forme de hash et ne doit jamais être renvoyé dans une réponse publique.

### Filigrane

Chariow peut ajouter automatiquement les informations du client aux fichiers afin de décourager le partage non autorisé. La documentation mentionne notamment les fichiers PDF inclus dans les bundles [4] [8] [10].

### Limite de ventes et visibilité

Le créateur peut limiter le nombre de ventes. Il peut aussi masquer un produit de la boutique publique tout en conservant un accès par lien direct, et masquer le nombre de ventes ou d’inscriptions affiché aux visiteurs [4] [6] [8] [10].

Ces réglages doivent être séparés de l’état administratif du produit. Un produit peut être publié mais non listé, ou désactivé administrativement, sans perdre son historique de commandes.

### Collecte d’adresse

Même pour un produit digital, Chariow prévoit une option de collecte d’adresse de livraison, utile lorsque le vendeur veut enrichir sa base client ou lorsque l’offre comporte une partie physique [4] [6] [8] [10].

Dans Alliance Colis, cette option doit être désactivée par défaut pour les produits purement digitaux et activée seulement avec une justification métier.

## 4. Réglages spécifiques aux cours

Le module Cours doit comporter :

- une structure ordonnée de chapitres ;
- un ordre de tri stable ;
- des leçons activables ou désactivables ;
- une description courte de la leçon, documentée à 160 caractères maximum chez Chariow ;
- un type de contenu vidéo, audio ou texte ;
- un stockage ou une URL média ;
- des fichiers téléchargeables associés à une leçon ;
- un état de progression par apprenant ;
- une règle d’accès après paiement ;
- une possibilité de modifier le programme sans réécrire l’historique des accès.

La publication doit vérifier qu’au moins une leçon existe et qu’un chapitre ou une leçon non activé ne soit pas visible à l’acheteur [5] [6].

## 5. Réglages spécifiques aux licences

Le module Licence doit comporter :

- un mode de distribution : génération automatique ou stock importé ;
- un format de clé ;
- une longueur et un préfixe pour les clés alphanumériques ;
- un import TXT/CSV avec validation ligne par ligne ;
- une prévention stricte des doublons ;
- le nombre maximal d’activations ;
- une date d’expiration ou une licence permanente ;
- un état disponible, attribuée, activée, expirée, révoquée ou épuisée ;
- un journal des activations ;
- une délivrance atomique après paiement confirmé.

La clé ne doit jamais être réservée définitivement avant confirmation du paiement. En revanche, après délivrance confirmée, elle doit être liée à la commande et ne plus pouvoir être redistribuée.

## 6. Réglages spécifiques aux bundles

Le module Bundle doit comporter :

- une sélection de produits existants ;
- un ordre d’affichage ;
- une valeur calculée à partir des produits inclus ;
- une remise en pourcentage ;
- un prix final manuel avec contrôle qu’il reste cohérent ;
- l’économie affichée au client ;
- des règles d’accès pour chaque produit inclus ;
- une décision explicite sur l’accès des anciens acheteurs lorsqu’un produit est ajouté ;
- une FAQ, un SEO et des champs de checkout propres au bundle.

Un bundle ne doit pas copier les fichiers dans plusieurs emplacements. Il doit référencer des produits et créer des droits d’accès versionnés au moment de l’achat.

## 7. Conversion, checkout et marketing

Chariow documente plusieurs leviers autour du produit :

- FAQ directement sur la page de vente ;
- SEO avec titre, méta-description et miniature Open Graph ;
- champs personnalisés obligatoires ou facultatifs au checkout ;
- remise automatique liée au troisième rappel de panier abandonné ;
- bouton d’achat personnalisable ;
- popups et bannières ciblées ;
- codes de réduction à montant fixe ou pourcentage ;
- liens de campagne ;
- pixels Facebook, TikTok et Google Ads ;
- intégrations Brevo, Systeme.io, Mailchimp, ActiveCampaign, WhatsApp et autres ;
- workflows déclenchés par achat, panier abandonné ou inscription ;
- webhooks vers Make, Zapier, n8n ou un CRM [4] [6] [10] [11].

Pour Alliance Colis, ces fonctions doivent être ajoutées après la stabilité du cœur : catalogue digital, paiement, délivrance, espace client et réconciliation financière.

## 8. Gestion de boutique et exploitation

Les fonctionnalités publiques de Chariow mentionnent aussi : membres d’équipe avec permissions, transfert de propriété de boutique, domaine personnalisé, éditeur visuel d’apparence, export des données, application mobile, espace client centralisé pour les achats, et support en français et anglais [11].

L’espace client est particulièrement important pour Alliance Colis : il doit réunir les fichiers achetés, les cours, les licences, les téléchargements disponibles, les activations et les factures. Un lien envoyé par e-mail ne doit pas être l’unique moyen d’accès.

## 9. Priorité de réalisation pour Alliance Colis

### Phase D1 — Fichiers

Créer un produit digital de type Fichier avec nom, catégorie, description, miniature, bannière, prix normal, prix promotionnel, gratuit ou paiement libre, plusieurs fichiers, limites de taille, stockage privé, téléchargement signé, journal de délivrance et espace client.

### Phase D2 — Sécurité et exploitation

Ajouter URL personnalisée, instructions après achat, bouton d’achat, produit non listé, limite de ventes, mot de passe hashé, filigrane PDF, FAQ, SEO, champs personnalisés, export et journal d’audit. Les changements de prix et de livrable doivent conserver l’historique de la commande originale.

### Phase D3 — Cours

Ajouter chapitres, leçons, vidéo, audio, texte, fichiers associés, activation, progression, reprise de lecture et accès client.

### Phase D4 — Licences

Ajouter génération automatique, import TXT/CSV, stock, attribution atomique, expiration, activations, révocation et audit.

### Phase D5 — Bundles

Ajouter composition, calcul de valeur, remise, prix final, droits d’accès hérités, ajout de produits et décision sur l’accès des anciens acheteurs.

### Phase D6 — Croissance

Ajouter variantes tarifaires, FAQ avancée, SEO, champs checkout, codes promotionnels, paniers abandonnés, campagnes, pixels, workflows, webhooks, équipe et domaine personnalisé.

## 10. Points à vérifier dans le compte Chariow quand l’accès sera possible

Les sources publiques ne permettent pas de confirmer les détails suivants pour votre compte : devise et moyens de paiement réellement activés, limites exactes de stockage selon le plan, frais appliqués, règles de remboursement, durée des liens de téléchargement, nombre maximal de téléchargements, formats de filigrane, droits détaillés des membres d’équipe, comportement exact des anciens acheteurs d’un bundle, et paramètres de publication brouillon/privé.

Lorsque Cloudflare permettra l’accès, le parcours à observer devra être réalisé sans publier : création d’un produit Fichier brouillon, ajout d’un PDF et d’un MP3 de test, inspection de chaque onglet, ouverture du checkout, vérification du lien de téléchargement, puis abandon avant toute action payante ou publique.

## Sources

[1]: https://help.chariow.com/en/articles/121-create-a-product-on-chariow "Create a product on Chariow"
[2]: https://help.chariow.com/en/articles/65-what-types-of-digital-products-can-you-sell-on-chariow "What types of digital products can you sell on Chariow"
[3]: https://help.chariow.com/en/articles/167-create-a-downloadable-product-file "Create a downloadable product File"
[4]: https://help.chariow.com/en/articles/170-advanced-configuration-and-management-of-downloadable-products "Advanced configuration and management of downloadable products"
[5]: https://help.chariow.com/en/articles/168-create-a-course-on-chariow "Create a course on Chariow"
[6]: https://help.chariow.com/en/articles/171-configuration-and-customization-of-courses "Configuration and customization of courses"
[7]: https://help.chariow.com/en/articles/234-create-a-bundle-type-product-on-chariow "Create a Bundle-type product on Chariow"
[8]: https://help.chariow.com/en/articles/238-configuration-and-customization-of-bundles "Configuration and customization of Bundles"
[9]: https://help.chariow.com/en/articles/233-create-a-licenses-type-product-on-chariow "Create a Licenses-type product on Chariow"
[10]: https://help.chariow.com/en/articles/237-license-configuration-and-customization "License configuration and customization"
[11]: https://chariow.com/en/features "Chariow features"
[12]: https://help.chariow.com/fr/articles/71-quelle-est-la-taille-maximale-des-fichiers-pour-un-produit-sur-chariow "Quelle est la taille maximale des fichiers pour un produit sur Chariow"
