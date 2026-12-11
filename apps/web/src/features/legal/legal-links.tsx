import Link from 'next/link';

const LINKS = [
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/refunds', label: 'Refunds and cancellation' },
  { href: '/contact', label: 'Contact' },
];

export function LegalLinks() {
  return (
    <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
      {LINKS.map((link) => (
        <Link key={link.href} href={link.href} className="text-muted-foreground hover:underline">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
