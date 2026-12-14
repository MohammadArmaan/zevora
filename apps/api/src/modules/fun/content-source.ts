import type { Gif, MemePost, MemeTemplate } from '@zevora/contracts';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

export interface RemoteFile {
  body: Buffer;
  mime: string;
}

/** Memes and GIFs from outside. Only ids cross this boundary, never caller-supplied URLs. */
export interface ContentSource {
  readonly hasGifs: boolean;
  memes(): Promise<MemeTemplate[]>;
  memeImage(id: string): Promise<RemoteFile>;
  /** Ready-made memes from a community, or reaction GIFs from "reactiongifs". */
  feed(community: string): Promise<MemePost[]>;
  feedImage(id: string): Promise<RemoteFile>;
  gifs(query: string, kind?: 'gif' | 'sticker'): Promise<Gif[]>;
  gifFile(id: string): Promise<RemoteFile>;
}

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 12 * 1024 * 1024;
const MEME_CACHE_MS = 6 * 3600 * 1000;

const imgflipSchema = z.object({
  data: z.object({
    memes: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        url: z.url(),
        width: z.number(),
        height: z.number(),
      }),
    ),
  }),
});
const image = z.object({ url: z.url() });
const maybeImage = z.object({ url: z.string().optional() }).optional();
/** GIPHY leaves some sizes out of some GIFs, so only the preview is required. */
const giphyItem = z.object({
  id: z.string(),
  title: z.string().default(''),
  images: z.object({
    fixed_width: image,
    downsized: maybeImage,
    downsized_medium: maybeImage,
  }),
});

const redditSchema = z.object({
  memes: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      subreddit: z.string(),
      nsfw: z.boolean().default(false),
      spoiler: z.boolean().default(false),
    }),
  ),
});
/** Only pictures hosted by Reddit itself, named like "abc123.jpg". */
const FEED_FILE = /^[A-Za-z0-9]{6,20}\.(jpe?g|png|gif)$/i;
const FEED_CACHE_MS = 10 * 60 * 1000;

const unavailable = () => new AppError('SERVICE_UNAVAILABLE', 'Could not reach the meme service');

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw unavailable();
  return response.json();
}

async function download(url: string, host: RegExp): Promise<RemoteFile> {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !host.test(hostname)) throw unavailable();
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const mime = response.headers.get('content-type') ?? '';
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (!response.ok || !mime.startsWith('image/') || declared > MAX_BYTES) throw unavailable();
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_BYTES) throw unavailable();
  return { body, mime };
}

/** Popular meme templates from Imgflip (no key), GIF search from GIPHY (free key). */
export class WebContentSource implements ContentSource {
  private cache: { at: number; items: Array<MemeTemplate> } | undefined;
  private readonly feeds = new Map<string, { at: number; items: MemePost[] }>();

  constructor(private readonly giphyKey: string | undefined) {}

  /** Without a GIPHY key there are still reaction GIFs, just no searching by topic. */
  get hasGifs() {
    return true;
  }

  async feed(community: string): Promise<MemePost[]> {
    const cached = this.feeds.get(community);
    if (cached && Date.now() - cached.at < FEED_CACHE_MS) return cached.items;
    // Community names are chosen from a fixed list by the routes; this is a second check.
    if (!/^[A-Za-z0-9_]{2,30}$/.test(community)) throw unavailable();
    const { memes } = redditSchema.parse(
      await getJson(`https://meme-api.com/gimme/${community}/40`),
    );
    const items = memes.flatMap((m) => {
      const file = /^https:\/\/i\.redd\.it\/([A-Za-z0-9]+\.[a-z]+)$/i.exec(m.url)?.[1];
      if (!file || !FEED_FILE.test(file) || m.nsfw || m.spoiler) return [];
      return [
        { id: file, title: m.title.slice(0, 120), subreddit: m.subreddit, previewUrl: m.url },
      ];
    });
    this.feeds.set(community, { at: Date.now(), items });
    return items;
  }

  async feedImage(id: string): Promise<RemoteFile> {
    if (!FEED_FILE.test(id)) throw new AppError('NOT_FOUND', 'Meme not found');
    return download(`https://i.redd.it/${id}`, /^i\.redd\.it$/);
  }

  async memes(): Promise<MemeTemplate[]> {
    if (this.cache && Date.now() - this.cache.at < MEME_CACHE_MS) return this.cache.items;
    const { data } = imgflipSchema.parse(await getJson('https://api.imgflip.com/get_memes'));
    const items = data.memes.map(({ url, ...meme }) => ({ ...meme, previewUrl: url }));
    this.cache = { at: Date.now(), items };
    return items;
  }

  async memeImage(id: string): Promise<RemoteFile> {
    const meme = (await this.memes()).find((m) => m.id === id);
    if (!meme) throw new AppError('NOT_FOUND', 'Meme not found');
    return download(meme.previewUrl, /^i\.imgflip\.com$/);
  }

  async gifs(query: string, kind: 'gif' | 'sticker' = 'gif'): Promise<Gif[]> {
    // Stickers come only from GIPHY; the free Reddit fallback has none.
    if (!this.giphyKey && kind === 'sticker') return [];
    if (!this.giphyKey) {
      const needle = query.toLowerCase();
      const all = await this.feed('reactiongifs');
      const found = needle ? all.filter((g) => g.title.toLowerCase().includes(needle)) : all;
      return (found.length > 0 ? found : all)
        .filter((g) => g.id.toLowerCase().endsWith('.gif'))
        .map((g) => ({ id: g.id, title: g.title, previewUrl: g.previewUrl }));
    }
    const url = new URL(
      `https://api.giphy.com/v1/${kind === 'sticker' ? 'stickers' : 'gifs'}/${query ? 'search' : 'trending'}`,
    );
    url.search = new URLSearchParams({
      api_key: this.giphyKey,
      limit: '24',
      rating: 'pg-13',
      ...(query ? { q: query } : {}),
    }).toString();
    const { data } = z.object({ data: z.array(z.unknown()) }).parse(await getJson(url.toString()));
    // One odd entry must not spoil the rest.
    return data.flatMap((raw) => {
      const g = giphyItem.safeParse(raw);
      return g.success
        ? [{ id: g.data.id, title: g.data.title, previewUrl: g.data.images.fixed_width.url }]
        : [];
    });
  }

  async gifFile(id: string): Promise<RemoteFile> {
    if (id.includes('.')) return this.feedImage(id);
    if (!this.giphyKey || !/^[A-Za-z0-9]{1,64}$/.test(id)) {
      throw new AppError('NOT_FOUND', 'GIF not found');
    }
    const url = `https://api.giphy.com/v1/gifs/${id}?api_key=${encodeURIComponent(this.giphyKey)}`;
    const { data } = z.object({ data: giphyItem }).parse(await getJson(url));
    const { downsized, downsized_medium, fixed_width } = data.images;
    // The lightest full-size version that exists.
    const file = downsized?.url ?? downsized_medium?.url ?? fixed_width.url;
    return download(file, /(^|\.)giphy\.com$/);
  }
}
