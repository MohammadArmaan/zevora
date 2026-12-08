'use client';

import { Home, LogOut, Settings, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useLogout, useMe } from '@/features/auth/api';
import { initials } from '@/features/settings/avatar-uploader';
import { cn } from '@/lib/utils';

// Only features that exist are listed; Chats, Calls, Calendar and AI join as their stages land.
const NAV = [
  { href: '/app', label: 'Home', icon: Home },
  { href: '/app/settings', label: 'Profile', icon: Settings },
  { href: '/app/settings/security', label: 'Security', icon: ShieldCheck },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const me = useMe().data;
  const logout = useLogout();

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex items-center justify-between border-b px-4 py-3 md:w-60 md:flex-col md:items-stretch md:justify-start md:gap-6 md:border-r md:border-b-0 md:py-6">
        <Link href="/app" className="text-lg font-semibold tracking-tight md:px-2">
          Zevora
        </Link>
        <nav aria-label="Main" className="hidden gap-1 md:grid">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={pathname === href ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-2 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground',
                pathname === href && 'bg-muted font-medium text-foreground',
              )}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </Link>
          ))}
        </nav>
        <div className="md:mt-auto">
          {me ? (
            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-2 rounded-md p-1 text-left hover:bg-muted md:w-full md:px-2">
                <Avatar className="size-8">
                  {me.profile.avatarUrl ? <AvatarImage src={me.profile.avatarUrl} alt="" /> : null}
                  <AvatarFallback>{initials(me.profile.displayName)}</AvatarFallback>
                </Avatar>
                <span className="hidden min-w-0 md:block">
                  <span className="block truncate text-sm font-medium">
                    {me.profile.displayName}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{me.username}
                  </span>
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
                  {me.email}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {NAV.map(({ href, label, icon: Icon }) => (
                  <DropdownMenuItem key={href} asChild className="md:hidden">
                    <Link href={href}>
                      <Icon className="size-4" /> {label}
                    </Link>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem onSelect={() => logout.mutate()} disabled={logout.isPending}>
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </aside>
      <main className="flex-1 px-4 py-6 md:px-10 md:py-10">{children}</main>
    </div>
  );
}
