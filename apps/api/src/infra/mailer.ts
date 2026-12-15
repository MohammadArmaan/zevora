import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../config/env.js';
import type { Logger } from './logger.js';
import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG } from '../modules/mail/logo.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  readonly configured: boolean;
  send(message: MailMessage): Promise<void>;
}

interface SmtpOptions {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user?: string | undefined;
  pass?: string | undefined;
}

/** One SMTP account (Gmail App Password, GoDaddy work mail, Mailpit, any provider). */
export class SmtpMailer implements Mailer {
  readonly configured = true;
  private readonly transport: Transporter;

  constructor(
    options: SmtpOptions,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      // On a STARTTLS port refuse to send unless the server upgrades to TLS.
      requireTLS: !options.secure && options.requireTLS,
      auth: options.user ? { user: options.user, pass: options.pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    const attachments = message.html.includes(`cid:${EMAIL_LOGO_CID}`)
      ? [
          {
            filename: 'zevora.png',
            content: EMAIL_LOGO_PNG,
            encoding: 'base64',
            cid: EMAIL_LOGO_CID,
          },
        ]
      : [];
    await this.transport.sendMail({ from: this.from, ...message, attachments });
  }
}

/** Used when SMTP is not configured: logs that a message was dropped (never its content). */
export class DisabledMailer implements Mailer {
  readonly configured = false;
  constructor(private readonly logger: Logger) {}

  send(message: MailMessage): Promise<void> {
    this.logger.warn({ subject: message.subject }, 'SMTP not configured; email not sent');
    return Promise.resolve();
  }
}

export function createMailer(env: Env, logger: Logger): Mailer {
  if (!env.SMTP_HOST) return new DisabledMailer(logger);
  // Providers only deliver mail sent *from* the authenticated mailbox, so when MAIL_FROM is
  // still the placeholder, send as the SMTP user instead.
  const placeholder = env.MAIL_FROM.includes('@zevora.local');
  const from = placeholder && env.SMTP_USER ? `Zevora <${env.SMTP_USER}>` : env.MAIL_FROM;
  return new SmtpMailer(
    {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      requireTLS: env.SMTP_REQUIRE_TLS,
      user: env.SMTP_USER,
      pass: env.SMTP_PASSWORD,
    },
    from,
  );
}
