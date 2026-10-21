DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'courier_presence'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.courier_presence;
  END IF;
END;
$$;
