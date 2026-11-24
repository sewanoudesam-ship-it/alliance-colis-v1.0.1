# Références Android — téléchargement APK persistant

Consulté le 24 novembre 2026 pour le correctif de téléchargement des mises à jour Client et Partners.

## Constats utiles

- `DownloadManager` est un service système Android prévu pour les téléchargements HTTP longs. Il poursuit les téléchargements en arrière-plan, gère les reprises après erreur ou changement de connectivité et peut reprendre après redémarrage du système. Il requiert `INTERNET` et fournit un URI de contenu pour le fichier terminé. Source : [DownloadManager API](https://developer.android.com/reference/android/app/DownloadManager).
- WorkManager persiste le travail et peut retenter les échecs, mais Android précise que son horaire réel dépend des optimisations système. La documentation Doze indique que les jobs, y compris ceux de WorkManager, sont différés pendant Doze. Il ne doit donc pas servir à promettre un transfert immédiat écran verrouillé. Sources : [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started), [Doze et App Standby](https://developer.android.com/training/monitoring-device-state/doze-standby).
- L’écran verrouillé n’autorise pas à contourner Doze, les restrictions réseau/énergie, un arrêt forcé, les choix silencieux/Ne pas déranger ou les étapes interactives du Package Installer. Le comportement garanti doit être formulé comme « téléchargement confié au service système et persistant quand l’app passe en arrière-plan », avec une reprise possible selon le réseau et les règles d’économie d’énergie.

## Conséquence d’implémentation

Remplacer le thread Java de l’activité par `DownloadManager` pour le transfert. Conserver la validation stricte de l’URL et du SHA-256 avant l’installation. Si l’application quitte le premier plan ou le processus est arrêté, le téléchargement peut terminer sans lancer l’installateur en arrière-plan; l’installation reste une action utilisateur explicite lorsque l’appareil et Android le permettent.
