# Architecture Capacitor — deux APK Alliance Colis

## Référence Git

Le commit officiel est `c0296ddd75fc3bc7f8382b439c154f36d92e4170` (`origin/master`). Il contient `a5663a7` comme ancêtre direct, ainsi que tous les correctifs postérieurs jusqu’au 14 novembre 2026.

## Séparation native obligatoire

Le frontend React/Vite est partagé, mais les projets Android sont indépendants :

| Application | Application ID | Répertoire Android |
|---|---|---|
| Alliance Colis Client | `com.alliancecolis.client` | `frontend/android-client` |
| Alliance Colis Professionnelle | `com.alliancecolis.pro` | `frontend/android-pro` |

Il ne faut jamais utiliser un même dossier `android/` pour les deux applications. Chaque cible aura son propre manifeste, ses propres permissions, son propre nom, ses propres icônes, ses propres empreintes SHA-1/SHA-256 et sa propre signature release.

## Configuration préparée

- `frontend/capacitor.client.config.ts`
- `frontend/capacitor.pro.config.ts`
- `frontend/scripts/select-capacitor-config.mjs`

Le script sélectionne temporairement la configuration Capacitor standard attendue par la CLI. La configuration active et `capacitor.config.ts` sont ignorées par Git afin d’éviter qu’une cible écrase l’autre dans le dépôt.

## Commandes prévues

Depuis `frontend/` :

```bash
npm run cap:client:add
npm run cap:client:sync
npm run cap:client:build

npm run cap:pro:add
npm run cap:pro:sync
npm run cap:pro:build
```

Chaque commande sélectionne sa configuration avant d’appeler Capacitor. Les commandes `add` ne doivent être exécutées qu’une seule fois par cible.

## Phase suivante obligatoire

La présente préparation ne déclare pas les APK terminées. Avant génération debug :

1. installer et vérifier Android SDK/ADB ;
2. générer séparément les deux projets Android ;
3. ajouter le routage applicatif Client/Professionnelle ;
4. intégrer les permissions natives GPS et notifications ;
5. compiler séparément les deux APK debug ;
6. installer les deux APK sur Android et prouver leur coexistence ;
7. seulement ensuite préparer les signatures release.

Aucune clé `service_role` et aucun secret Supabase privé ne doivent entrer dans les bundles Android.
