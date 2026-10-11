-- Autorise le propriétaire à modifier les champs d'un dossier marqué needs_correction.
-- Cette migration est additive et ne change aucune donnée existante.

DROP POLICY IF EXISTS kyc_cases_update_own_draft_or_correction ON public.kyc_cases;
CREATE POLICY kyc_cases_update_own_draft_or_correction ON public.kyc_cases
FOR UPDATE TO authenticated
USING (user_id = auth.uid() AND status IN ('draft', 'needs_correction'))
WITH CHECK (user_id = auth.uid() AND status IN ('draft', 'needs_correction', 'submitted'));
