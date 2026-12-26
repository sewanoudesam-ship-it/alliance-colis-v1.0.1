import { listAdminMemberCodes, listAdminPermanentNetwork, type PermanentReferralNetworkRow, type ReferralMember } from "./referralNetworkService";
import { listReferralCalculationLedger, type ReferralCalculationLedgerRow } from "./referralCommissionService";
import { listReferralWallets, listReferralWalletTransactions, type ReferralWallet, type ReferralWalletTransaction } from "./referralWalletService";
import { listReferralReleaseQueue, type ReferralReleaseQueueRow } from "./referralReleaseService";
import { listArchivedReferralCampaigns, listReferralAnomalies, listReferralReceivables, type ArchivedReferralCampaign, type ReferralAnomaly, type ReferralReceivable } from "./referralAuditService";
import { emptyReferralDataset, type ReferralDataset, type ReferralPage } from "./referralTypes";
import { supabase } from "../lib/supabase";

export type ReferralRateRule = {
  category: string;
  direct_rate: number;
  indirect_rate: number;
  calculation_basis: string;
  funding_source: string;
  active: boolean;
  source_document: string;
};

export type ReferralCampaign = {
  id: string;
  code: string;
  name: string;
  status: string;
  bonus_rate: number;
  max_direct_referrals: number;
  starts_at: string | null;
  closes_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ReferralAdminSnapshot = {
  members: ReferralDataset<ReferralMember>;
  network: ReferralDataset<PermanentReferralNetworkRow>;
  ledger: ReferralDataset<ReferralCalculationLedgerRow>;
  wallets: ReferralDataset<ReferralWallet>;
  walletTransactions: ReferralDataset<ReferralWalletTransaction>;
  releaseQueue: ReferralDataset<ReferralReleaseQueueRow>;
  anomalies: ReferralDataset<ReferralAnomaly>;
  receivables: ReferralDataset<ReferralReceivable>;
  archive: ReferralDataset<ArchivedReferralCampaign>;
  rates: ReferralDataset<ReferralRateRule>;
  campaigns: ReferralDataset<ReferralCampaign>;
};

export type ReferralSnapshotOffsets = {
  members?: number;
  network?: number;
  ledger?: number;
  wallets?: number;
  walletTransactions?: number;
  releaseQueue?: number;
  anomalies?: number;
  receivables?: number;
  archive?: number;
};

type Loader<T> = () => Promise<ReferralPage<T>>;

async function safeLoad<T>(loader: Loader<T>, fallback: string): Promise<ReferralDataset<T>> {
  try {
    return { ...(await loader()), available: true };
  } catch (error) {
    return emptyReferralDataset(error instanceof Error ? error.message : fallback);
  }
}

export async function loadReferralAdminSnapshot(offsets: ReferralSnapshotOffsets = {}): Promise<ReferralAdminSnapshot> {
  const page = (key: keyof ReferralSnapshotOffsets) => offsets[key] ?? 0;
  const loadRates = async (): Promise<ReferralPage<ReferralRateRule>> => {
    const { data, error } = await supabase.rpc("admin_list_referral_rate_rules");
    if (error) throw error;
    const items = (data ?? []) as ReferralRateRule[];
    return { items, offset: 0, limit: items.length || 1, total: items.length, hasMore: false };
  };
  const loadCampaigns = async (): Promise<ReferralPage<ReferralCampaign>> => {
    const { data, error } = await supabase.rpc("admin_list_referral_campaigns");
    if (error) throw error;
    const items = (data ?? []) as ReferralCampaign[];
    return { items, offset: 0, limit: items.length || 1, total: items.length, hasMore: false };
  };
  const [members, network, ledger, wallets, walletTransactions, releaseQueue, anomalies, receivables, archive, rates, campaigns] = await Promise.all([
    safeLoad(() => listAdminMemberCodes(page("members")), "Lecture des membres indisponible."),
    safeLoad(() => listAdminPermanentNetwork(page("network")), "Lecture du réseau indisponible."),
    safeLoad(() => listReferralCalculationLedger(page("ledger")), "Lecture du ledger indisponible."),
    safeLoad(() => listReferralWallets(page("wallets")), "Lecture des wallets indisponible."),
    safeLoad(() => listReferralWalletTransactions(page("walletTransactions")), "Lecture des mouvements wallet indisponible."),
    safeLoad(() => listReferralReleaseQueue(page("releaseQueue")), "Lecture de la queue indisponible."),
    safeLoad(() => listReferralAnomalies(page("anomalies")), "Lecture des anomalies indisponible."),
    safeLoad(() => listReferralReceivables(page("receivables")), "Lecture des créances indisponible."),
    safeLoad(() => listArchivedReferralCampaigns(page("archive")), "Lecture de l’archive indisponible."),
    safeLoad(loadRates, "Lecture des règles de taux indisponible."),
    safeLoad(loadCampaigns, "Lecture des campagnes indisponible."),
  ]);
  return { members, network, ledger, wallets, walletTransactions, releaseQueue, anomalies, receivables, archive, rates, campaigns };
}

async function callAdminRpc(name: string, args: Record<string, unknown>, fallback: string, acceptsId = false): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) return { success: false, error: error.message || fallback };
  return data === true || (acceptsId && typeof data === "string" && data.length > 0) ? { success: true } : { success: false, error: fallback };
}

export function updateReferralRateRule(input: {
  category: string;
  directRate: number;
  indirectRate: number;
  calculationBasis: string;
  fundingSource: string;
  reason: string;
}) {
  return callAdminRpc("admin_update_referral_rate_rule", {
    p_category: input.category,
    p_direct_rate: input.directRate,
    p_indirect_rate: input.indirectRate,
    p_calculation_basis: input.calculationBasis,
    p_funding_source: input.fundingSource,
    p_reason: input.reason,
  }, "La règle de taux n’a pas été enregistrée.");
}

export function resolveReferralAnomaly(anomalyId: string, status: "under_review" | "resolved" | "rejected", resolutionNote: string) {
  return callAdminRpc("admin_resolve_referral_anomaly", {
    p_anomaly_id: anomalyId,
    p_status: status,
    p_resolution_note: resolutionNote,
  }, "L’anomalie n’a pas été mise à jour.");
}

export function activateReferralCampaign(campaignId: string) {
  return callAdminRpc("admin_activate_referral_campaign", { p_campaign_id: campaignId }, "La campagne n’a pas été activée.", true);
}

export function closeReferralCampaign(campaignId: string, reason: string) {
  return callAdminRpc("close_referral_campaign", { p_campaign_id: campaignId, p_reason: reason }, "La campagne n’a pas été clôturée.");
}
