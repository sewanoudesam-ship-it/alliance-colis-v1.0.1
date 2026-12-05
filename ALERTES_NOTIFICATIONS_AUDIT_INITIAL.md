# Alliance Colis — audit initial des alertes sonores et vibratoires

**État avant implémentation · 5 décembre 2026**
Dépôt privé `sewanoudesam-ship-it/alliance-colis-v1.0.1`, worktree `/home/ubuntu/alliance-colis-alerts`, branche `feat/native-alerts-audit`, base `bd5f3b725c7e7bf15446ef9ce6cec9311d870c98`. Le worktree est propre. L’autre checkout local, qui contient des modifications de parrainage et d’autres travaux sans rapport, a été préservé.

## Périmètre réel constaté

Alliance Colis comprend une PWA React/Vite/TypeScript et deux applications Android Capacitor distinctes : `com.alliancecolis.client` et `com.alliancecolis.pro`. Les versions de build consultées sont Capacitor 8.x; les APK déclarent `POST_NOTIFICATIONS`, avec `targetSdkVersion=36` et `minSdkVersion=24`. L’environnement ne possède ni téléphone Android ni ADB.

L’inscription FCM est liée à la fois à l’utilisateur connecté et à l’identifiant d’application Android. L’Edge Function `send-web-push` choisit l’application selon `target_surface`, récupère uniquement les appareils de cet utilisateur et de cette application, et applique `claim_fcm_notification_delivery` pour éviter une seconde livraison par appareil. Elle envoie aujourd’hui un message FCM contenant un bloc `notification`, un bloc `data`, la priorité Android `HIGH`, le canal `alliance-business` et un TTL fixe de 86 400 secondes. Les jetons déclarés non enregistrés sont supprimés.

Le service frontend crée le seul canal Android `alliance-business`. En premier plan, il programme une notification locale sur ce canal. Il ne configure aucun son Alliance Colis dans les ressources Android, aucun canal séparé courses/commandes/ordinaire et aucun récepteur FCM natif spécialisé. Le plugin Capacitor publié relaye les messages à l’interface JavaScript; il ne construit pas de notification native personnalisée pour un message data-only en arrière-plan. Le son WebAudio et `navigator.vibrate()` de l’écran coursier sont pilotés depuis la page visible et ne couvrent pas une application fermée.

## Parcours métier et serveur

Les propositions automatiques et manuelles passent déjà par l’unique fonction SQL `create_delivery_dispatch_offer`. Elle valide la course et le coursier, insère une offre pendante avec `expires_at`, puis crée une notification dédiée au coursier avec `reference_type='dispatch_offer'`. Le dispatch automatique et l’affectation administrative doivent continuer à utiliser cette voie; aucun second moteur d’offres n’est nécessaire.

Les états `accepted`, `rejected`, `expired` et `cancelled` existent déjà. L’expiration est matérialisée lorsque le code de dispatch ou de réponse la constate; le compte à rebours de l’interface utilise `server_now` et `expires_at`. Les fonctions qui changent l’offre ne créent toutefois pas d’événement push de clôture. Une offre remplacée/annulée peut donc laisser un appareil en train de sonner jusqu’à son expiration si aucun arrêt natif n’est ajouté.

La boutique est actuellement avisée lorsque la commande passe à `paid`, et non au simple INSERT initial de la commande. Le déclencheur `seller_order_paid_notification` s’appuie sur `order_items.shop_id` et `shops.owner_id`, déduplique par propriétaire/type/référence de commande et envoie un message générique; il ne transmet pas la liste des articles d’autres boutiques. Cette logique de déclenchement est déjà en production. L’alerte ne doit donc ni inventer un destinataire depuis le navigateur ni modifier le paiement ou son flux.

L’accusé de lecture met à jour `notifications.is_read/read_at` sans changer le statut commande. Cette séparation correspond au besoin, mais la mise à jour ne produit pas actuellement de message natif de clôture. La liste React marque une notification comme lue mais ne route pas vers la commande liée. Le clic natif professionnel route une proposition vers `dispatch_offer_id`; pour une commande il ouvre l’onglet commandes sans transmettre l’ID de la commande. Aucun compartiment d’administration dédié à l’état des notifications et de leurs tentatives n’a été trouvé dans les composants admin.

## Écarts à combler

