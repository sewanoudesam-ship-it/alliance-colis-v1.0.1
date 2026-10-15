-- Durcit la déduplication des callbacks FeexPay.
-- La clé est provider + référence + statut : un même événement rejoué
-- est réutilisé, tandis qu'une transition PENDING -> SUCCESSFUL reste
-- journalisable comme un événement distinct.
alter table public.payment_webhooks
  add column if not exists event_key text;

create unique index if not exists payment_webhooks_event_key_key
  on public.payment_webhooks(event_key)
  where event_key is not null;

comment on column public.payment_webhooks.event_key is
  'Clé déterministe d’idempotence du callback fournisseur; NULL conservé pour les anciennes lignes.';
