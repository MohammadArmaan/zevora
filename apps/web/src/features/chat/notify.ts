import type { ConversationDto, MeDto, MessageDto } from '@zevora/contracts';
import { describeMessage, senderName, titleOf } from './format';

let audio: AudioContext | undefined;

/** A short, soft two-note chime made in the browser, so there is no sound file to ship. */
function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const now = audio.currentTime;
    [660, 880].forEach((frequency, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      const start = now + i * 0.11;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain).connect(audio!.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch {
    // Audio may be blocked until the person interacts with the page; that is fine.
  }
}

/** True when the person is looking right at this conversation, so no alert is needed. */
function isViewing(conversationId: string): boolean {
  return (
    document.visibilityState === 'visible' &&
    document.hasFocus() &&
    window.location.pathname === `/app/c/${conversationId}`
  );
}

/**
 * Sound and desktop alerts for a new message. Silent for your own messages, muted chats, and
 * the chat you are currently reading (so being "in" a conversation never pings you).
 */
export function notifyIncoming(
  message: MessageDto,
  conversation: ConversationDto | undefined,
  me: MeDto | undefined,
  open: (conversationId: string) => void,
) {
  if (!me || !conversation) return;
  if (message.senderId === me.id || message.type === 'SYSTEM') return;
  if (conversation.mutedUntil && Date.parse(conversation.mutedUntil) > Date.now()) return;
  if (isViewing(message.conversationId)) return;

  const prefs = me.profile.preferences;
  if (prefs.messageSounds) chime();

  if (
    prefs.desktopNotifications &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted'
  ) {
    let notification: Notification;
    try {
      notification = new Notification(
        conversation.type === 'DIRECT'
          ? titleOf(conversation)
          : `${senderName(message, conversation)} · ${titleOf(conversation)}`,
        {
          body: prefs.notificationPreview
            ? describeMessage(message, conversation, me.id).replace(/^[^:]+: /, '')
            : 'New message',
          tag: conversation.id,
          icon: '/favicon.ico',
        },
      );
    } catch {
      // Phone browsers only allow alerts from the service worker, which push already covers.
      return;
    }
    notification.onclick = () => {
      window.focus();
      open(conversation.id);
      notification.close();
    };
  }
}
