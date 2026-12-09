import { createHash } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { LinkPreview, PrismaClient } from '@zevora/db';
import type { LinkPreviewDto } from '@zevora/contracts';
import sharp from 'sharp';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { ATTACHMENT_URL_TTL_SECONDS } from '../media/media.service.js';

// ── Finding a link in a message ─────────────────────────────────────────────

/** The first http(s) link in some text, without trailing punctuation or a #fragment. */
export function firstUrl(text: string | null | undefined): string | null {
  const match = /https?:\/\/[^\s<>"'`]+/i.exec(text ?? '');
  if (!match) return null;
  const trimmed = match[0].replace(/[.,;:!?)\]}'"]+$/, '');
  try {
    const url = new URL(trimmed);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

// ── SSRF guard ──────────────────────────────────────────────────────────────

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, incl. cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const) {
  blocked.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}

/** True only for addresses on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) could smuggle a private IPv4 address. Refuse every mapped
  // form here; a BlockList subnet for it would also match all plain IPv4 addresses.
  if (family === 6 && /^(?:0{0,4}:){2,5}(?:ffff:)/i.test(address)) return false;
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/** Looks the name up itself and refuses if ANY answer is non-public; the socket then uses that answer. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new Error('Address not allowed'), '', 0);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

/** Throws unless the URL is a plain public http(s) address on a default port. */
export function assertFetchableUrl(url: URL, allowPrivate = false): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Scheme not allowed');
  if (url.username || url.password) throw new Error('Credentials not allowed');
  if (allowPrivate) return; // tests only: a local server on a random port
  if (url.port !== '') throw new Error('Port not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Host not allowed');
  }
  // Literal IPs skip DNS entirely, so they are checked here.
  if (isIP(host) !== 0 && !isPublicAddress(host)) throw new Error('Address not allowed');
}

// ── Fetching ────────────────────────────────────────────────────────────────

export interface LinkFetcher {
  fetchPage(url: URL): Promise<{ finalUrl: URL; html: string } | null>;
  /** Returns the image bytes, or null if it isn't a reasonable image. */
  fetchImage(url: URL): Promise<Buffer | null>;
}

interface RawResponse {
  status: number;
  contentType: string;
  location: string | undefined;
  body: Buffer;
  truncated: boolean;
}

const USER_AGENT = 'ZevoraLinkPreview/1.0 (+link preview bot)';
const MAX_HOPS = 4;

export class SafeLinkFetcher implements LinkFetcher {
  constructor(
    private readonly options: {
      /** Tests only: lets the fetcher talk to a local server. Never enabled in the app. */
      allowPrivateAddresses?: boolean;
      timeoutMs?: number;
    } = {},
  ) {}

  private request(url: URL, accept: string, maxBytes: number): Promise<RawResponse> {
    const allowPrivate = this.options.allowPrivateAddresses === true;
    const timeoutMs = this.options.timeoutMs ?? 5_000;
    return new Promise((resolve, reject) => {
      const transport = url.protocol === 'https:' ? https : http;
      const req = transport.request(
        url,
        {
          method: 'GET',
          agent: false,
          headers: {
            'user-agent': USER_AGENT,
            accept,
            // No compression: nothing to expand into a huge buffer.
            'accept-encoding': 'identity',
          },
          ...(allowPrivate ? {} : { lookup: safeLookup }),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let received = 0;
          let truncated = false;
          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > maxBytes) {
              truncated = true;
              res.destroy();
              return;
            }
            chunks.push(chunk);
          });
          const finish = () =>
            resolve({
              status: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] ?? '').toLowerCase(),
              location: res.headers.location,
              body: Buffer.concat(chunks),
              truncated,
            });
          res.on('end', finish);
          res.on('close', finish);
          res.on('error', reject);
        },
      );
      const timer = setTimeout(() => req.destroy(new Error('Timed out')), timeoutMs);
      req.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      req.on('close', () => clearTimeout(timer));
      req.end();
    });
  }

  /** Follows redirects by hand so every hop is validated again. */
  private async get(start: URL, accept: string, maxBytes: number) {
    let url = start;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      assertFetchableUrl(url, this.options.allowPrivateAddresses === true);
      const response = await this.request(url, accept, maxBytes);
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        url = new URL(response.location, url);
        continue;
      }
      return { response, finalUrl: url };
    }
    throw new Error('Too many redirects');
  }

  async fetchPage(url: URL) {
    try {
      const { response, finalUrl } = await this.get(
        url,
        'text/html,application/xhtml+xml',
        512 * 1024,
      );
      if (response.status !== 200) return null;
      if (!/text\/html|application\/xhtml\+xml/.test(response.contentType)) return null;
      return { finalUrl, html: response.body.toString('utf8') };
    } catch {
      return null;
    }
  }

  async fetchImage(url: URL) {
    try {
      const { response } = await this.get(url, 'image/*', 2 * 1024 * 1024);
      if (response.status !== 200 || response.truncated) return null;
      if (!response.contentType.startsWith('image/') || response.contentType.includes('svg'))
        return null;
      return response.body;
    } catch {
      return null;
    }
  }
}

