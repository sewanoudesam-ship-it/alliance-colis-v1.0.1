export const brandVisuals = {
  emptyCart: "/visuals/alliance-colis/empty-cart.png",
  noProducts: "/visuals/alliance-colis/no-products.png",
  noOrders: "/visuals/alliance-colis/no-orders.png",
  orderProcessing: "/visuals/alliance-colis/order-processing.png",
  deliveryInProgress: "/visuals/alliance-colis/delivery-in-progress.png",
  deliveryCompleted: "/visuals/alliance-colis/delivery-completed.png",
  paymentSuccess: "/visuals/alliance-colis/payment-success.png",
  paymentFailed: "/visuals/alliance-colis/payment-failed.png",
  passwordRecovery: "/visuals/alliance-colis/password-recovery.png",
  kycVerification: "/visuals/alliance-colis/kyc-verification.png",
  heroHome: "/visuals/alliance-colis/hero-home.png",
  howItWorks: "/visuals/alliance-colis/how-it-works.png",
  sellerMarketing: "/visuals/alliance-colis/seller-marketing.png",
  courierMarketing: "/visuals/alliance-colis/courier-marketing.png",
  compactSymbol: "/visuals/alliance-colis/compact-symbol.png",
} as const;
export type BrandVisualKey = keyof typeof brandVisuals;
