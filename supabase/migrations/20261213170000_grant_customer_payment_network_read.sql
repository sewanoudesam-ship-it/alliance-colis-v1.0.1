BEGIN;

-- Le suivi client lit désormais le réseau choisi et la réponse FeexPay.
-- La policy user_payments_access continue de limiter les lignes au propriétaire.
GRANT SELECT (payment_method, provider_response)
  ON TABLE public.payments
  TO authenticated;

COMMIT;
