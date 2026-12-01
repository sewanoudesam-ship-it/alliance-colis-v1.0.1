/**
 * Facade public du parrainage.
 *
 * Les nouvelles attributions passent exclusivement par le réseau permanent.
 * Les campagnes historiques sont exposées par lecture uniquement afin de
 * préserver l’archive sans réactiver leur moteur opérationnel.
 */
export {
  attachPermanentReferralCode,
  getMyPermanentReferralChain,
  getOrCreatePermanentReferralCode,
  listMyPermanentReferrals,
  type PermanentReferralChain,
  type PermanentReferralCode,
  type PermanentReferralNetworkRow,
} from "./referralNetworkService";
export { listArchivedReferralCampaigns, type ArchivedReferralCampaign } from "./referralAuditService";
