# Rapport d’audit — distribution Android Alliance Colis

Date : 2026-11-18
Dépôt : `sewanoudesam-ship-it/alliance-colis-v1.0.1`
Référence auditée : `master`, commit `4f1a263422b266829b23a94113e05bb6815a0f29`
Branche de travail locale : `alliancecolisdigital`

## 1. Résumé exécutif

Le dépôt contient deux projets Android Capacitor distincts et un workflow GitHub Actions qui sait compiler, signer, vérifier, publier sur Cloudflare Pages et appeler la fonction Supabase de notification. L’architecture métier de mise à jour est déjà largement présente.

La mise en production n’est pas opérationnelle au moment de l’audit pour deux raisons vérifiées :

1. Le projet Cloudflare Pages `alliance-colis-mobile-downloads` existe, mais ne possède aucun déploiement actif (`latest_deployment: null`) et les quatre URL publiques testées répondent HTTP 522.
2. La dernière exécution du workflow mobile (`44309435440`) échoue avant compilation dans les deux matrices, car `ANDROID_CLIENT_*` et `ANDROID_PARTNERS_*` requis pour la signature ne sont pas accessibles ou configurés. Le job de publication est donc correctement ignoré.

Aucune valeur secrète n’a été lue, révélée, remplacée ou supprimée. Aucune modification Supabase ou Cloudflare distante n’a été effectuée pendant cet audit.

## 2. Architecture constatée

- Frontend web : `frontend/`, Vite + React.
- Application Client : `frontend/android-client/`, application ID `com.alliancecolis.client`.
- Application Partners : `frontend/android-pro/`, application ID `com.alliancecolis.pro`.
- Configurations Capacitor séparées : `frontend/capacitor.client.config.ts` et `frontend/capacitor.pro.config.ts`.
- Version Android : valeurs initiales dans chaque `app/build.gradle`, remplacées dans CI par `versionCode = github.run_number` et `versionName = 1.0.<run_number>`.
- Manifest public : `frontend/public/mobile/latest.json`.
- Notification : fonction Supabase existante `notify-mobile-update`, version 4, sans doublon créé.
- Distribution APK : Cloudflare Pages, noms racine attendus par la fonction : `Alliance-Colis-release.apk` et `Alliance-Colis-Partners-release.apk`.

Les deux applications conservent leurs application IDs distincts. La mise à jour Android exige également la conservation de la même clé de signature pour chaque application ; le workflow vérifie l’empreinte SHA-256 du certificat avant publication.

## 3. Secrets et variables

| Nom | Utilisation constatée | Emplacement attendu | État vérifiable sans valeur |
|---|---|---|---|
| `ANDROID_CLIENT_KEYSTORE_BASE64` | Keystore de signature Client | GitHub Actions Secret | Requis par le workflow ; absent ou inaccessible lors du dernier run |
| `ANDROID_CLIENT_KEYSTORE_PASSWORD` | Mot de passe keystore Client | GitHub Actions Secret | Requis |
| `ANDROID_CLIENT_KEY_ALIAS` | Alias Client | GitHub Actions Secret | Requis |
| `ANDROID_CLIENT_KEY_PASSWORD` | Mot de passe clé Client | GitHub Actions Secret | Requis |
| `ANDROID_PARTNERS_KEYSTORE_BASE64` | Keystore de signature Partners | GitHub Actions Secret | Requis par le workflow ; absent ou inaccessible lors du dernier run |
| `ANDROID_PARTNERS_KEYSTORE_PASSWORD` | Mot de passe keystore Partners | GitHub Actions Secret | Requis |
| `ANDROID_PARTNERS_KEY_ALIAS` | Alias Partners | GitHub Actions Secret | Requis |
| `ANDROID_PARTNERS_KEY_PASSWORD` | Mot de passe clé Partners | GitHub Actions Secret | Requis |
| `ANDROID_CLIENT_SIGNING_CERT_SHA256` | Empreinte approuvée Client | GitHub Actions Variable | Requis |
| `ANDROID_PARTNERS_SIGNING_CERT_SHA256` | Empreinte approuvée Partners | GitHub Actions Variable | Requis |
| `GOOGLE_SERVICES_JSON_BASE64` | Configuration Firebase des deux packages | GitHub Actions Secret | Requis pour la production FCM |
| `CLOUDFLARE_API_TOKEN` | Déploiement Pages via Wrangler | GitHub Actions Secret | Requis ; permissions Pages deploy minimales |
| `MOBILE_UPDATE_PUSH_TOKEN` | Authentification dédiée vers la fonction Supabase | Supabase Edge Function + GitHub Actions Secret homonyme | Ne pas confondre avec le compte Firebase |
| `FCM_SERVICE_ACCOUNT_JSON` | OAuth FCM v1 | Secret Supabase de la fonction | Ne doit pas être copié dans GitHub |
| `SUPABASE_SERVICE_ROLE_KEY` | Lecture serveur des tokens FCM | Secret système Supabase de la fonction | Ne doit pas être copié dans GitHub |

