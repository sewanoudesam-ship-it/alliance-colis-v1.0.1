# Plan de déploiement production — présence coursier et suivi temps réel

## État vérifié avant déploiement

- Le dépôt est propre côté branche Git de référence, avec trois changements locaux non publiés :
  - `frontend/src/components/courier/CourierDashboard.tsx` fusionné avec le statut en ligne/hors ligne ;
  - `frontend/src/services/courierPresenceService.ts` ajouté pour l’envoi GPS via RPC ;
  - migrations SQL de présence GPS et de publication Realtime ajoutées au dépôt.
- `npm run build` passe.
- `npm run lint` passe.
- Dans Supabase, la migration GPS est appliquée : `courier_presence`, `courier_position_updated_at` et `courier_update_presence(...)` existent.
- Dans Supabase, `public.deliveries` est déjà dans la publication `supabase_realtime`.
- Aucune présence GPS réelle ni position de livraison n’est actuellement enregistrée. Le parcours réel coursier-client reste donc à valider après publication.
- Aucun workflow de déploiement frontend n’est présent à la racine actuelle du dépôt. Le canal de publication du site public doit donc être confirmé avant l’étape de mise en ligne ; il ne faut pas supposer qu’un push GitHub suffit.

## Objectif de la mise en production

Publier une version où un coursier actif et déjà validé peut passer en ligne depuis son espace, partager sa position GPS avec le serveur, et permettre au client de voir la position de sa livraison évoluer en temps réel sans rechargement.

Le paiement, le KYC, les rôles existants et les visuels ne doivent pas être modifiés par ce déploiement.

## Périmètre technique

### Frontend

- `frontend/src/components/courier/CourierDashboard.tsx`
  - conserve les onglets missions, historique et portefeuille ;
  - ajoute En ligne/Hors ligne ;
  - ajoute Disponible/Indisponible temporairement ;
  - démarre et arrête le suivi GPS selon l’état du coursier ;
  - conserve l’affectation des missions par l’administrateur.
- `frontend/src/services/courierPresenceService.ts`
  - utilise `navigator.geolocation.watchPosition` ;
  - limite les envois à environ une mise à jour toutes les 15 secondes ;
  - appelle uniquement `courier_update_presence` ;
  - arrête le partage et repasse hors ligne lors du nettoyage du composant.
- `frontend/src/components/tracking/LiveTracking.tsx`
  - écoute les changements Realtime sur la ligne `deliveries` concernée ;
  - conserve le contrôle de fraîcheur de la position ;
  - affiche la carte uniquement lorsqu’une livraison existe.

### Supabase déjà préparé

- Table `public.courier_presence` avec RLS.
- RPC `public.courier_update_presence(...)` en `SECURITY DEFINER`.
- Colonne `public.deliveries.courier_position_updated_at`.
- Publication Realtime `supabase_realtime` incluant `public.deliveries`.

## Séquence de déploiement

### 1. Revue finale du changement

- Vérifier le diff complet des deux fichiers frontend et des deux migrations.
- Confirmer qu’aucune clé, donnée personnelle, ancienne logique de paiement ou modification de rôle n’est incluse.
- Vérifier que le dashboard n’affiche pas de position GPS à un client qui n’a pas de livraison correspondante.
- Vérifier que le coursier ne peut pas transmettre une position pour la livraison d’un autre coursier : ce contrôle est assuré par la RPC.

### 2. Validation locale

Exécuter depuis `frontend/` :

```bash
npm run build
npm run lint
```

Contrôles attendus : aucune erreur TypeScript, aucune erreur ESLint, aucun changement de dépendance non nécessaire.

### 3. Publication du code source

Créer un commit dédié contenant uniquement :

```text
feat: enable courier presence and live delivery tracking
```

