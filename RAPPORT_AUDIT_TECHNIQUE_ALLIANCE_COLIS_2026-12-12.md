# Audit technique Alliance Colis

**Auteur :** Samson HOUNDE
**Date :** 12 décembre 2026
**Périmètre :** frontend React/TypeScript, historique client, suivi partagé, projections SQL de suivi, services de paiement et workflows CI visibles dans le dépôt restauré.
**Référence dépôt :** branche `master`, HEAD `2f6cb77` au démarrage de l’audit.

## Conclusion opérationnelle

Le défaut montré par la capture est démontré dans le code. Le suivi client utilisait l’état métier `payment_pending` comme s’il s’agissait d’un statut de paiement. Le même risque existait dans le suivi partagé : les projections SQL copiaient le dernier statut de `payments` sans filtrer `paid`.

La correction est appliquée sur quatre niveaux :

1. la liste principale « Suivi » ne traduit plus `payment_pending` par « Paiement en attente » ;
2. le suivi partagé public n’affiche le paiement que lorsque la valeur est strictement `paid` ;
3. une migration SQL nettoie les projections existantes et fait en sorte que les prochaines projections ne stockent que `paid` ou `NULL`.
4. le RPC `list_customer_service_history` exclut désormais les commandes et courses qui ne possèdent pas au moins un paiement strictement `paid` ; une ouverture directe ou une recherche est également refusée par le frontend si le paiement courant n’est pas `paid`.

Les lignes de paiement restent en base. Elles restent donc disponibles pour la réconciliation financière et les espaces internes. Aucun paiement n’est supprimé par cette correction.

## Anomalies démontrées

| ID | Gravité | Zone | Constat | Impact |
|---|---|---|---|---|
| PAY-01 | P1 | Suivi client | Le RPC `list_customer_service_history` renvoie `o.status` ou `r.status`. Le frontend cherchait d’abord ce statut dans `PAYMENT_STATUS_LABELS`. Ainsi, `payment_pending` devenait « Paiement en attente » dans la liste des services. | Un paiement non validé était présenté comme un élément de suivi client, ce qui contredisait la règle produit. |
| PAY-02 | P1 | Suivi partagé et backend SQL | Les fonctions `refresh_order_share_tracking` et `refresh_delivery_request_share_tracking` sélectionnaient le statut du paiement le plus récent sans condition `status = 'paid'`. | `pending`, `processing`, `failed`, `cancelled`, `refunded` ou `reconciliation_pending` pouvaient être copiés dans la projection exposée au suivi partagé. |
| PAY-03 | P2 | Frontend suivi partagé | `PublicOrderSharePage` affichait toute valeur non nulle de `tracking.payment_status`, avec un libellé pour chaque état. | Le frontend pouvait afficher un état financier non validé même si la projection SQL était ancienne ou non rafraîchie. |
| PAY-04 | P2 | Frontend paiement | `getLatestRelevantPayment` récupère les tentatives récentes et privilégie `paid`, puis les états intermédiaires. | Cette lecture est nécessaire au flux de reprise et de confirmation du paiement, mais elle ne doit jamais être réutilisée directement comme badge de suivi client. Les écrans examinés filtrent désormais l’affichage. |

## Preuves dans le dépôt

### PAY-01 — origine du badge « Paiement en attente »

Le RPC historique unifié renvoie directement le statut métier de la commande ou de la course :

- `supabase/migrations/20261022070000_unified_service_history_and_external_course_admin.sql:34-45` renvoie `o.status::text` pour les commandes ;
- `supabase/migrations/20261022070000_unified_service_history_and_external_course_admin.sql:57-68` renvoie `r.status` pour les courses ;
- avant correction, `frontend/src/components/customer/OrderTracking.tsx` appliquait `PAYMENT_STATUS_LABELS` avant les autres familles de statut.

Cette combinaison explique directement la capture où `payment_pending` apparaît comme « Paiement en attente » dans l’onglet Suivi.

### PAY-02 — exposition SQL non filtrée

La projection précédente sélectionnait le dernier paiement sans filtrage :

- `supabase/migrations/20261209235500_shared_tracking_route_segments.sql:15-18` sélectionnait `p.status::text` pour une commande ;
- `supabase/migrations/20261212115810_live_tracking_share_all_delivery_modes.sql:33-36` sélectionnait `p.status::text` pour une course L2/L3.

Ces fonctions alimentent `order_share_tracking.payment_status`, lu ensuite par `PublicOrderSharePage`.

## Corrections réalisées

### Frontend du suivi client

Dans `frontend/src/components/customer/OrderTracking.tsx:39-46`, le libellé dépend désormais du type de service. `payment_pending` devient « Commande enregistrée » ou « Course enregistrée ». Il n’est plus rendu comme un statut de paiement.

La liste principale applique cette fonction avec le type de service dans `frontend/src/components/customer/OrderTracking.tsx:382`.

Le détail d’une commande ou d’une course n’affiche le bloc financier que lorsque `selectedPayment?.status === 'paid'`. Cette règle était déjà présente dans le commit `c4fb9a3` et est conservée.

Le détail ne propose plus d’action de paiement ou d’annulation dans le module Suivi et ne présente plus de message indiquant l’absence d’un paiement confirmé. Le paiement et les actions de reprise restent traités dans les parcours métier dédiés, hors de ce module client.

### Suivi partagé/public

Dans `frontend/src/components/customer/PublicOrderSharePage.tsx:77`, le paiement est rendu uniquement si `tracking.payment_status === 'paid'`. Toute autre valeur est ignorée par l’interface.

### Projection SQL