Le compte Cloudflare vérifié est `ce5359b9f39985ad44bafbf63dac56c6`. Le projet Pages vérifié est `alliance-colis-mobile-downloads`.

## 4. Fonction Supabase existante

`notify-mobile-update` est active en version 4, avec `verify_jwt: false`. Elle utilise une authentification Bearer dédiée par `MOBILE_UPDATE_PUSH_TOKEN`, puis :

- valide strictement l’application, la version, le numéro de build, l’URL Cloudflare et le SHA-256 ;
- lit les appareils depuis `mobile_update_push_devices` avec la clé service ;
- obtient un jeton OAuth FCM à partir de `FCM_SERVICE_ACCOUNT_JSON` ;
- envoie les messages FCM par lots ;
- supprime les tokens déclarés `UNREGISTERED` ;
- ne journalise pas les tokens ni les réponses sensibles du fournisseur.

La migration `20261118125303_mobile_update_push_devices.sql` utilise des RPC authentifiées pour l’inscription et la désinscription des appareils, avec RLS forcée et aucun accès direct client à la table.

## 5. Écarts et corrections appliquées sur la branche de travail

- Le manifeste initial contenait encore deux URL GitHub alors que la fonction Supabase n’accepte que les URL Cloudflare Pages. Les deux URL ont été alignées sur le domaine Pages dans `frontend/public/mobile/latest.json`.
- Le rapport d’audit présent a été ajouté pour tracer les décisions et les résultats.
- Aucun secret, keystore, certificat ou fichier Firebase n’a été ajouté au dépôt.
- Le workflow existant reste limité à `master` pour la publication ; les Pull Requests peuvent compiler la matrice sans publier d’APK de production.

## 6. Résultats de tests

| Contrôle | Résultat |
|---|---|
| Dépôt et branche `master` inspectés | Réussi |
| Deux application IDs distincts | Réussi |
| Présence des workflows Android et CI | Réussi |
| Fonction Supabase `notify-mobile-update` version 4 inspectée | Réussi |
| Projet Supabase actif | Réussi |
| Projet Cloudflare Pages identifié | Réussi |
| Déploiement Cloudflare effectif | Échoué / aucun déploiement |
| URL APK Client publique | Non disponible, HTTP 522 |
| URL APK Partners publique | Non disponible, HTTP 522 |
| Manifestes publics Pages | Non disponible, HTTP 522 |
| Compilation de production signée | Non testable, secrets de signature non accessibles |
| Vérification de certificat | Non testable, keystores non accessibles |
| Test FCM réel | Non testable sans APK installée, tokens et secret Firebase |
| Test d’installation Android | Non testable dans cet environnement |

## 7. Intervention manuelle minimale requise

Un administrateur du dépôt doit configurer les secrets et variables GitHub listés ci-dessus, sans les transmettre dans une conversation. Les empreintes SHA-256 doivent être calculées à partir des certificats des keystores historiques réellement utilisés, et non inventées.

Après configuration, il faut pousser la branche de travail vers une Pull Request, vérifier le job de compilation, puis fusionner vers `master` selon la procédure habituelle. Le push sur `master` déclenchera la compilation signée, le déploiement Pages, la vérification publique et les notifications FCM.

La mission ne doit pas être considérée comme terminée tant qu’une exécution de production n’a pas confirmé les APK, les manifestes, les sommes SHA-256 et les URL publiques.
