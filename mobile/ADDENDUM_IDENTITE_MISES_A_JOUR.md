# Addendum obligatoire — identité officielle et mises à jour intégrées

Document source fourni par le propriétaire du projet le 17 novembre 2026.

Les exigences complètes sont conservées dans `pasted_content.txt` de l’espace de travail de livraison et sont résumées dans `RAPPORT_LIVRAISON_MOBILE_ALLIANCE_COLIS_2026-11-17.md`.

## Décisions opposables

- Application Client : **Alliance Colis** — `com.alliancecolis.client`.
- Application Professionnelle : **Alliance Colis Partners** — `com.alliancecolis.pro`.
- Les applicationId existants ne doivent pas être modifiés.
- Les logos officiels fournis sont utilisés pour les deux variantes.
- Les mises à jour OTA et les mises à jour APK sont deux catégories distinctes.
- Une modification native, une permission ou une dépendance native nécessite une nouvelle APK.
- Les mises à jour doivent être vérifiées par HTTPS, version, compatibilité et intégrité.
- Les clés secrètes ne doivent jamais être embarquées dans les applications.
- Chaque push validé vers `master` doit alimenter le pipeline de tests et de publication mobile.
