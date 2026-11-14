BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'digital_orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.digital_orders;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'digital_purchases'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.digital_purchases;
  END IF;
END;
$$;

COMMIT;
