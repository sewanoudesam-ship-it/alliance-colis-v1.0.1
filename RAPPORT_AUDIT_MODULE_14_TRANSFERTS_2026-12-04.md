# Audit initial — Module 14 : incidents, transferts et réaffectations

**Projet :** Alliance Colis
**Auteur :** Samson HOUNDE
**Date :** 4 décembre 2026
**Production Supabase :** `cyhegnomrlzdbeepfnia` (`ACTIVE_HEALTHY`, PostgreSQL 17.6.1, `eu-west-1`)
**Source auditée :** cahier des charges transmis dans `pasted_content.txt`.

## Résultat synthétique

Le projet dispose déjà de briques logistiques réutilisables :

- `public.deliveries` avec un seul `courier_id` opérationnel ;
- `public.delivery_requests` pour les missions L2/L3 ;
- `public.delivery_incidents` pour les incidents GPS et routage ;
- `public.courier_presence` pour la présence, disponibilité et dernière position ;
- `public.delivery_dispatch_offers` pour les offres de dispatch ;
- RPC d’affectation administrative, dispatch automatique, réponse aux offres et mise à jour des statuts ;
- `public.audit_logs` et `public.notifications` réutilisables ;
- portefeuille et ledger financier existants.

En revanche, la production ne possède pas encore de mécanisme complet de transfert de course :

- aucune table de demande de transfert ;
- aucun historique immuable ancien/nouveau coursier ;
- aucun état métier dédié au transfert ;
- aucun protocole de remise physique entre coursiers ;
- aucun OTP/QR dédié au transfert ;
- aucune séparation explicite entre réaffectation avant récupération et transfert après récupération ;
- aucune fonction atomique garantissant l’unicité de la responsabilité pendant la réaffectation ;
- aucune répartition financière par période de prise en charge.

## Tables existantes vérifiées en production

### `public.deliveries`

Colonnes utiles :

- `id` ;
- `order_id` nullable ;
- `courier_id` nullable ;
- `status` (`delivery_status`) ;
- `delivery_mode` ;
- `delivery_fee` ;
- `courier_amount` ;
- `alliance_amount` ;
- `courier_position_updated_at` ;
- `pickup_latitude`, `pickup_longitude` ;
- `delivery_latitude`, `delivery_longitude` ;
- champs existants de confirmation client ;
- `delivery_request_id`.

Le champ `courier_id` ne doit pas être utilisé seul pour représenter l’historique d’un transfert.

### `public.delivery_requests`

La table couvre L2/L3, les adresses, coordonnées, tarifs, paiement et état de la demande. Elle possède un lien unique vers `deliveries` via `delivery_id`. Elle doit rester inchangée pour conserver le numéro et la commande d’origine.

### `public.delivery_incidents`

Cette table couvre actuellement des incidents techniques liés aux coordonnées, à la route et à la fraîcheur GPS. Elle ne couvre pas encore les motifs métier du Module 14 comme accident, panne, santé, sécurité ou coursier injoignable.

### `public.courier_presence`

Colonnes vérifiées :

- `courier_id` ;
- `is_online` ;
- `is_available` ;
- `latitude`, `longitude` ;
- `accuracy_m` ;
- `last_seen_at` ;
- `updated_at`.

Ces données peuvent alimenter la recherche de remplaçants, avec filtre de fraîcheur et de précision.

### `public.delivery_dispatch_offers`

Cette table gère les offres de dispatch initiales (`pending`, `accepted`, `rejected`, `expired`, `cancelled`). Elle n’est pas suffisante pour un transfert, car elle ne contient ni demandeur, ni motif, ni remise physique, ni ancien coursier, ni preuve OTP/QR.

### `public.audit_logs` et `public.notifications`

Ces tables peuvent recevoir les traces administratives et notifications, sous réserve de respecter les contrats et politiques RLS existants.

## RPC existantes vérifiées

Les fonctions de production comprennent notamment :

- `admin_assign_delivery_courier(uuid, uuid)` ;
- `admin_assign_nearest_courier(uuid, numeric)` ;
- `admin_auto_dispatch_delivery(uuid, numeric, integer)` ;
- `admin_dispatch_next_courier(uuid)` ;
- `admin_list_courier_assignment_options()` ;
- `admin_update_delivery_incident(uuid, text, text)` ;
- `courier_accept_assigned_delivery(uuid)` ;
- `courier_respond_dispatch_offer(uuid, boolean)` ;
- `courier_update_delivery_status(uuid, delivery_status)` ;
- `courier_update_presence(boolean, boolean, double precision, double precision, double precision, uuid)` ;
- `customer_confirm_delivery(uuid, text, text)`.

La future fonctionnalité devra éviter de contourner les RPC sécurisées existantes et devra créer des RPC dédiées avec verrouillage transactionnel.

## Risques identifiés

1. Modifier directement `deliveries.courier_id` ferait perdre l’identité du coursier initial.
2. Une réaffectation pendant `picked_up` ou `in_progress` pourrait permettre au remplaçant de poursuivre sans preuve de remise physique.
3. Les fonctions financières existantes peuvent interpréter un changement direct de coursier comme une nouvelle responsabilité et provoquer un double paiement si aucune clôture de période n’est prévue.
4. Les offres de dispatch initiales ne garantissent pas à elles seules l’absence de conflits lors d’un transfert.
5. Les notifications doivent être émises seulement après une transition transactionnelle confirmée.
6. L’administration doit être la seule à pouvoir imposer une exception de remise physique, avec justification obligatoire et journalisation.

## Architecture recommandée avant développement

Créer un module dédié composé au minimum de :

- une table de demandes de transfert ;
- une table d’événements immuables du transfert ;
- une table de remise physique/OTP/QR ;
- une table de segments de responsabilité financière ou un snapshot de répartition ;
- RPC coursier pour demander et consulter ;
- RPC admin pour approuver, refuser, rechercher, désigner et confirmer une exception ;
- RPC coursier initial et remplaçant pour confirmer la remise ;
- contraintes empêchant deux transferts actifs ou deux responsables simultanés ;
- politiques RLS et journalisation.

Les missions non récupérées peuvent être réaffectées directement par l’administration. Les missions déjà récupérées doivent rester bloquées pour le nouveau coursier jusqu’à la confirmation OTP/QR ou à une exception administrative journalisée.

## État de l’intervention

À ce stade, aucune migration de Module 14 n’a été appliquée en production et aucune donnée métier n’a été modifiée. L’audit préalable demandé par le cahier des charges est en cours ; la prochaine étape est la conception et la validation des contrats de transfert avant migration et intégration frontend Partners/Admin.
