import type { CheckoutDto, VerifyCheckoutInput } from '@zevora/contracts';

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

type RazorpayConstructor = new (options: Record<string, unknown>) => { open: () => void };

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

export function loadCheckout(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    const failed = () => {
      script.remove();
      reject(new Error('Could not load the payment window'));
    };
    script.onload = () => (window.Razorpay ? resolve(window.Razorpay) : failed());
    script.onerror = failed;
    document.body.append(script);
  });
}

/** Opens Razorpay's window. Resolves with its signed result, or `null` if it was closed. */
export async function openCheckout(checkout: CheckoutDto): Promise<VerifyCheckoutInput | null> {
  const Razorpay = await loadCheckout();
  return new Promise((resolve) => {
    new Razorpay({
      key: checkout.keyId,
      subscription_id: checkout.subscriptionId,
      name: 'Zevora',
      description: checkout.description,
      prefill: { email: checkout.email, name: checkout.name },
      handler: (response: RazorpayResponse) =>
        resolve({
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySubscriptionId: response.razorpay_subscription_id,
          razorpaySignature: response.razorpay_signature,
        }),
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
}
