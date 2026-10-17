# Rapport d’optimisation du chargement — Alliance Colis V1

**Objectif :** rendre le site plus léger au chargement sans casser les parcours métier.
**Méthode :** trois passes indépendantes, chacune suivie d’un build et de contrôles de non-régression.
**Branche de travail :** `master` local, non poussée automatiquement.

## Résultat synthétique

| Mesure | Avant | Après | Évolution |
|---|---:|---:|---:|
| Déploiement statique total | environ 14 MB | environ 2,2 MB | environ -84 % |
| Visuels marketing / états | environ 11 MB de PNG | environ 0,62 MB de WebP | environ -94 % |
| Chunk `OrderTracking` | 491,78 kB / 129,58 kB gzip | 13,79 kB / 4,45 kB gzip | environ -97 % |
| Scanner QR ZXing | inclus indirectement dans le suivi | 477,90 kB / 125,27 kB gzip, chargé uniquement au clic | retiré du parcours initial |
| Build frontend | réussi | réussi | conforme |
| Lint frontend | réussi | réussi | conforme |
| Build racine Cloudflare | réussi | réussi | conforme |

Le bundle d’entrée principal reste volontairement inchangé à environ 399,7 kB / 114,14 kB gzip : il contient le socle applicatif et l’authentification nécessaires au premier affichage. Les fonctions lourdes et les écrans secondaires sont maintenant différés ; il ne faut donc pas additionner tous les chunks pour estimer le premier chargement.

## Passe 1 — Compression des visuels

Les 15 illustrations marketing et d’état ont été converties en WebP avec une qualité adaptée à l’affichage web. Le registre `brandVisuals` pointe désormais vers ces fichiers WebP. Les icônes système, le logo et les fichiers PWA PNG ont été conservés.

Les anciens PNG des visuels internes ont été supprimés après vérification qu’aucun chemin applicatif ne les référençait. Cette conversion ne change ni les données, ni les règles métier, ni les URLs fonctionnelles des parcours ; elle ne modifie que le format des illustrations.

## Passe 2 — Chargement différé des dépendances lourdes

Le composant de confirmation client n’importe plus ZXing au chargement du suivi. La bibliothèque `@zxing/browser` est chargée dynamiquement uniquement lorsque l’utilisateur active le bouton de scan QR. Cela réduit le chunk `OrderTracking` d’environ 492 kB à environ 14 kB.

La carte Leaflet reste déjà dans le chunk `LiveTracking`, chargé uniquement lorsqu’une livraison dispose d’un suivi à afficher. Aucun découpage manuel n’a été conservé lorsqu’il provoquait un préchargement inutile des bibliothèques lourdes sur toutes les pages.

## Passe 3 — Cache et livraison des assets

Les fichiers JavaScript/CSS hachés et les WebP sont maintenant servis avec un cache longue durée et `immutable`. Le HTML reste en `no-store` afin qu’un nouveau déploiement soit visible immédiatement. Le service worker passe en stratégie cache-first pour les assets versionnés et les visuels, avec fallback réseau ; les navigations HTML restent network-first.

Le cache du service worker a été versionné de `v2` à `v3` afin d’éviter de conserver les anciennes ressources après déploiement.

## Contrôles exécutés

- `npm --prefix frontend run build` : réussi.
- `npm --prefix frontend run lint` : réussi.
- `npm run build` à la racine : réussi.
- `git diff --check` : réussi.
- Vérification des anciens chemins de visuels PNG : aucun chemin applicatif restant.
- Vérification des fichiers `_headers` et `sw.js` dans le dossier `dist` : conforme.

## Contrôles à effectuer avant mise en production

- [ ] Tester la page d’accueil sur Chrome Android et Safari iOS récent.
- [ ] Tester un panier L1 et vérifier l’affichage de toutes les illustrations d’état.
- [ ] Ouvrir une commande historique et une commande récente.
- [ ] Ouvrir une livraison avec suivi GPS et vérifier le chargement de la carte.
- [ ] Activer le scanner QR et vérifier le téléchargement différé de ZXing ainsi que l’accès caméra.
- [ ] Vérifier une session avec ancien service worker et confirmer la mise à jour vers `alliance-colis-v3`.
- [ ] Vérifier les headers sur l’URL Cloudflare publique.
- [ ] Comparer les métriques mobiles réelles avec Lighthouse ou Chrome DevTools après déploiement staging.
- [ ] Pousser la branche uniquement après validation visuelle et fonctionnelle des trois parcours L1, L2 et L3.

## Décision de déploiement

**Statut local :** optimisations compilées et contrôlées.
**Statut production :** non déployé dans le cadre de cette passe.
**Prochaine étape recommandée :** déployer sur un environnement de préproduction ou via une PR, puis effectuer la recette mobile avant fusion dans `master`.
