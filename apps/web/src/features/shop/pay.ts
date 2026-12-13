import type { ConfirmOrderInput, OrderCheckoutDto } from '@zevora/contracts';
import { loadCheckout } from '@/features/billing/checkout';

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

/** Opens Razorpay for one order. Resolves with its signed proof, or `null` if it was closed. */
export async function payForOrder(checkout: OrderCheckoutDto): Promise<ConfirmOrderInput | null> {
  const Razorpay = await loadCheckout();
  return new Promise((resolve) => {
    new Razorpay({
      key: checkout.keyId,
      order_id: checkout.razorpayOrderId,
      amount: checkout.order.amountPaise,
      currency: 'INR',
      name: checkout.order.title,
      description: `${checkout.order.quantity} × ${checkout.order.title}`,
      prefill: { email: checkout.email, name: checkout.name },
      handler: (response: RazorpayResponse) =>
        resolve({
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
        }),
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
}
