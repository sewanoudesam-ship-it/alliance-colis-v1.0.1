# Alliance Colis — publication mobile

## Applications

| Application | Nom affiché | Package Android | APK stable |
|---|---|---|---|
| Client | Alliance Colis | `com.alliancecolis.client` | [Télécharger la release](https://github.com/sewanoudesam-ship-it/alliance-colis-v1.0.1/releases/download/mobile-latest/Alliance-Colis-release.apk) |
| Professionnelle | Alliance Colis Partners | `com.alliancecolis.pro` | [Télécharger la release](https://github.com/sewanoudesam-ship-it/alliance-colis-v1.0.1/releases/download/mobile-latest/Alliance-Colis-Partners-release.apk) |

Le fichier public de métadonnées est disponible dans le site Cloudflare Pages après publication : `/mobile/latest.json`. Sa copie source est `frontend/public/mobile/latest.json`.

## Compilation locale

Prérequis : Node.js 24, Java 21 JDK, Android SDK avec `compileSdkVersion 36`, Android Build Tools et les licences Android acceptées.

```bash
npm install --prefix frontend
npm run mobile:sync
(cd android-client && ./gradlew assembleRelease)
(cd android-pro && ./gradlew assembleRelease)
```

Les deux identifiants de package sont conservés pour ne pas casser les installations existantes.

## Publication automatique

Un push validé sur `master` déclenche `.github/workflows/mobile-android.yml`. Le workflow :

1. installe Node, Java et Android SDK ;
2. compile le frontend ;
3. synchronise `android-client` et `android-pro` ;
4. compile les deux APK ;
5. calcule les SHA-256 ;
6. met à jour `latest.json` ;
7. remplace la release GitHub `mobile-latest`.

Les mises à jour web ordinaires sont publiées par le déploiement Cloudflare Pages existant. Les changements natifs Android doivent passer par une nouvelle APK.

## Règle OTA / APK

Le code actuel vérifie les métadonnées depuis l’application et ouvre le parcours Android sécurisé pour une nouvelle APK. Il ne télécharge pas et n’exécute pas arbitrairement du JavaScript distant. Une solution OTA de bundles WebView telle que Capgo devra être évaluée séparément avant activation, avec signature, rollback, compatibilité Capacitor 8 et coût documentés.
