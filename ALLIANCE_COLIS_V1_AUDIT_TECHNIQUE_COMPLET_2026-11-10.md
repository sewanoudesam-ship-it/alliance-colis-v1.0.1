# Alliance Colis V1 — Audit technique complet

**Date :** 10 novembre 2026
**Commit audité :** `a212176` (`master` / `origin/master`)
**Projet Supabase :** `cyhegnomrlzdbeepfnia`
**Décision :** **NO-GO commercial maintenu**

## 1. Résumé exécutif

Le socle logiciel est cohérent et les contrôles serveur principaux sont présents : tarification serveur, résolution de localisation à durée courte, confirmations GPS atomiques, transitions catalogue protégées par RPC, idempotence Payin/Payout, dispatch contrôlé et RLS sur les tables critiques.

Cependant, Alliance Colis ne peut pas être déclaré prêt pour un lancement commercial général. Le blocage principal reste financier : le verrou `feexpay_payouts_operational` est encore désactivé, plusieurs tentatives historiques restent ambiguës ou en `reconciliation_pending`, et aucune preuve fournisseur complète ne permet de clôturer la recette Payout. Les tests terrain Android, les tests négatifs RLS/RPC et la preuve d’emails réellement reçus ne sont pas encore archivés.

La publication frontend est alignée au moment de l’audit : `https://www.alliancecolis.com/deployment-marker.txt` sert le commit `a2121769d08f7cd51f185c5de728e257cc63c048`. Cela ferme le défaut de provenance observé précédemment, mais la vérification doit rester obligatoire après chaque release.

## 2. Contrôles exécutés

| Contrôle | Résultat | Preuve |
|---|---:|---|
| Git local/distant | PASS | `master` propre et aligné sur `a212176` |
| Frontend lint | PASS | `npm --prefix frontend run lint` |
| Frontend build | PASS | Vite + TypeScript + PWA precache |
| Tests Deno métier/sécurité | PASS | 18 tests, 0 échec |
| Deno format | PASS | 16 fichiers contrôlés |
| Deno lint | PASS | 13 fichiers contrôlés |
| Deno type-check Edge Functions | PASS | 16 fonctions/fichiers contrôlés |
| Migrations live | PASS avec surveillance | production présente jusqu’à `20261109232725` et les fichiers locaux correspondants |
| Edge Functions | PASS partiel | fonctions critiques actives, versions relevées ; provenance exacte par SHA à compléter |
| Publication publique | PASS au contrôle | marqueur public = `a212176` |
| Recette Android terrain | NON EXÉCUTÉE | aucune matrice de preuves signée disponible |
| Recette Payout fournisseur | BLOQUÉE | verrou opérationnel désactivé et historiques ambigus |

> Le Sandbox local utilise Node `v22.23.4`, alors que le projet exige Node `>=24 <25`. Le build local passe avec un avertissement `EBADENGINE`; la preuve normative doit venir de la CI Node 24.

## 3. Bloqueurs absolus avant tout GO commercial

### P0 — Payout FeexPay non certifié

Le paramètre serveur lu en production est :

```json
{"enabled": false, "verified_at": null, "verification_reference": null}
```

Cela signifie que le verrou de crédit wallet est correctement maintenu, mais que la chaîne Payout n’est pas déclarée opérationnelle.

Les données live montrent :

- des tentatives `successful` récentes avec référence fournisseur ;
- plusieurs tentatives `reconciliation_pending` sans référence fournisseur ;
- une tentative historique de 5 000 FCFA encore `processing` sans référence fournisseur ;
- des demandes `pending`, `processing`, `failed`, `paid` et `rejected` dans l’historique.

**Conséquence :** il est interdit de considérer le Payout comme certifié ou d’activer le crédit wallet. Il faut d’abord rapprocher chaque tentative ambiguë, documenter les références fournisseur et exécuter un test Sandbox neuf, isolé et idempotent.

### P0 — Recette E2E réelle non exécutée

Aucune preuve complète et signée n’est disponible pour les parcours suivants sur appareils Android réels :

- L1 panier → Payin → fulfillment → dispatch → navigation → réception ;
- L2 point A → point B → devis → Payin → dispatch → réception ;
- L3 boutique → client → prix séparé → Payin → dispatch → réception ;
- permission GPS refusée, perte réseau, reprise, position obsolète et confirmation client ;
- double clic, double paiement, webhook rejoué et session expirée.

Le code et les tests unitaires ne remplacent pas cette preuve terrain.

### P0 — Tests négatifs de sécurité non archivés

Les contrôles `admin_required`, RLS, `SECURITY DEFINER`, webhooks et permissions existent dans le code et le schéma. En revanche, il manque une matrice exécutée avec comptes séparés démontrant que :

- un client ne peut pas approuver une boutique ou un produit ;
- un vendeur ne peut pas modifier un produit d’une autre boutique ;
- un coursier ne peut pas lire ou modifier les montants boutique ;
- un compte désactivé ne peut plus effectuer d’action métier ;
- une résolution de localisation d’un autre utilisateur est refusée ;
- un webhook sans authentification ou avec environnement incorrect est refusé.

