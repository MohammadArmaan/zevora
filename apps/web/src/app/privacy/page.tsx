import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Privacy' };

export default function Page() {
  return (
    <LegalPage title="Privacy policy">
      <h2>What we keep</h2>
      <ul>
        <li>Account details: your name, email, username, photo and settings.</li>
        <li>What you send: messages, files, stories, reactions and call history.</li>
        <li>Security records: sign-ins, devices and IP addresses.</li>
        <li>Payments: plan, amount and status. Razorpay handles card and UPI details, not us.</li>
      </ul>
      <p>
        Messages are encrypted on the way to us but are not end-to-end encrypted: they are stored on
        our servers so they can reach your devices.
      </p>
      <h2>Who processes it</h2>
      <p>We use these services to run Zevora, and share only what each one needs:</p>
      <ul>
        <li>Hosting, database and file storage: Vercel, Render, Neon and Upstash.</li>
        <li>Calls: LiveKit for group calls.</li>
        <li>
          AI features: Groq receives the text or audio involved when you or someone in your chat
          uses them.
        </li>
        <li>Payments: Razorpay. Sign-in: Google, if you choose it. GIF search: GIPHY.</li>
        <li>Email: our mail provider, for verification codes and notifications.</li>
      </ul>
      <p>We do not sell your data or show advertising.</p>
      <h2>Your choices</h2>
      <p>
        You can edit your profile, control read receipts and notifications, delete messages, block
        people and turn AI off in a chat. To get a copy of your data or have your account deleted,{' '}
        <Link href="/contact">contact us</Link>.
      </p>
      <h2>How long</h2>
      <p>
        Stories disappear after 24 hours. Other content is kept until you delete it or your account,
        apart from records the law requires us to keep.
      </p>
    </LegalPage>
  );
}
