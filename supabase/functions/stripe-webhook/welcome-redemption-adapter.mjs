// WELCOME10 requires a verified payment and its signed timestamp.
export async function redeemWelcomeOrder({
  service, orderId, order, signedStripeEventVerified = false,
  paymentLinkVerified = false, integrationEnabled = false, signedPaidAt = /** @type {string | null} */ (null),
}) {
  if (String(order?.discount_code || "").trim().toUpperCase() !== "WELCOME10") {
    return { handled: false, reason: "ordinary_coupon" };
  }
  if (!integrationEnabled || !signedStripeEventVerified || !paymentLinkVerified) {
    return { handled: true, redeemed: false, reason: "welcome_not_ready" };
  }
  if (!service?.rpc || !orderId || order?.id !== orderId || order?.payment_status !== "paid" ||
      !signedPaidAt || !Number.isFinite(Date.parse(signedPaidAt))) {
    return { handled: true, redeemed: false, reason: "invalid_paid_order" };
  }
  try {
    const { data, error } = await service.rpc("redeem_welcome10_coupon", { p_order_id: orderId, p_signed_paid_at: signedPaidAt });
    if (error || data?.redeemed !== true) {
      return { handled: true, redeemed: false, reason: "reconciliation_required" };
    }
    return { handled: true, redeemed: true, existing: data?.existing === true };
  } catch {
    return { handled: true, redeemed: false, reason: "reconciliation_required" };
  }
}
