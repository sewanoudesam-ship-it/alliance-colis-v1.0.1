-- Alliance Colis V1: les fonctions internes de fulfillment sont invoquées
-- uniquement par des triggers ou par des RPC déjà autorisés.
-- Elles ne doivent pas être exécutables directement par des clients.

REVOKE ALL ON FUNCTION public.sync_order_fulfillment_state(uuid)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.touch_order_item_fulfillment_updated_at()
  FROM PUBLIC, anon, authenticated;

-- Les triggers et les fonctions SECURITY DEFINER propriétaires continuent
-- d’utiliser ces fonctions. Aucun accès direct client n’est nécessaire.
