# Alliance Colis — Processus de reprise, publication et stabilisation mobile

**Objectif :** qu’un nouveau développeur puisse comprendre, reconstruire, auditer et publier les applications Client et Professionnelle sans dépendre d’un upload manuel d’APK.

## 1. Règle d’architecture à retenir

Une APK est un **artefact compilé**, pas le code source. Elle permet d’inspecter un manifeste et de récupérer certaines ressources, mais elle ne permet pas de reconstituer proprement :

- le projet Gradle complet ;
- les sources Android ;
- les versions exactes des plugins ;
- les scripts de génération ;
- les variables d’environnement ;
- les certificats de signature ;
- les tests et règles CI/CD.

Les APK Client et Professionnelle fournies sont donc à conserver comme **preuves et artefacts de référence**, mais le travail prioritaire est de récupérer le workspace Android/Capacitor original qui les a générées.

## 2. État de départ vérifié

Le dépôt `origin/master` inspecté ne contient actuellement aucun chemin Android/Capacitor/Gradle versionné. Les APK révèlent toutefois :

- Client : `com.alliancecolis.client` ;
- Professionnelle : `com.alliancecolis.pro` ;
- `minSdk` 24 ;
- `targetSdk` 36 ;
- configuration Capacitor embarquée ;
- `capacitor.plugins.json` vide ;
- aucun service Android déclaré ;
- uniquement `INTERNET` et une permission interne AndroidX.

**Conséquence :** on ne doit pas prétendre que les APK sont reproductibles tant que les sources Android et les fichiers de build ne sont pas dans Git.

## 3. Phase 0 — Gel et archivage des APK actuelles

Avant toute modification :

1. conserver les deux APK originales dans un stockage d’artefacts ou une release GitHub privée/public contrôlée ;
2. conserver leur SHA-256 dans un fichier d’inventaire ;
3. inscrire la date, le nom du générateur, le commit frontend supposé et l’environnement de build si connus ;
4. ne jamais mettre de secrets, clés de signature ou `.env` dans le dépôt ;
5. marquer ces APK comme `debug-reference`, et non comme versions production.

Empreintes de référence déjà vérifiées :

```text
Client
c7ffe84f29f19805c8c55ddfe6b7974f76a0c599ab02060196ca7aedbbd5922a

Professionnelle
01a078fa0084b92a84dce22b192b8f4af3c22b93ce62ab152e4733d22a23676d
```

## 4. Phase 1 — Récupération obligatoire du projet mobile original

Le développeur actuel doit fournir une archive ou un accès au workspace ayant produit les APK. L’archive doit contenir au minimum :

```text
mobile/
  README.md
  package.json
  package-lock.json ou pnpm-lock.yaml
  capacitor.config.client.ts ou capacitor.config.json
  capacitor.config.pro.ts ou capacitor.config.json
  android-client/
    gradlew
    gradlew.bat
    gradle/wrapper/
    settings.gradle*
    build.gradle*
    app/
      build.gradle*
      src/main/AndroidManifest.xml
  android-pro/
    gradlew
    gradlew.bat
    gradle/wrapper/
    settings.gradle*
    build.gradle*
    app/
      build.gradle*
      src/main/AndroidManifest.xml
```

Si les deux applications partagent un seul projet Android, le dépôt doit documenter explicitement les deux variantes/flavors et leurs `applicationId`.

À récupérer également :

- version Node ;
- version Java/JDK ;
- version Android Gradle Plugin ;
- version Gradle ;
- `compileSdk`, `targetSdk`, `minSdk` ;
- commandes exactes de synchronisation et de build ;
- variables publiques nécessaires ;
- procédure de signature ;
- liste des plugins Capacitor et leurs versions ;
- URL de production autorisée par la WebView ;
- politique de mise à jour et de rollback.

## 5. Phase 2 — Intégration propre dans Git

Créer une branche dédiée, par exemple :

```text
chore/mobile-source-recovery
```

Ajouter les sources mobiles dans un répertoire stable et documenté. Ne pas mélanger les APK binaires avec le code source.

Ajouter un `README.md` mobile contenant :

- architecture Client/Professionnelle ;
- commande d’installation ;
- commande de synchronisation Capacitor ;
- commande de build debug ;
- commande de build release ;
- emplacement des APK ;
- variables d’environnement ;
- procédure d’installation sur appareil ;
- limites connues ;
- procédure de diagnostic des permissions ;
- responsable de publication.

Ajouter aussi un inventaire versionné, par exemple :

```text
mobile/RELEASE_INVENTORY.md
mobile/permissions-baseline-client.txt
mobile/permissions-baseline-pro.txt
```

## 6. Phase 3 — Réalignement mobile/backend/frontend

Le frontend web et les deux applications doivent utiliser le même commit frontend ou un identifiant de build clairement affiché.

Le processus doit garantir :

1. le même contrat Supabase pour Client et Professionnelle ;
2. les mêmes URL Edge Functions de production ;
3. des surfaces distinctes Client/Professionnelle ;
4. aucun secret Supabase service role dans l’APK ;
5. aucun changement d’authentification, rôles, KYC ou FeexPay sans audit séparé ;
6. un marqueur de version visible dans l’application ;
7. un fichier de métadonnées de build contenant commit, date, variante et version.

Exemple de métadonnées attendues :

```json
{
  "app": "professional",
  "package": "com.alliancecolis.pro",
  "versionName": "1.0.1",
  "versionCode": 2,
  "frontendCommit": "<sha>",
  "buildCommit": "<sha>",
  "builtAt": "<ISO-8601>",
  "targetSdk": 36
}
```

## 7. Phase 4 — Correction native des permissions

### Client

