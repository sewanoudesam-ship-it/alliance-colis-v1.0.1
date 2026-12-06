import { listAdminMemberCodes, listAdminPermanentNetwork, type PermanentReferralNetworkRow, type ReferralMember } from "./referralNetworkService";
import { listReferralRateRules, type ReferralRateRule } from "./referralRateService";
import { listReferralCalculationLedger, type ReferralCalculationLedgerRow } from "./referralCommissionService";
import { listReferralWallets, listReferralWalletTransactions, type ReferralWallet, type ReferralWalletTransaction } from "./referralWalletService";
import { listReferralReleaseQueue, type ReferralReleaseQueueRow } from "./referralReleaseService";
import { listArchivedReferralCampaigns, listReferralAnomalies, listReferralReceivables, type ArchivedReferralCampaign, type ReferralAnomaly, type ReferralReceivable } from "./referralAuditService";
import { emptyReferralDataset, type ReferralDataset, type ReferralPage } from "./referralTypes";

export type ReferralAdminSnapshot = {
  members: ReferralDataset<ReferralMember>;
  network: ReferralDataset<PermanentReferralNetworkRow>;
  rates: ReferralDataset<ReferralRateRule>;
  ledger: ReferralDataset<ReferralCalculationLedgerRow>;
  wallets: ReferralDataset<ReferralWallet>;
  walletTransactions: ReferralDataset<ReferralWalletTransaction>;
  releaseQueue: ReferralDataset<ReferralReleaseQueueRow>;
  anomalies: ReferralDataset<ReferralAnomaly>;
  receivables: ReferralDataset<ReferralReceivable>;
  archive: ReferralDataset<ArchivedReferralCampaign>;
};

type Loader<T> = () => Promise<ReferralPage<T>>;

async function safeLoad<T>(loader: Loader<T>, fallback: string): Promise<ReferralDataset<T>> {
  try {
    return { ...(await loader()), available: true };
  } catch (error) {
    return emptyReferralDataset(error instanceof Error ? error.message : fallback);
  }
}

export async function loadReferralAdminSnapshot(): Promise<ReferralAdminSnapshot> {
  const [members, network, rates, ledger, wallets, walletTransactions, releaseQueue, anomalies, receivables, archive] = await Promise.all([
    safeLoad(() => listAdminMemberCodes(), "Lecture des membres indisponible."),
    safeLoad(() => listAdminPermanentNetwork(), "Lecture du réseau indisponible."),
    safeLoad(() => listReferralRateRules(), "Lecture des taux indisponible."),
    safeLoad(() => listReferralCalculationLedger(), "Lecture du ledger indisponible."),
    safeLoad(() => listReferralWallets(), "Lecture des wallets indisponible."),
    safeLoad(() => listReferralWalletTransactions(), "Lecture des mouvements wallet indisponible."),
    safeLoad(() => listReferralReleaseQueue(), "Lecture de la queue indisponible."),
    safeLoad(() => listReferralAnomalies(), "Lecture des anomalies indisponible."),
    safeLoad(() => listReferralReceivables(), "Lecture des créances indisponible."),
    safeLoad(() => listArchivedReferralCampaigns(), "Lecture de l’archive indisponible."),
  ]);
  return { members, network, rates, ledger, wallets, walletTransactions, releaseQueue, anomalies, receivables, archive };
}
