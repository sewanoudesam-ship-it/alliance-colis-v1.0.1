-- Rétablit les privilèges minimaux des fonctions Edge serveur.
-- Ces droits ne sont accordés ni à anon ni à authenticated et ne modifient
-- aucune politique RLS destinée aux utilisateurs.

-- Lecture de la commande et de ses articles par les fonctions de paiement
-- et de fulfillment.
GRANT SELECT ON TABLE public.orders, public.order_items TO service_role;

-- Création, reprise, confirmation et annulation contrôlée des tentatives
-- de paiement FeexPay.
GRANT SELECT, INSERT, UPDATE ON TABLE public.payments TO service_role;

-- Journalisation des callbacks FeexPay, idempotente côté fonction.
GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_webhooks TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_transactions TO service_role;

-- Les triggers de confirmation d'un paiement paid mettent à jour la
-- commande, le stock et le journal des mouvements.
GRANT UPDATE ON TABLE public.orders, public.products TO service_role;
GRANT SELECT ON TABLE public.order_items TO service_role;
GRANT INSERT ON TABLE public.stock_movements TO service_role;
GRANT INSERT ON TABLE public.notifications TO service_role;

-- Les fonctions de consolidation et de livraison sont appelées par le
-- worker automatique avec la clé serveur.
GRANT SELECT ON TABLE public.warehouses, public.shop_preparations, public.packages, public.deliveries TO service_role;
GRANT INSERT, UPDATE ON TABLE public.packages, public.deliveries TO service_role;

-- Garantit les droits d'usage lorsque des colonnes d'identité ou séquences
-- sont présentes sur les tables manipulées.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
