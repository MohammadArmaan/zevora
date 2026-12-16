import { ASSISTANT_NAME, type ConversationDto, type MessageDto } from '@zevora/contracts';
import { formatDuration } from './media';

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const longDateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const DAY = 86_400_000;

export const formatTime = (iso: string) => timeFmt.format(new Date(iso));

/** Conversation list timestamp: time today, "Yesterday", weekday this week, else the date. */
export function formatListTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const diff = startOfDay(now) - startOfDay(date);
  if (diff <= 0) return timeFmt.format(date);
  if (diff === DAY) return 'Yesterday';
  if (diff < 7 * DAY) return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
  return dateFmt.format(date);
}

/** Day divider inside a thread. */
export function formatDayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const diff = startOfDay(now) - startOfDay(date);
  if (diff <= 0) return 'Today';
  if (diff === DAY) return 'Yesterday';
  return longDateFmt.format(date);
}

export const isSameDay = (a: string, b: string) =>
  startOfDay(new Date(a)) === startOfDay(new Date(b));

export function formatLastSeen(iso: string | undefined, now = new Date()): string {
  if (!iso) return 'offline';
  const date = new Date(iso);
  const diff = startOfDay(now) - startOfDay(date);
  if (diff <= 0) return `last seen today at ${timeFmt.format(date)}`;
  if (diff === DAY) return `last seen yesterday at ${timeFmt.format(date)}`;
  return `last seen ${dateFmt.format(date)}`;
}

export function titleOf(conversation: ConversationDto): string {
  if (conversation.botChat) return conversation.botChat.name;
  if (conversation.type === 'DIRECT') return conversation.peer?.displayName ?? 'Zevora user';
  return conversation.title ?? 'Group';
}

/** One-line preview for the conversation list. */
export function previewOf(conversation: ConversationDto, meId: string | undefined): string {
  const last = conversation.lastMessage;
  if (!last) return conversation.type === 'DIRECT' ? 'Say hello 👋' : 'No messages yet';
  return describeMessage(last, conversation, meId);
}

export function describeMessage(
  message: MessageDto,
  conversation: ConversationDto,
  meId: string | undefined,
): string {
  if (message.type === 'SYSTEM') return systemText(message, conversation, meId);
  if (message.deletedForEveryone) return 'This message was deleted';
  const body = previewText(message);
  if (message.senderId === meId) return `You: ${body}`;
  if (conversation.type !== 'DIRECT') {
    return `${senderName(message, conversation).split(' ')[0]}: ${body}`;
  }
  return body;
}

/** Who wrote a (non-system) message. No sender means the assistant, or a deleted account. */
export function senderName(
  message: { senderId: string | null; metadata?: Record<string, unknown> },
  conversation: ConversationDto,
): string {
  const bot = message.metadata?.bot as { name: string } | undefined;
  if (bot) return bot.name;
  if (message.metadata?.ai) return ASSISTANT_NAME;
  const sender = conversation.members.find((m) => m.user.id === message.senderId)?.user;
  return sender?.displayName ?? 'Someone';
}

/** Short text standing in for a message's content (list previews, quoted replies, forwards). */
export function previewText(
  message: Pick<MessageDto, 'type' | 'body'> &
    Partial<Pick<MessageDto, 'attachments' | 'metadata'>>,
): string {
  const caption = message.body?.trim();
  const meta = message.metadata;
  const first = message.attachments?.[0];
  if (meta?.story) {
    const story = meta.story as { reaction?: boolean };
    return story.reaction ? `Reacted ${caption} to a story` : `↩️ Story: ${caption}`;
  }
  switch (message.type) {
    case 'IMAGE':
      return `📷 ${caption || 'Photo'}`;
    case 'VIDEO':
      return `🎥 ${caption || 'Video'}`;
    case 'AUDIO':
      return `🎧 ${caption || 'Audio'}`;
    case 'VOICE_NOTE':
      return `🎤 Voice message${first?.durationMs ? ` (${formatDuration(first.durationMs)})` : ''}`;
    case 'DOCUMENT':
      return `📄 ${first?.fileName ?? 'Document'}`;
    case 'STICKER':
      return '🏷️ Sticker';
    case 'LOCATION':
      return '📍 Location';
    case 'CONTACT':
      return `👤 ${(meta?.contact as { displayName?: string } | undefined)?.displayName ?? 'Contact'}`;
    case 'POLL':
      return `📊 ${(meta?.poll as { question?: string } | undefined)?.question ?? 'Poll'}`;
    case 'EVENT':
      return `📅 ${(meta?.calendarEvent as { title?: string } | undefined)?.title ?? 'Event'}`;
    default:
      return message.body ?? '';
  }
}

