# Alliance Colis — Audit binaire des permissions Android

**Date :** 16 novembre 2026  
**Mode :** lecture seule — aucune modification et aucune reconstruction  
**APK inspectées :**

- `Alliance-Colis-Client-debug.apk`
- `Alliance-Colis-Professionnelle-debug.apk`

## 1. Verdict exécutif

Les deux APK sont valides et utilisent Capacitor. Cependant, leur manifeste final contient uniquement :

- `android.permission.INTERNET` ;
- une permission interne générée par AndroidX pour les broadcast receivers non exportés.

Elles ne déclarent pas :

- `ACCESS_FINE_LOCATION` ;
- `ACCESS_COARSE_LOCATION` ;
- `ACCESS_BACKGROUND_LOCATION` ;
- `FOREGROUND_SERVICE` ;
- `FOREGROUND_SERVICE_LOCATION` ;
- `POST_NOTIFICATIONS` ;
- `CAMERA` ;
- permissions générales de stockage.

Les APK ne contiennent également **aucun service Android déclaré**. La cause de l’absence des autorisations dans les paramètres Android est donc confirmée : **les permissions natives correspondantes ne sont pas présentes dans le manifeste final des APK**.

Le code web peut appeler `navigator.geolocation`, mais Android ne peut pas accorder à l’application une permission native qui n’a pas été déclarée dans le manifeste. Le suivi coursier en arrière-plan est également impossible à garantir avec ces APK, car aucun service foreground de localisation n’est déclaré.

## 2. Méthode et empreintes

L’audit a été réalisé directement sur le manifeste binaire et les ressources embarquées de chaque APK, sans installer ni modifier les fichiers.

| APK | Taille | SHA-256 |
|---|---:|---|
| Client | 6,7 Mo | `c7ffe84f29f19805c8c55ddfe6b7974f76a0c599ab02060196ca7aedbbd5922a` |
| Professionnelle | 6,7 Mo | `01a078fa0084b92a84dce22b192b8f4af3c22b93ce62ab152e4733d22a23676d` |

## 3. APK Client — `com.alliancecolis.client`

### 3.1 Identité et SDK

| Élément | Valeur constatée |
|---|---|
| Package | `com.alliancecolis.client` |
| Version code | `1` |
| Version name | `1.0` |
| `minSdk` | `24` |
| `targetSdk` | `36` |
| Activité principale | `com.alliancecolis.client.MainActivity` |

### 3.2 Permissions réellement déclarées

```text
android.permission.INTERNET
com.alliancecolis.client.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
```

La seconde permission est une permission interne générée pour les composants AndroidX non exportés. Ce n’est pas une permission GPS, notification, caméra ou stockage demandée à l’utilisateur.

### 3.3 Composants déclarés

```text
Activité :  com.alliancecolis.client.MainActivity
Services :  aucun
Receivers : androidx.profileinstaller.ProfileInstallReceiver
Providers : androidx.core.content.FileProvider
            androidx.startup.InitializationProvider
```

### 3.4 Diagnostic Client

La localisation précise ne peut pas fonctionner comme une permission Android native complète dans cette APK, car `ACCESS_FINE_LOCATION` et `ACCESS_COARSE_LOCATION` sont absentes.

Les notifications Android natives ne peuvent pas être correctement autorisées par cette APK, car `POST_NOTIFICATIONS` est absente et aucun plugin de notifications n’est déclaré.

La caméra native n’est pas déclarée. Les fichiers peuvent éventuellement passer par le sélecteur système/WebView, mais cela ne constitue pas une permission générale de stockage.

`ACCESS_BACKGROUND_LOCATION` n’est pas nécessaire pour le parcours Client actuel.

## 4. APK Professionnelle — `com.alliancecolis.pro`

### 4.1 Identité et SDK

| Élément | Valeur constatée |
|---|---|
| Package | `com.alliancecolis.pro` |
| Version code | `1` |
| Version name | `1.0` |
| `minSdk` | `24` |
| `targetSdk` | `36` |
| Activité principale | `com.alliancecolis.pro.MainActivity` |

### 4.2 Permissions réellement déclarées

```text
android.permission.INTERNET
com.alliancecolis.pro.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
```

### 4.3 Composants déclarés

```text
Activité :  com.alliancecolis.pro.MainActivity
Services :  aucun
Receivers : androidx.profileinstaller.ProfileInstallReceiver
Providers : androidx.core.content.FileProvider
            androidx.startup.InitializationProvider
```

### 4.4 Diagnostic Professionnelle

L’APK Professionnelle ne possède aucune permission de localisation Android. Le coursier ne peut donc pas disposer d’une localisation native précise correctement déclarée dans l’application.

Elle ne possède pas non plus :

- `ACCESS_BACKGROUND_LOCATION` ;
- `FOREGROUND_SERVICE` ;
- `FOREGROUND_SERVICE_LOCATION` ;
- `POST_NOTIFICATIONS`.

Il n’existe aucun service Android déclaré pouvant continuer à transmettre la position lorsque l’application est minimisée, lorsque l’écran est verrouillé ou lorsque la WebView est suspendue.

