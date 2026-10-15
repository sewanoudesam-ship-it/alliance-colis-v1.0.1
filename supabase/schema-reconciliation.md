# Réconciliation de la source SQL — Alliance Colis V1

## Décision

À compter du 15 octobre 2026, **les migrations versionnées de `supabase/migrations/` et le schéma réellement déployé dans le projet Supabase sont la source de vérité opérationnelle**.

Le fichier `supabase/schema.sql` est conservé comme archive historique. Il ne doit plus être rejoué ni utilisé pour déduire le modèle courant, car il contient encore l’ancien modèle `order_batches`, l’ancien rôle unique `profiles.role` et des statuts historiques qui ne correspondent plus au checkout et à la livraison V1 actuels.

## Vérification du schéma actif

Contrôle effectué sur le projet Supabase `cyhegnomrlzdbeepfnia` le 15 octobre 2026 :

| Domaine | État vérifié |
|---|---|
| Profils | `profiles.roles` est un tableau de rôles et `profiles.is_active` est présent |
| Commandes | `orders.customer_id`, `subtotal`, `delivery_fee`, `total_amount` et `delivery_address` sont actifs |
| Paiements | `payments.order_id` est la relation canonique du checkout courant |
| Livraisons | `deliveries.order_id`, statuts V1, confirmation client et coordonnées GPS sont présents |
| KYC | `kyc_cases` et `kyc_case_documents` sont présents |
| Présence GPS | `courier_presence.accuracy_m` est actif |
| GPS livraison | `deliveries.courier_position_updated_at` est présent |
| Dispatch | `delivery_dispatch_offers` est présent |
| Realtime | `public.deliveries` est publié dans `supabase_realtime` |
| Wallet | `wallets` et `wallet_transactions` sont les tables actives du portefeuille |

## Contrats RPC canoniques

Les RPC suivantes sont présentes dans Supabase et doivent rester alignées avec le frontend :

- `checkout_cart()` ;
- `courier_update_presence(boolean, boolean, double precision, double precision, double precision, uuid)` ;
- `courier_update_delivery_status()` ;
- `admin_logistics_queue()` ;
- `admin_auto_dispatch_delivery()` ;
- `courier_list_dispatch_offers()` ;
- `courier_respond_dispatch_offer()`.

Le service frontend `deliveryService.ts` a été aligné sur les paramètres GPS actifs : `p_accuracy_m` et `p_delivery_id`. L’ancien paramètre `p_accuracy_meters` ne doit plus être réintroduit.

## Migrations et maintenance

Les migrations sont additives et doivent être appliquées dans leur ordre historique sur un nouvel environnement. Une nouvelle modification de schéma doit toujours être ajoutée sous la forme d’une migration horodatée. Il ne faut pas modifier rétroactivement une migration déjà appliquée en production.

Règles importantes :

1. Ne pas dual-écrire dans `payment_transactions` : `payments` est la source de statut du paiement actuel.
2. Ne pas dual-écrire dans `financial_transactions` : `wallet_transactions` est le ledger wallet actuel.
3. Ne pas recréer `order_batches` pour le checkout actuel sans plan de migration explicite.
4. Toute évolution GPS doit conserver un seul contrat de RPC et un seul nom de colonne de précision.
5. Après chaque migration, vérifier les colonnes, les RPC, les privilèges RLS et la publication Realtime dans Supabase.

## Résultat

La divergence de signature GPS détectée dans le service historique a été corrigée. La documentation de la source de vérité est maintenant explicite, sans modifier les données métier ni supprimer l’ancien fichier SQL.
