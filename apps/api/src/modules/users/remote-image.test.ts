import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { googleAvatarUrl, HttpImageFetcher } from './remote-image.js';

describe('googleAvatarUrl', () => {
  it('accepts Google photo URLs and asks for 512px', () => {
    expect(
      googleAvatarUrl('https://lh3.googleusercontent.com/a/ACg8ocK123=s96-c')?.toString(),
    ).toBe('https://lh3.googleusercontent.com/a/ACg8ocK123=s512-c');
    expect(googleAvatarUrl('https://lh5.googleusercontent.com/a/xyz')?.toString()).toBe(
      'https://lh5.googleusercontent.com/a/xyz',
    );
  });

  it.each([
    undefined,
    '',
    'not a url',
    'http://lh3.googleusercontent.com/a/x', // not https
    'https://evil.example/a.png',
    'https://googleusercontent.com.evil.example/a.png',
    'https://evilgoogleusercontent.com/a.png',
    'https://lh3.googleusercontent.com:8443/a/x', // explicit port
    'https://user:pw@lh3.googleusercontent.com/a/x',
    'https://169.254.169.254/latest/meta-data',
    'file:///etc/passwd',
  ])('rejects %s', (input) => {
    expect(googleAvatarUrl(input)).toBeNull();
  });
});

describe('HttpImageFetcher', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(100, 1));
      } else if (req.url === '/big-declared') {
        res.writeHead(200, { 'content-length': '2000' }).end(Buffer.alloc(2000));
      } else if (req.url === '/big-streamed') {
        // No content-length: the cap must be enforced while reading.
        res.writeHead(200, { 'transfer-encoding': 'chunked' });
        res.write(Buffer.alloc(600));
        res.end(Buffer.alloc(600));
      } else if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const fetcher = new HttpImageFetcher(1000, 2000);

  it('downloads an image', async () => {
    const image = await fetcher.fetch(new URL(`${base}/ok`));
    expect(image.body).toHaveLength(100);
    expect(image.contentType).toBe('image/png');
  });

  it('enforces the size cap from the header and while streaming', async () => {
    await expect(fetcher.fetch(new URL(`${base}/big-declared`))).rejects.toThrow(/too large/);
    await expect(fetcher.fetch(new URL(`${base}/big-streamed`))).rejects.toThrow(/too large/);
  });

  it('refuses redirects and error responses', async () => {
    await expect(fetcher.fetch(new URL(`${base}/redirect`))).rejects.toThrow();
    await expect(fetcher.fetch(new URL(`${base}/missing`))).rejects.toThrow(/404/);
  });
});
