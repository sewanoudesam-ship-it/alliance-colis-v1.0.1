import { supabase } from "../lib/supabase";

type ReferralProgramStatusRow = {
  is_active?: boolean | null;
};

/**
 * L'état du programme est décidé par l'horloge et les règles de Supabase.
 * Toute erreur ou réponse inattendue masque le module (fail closed).
 */
export async function isReferralProgramActive(): Promise<boolean> {
  const { data, error } = await supabase.rpc("get_referral_program_status");
  if (error) throw error;

  const row = Array.isArray(data)
    ? (data[0] as ReferralProgramStatusRow | undefined)
    : (data as ReferralProgramStatusRow | null);

  return row?.is_active === true;
}
