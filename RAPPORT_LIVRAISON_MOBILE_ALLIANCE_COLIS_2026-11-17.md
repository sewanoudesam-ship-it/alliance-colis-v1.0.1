# Rapport final de livraison mobile — Alliance Colis

**Date : 17 novembre 2026**

## Verdict

Le lot de reproductibilité et de publication mobile est intégré au dépôt. Les deux applications ont des projets Android distincts, conservent leurs identifiants historiques et utilisent les logos officiels fournis.

La compilation frontend et le lint sont validés localement. La compilation APK complète est configurée dans GitHub Actions avec Java 21 et Android SDK. Elle sera exécutée automatiquement après le push sur `master`, puis les APK seront publiées dans la release stable `mobile-latest`.

## Identité livrée

| Variante | Nom officiel | Package | Configuration |
|---|---|---|---|
| Client | Alliance Colis | `com.alliancecolis.client` | `frontend/capacitor.client.config.ts`, `frontend/android-client/` |
| Professionnelle | Alliance Colis Partners | `com.alliancecolis.pro` | `frontend/capacitor.pro.config.ts`, `frontend/android-pro/` |

Les packages n’ont pas été modifiés. Les noms Android, les ressources Capacitor et les métadonnées de mise à jour sont alignés sur les noms définitifs.

## Logos

Le logo Client fourni par le propriétaire est intégré dans `mobile/branding/android-client-official-logo.png` et dans les ressources `android-client`. Le logo Partners fourni par le propriétaire est intégré dans `mobile/branding/android-pro-official-logo.png` et dans les ressources `android-pro`.

Les icônes `mdpi`, `hdpi`, `xhdpi`, `xxhdpi` et `xxxhdpi`, les icônes rondes, les icônes foreground et les écrans de démarrage ont été régénérés à partir des logos officiels.

## Permissions natives

Le Client déclare Internet, localisation précise et approximative, caméra et notifications. Partners déclare en plus la localisation arrière-plan, le service foreground et le type de service foreground `location`. Les permissions dangereuses sont demandées au runtime par les activités Android, au lieu d’être seulement déclarées dans le manifeste.

## Contrôle de mise à jour intégré

Le frontend contient `mobileUpdateService.ts`, qui vérifie uniquement en environnement natif le fichier HTTPS `/mobile/latest.json`. Il contrôle le package, la version, le `versionCode`, l’URL HTTPS et la présence d’un SHA-256 avant d’afficher le bandeau `MobileUpdateBanner`.

Le bouton d’action ouvre le parcours sécurisé de téléchargement Android. L’application ne télécharge pas et n’exécute pas de JavaScript arbitraire à distance. Cela protège les sessions Supabase et évite de transformer une URL non vérifiée en mécanisme d’exécution de code.

## Pipeline automatique

`.github/workflows/mobile-android.yml` exécute deux jobs de compilation, Client et Partners, sur les changements pertinents de `master`. Il installe Node 24, Java 21 et Android SDK, construit le frontend, synchronise Capacitor, attribue un `versionCode` de pipeline, compile les APK et calcule leur SHA-256.

Le job de publication met à jour `frontend/public/mobile/latest.json`, puis remplace la release GitHub `mobile-latest`. Les liens stables sont :

- Client : <https://github.com/sewanoudesam-ship-it/alliance-colis-v1.0.1/releases/download/mobile-latest/Alliance-Colis-debug.apk>
- Partners : <https://github.com/sewanoudesam-ship-it/alliance-colis-v1.0.1/releases/download/mobile-latest/Alliance-Colis-Partners-debug.apk>

Le fichier de métadonnées sera servi par le site Cloudflare Pages à l’adresse relative `/mobile/latest.json` dès que le déploiement Cloudflare du commit master sera terminé.

## Vérifications réalisées

Le lint frontend est validé. Le build frontend TypeScript/Vite est validé. Le JSON `latest.json` est valide. Les configurations Capacitor ont été vérifiées. Le workflow YAML est syntaxiquement valide. Le contrôle `git diff --check` est validé.

La compilation Android locale a été tentée. Elle n’a pas pu aller jusqu’à la génération d’APK dans le Sandbox, car aucun Android SDK local n’était installé. Ce point est traité dans le workflow GitHub Actions, qui installe explicitement le SDK requis. La compilation distante est donc le contrôle bloquant final avant d’annoncer les APK comme générées.

## OTA et limites honnêtes

Le lot livré fournit une mise à jour intégrée assistée pour les APK et une publication automatique. Il ne prétend pas fournir une OTA silencieuse de bundles WebView. Les changements JavaScript/CSS peuvent être publiés par Cloudflare Pages, mais l’application Capacitor installée ne remplace pas automatiquement ses ressources natives par du code distant.

Une vraie OTA WebView, par exemple avec Capgo, reste une décision séparée. Elle devra être validée avant adoption sur les critères de signature, compatibilité Capacitor 8, rollback, coût, intégrité, stockage du bundle et conformité Android. Aucune clé secrète Capgo n’est embarquée dans cette livraison.

## Procédure après livraison

Après fusion sur `master`, attendre les deux jobs APK et le job de publication. Vérifier que la release `mobile-latest` contient les deux fichiers, que `latest.json` porte les nouveaux SHA-256 et que Cloudflare Pages sert le même fichier JSON. Télécharger ensuite chaque APK sur un appareil de test et vérifier les packages `com.alliancecolis.client` et `com.alliancecolis.pro` avant diffusion terrain.
