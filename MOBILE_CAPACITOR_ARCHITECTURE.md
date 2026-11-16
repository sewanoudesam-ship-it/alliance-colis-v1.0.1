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

Le script sélectionne temporairement la configuration Capacitor standard attendue par la CLI. La configuration active et `capacitor.config.ts` sont ignorées par Git afin d’éviter qu’une cible écrase l’autre dans le dépôt. Les deux projets natifs générés sont désormais versionnés séparément dans `android-client` et `android-pro`.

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

## Validation sandbox effectuée

- Node.js `v24.22.3` ;
- Capacitor `8.6.2` ;
- JDK `21.0.13` avec `javac` ;
- Android SDK Platform 35/36, platform-tools et build-tools ;
- projet Client généré avec `com.alliancecolis.client` ;
- projet Professionnelle généré avec `com.alliancecolis.pro` ;
- APK Client debug compilée ; SHA-256 : `296bf4378c0b584a5c21c29e4bfb70104ed154a31f6451afcb6402ab6fc5794f` ;
- APK Professionnelle debug compilée ; SHA-256 : `089b5ae06a0819cd74fcef9d5224da69dd694bb32ad6c042620308febba96685`.

Les APK sont des builds debug non signées pour publication et n’ont pas été publiées sur Google Play.

## Phase suivante obligatoire

La présente préparation ne déclare pas les APK terminées. Avant génération debug :

1. ajouter le routage applicatif Client/Professionnelle ;
2. intégrer les permissions natives GPS et notifications ;
3. installer les deux APK sur un appareil Android et prouver leur coexistence ;
4. tester le partage de session Supabase entre les deux applications ;
5. seulement ensuite préparer les signatures release.

Aucune clé `service_role` et aucun secret Supabase privé ne doivent entrer dans les bundles Android.
