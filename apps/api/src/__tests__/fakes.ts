import { createHash } from 'node:crypto';
import type { Mailer, MailMessage } from '../infra/mailer.js';
import type { LinkFetcher } from '../modules/chat/link-preview.js';
import type { ObjectStorage } from '../infra/storage.js';
import type { GoogleIdentity, GoogleOAuthClient } from '../modules/auth/google.client.js';
import type { ImageFetcher, RemoteImage } from '../modules/users/remote-image.js';

/** Test double: records emails instead of sending them. */
export class FakeMailer implements Mailer {
  readonly configured = true;
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  /** Extracts the `token` query parameter from the latest email to `to`. */
  lastToken(to: string): string {
    const message = [...this.sent].reverse().find((m) => m.to === to);
    const match = message?.text.match(/token=([A-Za-z0-9_-]+)/);
    if (!match?.[1]) throw new Error(`no token email for ${to}`);
    return match[1];
  }

  /** The 6-digit code in the latest verification email to `to`. */
  lastCode(to: string): string {
    const message = [...this.sent]
      .reverse()
      .find((m) => m.to === to && /\d{6} is your/.test(m.subject));
    const match = message?.subject.match(/^(\d{6})/);
    if (!match?.[1]) throw new Error(`no code email for ${to}`);
    return match[1];
  }

  clear() {
    this.sent.length = 0;
  }
}

/** Test double: in-memory object storage. */
export class FakeStorage implements ObjectStorage {
  readonly bucket = 'test-bucket';
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
    return Promise.resolve();
  }
  get(key: string): Promise<Buffer> {
    const object = this.objects.get(key);
    return object ? Promise.resolve(object.body) : Promise.reject(new Error('no such object'));
  }
  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
  signedGetUrl(
    key: string,
    expiresInSeconds: number,
    options: { downloadName?: string } = {},
  ): Promise<string> {
    const download = options.downloadName
      ? `&download=${encodeURIComponent(options.downloadName)}`
      : '';
    return Promise.resolve(`https://storage.test/${key}?expires=${expiresInSeconds}${download}`);
  }
}

/** Test double for Google: enforces nonce + PKCE exactly like the real flow. */
export class FakeGoogleClient implements GoogleOAuthClient {
  identity: GoogleIdentity = {
    sub: 'google-sub-1',
    email: 'g.user@gmail.com',
    emailVerified: true,
    name: 'G User',
  };
  private issued = new Map<string, { nonce: string; codeChallenge: string }>();

  authorizationUrl({
    state,
    nonce,
    codeChallenge,
  }: {
    state: string;
    nonce: string;
    codeChallenge: string;
  }) {
    this.issued.set(state, { nonce, codeChallenge });
    return `https://accounts.google.test/auth?state=${state}`;
  }

  /** Simulates Google redirecting back with a code bound to `state`. */
  codeFor(state: string): string {
    return `code-for-${state}`;
  }

  exchangeCode({
    code,
    codeVerifier,
    nonce,
  }: {
    code: string;
    codeVerifier: string;
    nonce: string;
  }) {
    const state = code.replace(/^code-for-/, '');
    const issued = this.issued.get(state);
    if (!issued) return Promise.reject(new Error('unknown code'));
    const challenge = createHash('sha256').update(codeVerifier).digest('base64url');
    if (challenge !== issued.codeChallenge) return Promise.reject(new Error('PKCE mismatch'));
    if (nonce !== issued.nonce) return Promise.reject(new Error('nonce mismatch'));
    return Promise.resolve(this.identity);
  }
}

/** Test double for remote image downloads: records requested URLs, serves a fixed image. */
export class FakeImageFetcher implements ImageFetcher {
  readonly requested: string[] = [];
  image: RemoteImage | Error = new Error('no image configured');

  fetch(url: URL): Promise<RemoteImage> {
    this.requested.push(url.toString());
    return this.image instanceof Error ? Promise.reject(this.image) : Promise.resolve(this.image);
  }
}

/** Test double for the link-preview fetcher: no network, scripted pages and images. */
export class FakeLinkFetcher implements LinkFetcher {
  readonly pagesRequested: string[] = [];
  pages = new Map<string, string>();
  images = new Map<string, Buffer>();

  fetchPage(url: URL) {
    this.pagesRequested.push(url.href);
    const html = this.pages.get(url.href);
    return Promise.resolve(html === undefined ? null : { finalUrl: url, html });
  }
  fetchImage(url: URL) {
    return Promise.resolve(this.images.get(url.href) ?? null);
  }
}
