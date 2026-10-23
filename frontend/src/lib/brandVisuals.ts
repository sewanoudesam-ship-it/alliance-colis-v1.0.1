export const brandVisuals = {
  emptyCart: "/visuals/alliance-colis-v2/empty-cart.webp",
  noProducts: "/visuals/alliance-colis-v2/no-products.webp",
  noOrders: "/visuals/alliance-colis-v2/no-orders.webp",
  orderProcessing: "/visuals/alliance-colis-v2/order-processing.webp",
  deliveryInProgress: "/visuals/alliance-colis-v2/delivery-in-progress.webp",
  deliveryCompleted: "/visuals/alliance-colis-v2/delivery-completed.webp",
  paymentSuccess: "/visuals/alliance-colis-v2/payment-success.webp",
  paymentFailed: "/visuals/alliance-colis-v2/payment-failed.webp",
  passwordRecovery: "/visuals/alliance-colis-v2/password-recovery.webp",
  kycVerification: "/visuals/alliance-colis-v2/kyc-verification.webp",
  heroHome: "/visuals/alliance-colis-v2/hero-home.webp",
  howItWorks: "/visuals/alliance-colis-v2/how-it-works.webp",
  sellerMarketing: "/visuals/alliance-colis-v2/seller-marketing.webp",
  courierMarketing: "/visuals/alliance-colis-v2/courier-marketing.webp",
  compactSymbol: "/visuals/alliance-colis-v2/compact-symbol.webp",
} as const;
export type BrandVisualKey = keyof typeof brandVisuals;
