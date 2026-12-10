import type { Gif, MemeTemplate } from '@zevora/contracts';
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
  gifs(query: string): Promise<Gif[]>;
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
const giphyItem = z.object({
  id: z.string(),
  title: z.string().default(''),
  images: z.object({ fixed_width: image, downsized: image }),
});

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

  constructor(private readonly giphyKey: string | undefined) {}

  get hasGifs() {
    return !!this.giphyKey;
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

  async gifs(query: string): Promise<Gif[]> {
    if (!this.giphyKey) return [];
    const url = new URL(`https://api.giphy.com/v1/gifs/${query ? 'search' : 'trending'}`);
    url.search = new URLSearchParams({
      api_key: this.giphyKey,
      limit: '24',
      rating: 'pg-13',
      ...(query ? { q: query } : {}),
    }).toString();
    const { data } = z.object({ data: z.array(giphyItem) }).parse(await getJson(url.toString()));
    return data.map((g) => ({ id: g.id, title: g.title, previewUrl: g.images.fixed_width.url }));
  }

  async gifFile(id: string): Promise<RemoteFile> {
    if (!this.giphyKey || !/^[A-Za-z0-9]{1,64}$/.test(id)) {
      throw new AppError('NOT_FOUND', 'GIF not found');
    }
    const url = `https://api.giphy.com/v1/gifs/${id}?api_key=${encodeURIComponent(this.giphyKey)}`;
    const { data } = z.object({ data: giphyItem }).parse(await getJson(url));
    return download(data.images.downsized.url, /(^|\.)giphy\.com$/);
  }
}
