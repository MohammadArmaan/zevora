import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebContentSource } from './content-source.js';

const post = (over: Record<string, unknown>) => ({
  title: 'A meme',
  url: 'https://i.redd.it/abc123xy.jpg',
  subreddit: 'memes',
  nsfw: false,
  spoiler: false,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe('meme feed', () => {
  it('keeps only safe pictures hosted by Reddit, and finds GIFs without a GIPHY key', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        Response.json({
          memes: [
            post({}),
            post({ url: 'https://i.redd.it/loop123456.gif', title: 'dancing cat' }),
            post({ nsfw: true, url: 'https://i.redd.it/naughty123.jpg' }),
            post({ spoiler: true, url: 'https://i.redd.it/spoiled123.jpg' }),
            post({ url: 'https://evil.example/x.jpg' }),
            post({ url: 'https://i.redd.it/../../etc.jpg' }),
          ],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const source = new WebContentSource(undefined);

    const feed = await source.feed('memes');
    expect(feed.map((m) => m.id)).toEqual(['abc123xy.jpg', 'loop123456.gif']);

    // Cached: a second look does not ask again.
    await source.feed('memes');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const gifs = await source.gifs('cat');
    expect(gifs).toEqual([
      {
        id: 'loop123456.gif',
        title: 'dancing cat',
        previewUrl: 'https://i.redd.it/loop123456.gif',
      },
    ]);
  });

  it('refuses to download anything that is not a plain Reddit picture name', async () => {
    const source = new WebContentSource(undefined);
    await expect(source.feedImage('../secret')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(source.feedImage('a.jpg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('asks GIPHY for stickers or GIFs, and has no stickers without a key', async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        asked.push(url);
        return Promise.resolve(
          Response.json({
            data: [
              {
                id: 'abc',
                title: 'wave',
                images: {
                  fixed_width: { url: 'https://media.giphy.com/a.gif' },
                  downsized: { url: 'https://media.giphy.com/b.gif' },
                },
              },
            ],
          }),
        );
      }),
    );
    const keyed = new WebContentSource('k');
    expect(await keyed.gifs('hi', 'sticker')).toHaveLength(1);
    expect(asked[0]).toContain('/v1/stickers/search');
    await keyed.gifs('', 'gif');
    expect(asked[1]).toContain('/v1/gifs/trending');
    expect(await new WebContentSource(undefined).gifs('hi', 'sticker')).toEqual([]);
  });

  it('copes with GIFs that GIPHY sends without a downsized version', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          Response.json({
            data: [
              {
                id: 'a',
                title: 't',
                images: { fixed_width: { url: 'https://media.giphy.com/a.gif' } },
              },
              { id: 'b', title: 'broken', images: {} },
            ],
          }),
        ),
      ),
    );
    const found = await new WebContentSource('k').gifs('');
    expect(found.map((g) => g.id)).toEqual(['a']);
  });
});