// ── Reading Open Graph tags ─────────────────────────────────────────────────

export interface OpenGraph {
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

function safeCodePoint(code: number): string {
  try {
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  } catch {
    return '';
  }
}

const clean = (value: string | undefined, max: number): string | null => {
  if (!value) return null;
  const text = [...decodeEntities(value)]
    .map((c) => (c.charCodeAt(0) < 32 ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, max) : null;
};

export function parseOpenGraph(html: string, base: URL): OpenGraph {
  const tags = new Map<string, string>();
  for (const [tag] of html.slice(0, 200_000).matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
    }
    const key = (attrs.get('property') ?? attrs.get('name'))?.toLowerCase();
    const content = attrs.get('content');
    if (key && content !== undefined && !tags.has(key)) tags.set(key, content);
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];

  let imageUrl: string | null = null;
  const rawImage = tags.get('og:image') ?? tags.get('og:image:url') ?? tags.get('twitter:image');
  if (rawImage) {
    try {
      const resolved = new URL(decodeEntities(rawImage.trim()), base);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') imageUrl = resolved.href;
    } catch {
      imageUrl = null;
    }
  }
  return {
    title: clean(tags.get('og:title') ?? tags.get('twitter:title') ?? titleTag, 300),
    description: clean(
      tags.get('og:description') ?? tags.get('twitter:description') ?? tags.get('description'),
      600,
    ),
    siteName: clean(tags.get('og:site_name'), 120),
    imageUrl,
  };
}

// ── Orchestration + cache ───────────────────────────────────────────────────

const OK_TTL_MS = 7 * 24 * 3600 * 1000;
const FAILED_TTL_MS = 3600 * 1000;
const MAX_CONCURRENT = 4;

export class LinkPreviewService {
  private readonly inflight = new Map<string, Promise<LinkPreview | null>>();
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly fetcher: LinkFetcher,
    private readonly logger: Logger,
  ) {}

  /** Returns the cached or freshly built preview for a URL, or null if it has none. */
  resolve(rawUrl: string): Promise<LinkPreview | null> {
    let url: URL;
    try {
      url = new URL(rawUrl);
      url.hash = '';
      assertFetchableUrl(url);
    } catch {
      return Promise.resolve(null);
    }
    const urlHash = createHash('sha256').update(url.href).digest('hex');
    const pending = this.inflight.get(urlHash);
    if (pending) return pending;
    const work = this.withSlot(() => this.build(url, urlHash)).finally(() =>
      this.inflight.delete(urlHash),
    );
    this.inflight.set(urlHash, work);
    return work;
  }

  private async withSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= MAX_CONCURRENT)
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }

  private async build(url: URL, urlHash: string): Promise<LinkPreview | null> {
    const cached = await this.prisma.linkPreview.findUnique({ where: { urlHash } });
    if (cached) {
      const age = Date.now() - cached.fetchedAt.getTime();
      if (age < (cached.status === 'OK' ? OK_TTL_MS : FAILED_TTL_MS)) {
        return cached.status === 'OK' ? cached : null;
      }
    }

    let data: Omit<LinkPreview, 'id' | 'fetchedAt'> = {
      urlHash,
      url: url.href,
      status: 'FAILED',
      title: null,
      description: null,
      siteName: null,
      imageKey: null,
      imageWidth: null,
      imageHeight: null,
    };
    try {
      const page = await this.fetcher.fetchPage(url);
      if (page) {
        const og = parseOpenGraph(page.html, page.finalUrl);
        if (og.title || og.description) {
          data = {
            ...data,
            status: 'OK',
            title: og.title,
            description: og.description,
            siteName: og.siteName,
          };
          if (og.imageUrl && this.storage) {
            const image = await this.rehostImage(og.imageUrl, urlHash);
            if (image) data = { ...data, ...image };
          }
        }
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'link preview failed');
    }
    const row = await this.prisma.linkPreview.upsert({
      where: { urlHash },
      create: data,
      update: { ...data, fetchedAt: new Date() },
    });
    return row.status === 'OK' ? row : null;
  }

  /** Copies the preview image into our storage so readers never contact the linked site. */
  private async rehostImage(imageUrl: string, urlHash: string) {
    try {
      const bytes = await this.fetcher.fetchImage(new URL(imageUrl));
      if (!bytes || !this.storage) return null;
      const { data, info } = await sharp(bytes, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer({ resolveWithObject: true });
      const imageKey = `previews/${urlHash}.webp`;
      await this.storage.put(imageKey, data, 'image/webp');
      return { imageKey, imageWidth: info.width, imageHeight: info.height };
    } catch {
      return null;
    }
  }
}

export async function toLinkPreviewDto(
  row: LinkPreview,
  storage: ObjectStorage | undefined,
): Promise<LinkPreviewDto> {
  return {
    url: row.url,
    title: row.title,
    description: row.description,
    siteName: row.siteName,
    imageUrl:
      row.imageKey && storage
        ? await storage.signedGetUrl(row.imageKey, ATTACHMENT_URL_TTL_SECONDS)
        : null,
    imageWidth: row.imageWidth,
    imageHeight: row.imageHeight,
  };
}