Le mécanisme actuel ne garantit pas la sonnerie personnalisée ou sa répétition en arrière-plan, ni la vibration répétée. Un canal créé précédemment ne peut pas être reconfiguré par une version ultérieure de l’application : de nouveaux ID de canaux et des ressources audio dédiées sont nécessaires. La première demande de permission doit aussi être précédée d’une explication compréhensible; l’interface actuelle de l’application propose une activation utilisateur, tandis que le démarrage natif client demande plusieurs permissions ensemble.

Le TTL d’un jour est trop long pour une proposition à durée de vie de quelques minutes : une offre close ne doit pas être rejouée après reconnexion. La nouvelle voie native devra rejeter une offre dont l’échéance est passée, borner les messages, dédupliquer à la fois côté serveur et côté appareil, et recevoir un événement d’arrêt sur acceptation/refus/expiration/annulation. Pour la boutique, la consultation et les changements métiers doivent produire un arrêt natif distinct du statut de commande. Un déploiement progressif est nécessaire : les anciennes APK ne savent pas traiter un message FCM data-only; les appareils doivent annoncer leur capacité avant que le serveur n’envoie un format réservé à la nouvelle version.

## Architecture à implémenter après cet audit

La direction retenue est un traitement FCM natif pour les notifications métier des APK Capacitor, avec des messages data-only pour les installations compatibles, trois nouveaux canaux Android à ID versionnés (« Nouvelles courses », « Nouvelles commandes », « Notifications ordinaires »), des URI audio spécifiques et des motifs haptiques adaptés. Le récepteur construit une notification visible; `Notification.FLAG_INSISTENT` permet à Android de répéter l’audio jusqu’à l’annulation de la notification ou à l’ouverture du volet, sans détourner un service de lecture média. L’offre est expirée localement à partir de `expires_at`, et les arrêts métier sont relayés par un outbox backend idempotent. Aucun plein écran ni service au premier plan ne sera employé pour simuler un appel.

La priorité FCM élevée reste réservée au contenu visible, immédiat et pertinent. Le canal, la permission runtime, le volume, le mode silencieux, Ne pas déranger et les réglages du fabricant restent sous contrôle de la personne. Les appareils non mis à niveau conservent le format de notification existant jusqu’à l’annonce de leur capacité native. Pour une commande, le serveur conserve le destinataire issu des lignes de commande et le texte générique; les détails affichés après ouverture doivent être filtrés par boutique côté serveur/RLS. Les règles de paiement, livraison, commission et parrainage restent hors périmètre.

Le motif de vibration de canal n’offre pas, à lui seul, de garantie de répétition jusqu’à une clôture. Une vibration native répétée devra être bornée, annulable et testée sur appareil réel. Les API Android et leurs réglages utilisateur ne permettent pas de promettre un résultat identique pour chaque OEM, volume, mode silencieux ou état réseau. Ce rapport ne constitue pas une preuve de test physique.

## État des vérifications avant modification

L’inspection live de Supabase a été en lecture seule sur `cyhegnomrlzdbeepfnia`; aucune migration n’a été créée/appliquée et aucune Edge Function n’a été déployée. Les workflows GitHub visibles les plus récents réussis étaient au commit `ea4fed3e2b00addf173c7ef130d1987f04c5b6d1`; l’échec Frontend CI antérieur au commit `c414726e…` concernait le formatage Deno de `send-web-push`. Aucun run n’était listé pour la tête `bd5f3b7…` au moment du contrôle. Lint, tests et builds de la branche de travail ne sont pas encore exécutés. Aucun test foreground/background/écran verrouillé, capture ou vidéo Android réelle n’a été réalisé.

## Références

[1]: https://developer.android.com/develop/ui/views/notifications/time-sensitive "Display time-sensitive notifications"
[2]: https://firebase.google.com/docs/cloud-messaging/android-message-priority "Set and manage Android message priority"
[3]: https://developer.android.com/about/versions/14/changes/fgs-types-required "Foreground service types are required"
[4]: https://developer.android.com/develop/ui/compose/notifications/channels "Create and manage notification channels"
[5]: https://developer.android.com/reference/android/app/Notification#FLAG_INSISTENT "Notification.FLAG_INSISTENT"
[6]: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start "Restrictions on starting a foreground service from the background"
[7]: https://developer.android.com/about/versions/14/summary "Android 14 features and changes list"
