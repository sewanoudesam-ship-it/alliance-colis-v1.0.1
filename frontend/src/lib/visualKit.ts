export const visualKit = {
  emptyCart: "/visuals/alliance-colis/01-empty-cart.jpg",
  noProducts: "/visuals/alliance-colis/02-no-products.jpg",
  noOrders: "/visuals/alliance-colis/03-no-orders.jpg",
  orderProcessing: "/visuals/alliance-colis/04-order-processing.jpg",
  deliveryInProgress: "/visuals/alliance-colis/05-delivery-in-progress.jpg",
  deliveryCompleted: "/visuals/alliance-colis/06-delivery-completed.jpg",
  paymentSuccess: "/visuals/alliance-colis/07-payment-success.jpg",
  paymentFailed: "/visuals/alliance-colis/08-payment-failed.jpg",
  passwordRecovery: "/visuals/alliance-colis/09-password-recovery.jpg",
  kycVerification: "/visuals/alliance-colis/10-kyc-verification.jpg",
  heroHome: "/visuals/alliance-colis/11-hero-home.jpg",
  howItWorks: "/visuals/alliance-colis/12-how-it-works.jpg",
  sellerMarketing: "/visuals/alliance-colis/13-seller-marketing.jpg",
  courierMarketing: "/visuals/alliance-colis/14-courier-marketing.jpg",
  compactSymbolProposal: "/visuals/alliance-colis/15-compact-symbol-proposal.jpg",
} as const;

export type VisualKitKey = keyof typeof visualKit;
