import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Terms of use' };

export default function Page() {
  return (
    <LegalPage title="Terms of use">
      <p>
        Zevora is a messaging app with chat, calls, stories and AI features, run by Mohammad Armaan.
        By creating an account you agree to these terms.
      </p>
      <h2>Your account</h2>
      <p>
        You must be at least 18, give a working email address and keep your password to yourself.
        You are responsible for what is done through your account.
      </p>
      <h2>What is not allowed</h2>
      <ul>
        <li>Breaking the law, or harassing, threatening or impersonating anyone.</li>
        <li>Spam, scams, malware, or collecting other people’s data.</li>
        <li>Sharing content you have no right to share.</li>
        <li>Trying to break into, overload or get around the limits of the service.</li>
      </ul>
      <p>Accounts that do these things can be suspended or closed.</p>
      <h2>Your content</h2>
      <p>
        What you write and upload stays yours. You let us store and deliver it so the app can work.
      </p>
      <h2>Paid plans</h2>
      <p>
        Paid plans are subscriptions billed through Razorpay that renew until cancelled. Prices and
        limits are shown before you pay. See <Link href="/refunds">refunds and cancellation</Link>.
      </p>
      <h2>Sellers and buyers</h2>
      <p>
        Someone who sells through a bot sells in their own name and is paid into their own Razorpay
        account. Delivering what was sold, refunds and taxes are the seller’s responsibility.
      </p>
      <h2>The service</h2>
      <p>
        Zevora is provided as it is. It can be unavailable or change, and AI answers can be wrong.
        As far as the law allows, our liability is limited to what you paid us in the last 12
        months.
      </p>
      <h2>Law</h2>
      <p>These terms are governed by the laws of India.</p>
    </LegalPage>
  );
}
