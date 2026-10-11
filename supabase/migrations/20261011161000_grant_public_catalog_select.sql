-- Les politiques RLS publiques ne suffisent pas sans privilège SQL de lecture.
-- Ces grants restent limités à SELECT et sont filtrés par les politiques RLS existantes.
GRANT SELECT ON TABLE public.products TO anon;
GRANT SELECT ON TABLE public.shops TO anon;
GRANT SELECT ON TABLE public.products TO authenticated;
GRANT SELECT ON TABLE public.shops TO authenticated;
