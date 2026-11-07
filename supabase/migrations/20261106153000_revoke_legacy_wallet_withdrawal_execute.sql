-- Alliance Colis V1 — finalisation du gel du RPC de retrait pré-idempotence.
-- Le frontend public vérifié utilise create_wallet_withdrawal_v2.
-- Aucune suppression de fonction ni de donnée : seul le droit d'exécution legacy est retiré.

REVOKE ALL ON FUNCTION public.create_wallet_withdrawal(uuid, numeric, text)
  FROM PUBLIC, anon, authenticated;