Ajouter uniquement ce qui est nécessaire :

- `ACCESS_COARSE_LOCATION` ;
- `ACCESS_FINE_LOCATION` ;
- `POST_NOTIFICATIONS` si les notifications natives sont conservées ;
- plugin Capacitor correspondant et demande runtime au moment de l’action GPS ;
- `CAMERA` uniquement si une capture caméra native est réellement livrée.

Ne pas ajouter `ACCESS_BACKGROUND_LOCATION` au Client sans besoin métier validé.

### Professionnelle

Pour le suivi du coursier pendant une mission :

- `ACCESS_COARSE_LOCATION` ;
- `ACCESS_FINE_LOCATION` ;
- `ACCESS_BACKGROUND_LOCATION` ;
- `FOREGROUND_SERVICE` ;
- `FOREGROUND_SERVICE_LOCATION` ;
- `POST_NOTIFICATIONS` ;
- plugin ou module natif de localisation continue ;
- service foreground avec notification persistante ;
- reprise contrôlée après suspension et reconnexion réseau.

La séquence runtime doit être progressive :

1. expliquer l’usage ;
2. demander la localisation premier plan ;
3. confirmer la disponibilité du coursier ;
4. au démarrage d’une mission, expliquer le suivi hors écran ;
5. demander l’arrière-plan si nécessaire ;
6. démarrer le service foreground ;
7. arrêter le service à la fin ou à l’annulation autorisée de la mission.

## 8. Phase 5 — CI/CD obligatoire

Créer un workflow qui, pour chaque Pull Request mobile :

1. installe la version Node documentée ;
2. installe le JDK documenté ;
3. installe les dépendances verrouillées ;
4. construit le frontend ;
5. exécute `npx cap sync` pour Client et Professionnelle ;
6. compile les deux variantes ;
7. inspecte les manifests finaux ;
8. échoue si une permission attendue manque ;
9. échoue si une permission interdite est ajoutée ;
10. publie les APK debug comme artefacts CI ;
11. conserve les logs et métadonnées de build.

Le workflow `master` ne doit publier automatiquement une APK release qu’après :

- CI verte ;
- audit du manifeste ;
- test sur appareils réels ;
- approbation de la version ;
- génération d’un changelog ;
- archivage de l’APK et de son SHA-256.

## 9. Phase 6 — Publication web et backend

Le circuit actuel de production doit rester séparé :

### Frontend web

```text
branche de travail
→ Pull Request
→ lint
→ TypeScript/build
→ fusion master
→ déploiement Cloudflare Pages
→ vérification du commit public
```

### Supabase/Edge Functions

```text
migration versionnée
→ revue SQL/RLS
→ application contrôlée en production
→ fonctions Edge alignées
→ test de santé
→ journal de déploiement
```

### Mobile

```text
même commit frontend
→ cap sync Client/Professionnelle
→ build debug
→ audit manifeste
→ tests appareils
→ build release signé
→ release contrôlée
```

Une publication frontend ne doit pas être considérée comme une publication APK. Les deux cycles doivent partager le même identifiant de version mais rester traçables séparément.

## 10. Phase 7 — Stabilisation fonctionnelle

### Client

Valider :

- inscription/connexion ;
- Marketplace ;
- panier et checkout ;
- paiement Sandbox puis Live contrôlé ;
- recherche HERE et confirmation GPS ;
- L1, L2 et L3 selon le périmètre ;
- suivi commande/course ;
- notifications ;
- reprise après perte réseau ;
- refus puis réactivation GPS ;
- rotation et reprise d’activité ;
- absence de double commande/double paiement.

### Professionnelle

Valider séparément :

- connexion vendeur/coursier ;
- séparation stricte de l’espace professionnel ;
- commandes vendeur ;
- verrouillage des commandes finalisées ;
- missions coursier ;
- dispatch automatique/admin uniquement ;
- GPS précis ;
- navigation live ;
- suivi écran verrouillé ;
- suivi application minimisée ;
- notification foreground ;
- fin de mission et arrêt du service ;
- absence de divulgation du prix produit au coursier.

## 11. Critères de passage en production mobile

Une APK ne doit être déclarée prête que si :

- elle est reconstruite depuis Git sur une machine propre ;
- son package et sa variante sont corrects ;
- le manifeste final est archivé ;
- les permissions attendues sont présentes et demandées au bon moment ;
- aucune permission inutile n’est présente ;
- les services déclarés correspondent aux usages ;
- les fonctions critiques sont testées sur appareil réel ;
- le commit frontend/backend est connu ;
- l’APK, le mapping éventuel, les logs et le SHA-256 sont archivés ;
- un rollback vers l’APK précédente est possible.

## 12. Ordre de travail recommandé à partir de maintenant

1. Récupérer le workspace Android/Capacitor original.
2. Le déposer dans une branche dédiée sans modifier le comportement.
3. Reproduire exactement les deux APK actuelles.
4. Comparer packages, SDK, composants et manifestes.
5. Ajouter les sources et le runbook dans Git.
6. Ajouter la CI de build et d’audit des manifestes.
7. Corriger d’abord les permissions GPS Client/Professionnelle.
8. Ajouter le service foreground du coursier.
9. Recompiler et installer sur appareils réels.
10. Stabiliser les parcours Client et Professionnelle.
11. Publier une release Android contrôlée.
12. Continuer les évolutions uniquement par branche, Pull Request, CI et release versionnée.

**Principe directeur :** aucun nouveau développeur ne doit avoir besoin d’un APK envoyé manuellement pour comprendre l’application. Il doit trouver dans Git le code, les variantes, les manifests, les plugins, les commandes de build, la CI, les versions et les limites connues.