La nouvelle migration `supabase/migrations/20261212123000_customer_tracking_paid_payment_only.sql` :

- met à `NULL` les valeurs non `paid` déjà présentes dans `order_share_tracking` ;
- remplace les deux projections de suivi pour sélectionner uniquement une ligne `payments.status = 'paid'` ;
- conserve les paiements non validés dans `payments` ;
- ne modifie pas les règles de réconciliation ni les transitions financières.

La protection est volontairement redondante : le backend ne projette plus les états non validés et le frontend refuse de les rendre si une ancienne projection les contient encore.

### Historique client filtré côté serveur

La migration `20261212124000_customer_tracking_only_paid_services.sql` remplace le RPC `list_customer_service_history(integer, integer)` sans modifier sa signature de retour. Les deux branches du RPC utilisent `EXISTS` sur `public.payments` avec `p.status = 'paid'`. Les lignes `pending`, `processing`, `failed`, `cancelled`, `refunded` et `reconciliation_pending` restent en base et ne sont pas supprimées.

## Vérifications exécutées

Les contrôles exécutés dans `/home/ubuntu/alliance-colis-v1.0.1/frontend` sont verts :

- `npm ci` : réussi ;
- `npm run lint` : réussi ;
- `npm run build` : réussi ;
- `git diff --check` : réussi.

Le build a généré le frontend Vite, les métadonnées de partage boutique et le precache PWA sans erreur.

## État Git et publication

Les fichiers suivants sont modifiés pour cette correction :

- `frontend/src/components/customer/OrderTracking.tsx` ;
- `frontend/src/components/customer/PublicOrderSharePage.tsx` ;
- `supabase/migrations/20261212123000_customer_tracking_paid_payment_only.sql` ;
- `supabase/migrations/20261212124000_customer_tracking_only_paid_services.sql`.

Les migrations ont été appliquées au projet Supabase `cyhegnomrlzdbeepfnia` sous `customer_tracking_paid_payment_only` puis `customer_tracking_only_paid_services`.

La vérification exécutée sur la base retourne `has_invalid_payment_status: false` pour les projections de suivi existantes.

Le commit et le push GitHub sont réalisés après cette mise à jour du rapport. Le déploiement frontend dépend ensuite du pipeline configuré sur `master`.

## Audit CI disponible

Le workflow `.github/workflows/ci.yml` contient des contrôles explicites pour le lint frontend, le build, le formatage et lint Deno, le typage des Edge Functions et les tests des gardes paiement/livraison. Les jobs de déploiement sont conditionnés à un push sur `master` et utilisent un secret Supabase validé au début du job.

Le workflow `.github/workflows/mobile-android.yml` sépare les builds Client et Partners, vérifie les secrets de signature et les empreintes SHA-256, vérifie Firebase et bloque la publication si les contrôles échouent.

L’analyse locale ne fournit pas une preuve d’exécution GitHub ni une preuve de déploiement Cloudflare. Aucune anomalie CI supplémentaire n’est donc classée comme démontrée dans ce rapport.

## Vérification finale et périmètre restant

### P1 — test fonctionnel avec un compte client de test

Les deux migrations sont appliquées sur le projet Supabase cible. Une vérification SQL confirme qu’aucune projection existante ne conserve un `payment_status` différent de `paid`.

Un test fonctionnel authentifié avec un compte client de test reste recommandé pour confirmer directement l’absence d’une commande/course non payée dans la réponse RPC. Le filtre SQL est toutefois désormais présent dans la définition déployée.

### P1 — tests fonctionnels de non-régression

Ajouter une matrice de tests couvrant :

- commande sans paiement ;
- paiement `pending` ;
- paiement `processing` ;
- paiement `reconciliation_pending` ;
- paiement `failed` ;
- paiement `cancelled` ;
- paiement `refunded` ;
- paiement `paid` ;
- transition d’un état intermédiaire vers `paid` ;
- nouvelle tentative après échec sans affichage d’un ancien échec comme paiement client.

Le résultat attendu est `NULL` ou absence de paiement pour tous les états autres que `paid`. Le résultat attendu est `paid` uniquement après confirmation.

### P2 — séparer les contrats internes et client

Conserver les lectures d’état intermédiaire nécessaires au flux de paiement, mais éviter de les exposer dans des types ou composants de suivi génériques. Un contrat distinct `ConfirmedCustomerPayment` réduirait le risque de réutilisation accidentelle d’un état financier interne dans une vue client.

### P2 — tests des projections partagées

Ajouter des tests SQL sur les deux fonctions de rafraîchissement et sur `get_order_share_tracking`. Vérifier aussi la remise à `NULL` lors d’une transition vers un statut différent de `paid` si le métier autorise un remboursement après confirmation.

### P3 — audit backend élargi

Poursuivre séparément l’audit des fonctions Edge, RLS, transitions de livraison, réconciliation FeexPay, remboursements automatiques, notifications FCM et parcours de confirmation de réception. Ces domaines sont présents dans le dépôt, mais leurs résultats ne font pas partie des anomalies démontrées par le correctif de suivi traité ici.

## Critères d’acceptation

La correction sera considérée comme fonctionnellement validée lorsque :

1. une commande/course non payée n’apparaît plus dans la liste Suivi ;
2. une ouverture directe ou une recherche d’un service non `paid` est refusée ;
3. un paiement non `paid` ne sera pas rendu dans le détail client ;
4. un paiement non `paid` ne sera pas rendu dans un lien de suivi partagé ;
5. les lignes `payments` seront toujours accessibles aux traitements internes autorisés ;
6. les migrations sont appliquées sur l’environnement cible ;
7. les tests frontend, SQL et CI sont verts sur le commit publié.