Publier sur la branche de production après vérification du canal de déploiement réel. Le dépôt actuel ne contient pas de workflow frontend actif ; il faut donc utiliser le mécanisme d’hébergement déjà relié au site public ou rétablir un workflow contrôlé avant de considérer la publication effective.

### 4. Publication du frontend

Déployer le répertoire `frontend/` avec :

- `npm ci` ou l’équivalent déterministe basé sur `package-lock.json` ;
- `npm run build` ;
- publication de `frontend/dist` ;
- conservation des variables publiques Supabase déjà utilisées par le site ;
- conservation des règles SPA de `frontend/public/_redirects`.

Aucun secret FeexPay, Supabase secret key ou rôle serveur ne doit être ajouté au bundle frontend.

### 5. Contrôle post-publication technique

Vérifier sur l’URL de production :

- le dashboard coursier affiche le bloc En ligne/Hors ligne ;
- le navigateur demande l’autorisation GPS ;
- le bouton Hors ligne arrête le partage ;
- la page client affiche le suivi uniquement lorsqu’une livraison existe ;
- la console ne révèle aucun secret ni erreur de module ;
- la connexion Realtime passe à l’état `SUBSCRIBED`.

### 6. Test fonctionnel contrôlé

Utiliser un compte coursier déjà actif et validé ainsi qu’un compte client de test.

Préparer une livraison réellement assignée au coursier avec un statut parmi `accepted`, `picked_up` ou `in_progress`.

Scénario attendu :

1. Le coursier ouvre l’espace coursier en HTTPS.
2. Il choisit **Passer en ligne** et autorise la géolocalisation.
3. Une ligne apparaît dans `courier_presence` avec `is_online = true`, des coordonnées et `last_seen_at` récent.
4. La RPC met à jour `deliveries.courier_lat`, `courier_lng` et `courier_position_updated_at` pour la mission active.
5. Le client reçoit l’UPDATE Realtime de la livraison sans actualisation manuelle.
6. Le marqueur de la carte évolue après un déplacement GPS ou une nouvelle position simulée par l’appareil de test.
7. Le coursier choisit **Passer hors ligne**.
8. La présence repasse hors ligne et la géolocalisation est arrêtée côté navigateur.

### 7. Contrôles de sécurité

- Un client non propriétaire de la livraison ne doit pas recevoir ses coordonnées.
- Un compte client, boutique ou administrateur non coursier ne doit pas pouvoir appeler utilement la RPC.
- Un coursier inactif ou non validé doit être refusé par la RPC.
- Une position liée à une livraison non assignée doit être refusée.
- Les écritures directes sur `courier_presence` doivent rester bloquées.
- Les coordonnées ne doivent pas être écrites dans les logs applicatifs.

## Critères de réussite

Le déploiement est considéré comme réussi uniquement si les trois niveaux suivants sont confirmés :

1. **Frontend publié :** le nouveau dashboard est visible en production et le build déployé contient le service GPS.
2. **Serveur fonctionnel :** une session coursier réelle crée ou met à jour sa présence et actualise la livraison autorisée.
3. **Temps réel confirmé :** un client reçoit la mise à jour Realtime de `deliveries` sans rechargement.

Un build réussi seul ne constitue pas une validation du suivi GPS.

## Retour arrière

En cas de problème frontend, revenir au dernier bundle stable du site sans supprimer les objets Supabase GPS.

La migration est additive et peut rester en place pendant le rollback frontend. Le dashboard stable continuera de fonctionner sans utiliser la table de présence. Toute suppression SQL de la table, de la RPC ou de la publication Realtime est exclue du rollback immédiat afin d’éviter une perte de données ou une interruption d’autres clients.

## Décision de mise en ligne

Le code est prêt pour une publication contrôlée et les composants Supabase sont déjà appliqués. La mise en ligne ne doit être déclarée terminée qu’après le test avec un coursier réel, car aucune présence ni position n’existe actuellement en base et le canal de déploiement frontend n’est pas déclaré dans le dépôt.
