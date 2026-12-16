import type { MailMessage } from '../../infra/mailer.js';
import { EMAIL_LOGO_CID } from './logo.js';

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** The site's palette (globals.css), as hex because mail clients don't understand oklch. */
const C = {
  page: '#f4f7fd',
  card: '#ffffff',
  ink: '#131a2b',
  muted: '#5b6478',
  line: '#e3e8f4',
  tint: '#eef3ff',
  brand: '#1a4eda',
};
const GRADIENT = `background-color:${C.brand};background-image:linear-gradient(125deg,#1a4eda 0%,#076be3 55%,#2692e1 100%)`;
const SANS =
  "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DISPLAY = `'Bricolage Grotesque',${SANS}`;

const paragraph = (html: string) =>
  `<p class="ink" style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${C.ink}">${html}</p>`;
const small = (html: string) =>
  `<p class="muted" style="margin:16px 0 0;font-size:12px;line-height:1.6;color:${C.muted}">${html}</p>`;

interface Layout {
  title: string;
  /** The small label in the header corner. */
  tag?: string;
  /** The line inboxes show next to the subject. */
  preview: string;
  body: string;
  footer?: string;
}

/**
 * Table layout with inline styles, which is what mail clients render reliably. The `<style>`
 * block only adds dark mode and web fonts for the clients that support them.
 */
