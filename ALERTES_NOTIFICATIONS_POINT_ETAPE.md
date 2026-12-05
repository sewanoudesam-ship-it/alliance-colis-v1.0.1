# Alliance Colis — point d’étape des alertes natives

**5 décembre 2026 · État : implémentation partielle, pas encore livrée aux applications.**

## Production Supabase

Les migrations `native_notification_alerts`, `seller_order_notification_surface` et `notification_alert_supervision` sont appliquées au projet `cyhegnomrlzdbeepfnia`. Leur présence a été contrôlée dans l’historique des migrations et les objets principaux confirmés en base : `native_alerts_version`, `mobile_alert_stop_outbox`, le RPC admin et le trigger d’outbox.

**L’Edge Function modifiée `send-web-push` n’a pas été déployée.** Les notifications d’arrêt nouvellement créées ne sont donc pas encore traitées par la nouvelle logique FCM en production. Le système complet ne doit pas être considéré comme opérationnel ni annoncé comme tel.

## Modifications dans le worktree isolé

Branche `feat/native-alerts-audit`, dépôt `/home/ubuntu/alliance-colis-alerts`. Le checkout initial `/home/ubuntu/alliance-colis` est resté intact.

Les deux applications reçoivent les nouveaux services Android, le plugin natif, le receiver « Couper », les canaux Android versionnés et la correction d’héritage du service Push Capacitor pour relayer FCM au bridge JavaScript sans maintenir deux services concurrents. Le frontend contient le panneau de proposition coursier (sonnerie bornée à 40 s, bouton Couper), l’acquittement/routage, et le routage vendeur vers la commande. La Edge Function locale contient l’adaptation du format data-only v2, les vérifications de fraîcheur/rôle et la gestion des fins d’alerte. Trois fichiers de migration SQL correspondent aux migrations live.

Les fichiers WAV fournis par l’utilisateur ont été copiés sans altération dans les ressources `res/raw` des deux APK. Empreintes : boutique `8678b8f1ac4a8c6754274157f86b3acac97e8604d4fc89093a6caa31d20c9bae`, coursier `b25c8445f256d4b53c76969158ea141b9647cb2a6d16d853a6565e26cca1e218`.

La supervision admin UI n’est pas encore ajoutée.

## Vérifications

- `npm run lint` : réussi.
- `npm run build` : réussi (TypeScript + Vite); Vite avertit que certains bundles dépassent 500 kB.
- `npm run cap:client:sync` puis `npm run cap:pro:sync` : réussis, dépendances Android générées.
- `./gradlew assembleDebug` : non terminé. Après installation du JDK 21, Gradle bloque sur l’absence d’Android SDK (`ANDROID_HOME`/`sdk.dir` non configuré et SDK introuvable dans les emplacements vérifiés). Aucun APK debug ou release n’a donc été produit.
- Node installé : `22.23.4`, alors que le dépôt exige Node 24; les builds web ont réussi sous la version disponible.
- Pas de téléphone/ADB : aucun test matériel foreground, arrière-plan, écran verrouillé, vibration, permissions, ni capture/vidéo n’a été effectué. Aucun résultat Android simulé n’est présenté comme preuve.
- Aucun commit ni push `master` effectué; aucune nouvelle version APK publiée.

## Suite indispensable

1. Mettre à disposition un Android SDK (`ANDROID_HOME`) dans l’environnement, puis compiler les deux APK et vérifier les manifestes fusionnés.
2. Déployer l’Edge Function locale `send-web-push` via Supabase MCP et tester effectivement alertes/arrêts.
3. Ajouter le panneau admin et faire valider sur téléphone foreground, arrière-plan et écran verrouillé.
4. Après ces validations uniquement, créer la release APK et pousser les changements prêts vers `master`.

## Documents

- [Audit technique initial](./ALERTES_NOTIFICATIONS_AUDIT_INITIAL.md)
- Recherche externe : `/home/ubuntu/alliance-colis-alerts_external_research.md`
