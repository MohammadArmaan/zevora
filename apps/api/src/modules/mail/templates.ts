import type { MailMessage } from '../../infra/mailer.js';

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#fff;border-radius:12px;padding:32px">
<tr><td><p style="font-size:20px;font-weight:600;margin:0 0 24px">Zevora</p>
<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(title)}</h1>${bodyHtml}
<p style="font-size:12px;color:#737373;margin-top:32px">If you didn't request this, you can ignore this email.</p></td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#171717;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:12px;color:#737373;word-break:break-all">Or open this link: ${escapeHtml(href)}</p>`;

export function verifyEmailMessage(to: string, name: string, link: string): MailMessage {
  return {
    to,
    subject: 'Verify your email for Zevora',
    text: `Hi ${name},\n\nConfirm your email address to finish creating your Zevora account:\n${link}\n\nThis link expires in 24 hours.`,
    html: layout(
      'Confirm your email',
      `<p>Hi ${escapeHtml(name)}, confirm your email address to finish creating your account. This link expires in 24 hours.</p>${button(link, 'Verify email')}`,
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
