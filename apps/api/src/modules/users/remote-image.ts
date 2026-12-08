import { AVATAR_MAX_BYTES } from '@zevora/contracts';

export interface RemoteImage {
  body: Buffer;
  contentType: string;
}

/** Port for downloading a remote image (faked in tests). */
export interface ImageFetcher {
  fetch(url: URL): Promise<RemoteImage>;
}

/**
 * Accepts only Google profile-photo URLs (https, `*.googleusercontent.com`), so a value
 * from an identity token can never make the server fetch an arbitrary or internal
 * address (SSRF). Requests a 512px square instead of Google's default 96px thumbnail.
 */
export function googleAvatarUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return null;
  if (!url.hostname.endsWith('.googleusercontent.com')) return null;
  // Google encodes the size in a path suffix, e.g. ".../photo=s96-c".
  url.pathname = url.pathname.replace(/=s\d+(-c)?$/, '=s512-c');
  return url;
}

/**
 * Downloads an image with a timeout and a hard size cap. Redirects are refused so the
 * host allow-list can't be bypassed through a redirect to another address.
 */
export class HttpImageFetcher implements ImageFetcher {
  constructor(
    private readonly maxBytes = AVATAR_MAX_BYTES,
    private readonly timeoutMs = 5_000,
  ) {}

  async fetch(url: URL): Promise<RemoteImage> {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { accept: 'image/webp,image/png,image/jpeg' },
    });
    if (!response.ok || !response.body) {
      throw new Error(`Image download failed (${response.status})`);
    }
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > this.maxBytes) throw new Error('Image is too large');

    // Node types fetch bodies as ReadableStream<any>; they always yield bytes.
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.maxBytes) {
        await reader.cancel();
        throw new Error('Image is too large');
      }
      chunks.push(value);
    }
    return {
      body: Buffer.concat(chunks),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    };
  }
}
