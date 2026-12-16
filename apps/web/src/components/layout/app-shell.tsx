'use client';

import { CircleDashed, LogOut, MessageCircle, PenTool, Settings, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Suspense, type ReactNode } from 'react';
import { LogoMark } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useLogout, useMe } from '@/features/auth/api';
import { useConversations } from '@/features/chat/api';
import { UserAvatar } from '@/features/chat/components/user-avatar';
import { useStories } from '@/features/stories/api';
import { organizationsApi, organizationsKey } from '@/features/organizations/api';
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

// Only features that exist are listed; Calls, Calendar and AI join as their stages land.
const NAV = [
  {
    href: '/app',
    label: 'Chats',
    icon: MessageCircle,
    match: (p: string) => p === '/app' || p.startsWith('/app/c/'),
  },
  {
    href: '/app/stories',
    label: 'Stories',
    icon: CircleDashed,
    match: (p: string) => p === '/app/stories',
  },
  {
    href: '/app/workspace',
    label: 'Workspace',
    icon: PenTool,
    match: (p: string) => p.startsWith('/app/workspace'),
  },
  {
    href: '/app/settings',
    label: 'Profile',
    icon: Settings,
    match: (p: string) => p.startsWith('/app/settings') && !p.startsWith('/app/settings/security'),
  },
  {
    href: '/app/settings/security',
    label: 'Security',
    icon: ShieldCheck,
    match: (p: string) => p.startsWith('/app/settings/security'),
  },
];

/** Workspace is listed only for people in an organisation. */
function useNav() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  // Asked of the organisation, so a fault in the workspace does not hide the way to it.
  const { data } = useQuery({
    queryKey: organizationsKey,
    queryFn: organizationsApi.overview,
    enabled: signedIn,
    staleTime: 60_000,
  });
  // The server cannot know this, so its HTML and the first render here must both leave it out.
  const inOrganization = useHydrated() && !!data?.organizations.length;
  return inOrganization ? NAV : NAV.filter((item) => item.href !== '/app/workspace');
}

function useTotalUnread() {
  const { data } = useConversations();
  const conversations = useHydrated() ? data : undefined;
  return conversations?.reduce((sum, c) => sum + c.unreadCount, 0) ?? 0;
}

/** A dot on Stories when someone has posted something you have not seen. */
function useNewStories() {
  const { data } = useStories();
  const feed = useHydrated() ? data : undefined;
  return !!feed?.items.some((g) => !g.mine && g.stories.some((s) => !s.seen));
}

function RailNav({ totalUnread }: { totalUnread: number }) {
  const pathname = usePathname();
  const newStories = useNewStories();
  const nav = useNav();
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col items-center gap-2">
      {nav.map(({ href, label, icon: Icon, match }) => {
        const active = match(pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-label={label}
            title={label}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative grid size-12 place-items-center rounded-2xl text-muted-foreground transition-all hover:text-foreground',
              active ? 'bg-brand text-white shadow-lg shadow-brand-b/30' : 'hover:bg-accent/60',
            )}
          >
            <Icon className="size-5" aria-hidden />
            {href === '/app/stories' && newStories ? (
              <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-brand" />
            ) : null}
            {href === '/app' && totalUnread > 0 ? (
              <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-foreground px-1 text-[10px] font-bold text-background">
                {totalUnread > 99 ? '99+' : totalUnread}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

function MobileNav({ totalUnread }: { totalUnread: number }) {
  const pathname = usePathname();
  const newStories = useNewStories();
  const nav = useNav();
  return (
    <nav
      aria-label="Main"
      className="glass-strong z-10 flex items-center justify-around border-t px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] md:hidden"
    >
      {nav.map(({ href, label, icon: Icon, match }) => {
        const active = match(pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex flex-col items-center gap-0.5 rounded-2xl px-4 py-1.5 text-[11px] font-medium',
              active ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-5" aria-hidden />
            {label}
            {href === '/app/stories' && newStories ? (
              <span className="absolute top-1 right-4 size-2 rounded-full bg-brand" />
            ) : null}
            {href === '/app' && totalUnread > 0 ? (
              <span className="absolute top-0 right-2 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
                {totalUnread > 99 ? '99+' : totalUnread}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { data } = useMe();
  // Your profile can arrive before this part of the page hydrates; showing it then breaks it.
  const me = useHydrated() ? data : undefined;
  const logout = useLogout();
  const totalUnread = useTotalUnread();

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <aside className="glass-strong z-10 hidden w-[76px] shrink-0 flex-col items-center gap-6 border-r py-5 md:flex">
        <Link href="/app" aria-label="Zevora home">
          <LogoMark />
        </Link>
        <Suspense fallback={<div className="flex-1" />}>
          <RailNav totalUnread={totalUnread} />
        </Suspense>
        <ThemeToggle />
        {me ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Account menu"
              className="rounded-full outline-offset-2"
            >
              <UserAvatar
                name={me.profile.displayName}
                seed={me.id}
                url={me.profile.avatarUrl}
                className="[&>span]:size-10"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <span className="block truncate font-semibold text-foreground">
                  {me.profile.displayName}
                </span>
                <span className="block truncate text-xs text-muted-foreground">@{me.username}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => logout.mutate()} disabled={logout.isPending}>
                <LogOut className="size-4" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </aside>

      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>

      <Suspense fallback={null}>
        <MobileNav totalUnread={totalUnread} />
      </Suspense>
    </div>
  );
}
