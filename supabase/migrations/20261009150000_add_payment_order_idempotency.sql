-- Idempotence métier : une seule tentative active par commande.
-- Précondition de déploiement : vérifier l’absence de doublons sur production.
-- Cette migration ne supprime aucune donnée et doit être appliquée avec rollback documenté.
create unique index if not exists payments_one_active_attempt_per_order
  on public.payments(order_id)
  where status in ('pending', 'processing', 'paid');
