begin;

-- digital-create-order validates the product's shop server-side with service_role.
-- Restore only the required read privilege; no client/RLS privilege is changed.
grant select on table public.shops to service_role;

commit;
