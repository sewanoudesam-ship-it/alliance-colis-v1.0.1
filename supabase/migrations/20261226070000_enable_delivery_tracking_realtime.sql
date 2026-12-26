BEGIN;

-- Publication additive et idempotente : aucune donnée métier ni politique RLS n'est modifiée.
DO $migration$
BEGIN
  IF to_regclass('public.deliveries') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'deliveries'
     ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.deliveries';
  END IF;

  IF to_regclass('public.courier_presence') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'courier_presence'
     ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.courier_presence';
  END IF;
END
$migration$;

COMMIT;
