-- V1 Auth: allow authenticated users to read their own profile.
-- Row-level security remains the row ownership boundary.
GRANT SELECT ON TABLE public.profiles TO authenticated;
