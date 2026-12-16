'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/app/settings', label: 'Profile' },
  { href: '/app/settings/appearance', label: 'Appearance' },
  { href: '/app/settings/chats', label: 'Chats' },
  { href: '/app/settings/bots', label: 'Bots' },
  { href: '/app/settings/selling', label: 'Selling' },
  { href: '/app/settings/sales', label: 'Sales' },
  { href: '/app/settings/notifications', label: 'Notifications' },
  { href: '/app/settings/organization', label: 'Team' },
  { href: '/app/settings/security', label: 'Security' },
  { href: '/app/settings/billing', label: 'Plan' },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="grid grid-cols-3 gap-1 sm:flex sm:flex-wrap">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={pathname === tab.href ? 'page' : undefined}
          className={cn(
            'rounded-full px-2 py-1.5 text-center text-sm font-medium transition-colors sm:px-4',
            pathname === tab.href
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
