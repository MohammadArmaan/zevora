import type { MailMessage } from '../../infra/mailer.js';

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function layout(title: string, bodyHtml: string, footer?: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#fff;border-radius:12px;padding:32px">
<tr><td><p style="font-size:20px;font-weight:600;margin:0 0 24px">Zevora</p>
<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(title)}</h1>${bodyHtml}
<p style="font-size:12px;color:#737373;margin-top:32px">${footer ?? "If you didn't request this, you can ignore this email."}</p></td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#171717;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:12px;color:#737373;word-break:break-all">Or open this link: ${escapeHtml(href)}</p>`;

const codeBox = (code: string) =>
  `<p style="margin:20px 0;font-size:32px;letter-spacing:8px;font-weight:700;font-family:ui-monospace,Menlo,monospace">${escapeHtml(code)}</p>`;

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
    html: layout(
      'Confirm your email',
      `<p>Hi ${escapeHtml(name)}, enter this code to finish creating your account. It expires in 10 minutes.</p>${codeBox(code)}<p>Prefer a link? This one is valid for 24 hours.</p>${button(link, 'Verify email')}<p style="font-size:12px;color:#737373">Never share this code with anyone.</p>`,
    ),
  };
}

export function welcomeMessage(to: string, name: string, appLink: string): MailMessage {
  return {
    to,
    subject: 'Welcome to Zevora',
    text: `Hi ${name},\n\nYour email is verified and your account is ready.\n\nA few things worth trying:\n- Start a chat with someone's exact username\n- Make it yours under Settings → Appearance\n- Call a friend, or start a group call\n\nOpen Zevora: ${appLink}`,
    html: layout(
      `Welcome, ${name}`,
      `<p>Your email is verified and your account is ready. A few things worth trying:</p>
<ul style="padding-left:18px;line-height:1.7"><li>Start a chat with someone's exact username</li><li>Make it yours under Settings → Appearance</li><li>Call a friend, or start a group call</li></ul>${button(appLink, 'Open Zevora')}`,
      'You are receiving this because you created a Zevora account.',
    ),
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
    html: layout(
      'How is Zevora working for you?',
      `<p>Hi ${escapeHtml(name)}, you have been on Zevora for a few days. What is working, and what is not?</p><p><strong>Just reply to this email</strong> with a sentence or two. A person reads every reply.</p>${button(appLink, 'Open Zevora')}`,
      `This is a one-time email. <a href="${escapeHtml(settingsLink)}">Manage email notifications</a>.`,
    ),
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
  const items = lines
    .map((l) => `<li><strong>${escapeHtml(l.title)}</strong>: ${plural(l.count)}</li>`)
    .join('');
  return {
    to,
    subject,
    text: `Hi ${name},\n\nWhile you were away:\n${text}\n\nOpen Zevora: ${appLink}\n\nTurn these emails off: ${settingsLink}`,
    html: layout(
      'While you were away',
      `<p>Hi ${escapeHtml(name)}, you have unread messages:</p><ul style="padding-left:18px;line-height:1.7">${items}</ul>${button(appLink, 'Open Zevora')}`,
      `We send at most one of these every few minutes. <a href="${escapeHtml(settingsLink)}">Turn them off</a>.`,
    ),
  };
}

export function passwordResetMessage(to: string, link: string): MailMessage {
  return {
    to,
    subject: 'Reset your Zevora password',
    text: `Someone (hopefully you) asked to reset your Zevora password:\n${link}\n\nThis link expires in 1 hour. Resetting signs you out everywhere.`,
    html: layout(
      'Reset your password',
      `<p>Use the button below to choose a new password. The link expires in 1 hour, and resetting signs you out on all devices.</p>${button(link, 'Reset password')}`,
    ),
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
    html: layout(
      'You already have an account',
      `<p>Someone tried to sign up with this email address, but an account already exists.</p>${button(loginLink, 'Sign in')}<p><a href="${escapeHtml(resetLink)}">Forgot your password?</a></p>`,
    ),
  };
}

export function passwordChangedMessage(to: string): MailMessage {
  return {
    to,
    subject: 'Your Zevora password was changed',
    text: "Your Zevora password was just changed. If this wasn't you, reset your password immediately.",
    html: layout(
      'Password changed',
      "<p>Your password was just changed. If this wasn't you, reset your password immediately and review your active sessions.</p>",
    ),
  };
}
