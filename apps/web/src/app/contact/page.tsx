import type { Metadata } from 'next';
import { CONTACT_EMAIL, LegalPage } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Contact' };

export default function Page() {
  return (
    <LegalPage title="Contact">
      <p>Zevora is run by Mohammad Armaan, in India.</p>
      {CONTACT_EMAIL ? (
        <p>
          Email{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-primary underline">
            {CONTACT_EMAIL}
          </a>{' '}
          about your account, payments, refunds or reports of abuse. We reply within 3 working days.
        </p>
      ) : (
        <p>A contact address has not been set up yet.</p>
      )}
    </LegalPage>
  );
}
