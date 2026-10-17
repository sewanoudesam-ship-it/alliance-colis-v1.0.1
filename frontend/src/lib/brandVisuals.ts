export const brandVisuals = {
  emptyCart: "/visuals/alliance-colis/empty-cart.webp",
  noProducts: "/visuals/alliance-colis/no-products.webp",
  noOrders: "/visuals/alliance-colis/no-orders.webp",
  orderProcessing: "/visuals/alliance-colis/order-processing.webp",
  deliveryInProgress: "/visuals/alliance-colis/delivery-in-progress.webp",
  deliveryCompleted: "/visuals/alliance-colis/delivery-completed.webp",
  paymentSuccess: "/visuals/alliance-colis/payment-success.webp",
  paymentFailed: "/visuals/alliance-colis/payment-failed.webp",
  passwordRecovery: "/visuals/alliance-colis/password-recovery.webp",
  kycVerification: "/visuals/alliance-colis/kyc-verification.webp",
  heroHome: "/visuals/alliance-colis/hero-home.webp",
  howItWorks: "/visuals/alliance-colis/how-it-works.webp",
  sellerMarketing: "/visuals/alliance-colis/seller-marketing.webp",
  courierMarketing: "/visuals/alliance-colis/courier-marketing.webp",
  compactSymbol: "/visuals/alliance-colis/compact-symbol.webp",
} as const;
export type BrandVisualKey = keyof typeof brandVisuals;
