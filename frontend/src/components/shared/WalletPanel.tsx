import type { Wallet } from "../../types";
import type { WalletTransaction } from "../../services/walletService";
import { formatFCFA, formatDateShort } from "../../utils/format";

type Props = {
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
};

function transactionLabel(transaction: WalletTransaction) {
  const type = transaction.transaction_type;
  if (type === "credit" || type === "earning" || type === "sale") return "Crédit wallet";
  if (type === "debit" || type === "payout" || type === "withdrawal") return "Débit wallet";
  return transaction.reason || "Mouvement financier";
}

export default function WalletPanel({ wallet, transactions, loading, error, onRetry }: Props) {
  if (loading && !wallet) return <div className="ac-card ac-card--pad"><p className="ac-text-sm">Chargement du portefeuille…</p></div>;
  if (error && !wallet) return <div className="ac-alert ac-alert--danger" role="alert"><strong>Portefeuille indisponible</strong><p className="ac-text-sm ac-mt-8">{error}</p><button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={onRetry}>Réessayer</button></div>;
  if (!wallet) return <div className="ac-alert ac-alert--info">Votre portefeuille sera initialisé dès qu’une opération financière vous concernera.</div>;

  return <div>
    <div className="ac-stat-grid ac-mb-8">
      <div className="ac-stat-card"><div className="ac-stat-card__value">{formatFCFA(wallet.balance)}</div><div className="ac-stat-card__label">Solde disponible</div></div>
      <div className="ac-stat-card"><div className="ac-stat-card__value">Sécurisé</div><div className="ac-stat-card__label">Solde calculé côté serveur</div></div>
    </div>
    {error && <div className="ac-alert ac-alert--warning ac-mb-8" role="status">Actualisation partielle : {error}</div>}
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><p className="ac-section-title">Mouvements récents</p><button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={onRetry} disabled={loading}>{loading ? "Actualisation…" : "Actualiser"}</button></div>
    <div className="ac-list">
      {transactions.length === 0 && <p className="ac-text-sm">Aucun mouvement pour le moment.</p>}
      {transactions.map((transaction) => {
        const positive = transaction.amount >= 0;
        return <div key={transaction.id} className="ac-row">
          <div className="ac-row__main"><span className="ac-row__title">{transactionLabel(transaction)}</span><span className="ac-row__meta">{transaction.reason || ""} · {formatDateShort(transaction.created_at)}</span></div>
          <strong style={{ color: positive ? "var(--success)" : "var(--danger)" }}>{positive ? "+" : "−"}{formatFCFA(Math.abs(transaction.amount))}</strong>
        </div>;
      })}
    </div>
  </div>;
}
