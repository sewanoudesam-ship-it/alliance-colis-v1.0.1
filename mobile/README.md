# Alliance Colis — Référentiel mobile

Ce dossier centralise les artefacts Android actuellement disponibles et la documentation de reprise.

## Applications

- Client : `com.alliancecolis.client`
- Professionnelle : `com.alliancecolis.pro`

## Artefacts présents

Les APK présentes dans `artifacts/debug-reference/` sont les APK debug fournies le 16 novembre 2026. Elles servent de références binaires et de fichiers de distribution contrôlée.

Elles ne remplacent pas les sources Android/Capacitor. Le dépôt ne contient pas encore le workspace Gradle original (`android-client`, `android-pro`, `gradlew`, manifests source et plugins). Un nouveau développeur doit récupérer ce workspace auprès du générateur initial avant de prétendre à une reconstruction reproductible.

## Diagnostic connu

Les deux APK ont été inspectées directement. Elles ciblent SDK 36, utilisent Capacitor, mais leur manifeste final ne contient que `INTERNET` et une permission interne AndroidX. Elles ne déclarent pas les permissions GPS, notification, caméra ou service foreground.

La correction des permissions doit être réalisée dans le code Android/Capacitor source, puis vérifiée dans le manifeste fusionné et dans une nouvelle APK. Il ne faut pas modifier une APK directement.

## Processus de reprise

1. Récupérer le workspace Android/Capacitor original.
2. Versionner les sources, manifests, Gradle wrapper, plugins et configurations.
3. Documenter les versions Node/JDK/Gradle/AGP.
4. Reproduire ces APK de référence sans changement.
5. Ajouter une CI qui construit Client et Professionnelle et vérifie leurs manifests.
6. Corriger les permissions GPS et le service foreground coursier.
7. Tester sur appareils réels.
8. Publier une release versionnée avec APK, SHA-256, commit et changelog.

## Attention

Ces APK sont des builds `debug-reference`. Elles ne doivent pas être présentées comme des releases production signées tant que le processus de signature, les permissions natives, les tests appareils et la chaîne de release ne sont pas validés.