function layout({ title, tag = 'Zevora', preview, body, footer }: Layout): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>
@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&family=Geist:wght@400;600&display=swap');
@media (prefers-color-scheme: dark) {
  .page { background:#0f131c !important; }
  .card { background:#171d2b !important; border-color:#283047 !important; }
  .ink { color:#eef1f8 !important; }
  .muted { color:#9aa3b8 !important; }
  .link { color:#8fb2ff !important; }
  .tint { background:#202a44 !important; border-color:#2e3a5c !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:${C.page};font-family:${SANS}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td class="card" style="background:${C.card};border:1px solid ${C.line};border-radius:28px;overflow:hidden;box-shadow:0 18px 48px rgba(26,78,218,0.14)">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="${GRADIENT};border-radius:27px 27px 0 0;padding:28px 32px 34px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="48" valign="middle"><img src="cid:${EMAIL_LOGO_CID}" width="44" height="44" alt="Zevora" style="display:block;border:0;border-radius:14px;box-shadow:0 4px 14px rgba(8,20,70,0.35)"></td>
<td valign="middle" style="padding-left:12px;font-family:${DISPLAY};font-size:24px;font-weight:800;letter-spacing:-0.5px;color:#ffffff">Zevora</td>
<td align="right" valign="middle"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(255,255,255,0.18);font-size:11px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:#ffffff">${escapeHtml(tag)}</span></td>
</tr></table>
<h1 style="margin:26px 0 0;font-family:${DISPLAY};font-size:28px;line-height:1.2;font-weight:800;letter-spacing:-0.6px;color:#ffffff">${escapeHtml(title)}</h1>
</td></tr>
<tr><td style="height:5px;line-height:5px;font-size:0;background-color:#7c5cff;background-image:linear-gradient(90deg,#2692e1,#7c5cff,#e052b8)">&nbsp;</td></tr>
<tr><td style="padding:30px 32px 34px">${body}</td></tr>
</table>
</td></tr>
<tr><td align="center" class="muted" style="padding:22px 16px 0;font-size:12px;line-height:1.7;color:${C.muted}">
${footer ?? "If you didn't request this, you can ignore this email."}
<div style="margin-top:14px;padding-top:14px;border-top:1px solid ${C.line}"><strong style="font-family:${DISPLAY};color:${C.ink}" class="ink">Zevora</strong> · chats, calls and stories in one place</div>
</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}

const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px"><tr><td align="center" style="${GRADIENT};border-radius:999px;box-shadow:0 8px 20px rgba(26,78,218,0.30)">
<a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 34px;font-size:15px;font-weight:700;letter-spacing:0.2px;color:#ffffff;text-decoration:none">${escapeHtml(label)}</a>
</td></tr></table>`;

/** For people whose mail client blocks the button. */
const rawLink = (href: string) =>
  `<p class="muted" style="margin:14px 0 0;font-size:12px;line-height:1.6;word-break:break-all;color:${C.muted}">Or open this link:<br><a href="${escapeHtml(href)}" class="link" style="color:${C.brand}">${escapeHtml(href)}</a></p>`;

const codeBox = (code: string) =>
  `<div class="tint ink" style="margin:4px 0 20px;padding:20px 12px;text-align:center;background:${C.tint};border:1px solid #d5e0ff;border-radius:16px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:${C.ink}">${escapeHtml(code)}</div>`;

/** A tinted row with a round badge, used for lists. */
const row = (badge: string, title: string, detail: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px"><tr><td class="tint" style="background:${C.tint};border:1px solid #d9e4ff;border-radius:18px;padding:14px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="40" valign="middle"><div style="${GRADIENT};width:40px;height:40px;border-radius:999px;text-align:center;line-height:40px;font-size:16px;font-weight:700;color:#ffffff">${badge}</div></td>
<td valign="middle" style="padding-left:12px">
<div class="ink" style="font-size:15px;font-weight:600;color:${C.ink}">${title}</div>
<div class="muted" style="font-size:13px;color:${C.muted}">${detail}</div>
</td></tr></table>
</td></tr></table>`;

export function verifyEmailMessage(
  to: string,
  name: string,
  link: string,
  code: string,
): MailMessage {
  return {
    to,
    subject: `${code} is your Zevora verification code`,
    text: `Hi ${name},\n\nYour Zevora verification code is ${code}. It expires in 10 minutes.\n\nOr confirm with this link (valid for 24 hours):\n${link}\n\nNever share this code with anyone.`,
    html: layout({
      title: 'Confirm your email',
      tag: 'Verify',
      preview: `Your code is ${code}. It expires in 10 minutes.`,
      body:
        paragraph(
          `Hi ${escapeHtml(name)}, enter this code to finish creating your account. It expires in 10 minutes.`,
        ) +
        codeBox(code) +
        paragraph('Prefer one tap? This button works for 24 hours.') +
        button(link, 'Verify my email') +
        rawLink(link) +
        small('Never share this code. Nobody at Zevora will ask you for it.'),
    }),
  };
}

export function welcomeMessage(to: string, name: string, appLink: string): MailMessage {
  return {
    to,
    subject: 'Welcome to Zevora',
    text: `Hi ${name},\n\nYour email is verified and your account is ready.\n\nA few things worth trying:\n- Start a chat with someone's exact username\n- Make it yours under Settings → Appearance\n- Call a friend, or start a group call\n\nOpen Zevora: ${appLink}`,
    html: layout({
      title: `Welcome, ${name}`,
      tag: 'Welcome',
      preview: 'Your account is ready. Here are three things to try.',
      footer: 'You are receiving this because you created a Zevora account.',
      body:
        paragraph('Your email is verified and your account is ready. Three things worth trying:') +
        row('💬', 'Start a chat', 'Find someone by their exact username') +
        row('📞', 'Make a call', 'Voice, video and screen sharing, one to one or in groups') +
        row('🎨', 'Make it yours', 'Colours, avatars and wallpapers in Settings') +
        `<div style="height:12px"></div>` +
        button(appLink, 'Open Zevora'),
    }),
  };
}

export function feedbackRequestMessage(
  to: string,
  name: string,
  appLink: string,
  settingsLink: string,
): MailMessage {
  return {
    to,
    subject: 'How is Zevora working for you?',
    text: `Hi ${name},\n\nYou have been on Zevora for a few days. What is working, and what is not? Just reply to this email with a sentence or two; a person reads every reply.\n\nOpen Zevora: ${appLink}\nPrefer fewer emails? ${settingsLink}`,
    html: layout({
      title: 'How is Zevora working for you?',
      tag: 'Feedback',
      preview: 'A sentence or two is plenty. Just reply to this email.',
      footer: `This is a one-time email. <a href="${escapeHtml(settingsLink)}" class="link" style="color:${C.brand}">Manage email notifications</a>.`,
      body:
        paragraph(
          `Hi ${escapeHtml(name)}, you have been on Zevora for a few days. What is working, and what is not?`,
        ) +
        paragraph(
          '<strong>Just reply to this email</strong> with a sentence or two. A person reads every reply.',
        ) +
        button(appLink, 'Open Zevora'),
    }),
  };
}

export interface DigestLine {
  title: string;
  count: number;
}

/** Counts and names only: message text never leaves the app through email. */
export function messageDigestMessage(
  to: string,
  name: string,
  lines: DigestLine[],
  total: number,
  appLink: string,
  settingsLink: string,
): MailMessage {
  const plural = (n: number) => (n === 1 ? '1 new message' : `${n} new messages`);
  const subject =
    lines.length === 1
      ? `${plural(total)} from ${lines[0]!.title}`
      : `${plural(total)} in ${lines.length} chats`;
  const text = lines.map((l) => `- ${l.title}: ${plural(l.count)}`).join('\n');
  return {
    to,
    subject,
    text: `Hi ${name},\n\nWhile you were away:\n${text}\n\nOpen Zevora: ${appLink}\n\nTurn these emails off: ${settingsLink}`,
    html: layout({
      title: 'While you were away',
      tag: 'Unread',
      preview: subject,
      footer: `We send at most one of these every few minutes. <a href="${escapeHtml(settingsLink)}" class="link" style="color:${C.brand}">Turn them off</a>.`,
      body:
        paragraph(`Hi ${escapeHtml(name)}, you have unread messages.`) +
        lines
          .map((l) =>
            row(
              escapeHtml(Array.from(l.title)[0]?.toUpperCase() ?? 'Z'),
              escapeHtml(l.title),
              plural(l.count),
            ),
          )
          .join('') +
        `<div style="height:12px"></div>` +
        button(appLink, 'Open Zevora') +
        small('For your privacy, message text is never included in email.'),
    }),
  };
}

export function passwordResetMessage(to: string, link: string): MailMessage {
  return {
    to,
    subject: 'Reset your Zevora password',
    text: `Someone (hopefully you) asked to reset your Zevora password:\n${link}\n\nThis link expires in 1 hour. Resetting signs you out everywhere.`,
    html: layout({
      title: 'Reset your password',
      tag: 'Security',
      preview: 'Choose a new password. The link expires in 1 hour.',
      body:
        paragraph(
          'Use the button below to choose a new password. The link expires in 1 hour, and resetting signs you out on all devices.',
        ) +
        button(link, 'Choose a new password') +
        rawLink(link),
    }),
  };
}

/** Sent when someone tries to register with an email that already has an account. */
export function accountExistsMessage(
  to: string,
  loginLink: string,
  resetLink: string,
): MailMessage {
  return {
    to,
    subject: 'You already have a Zevora account',
    text: `Someone tried to create a Zevora account with this email, but you already have one.\nSign in: ${loginLink}\nForgot your password? ${resetLink}`,
    html: layout({
      title: 'You already have an account',
      tag: 'Account',
      preview: 'Sign in, or reset your password if you forgot it.',
      body:
        paragraph(
          'Someone tried to sign up with this email address, but an account already exists.',
        ) +
        button(loginLink, 'Sign in') +
        small(
          `<a href="${escapeHtml(resetLink)}" class="link" style="color:${C.brand}">Forgot your password?</a>`,
        ),
    }),
  };
}

export function passwordChangedMessage(to: string): MailMessage {
  return {
    to,
    subject: 'Your Zevora password was changed',
    text: "Your Zevora password was just changed. If this wasn't you, reset your password immediately.",
    html: layout({
      title: 'Your password was changed',
      tag: 'Security',
      preview: 'If this was not you, reset your password now.',
      footer: 'This is a security notice about your account.',
      body: paragraph(
        "Your password was just changed. If this wasn't you, reset your password immediately and review your active sessions.",
      ),
    }),
  };
}

export function organizationInviteMessage(
  to: string,
  organization: string,
  inviter: string,
  link: string,
): MailMessage {
  const line = `${inviter} invited you to join ${organization} on Zevora.`;
  return {
    to,
    subject: `Join ${organization} on Zevora`,
    text: `${line}\n\nSign in with this email address to accept:\n${link}\n\nThe invitation expires in 14 days.`,
    html: layout({
      title: 'You are invited',
      tag: 'Team',
      preview: line,
      body:
        paragraph(escapeHtml(line)) +
        paragraph('Sign in with this email address to accept. The invitation expires in 14 days.') +
        button(link, 'See the invitation') +
        rawLink(link),
    }),
  };
}
