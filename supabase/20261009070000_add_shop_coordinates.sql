-- Alliance Colis v1.0.1

-- Synchronise la base de production avec le code qui collecte les coordonnées GPS

-- des boutiques. Idempotente : peut être exécutée plusieurs fois sans erreur.



alter table public.shops

  add column if not exists shop_lat double precision,
  
  add column if not exists shop_lng double precision;
  


comment on column public.shops.shop_lat is 'Latitude GPS optionnelle de la boutique';

comment on column public.shops.shop_lng is 'Longitude GPS optionnelle de la boutique';



-- Demande à PostgREST de recharger immédiatement son cache de schéma.

notify pgrst, 'reload schema';



