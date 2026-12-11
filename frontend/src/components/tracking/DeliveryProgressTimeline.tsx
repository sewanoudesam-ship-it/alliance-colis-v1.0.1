import type { DeliveryStatus } from "../../types";

type Step = { key: string; label: string; icon: string };
type Props = {
  deliveryMode?: "L1" | "L2" | "L3" | null;
  deliveryStatus: DeliveryStatus | string;
  orderStatus?: string | null;
  courierName?: string | null;
  courierAvatarUrl?: string | null;
  courierPhone?: string | null;
  remainingDistance?: string | null;
  remainingDuration?: string | null;
};

const INTERNAL_STEPS: Step[] = [
  { key: "confirmed", label: "Commande\nconfirmée", icon: "✓" },
  { key: "preparing", label: "Préparation", icon: "✓" },
  { key: "delivery", label: "En livraison", icon: "⌁" },
  { key: "delivered", label: "Livrée", icon: "▣" },
];

const EXTERNAL_STEPS: Step[] = [
  { key: "requested", label: "Course\nconfirmée", icon: "✓" },
  { key: "assigned", label: "Coursier\naffecté", icon: "✓" },
  { key: "collected", label: "Colis\nrécupéré", icon: "⌁" },
  { key: "delivered", label: "Livrée", icon: "▣" },
];

function internalProgress(orderStatus: string | null | undefined, deliveryStatus: string) {
  if (deliveryStatus === "delivered" || orderStatus === "delivered" || orderStatus === "completed") return 3;
  if (["picked_up", "in_progress"].includes(deliveryStatus) || ["in_delivery", "picked_up"].includes(orderStatus ?? "")) return 2;
  if (["preparing", "ready", "waiting_courier", "courier_assigned"].includes(orderStatus ?? "") || ["waiting", "assigned", "accepted"].includes(deliveryStatus)) return 1;
  return 0;
}

function externalProgress(deliveryStatus: string) {
  if (deliveryStatus === "delivered") return 3;
  if (["picked_up", "in_progress"].includes(deliveryStatus)) return 2;
  if (["assigned", "accepted"].includes(deliveryStatus)) return 1;
  return 0;
}

export default function DeliveryProgressTimeline({ deliveryMode, deliveryStatus, orderStatus, courierName, courierAvatarUrl, courierPhone, remainingDistance, remainingDuration }: Props) {
  const external = deliveryMode === "L2" || deliveryMode === "L3";
  const steps = external ? EXTERNAL_STEPS : INTERNAL_STEPS;
  const current = external ? externalProgress(deliveryStatus) : internalProgress(orderStatus, deliveryStatus);
  const activeCourier = deliveryStatus !== "delivered" && deliveryStatus !== "cancelled" && Boolean(courierName);

  return (
    <section className={`ac-delivery-progress${external ? " ac-delivery-progress--external" : ""}`} aria-label={external ? "Progression de la course externe" : "Progression de la commande Marketplace"}>
      <div className="ac-delivery-progress__heading"><div><span className="ac-eyebrow">{external ? "Course externe" : "Commande Marketplace"}</span><h3>Évolution de votre livraison</h3></div>{remainingDuration && <div className="ac-delivery-progress__eta"><strong>{remainingDuration}</strong><span>{remainingDistance ? `${remainingDistance} restant` : "temps estimé"}</span></div>}</div>
      <div className="ac-delivery-progress__steps">
        {steps.map((step, index) => <div className={`ac-delivery-progress__step${index < current ? " is-complete" : ""}${index === current ? " is-current" : ""}`} key={step.key}>
          <div className="ac-delivery-progress__node">{index < current ? "✓" : index === current ? step.icon : ""}</div>
          {index < steps.length - 1 && <div className="ac-delivery-progress__line" />}
          <span>{step.label.split("\n").map((part) => <span key={part}>{part}</span>)}</span>
        </div>)}
      </div>
      {activeCourier && <div className="ac-delivery-progress__courier"><div className="ac-delivery-progress__courier-avatar">{courierAvatarUrl ? <img src={courierAvatarUrl} alt="" /> : "⌁"}</div><div><strong>{courierName}</strong><span>{deliveryStatus === "in_progress" ? "Votre coursier est en route" : "Votre coursier prend en charge la course"}</span></div>{courierPhone && <a className="ac-delivery-progress__call" href={`tel:${courierPhone}`} aria-label={`Appeler ${courierName}`}>☎</a>}</div>}
    </section>
  );
}