export function systemText(
  message: MessageDto,
  conversation: ConversationDto,
  meId: string | undefined,
): string {
  const event = message.metadata.event;
  const actorId =
    typeof message.metadata.actorId === 'string' ? message.metadata.actorId : undefined;
  const actor =
    actorId === meId
      ? 'You'
      : (conversation.members.find((m) => m.user.id === actorId)?.user.displayName ??
        (event === 'MEMBER_LEFT' ? String(message.metadata.targetName) : 'Someone'));
  if (event === 'CALL') {
    const kind = message.metadata.callKind === 'VIDEO' ? 'video' : 'voice';
    const outcome = message.metadata.outcome;
    const mine = actorId === meId;
    if (message.metadata.group) {
      const total = Math.round(Number(message.metadata.durationMs ?? 0) / 1000);
      const length = ` · ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
      return outcome === 'MISSED'
        ? `${mine ? 'You' : actor} started a group ${kind} call`
        : `Group ${kind} call${length}`;
    }
    if (outcome === 'DECLINED')
      return mine ? `Call declined · ${kind}` : `You declined a ${kind} call`;
    if (outcome === 'MISSED' || outcome === 'CANCELLED') {
      return mine ? `No answer · ${kind} call` : `Missed ${kind} call`;
    }
    if (outcome === 'DISCONNECTED' && !message.metadata.durationMs) return `Missed ${kind} call`;
    const ms = Number(message.metadata.durationMs ?? 0);
    const total = Math.round(ms / 1000);
    const length =
      total >= 1 ? ` · ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}` : '';
    return `${kind === 'video' ? 'Video' : 'Voice'} call${length}`;
  }
  if (event === 'GROUP_CREATED') return `${actor} created this group`;
  if (event === 'ORG_INVITE') {
    return `Invitation to join ${String(message.metadata.organizationName)}`;
  }
  const { targetId, targetName, title, names, onlyAdmins } = message.metadata;
  const target = targetId === meId ? 'you' : String(targetName ?? 'someone');
  switch (event) {
    case 'GROUP_RENAMED':
      return `${actor} renamed the group to “${String(title)}”`;
    case 'DISAPPEARING': {
      const seconds = Number(message.metadata.seconds ?? 0);
      return seconds > 0
        ? `${actor} turned on disappearing messages: ${disappearLabel(seconds)}`
        : `${actor} turned off disappearing messages`;
    }
    case 'SEND_RESTRICTED':
      return onlyAdmins
        ? `${actor} changed this group so only admins can send messages`
        : `${actor} let everyone send messages`;
    case 'MEMBERS_ADDED': {
      const ids = Array.isArray(message.metadata.targetIds) ? message.metadata.targetIds : [];
      const added = (Array.isArray(names) ? names : []).map((name, i) =>
        ids[i] === meId ? 'you' : String(name),
      );
      return `${actor} added ${added.join(', ')}`;
    }
    case 'MEMBER_LEFT':
      return `${actor} left`;
    case 'MEMBER_REMOVED':
      return `${actor} removed ${target}`;
    case 'ADMIN_ADDED':
      return `${actor} made ${target} an admin`;
    case 'ADMIN_REMOVED':
      return `${actor} removed ${target} as admin`;
  }
  return 'Conversation updated';
}

/** Stable gradient per person so avatars are recognisable at a glance. */
export function avatarGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  // Muted, distinct hues so people are recognisable without the avatars shouting.
  const palette = [
    'from-[oklch(0.52_0.2_264)] to-[oklch(0.62_0.15_245)]',
    'from-[oklch(0.5_0.14_200)] to-[oklch(0.62_0.12_180)]',
    'from-[oklch(0.5_0.16_295)] to-[oklch(0.6_0.14_275)]',
    'from-[oklch(0.5_0.13_160)] to-[oklch(0.62_0.12_140)]',
    'from-[oklch(0.5_0.18_20)] to-[oklch(0.6_0.15_35)]',
    'from-[oklch(0.45_0.06_255)] to-[oklch(0.58_0.05_240)]',
  ];
  return palette[hash % palette.length]!;
}

export const DISAPPEAR_OPTIONS = [
  { seconds: 0, label: 'Off' },
  { seconds: 3600, label: '1 hour' },
  { seconds: 86_400, label: '24 hours' },
  { seconds: 604_800, label: '7 days' },
  { seconds: 7_776_000, label: '90 days' },
] as const;

export const disappearLabel = (seconds: number) =>
  DISAPPEAR_OPTIONS.find((o) => o.seconds === seconds)?.label ?? `${seconds} seconds`;
