import type { PresenceState } from '@zevora/contracts';
import { isPresetUrl, PresetAvatarArt } from '@/components/preset-avatar';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { initials } from '@/features/settings/avatar-uploader';
import { cn } from '@/lib/utils';
import { avatarGradient } from '../format';

const DOT: Record<PresenceState, string> = {
  online: 'bg-emerald-400',
  away: 'bg-amber-400',
  offline: 'hidden',
};

export function UserAvatar({
  name,
  seed,
  url,
  emoji,
  presence,
  size = 'default',
  className,
}: {
  name: string;
  seed?: string;
  url?: string | null;
  /** Shown instead of initials: how bots look. */
  emoji?: string | undefined;
  presence?: PresenceState | undefined;
  size?: 'sm' | 'default' | 'lg';
  className?: string;
}) {
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <Avatar
        size={size}
        className={size === 'lg' ? 'size-12' : size === 'default' ? 'size-11' : 'size-8'}
      >
        {isPresetUrl(url) ? (
          <span className="absolute inset-0 overflow-hidden rounded-full">
            <PresetAvatarArt id={url.slice('preset:'.length)} className="size-full" />
          </span>
        ) : url ? (
          <AvatarImage src={url} alt="" />
        ) : null}
        <AvatarFallback
          className={cn(
            isPresetUrl(url) && 'invisible',
            'bg-gradient-to-br font-display font-bold text-white',
            avatarGradient(seed ?? name),
          )}
        >
          {emoji ?? initials(name)}
        </AvatarFallback>
      </Avatar>
      {presence && presence !== 'offline' ? (
        <span
          aria-label={presence}
          className={cn(
            'absolute right-0 bottom-0 size-3 rounded-full ring-2 ring-background',
            DOT[presence],
          )}
        />
      ) : null}
    </span>
  );
}