Le code web `watchPosition()` et le heartbeat de 30 secondes ne remplacent pas un service foreground Android. Ils fonctionnent uniquement tant que l’environnement WebView reste actif et autorisé à fournir la position.

## 5. Plugins et couche native

Les ressources embarquées contiennent bien une configuration Capacitor :

### Client

```json
{
  "appId": "com.alliancecolis.client",
  "appName": "Alliance Colis Client",
  "webDir": "dist",
  "android": { "path": "android-client" },
  "server": { "androidScheme": "https" }
}
```

### Professionnelle

```json
{
  "appId": "com.alliancecolis.pro",
  "appName": "Alliance Colis Professionnelle",
  "webDir": "dist",
  "android": { "path": "android-pro" },
  "server": { "androidScheme": "https" }
}
```

Dans les deux APK :

```json
[]
```

`capacitor.plugins.json` est vide. Le runtime Capacitor de base est présent, mais aucun plugin Capacitor fonctionnel de géolocalisation, notifications push, caméra ou suivi en arrière-plan n’est embarqué.

## 6. Pourquoi les autorisations n’apparaissent pas dans Android

La cause n’est pas Cloudflare, Supabase ou l’authentification.

La cause est le manifeste final des APK :

1. les permissions dangereuses ne sont pas déclarées ;
2. aucun plugin natif correspondant n’est installé/enregistré ;
3. aucun service Android de localisation n’est déclaré ;
4. l’interface web appelle des API navigateur, mais cela ne crée pas automatiquement les permissions Android nécessaires ;
5. Android ne présente donc aucune fiche d’autorisation GPS, caméra ou notification pour ces APK.

Autrement dit, demander la géolocalisation depuis React ne suffit pas pour une application Capacitor. Il faut aligner simultanément :

- le manifeste Android ;
- le plugin natif ;
- la demande runtime ;
- la gestion des refus ;
- le service foreground pour le suivi hors écran.

## 7. État fonctionnel par besoin

| Besoin | Client | Professionnelle | État constaté |
|---|---|---|---|
| Internet/API | Oui | Oui | Permission présente |
| GPS précis premier plan | Non garanti nativement | Non garanti nativement | Permissions absentes |
| GPS arrière-plan | Non requis | Non fonctionnel de manière fiable | Permission/service absents |
| Notifications push Android | Non garanti | Non garanti | `POST_NOTIFICATIONS` absente |
| Web Push navigateur | Code web présent | Code web présent | Dépend du support WebView/PWA |
| Caméra native | Non déclarée | Non déclarée | Plugin/permission absents |
| Sélection de fichiers | Possible via système/WebView | Possible via système/WebView | Pas de stockage large requis |
| Service foreground | Non | Non | Aucun service déclaré |

## 8. Correctifs proposés — non appliqués

### 8.1 Client

Ajouter uniquement les capacités nécessaires au parcours Client :

- `ACCESS_COARSE_LOCATION` ;
- `ACCESS_FINE_LOCATION` ;
- `POST_NOTIFICATIONS` si les notifications natives sont retenues ;
- plugin Capacitor de géolocalisation et demande runtime au moment de l’action utilisateur ;
- plugin de notifications uniquement si le Web Push ne suffit pas ;
- `CAMERA` uniquement lorsqu’une vraie fonction de prise de photo sera confirmée.

Ne pas ajouter `ACCESS_BACKGROUND_LOCATION` au Client sans exigence métier précise.

### 8.2 Professionnelle

Pour le suivi coursier similaire à Yango :

- `ACCESS_COARSE_LOCATION` ;
- `ACCESS_FINE_LOCATION` ;
- `ACCESS_BACKGROUND_LOCATION`, après accord foreground et explication utilisateur ;
- `FOREGROUND_SERVICE` ;
- `FOREGROUND_SERVICE_LOCATION` ;
- `POST_NOTIFICATIONS` ;
- plugin ou module natif de localisation background ;
- service foreground affichant une notification permanente pendant une mission ;
- stratégie de reprise après redémarrage ou suspension contrôlée.

La demande doit être séquencée : localisation premier plan, activation d’une mission, explication claire, puis arrière-plan si nécessaire. Il ne faut pas demander toutes les permissions au premier lancement.

### 8.3 Contrôle après correction

Avant de reconstruire et publier une nouvelle version :

1. vérifier le manifeste source Client et Professionnelle ;
2. exécuter `npx cap sync android` pour chaque variante ;
3. inspecter le manifeste fusionné ;
4. confirmer les permissions et services dans l’APK final ;
5. installer sur Android 10, 12, 13 et version récente ;
6. tester GPS visible, écran verrouillé, application minimisée et processus arrêté ;
7. tester les notifications après refus, acceptation et réactivation depuis les paramètres ;
8. confirmer qu’aucune permission inutile n’a été ajoutée.

## 9. Conclusion de l’audit

Les deux APK sont correctement identifiées et analysées. Le problème est confirmé au niveau natif : elles ont été produites sans les permissions et services nécessaires.

Le correctif doit donc porter sur la chaîne Android/Capacitor, pas sur Supabase, l’authentification ou Cloudflare.

**Statut : DIAGNOSTIC TERMINÉ — CORRECTION NON APPLIQUÉE, conformément à la consigne.**
