import { FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";

type Props = {
  value: FeexPayNetwork;
  onChange: (value: FeexPayNetwork) => void;
  disabled?: boolean;
  id?: string;
  compact?: boolean;
};

const NETWORK_BADGES: Record<FeexPayNetwork, string> = {
  wave_ci: "Wave",
  orange_ci: "OM",
  mtn_ci: "MTN",
  djamo_ci: "Djamo",
  moov_ci: "Moov",
};

export default function PaymentMethodPicker({ value, onChange, disabled = false, id = "payment-network", compact = false }: Props) {
  return (
    <fieldset className={`ac-payment-methods${compact ? " ac-payment-methods--compact" : ""}`} disabled={disabled}>
      <legend className="ac-payment-methods__title">CHOISISSEZ UN MOYEN DE PAIEMENT</legend>
      <div className="ac-payment-methods__list">
        {FEEXPAY_NETWORKS.map((network) => (
          <label className={`ac-payment-method${value === network.value ? " is-selected" : ""}`} key={network.value} htmlFor={`${id}-${network.value}`}>
            <input
              id={`${id}-${network.value}`}
              type="radio"
              name={id}
              value={network.value}
              checked={value === network.value}
              onChange={() => onChange(network.value)}
            />
            <span className={`ac-payment-method__badge ac-payment-method__badge--${network.value}`}>{NETWORK_BADGES[network.value]}</span>
            <span className="ac-payment-method__label">{network.label}</span>
            <span className="ac-payment-method__arrow" aria-hidden="true">›</span>
          </label>
        ))}
      </div>
      <p className="ac-help-text">{FEEXPAY_NETWORKS.find((network) => network.value === value)?.hint}. Le numéro doit correspondre à ce moyen de paiement.</p>
    </fieldset>
  );
}
