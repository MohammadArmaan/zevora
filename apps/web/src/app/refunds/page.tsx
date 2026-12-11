import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Refunds and cancellation' };

export default function Page() {
  return (
    <LegalPage title="Refunds and cancellation">
      <h2>Cancelling a plan</h2>
      <p>
        Cancel at any time in Settings → Plan. It will not renew, and you keep it until the period
        you paid for ends.
      </p>
      <h2>Refunds</h2>
      <p>
        Payments for a period that has started are not refunded. If you were charged twice, charged
        after cancelling, or paid and did not get the plan, <Link href="/contact">contact us</Link>{' '}
        within 7 days. Approved refunds go back the way you paid, usually within 5 to 7 working
        days.
      </p>
      <h2>Things bought from a seller</h2>
      <p>
        When you buy from someone’s bot you pay that seller, so ask them for a cancellation or
        refund. Their terms apply.
      </p>
    </LegalPage>
  );
}
