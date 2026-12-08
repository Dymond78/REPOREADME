// Server-side payment verification (RR-01). A tier is activated ONLY when
// PayPal's own order/capture record proves: status COMPLETED, amount exactly
// equals the server-side tier catalogue price, currency USD, and custom_id
// binds the payment to the exact tier + account. Anything else is rejected
// with no activation. Client-supplied tierId/userId are never trusted.
import type { PlanTier } from '../src/types';

export interface PaymentBinding {
  ok: boolean;
  reason?: string;
  captureId?: string;
  payerEmail?: string;
  amount?: string;
  currency?: string;
  customTierId?: string;
  customUserId?: string;
}

function parseCustomId(customId: unknown): { tierId?: string; userId?: string } {
  if (typeof customId !== 'string' || !customId.includes('|')) return {};
  const [tierId, ...rest] = customId.split('|');
  return { tierId, userId: rest.join('|') || undefined };
}

/**
 * Verify a PayPal order/capture payload (checkout order shape) or a webhook
 * capture resource against the expected tier and account.
 * expectedUserId may be undefined only for webhook Path A, where the account
 * is taken from custom_id itself (and must then exist — checked by caller).
 */
export function verifyPaymentBinding(
  payload: any,
  expectedTier: PlanTier,
  expectedUserId?: string,
): PaymentBinding {
  const unit = payload?.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  // Webhook PAYMENT.CAPTURE.COMPLETED resource is the capture itself.
  const isCaptureResource = !unit && typeof payload?.amount?.value === 'string';

  const status = String(capture?.status || payload?.status || '');
  if (status !== 'COMPLETED') {
    return { ok: false, reason: `payment status is ${status || 'unknown'}, not COMPLETED` };
  }

  const amountObj = capture?.amount || unit?.amount || payload?.amount;
  const amount = typeof amountObj?.value === 'string' ? amountObj.value : undefined;
  const currency = typeof amountObj?.currency_code === 'string' ? amountObj.currency_code : undefined;
  const expectedAmount = expectedTier.priceNumeric.toFixed(2);
  if (currency !== 'USD') return { ok: false, reason: `currency ${currency || 'unknown'} is not USD`, amount, currency };
  if (amount !== expectedAmount) {
    return { ok: false, reason: `amount ${amount || 'unknown'} does not match tier ${expectedTier.id} price ${expectedAmount}`, amount, currency };
  }

  const customId = unit?.custom_id || payload?.custom_id || capture?.custom_id;
  const { tierId: customTierId, userId: customUserId } = parseCustomId(customId);
  if (customTierId !== expectedTier.id) {
    return { ok: false, reason: 'custom_id tier does not match expected tier', amount, currency, customTierId, customUserId };
  }
  if (expectedUserId !== undefined && customUserId !== expectedUserId) {
    return { ok: false, reason: 'custom_id account does not match authenticated account', amount, currency, customTierId, customUserId };
  }
  if (!customUserId) {
    return { ok: false, reason: 'custom_id carries no account binding', amount, currency, customTierId };
  }

  return {
    ok: true,
    captureId: capture?.id || (isCaptureResource ? payload?.id : undefined),
    payerEmail: payload?.payer?.email_address || undefined,
    amount,
    currency,
    customTierId,
    customUserId,
  };
}