Sans cette matrice, la sécurité est implémentée mais non certifiée.

## 4. Risques élevés à fermer avant pilote limité

### P1 — Validation administrative catalogue encore incomplète

La revue produit a été améliorée dans `a212176` : l’administrateur peut maintenant ouvrir une fiche avant décision et voir image, description, boutique, prix, catégorie, stock, réservations et attributs.

Reste à faire :

- vérifier le chunk Admin effectivement servi en production ;
- créer une fiche équivalente pour les boutiques : propriétaire, documents, téléphone, adresse, coordonnées, KYC lié, historique des décisions ;
- remplacer les sélecteurs de statut directs des boutiques par une action de revue explicite avec état courant, comparaison concurrente, confirmation et motif ;
- afficher l’historique `shop_status_audit` et `product_status_audit` à l’administrateur ;
- notifier systématiquement le vendeur avec décision, motif et date.

### P1 — Notifications email non prouvées de bout en bout

Les Edge Functions `send-kyc-status-email` et `send-wallet-available-email` sont actives. Le code gère la file, les tentatives et les erreurs, mais le dossier de certification ne contient pas encore : message reçu, horodatage, identifiant de file, réponse du fournisseur et rapprochement avec l’événement métier pour KYC, produit, wallet et payout.

### P1 — Provenance exacte des Edge Functions

Les fonctions critiques sont actives et les versions sont visibles dans Supabase : `quote-delivery` v17, `quote-delivery-request` v12, `geocode-delivery-address` v30, `feexpay-create-payout` v24, `feexpay-payout-webhook` v19, `resolve-location` v1 et `confirm-location` v1, entre autres.

La version runtime est connue, mais le SHA source de chaque fonction active n’est pas encore rapproché dans un registre unique avec le commit Git testé. La publication CI doit produire cette preuve automatiquement.

### P1 — Données legacy à qualifier

Les volumes observés sont :

- `kyc_documents` : 3 lignes ;
- `withdrawals` : 0 ligne ;
- `payment_transactions` : 0 ligne.

Les écritures legacy sont gelées par migration pour les flux concernés. Il ne faut pas supprimer immédiatement : il faut exporter les métadonnées nécessaires, confirmer l’absence de dépendance, conserver une archive contrôlée et obtenir une décision de rétention avant suppression.

### P1 — Performance mobile

Le build produit un chunk Mapbox d’environ 1,88 Mo non compressé, environ 525 Ko gzip. Le code est découpé par écran, mais le poids Mapbox reste un risque significatif pour Android et les réseaux faibles. Ce point n’est pas un blocage financier, mais il doit être mesuré sur réseau mobile réel avant GO public.

## 5. Points techniquement solides

- Les migrations live et les migrations locales sont alignées jusqu’à `20261109232725`.
- Les devis L1/L2/L3 exigent une résolution de localisation confirmée côté serveur.
- Les résolutions de localisation sont liées à l’utilisateur, limitées dans le temps et consommables une seule fois.
- La précision GPS automatique est refusée au-delà de 1 000 m pour les résolutions concernées.
- Le dispatch distingue disponibilité, fraîcheur et précision GPS ; le rayon de dispatch est traité séparément de la précision.
- Les transitions boutique et produit passent par des RPC compare-and-set auditées.
- Le refus produit exige un motif.
- Le calcul de prix et de distance reste serveur.
- Les tests unitaires FeexPay, références fournisseur, fulfillment et garde L2/L3 passent : 18/18.
- Le domaine public sert actuellement le commit audité `a212176`.

## 6. Décision de certification

```text
Code frontend / Edge Functions       = techniquement compilable et contrôlé
Schéma Supabase / migrations         = aligné jusqu’au 20261109232725
Publication publique                 = alignée sur a212176 au contrôle
Payout FeexPay                       = BLOQUÉ, verrou opérationnel désactivé
Recette Android L1/L2/L3             = NON CERTIFIÉE
RLS / RPC par comptes négatifs       = NON CERTIFIÉE
Emails métier reçus                  = PREUVE E2E MANQUANTE
GO commercial                        = NON AUTORISÉ
```

## 7. Ordre impératif de reprise

1. Rapprocher sans relancer la tentative Payout historique et toutes les lignes `reconciliation_pending`.
2. Produire un test Payout Sandbox neuf, isolé, avec une seule tentative, une référence fournisseur et un webhook authentifié.
3. Ne lever le verrou `feexpay_payouts_operational` qu’après preuve écrite et rapprochement ledger.
4. Exécuter la matrice négative RLS/RPC avec comptes séparés.
5. Exécuter la recette Android complète L1/L2/L3 et GPS/dispatch.
6. Vérifier les emails reçus pour KYC, produit, wallet et payout.
7. Finaliser la revue administrative boutique et l’historique de décisions.
8. Mesurer le chargement mobile et réduire le coût du chunk Mapbox.
9. Rejouer CI Node 24, publication, marqueur, service worker et rollback.
10. Décider GO pilote limité ou maintien NO-GO sur procès-verbal signé.
