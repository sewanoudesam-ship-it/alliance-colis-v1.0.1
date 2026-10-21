-- L'Edge Function d'itinéraire utilise service_role pour lire la position GPS serveur.
-- La table reste inaccessible en écriture directe : seul SELECT est accordé ici.
GRANT SELECT ON TABLE public.courier_presence TO service_role;
