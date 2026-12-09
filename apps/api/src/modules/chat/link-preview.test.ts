import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertFetchableUrl,
  firstUrl,
  isPublicAddress,
  parseOpenGraph,
  SafeLinkFetcher,
  safeLookup,
} from './link-preview.js';

describe('firstUrl', () => {
  it('finds the first link and drops trailing punctuation and fragments', () => {
    expect(firstUrl('see https://example.com/a?b=1#top, thanks')).toBe('https://example.com/a?b=1');
    expect(firstUrl('(https://example.com/x).')).toBe('https://example.com/x');
    expect(firstUrl('a https://one.test b https://two.test')).toBe('https://one.test/');
  });
  it('ignores text without a web link', () => {
    expect(firstUrl('no links here')).toBeNull();
    expect(firstUrl('ftp://example.com')).toBeNull();
    expect(firstUrl(null)).toBeNull();
  });
});

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1', // IPv4-mapped
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', // NAT64 to 127.0.0.1
    'not-an-ip',
  ])('rejects %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111'])(
    'accepts %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );
});

describe('assertFetchableUrl', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://example.com',
    'gopher://example.com',
    'http://user:pass@example.com',
    'http://example.com:8080/',
    'https://example.com:22/',
    'http://localhost/',
    'http://app.localhost/',
    'http://printer.local/',
    'http://db.internal/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/',
  ])('refuses %s', (raw) => expect(() => assertFetchableUrl(new URL(raw))).toThrow());

  it('accepts ordinary public sites', () => {
    expect(() => assertFetchableUrl(new URL('https://example.com/a'))).not.toThrow();
    expect(() => assertFetchableUrl(new URL('http://8.8.8.8/'))).not.toThrow();
  });
});

describe('safeLookup', () => {
  it('refuses names that resolve to private addresses', async () => {
    const error = await new Promise<Error | null>((resolve) =>
      safeLookup('localhost', {}, (e) => resolve(e)),
    );
    expect(error?.message).toBe('Address not allowed');
  });
});

describe('parseOpenGraph', () => {
  const base = new URL('https://site.test/post/1');

  it('reads Open Graph tags in any attribute order and resolves a relative image', () => {
    const html = `<html><head>
      <meta content="A &amp; B &#39;quoted&#39;" property="og:title">
      <meta property='og:description' content='Line one
        line two'>
      <meta property="og:site_name" content="Site">
      <meta property="og:image" content="/img/cover.png">
      <title>Fallback</title></head></html>`;
    expect(parseOpenGraph(html, base)).toEqual({
      title: "A & B 'quoted'",
      description: 'Line one line two',
      siteName: 'Site',
      imageUrl: 'https://site.test/img/cover.png',
    });
  });

  it('falls back to <title> and the meta description', () => {
    const html = `<title> Plain   title </title><meta name="description" content="About it">`;
    expect(parseOpenGraph(html, base)).toMatchObject({
      title: 'Plain title',
      description: 'About it',
      imageUrl: null,
    });
  });

  it('drops non-web image URLs and bounds field lengths', () => {
    const html = `<meta property="og:title" content="${'x'.repeat(1000)}"><meta property="og:image" content="javascript:alert(1)">`;
    const result = parseOpenGraph(html, base);
    expect(result.imageUrl).toBeNull();
    expect(result.title).toHaveLength(300);
  });

  it('returns an object with nulls for pages without metadata', () => {
    expect(parseOpenGraph('<html></html>', base)).toEqual({
      title: null,
      description: null,
      siteName: null,
      imageUrl: null,
    });
  });
});

describe('SafeLinkFetcher', () => {
  it('refuses private targets without ever connecting', async () => {
    const fetcher = new SafeLinkFetcher();
    expect(await fetcher.fetchPage(new URL('http://127.0.0.1:1/'))).toBeNull();
    expect(await fetcher.fetchPage(new URL('http://169.254.169.254/'))).toBeNull();
    expect(await fetcher.fetchImage(new URL('http://localhost/x.png'))).toBeNull();
  });

  describe('against a local server', () => {
    let server: Server;
    let origin: string;
    const fetcher = new SafeLinkFetcher({ allowPrivateAddresses: true, timeoutMs: 1500 });
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
      'base64',
    );

    beforeAll(async () => {
      server = createServer((req, res) => {
        const send = (status: number, type: string, body: string | Buffer, extra = {}) => {
          res.writeHead(status, { 'content-type': type, ...extra });
          res.end(body);
        };
        switch (req.url) {
          case '/page':
            return send(200, 'text/html; charset=utf-8', '<title>Hello</title>');
          case '/redirect':
            return send(302, 'text/plain', '', { location: '/page' });
          case '/loop':
            return send(302, 'text/plain', '', { location: '/loop' });
          case '/json':
            return send(200, 'application/json', '{"title":"nope"}');
          case '/big':
            return send(200, 'text/html', `<title>Early</title>${'a'.repeat(2_000_000)}`);
          case '/img':
            return send(200, 'image/png', png);
          case '/svg':
            return send(200, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>');
          case '/hugeimg':
            return send(200, 'image/png', Buffer.alloc(3 * 1024 * 1024));
          case '/slow':
            return; // never answers
          default:
            return send(404, 'text/plain', 'no');
        }
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    it('fetches a page and follows a redirect', async () => {
      expect((await fetcher.fetchPage(new URL(`${origin}/page`)))?.html).toContain('Hello');
      const redirected = await fetcher.fetchPage(new URL(`${origin}/redirect`));
      expect(redirected?.finalUrl.pathname).toBe('/page');
    });

    it('gives up on redirect loops, non-HTML, errors and silence', async () => {
      expect(await fetcher.fetchPage(new URL(`${origin}/loop`))).toBeNull();
      expect(await fetcher.fetchPage(new URL(`${origin}/json`))).toBeNull();
      expect(await fetcher.fetchPage(new URL(`${origin}/missing`))).toBeNull();
      expect(await fetcher.fetchPage(new URL(`${origin}/slow`))).toBeNull();
    });

    it('caps how much of a page is read', async () => {
      const page = await fetcher.fetchPage(new URL(`${origin}/big`));
      expect(page?.html.length).toBeLessThanOrEqual(512 * 1024);
      expect(page?.html).toContain('<title>Early</title>');
    });

    it('accepts small raster images only', async () => {
      expect((await fetcher.fetchImage(new URL(`${origin}/img`)))?.length).toBe(png.length);
      expect(await fetcher.fetchImage(new URL(`${origin}/svg`))).toBeNull();
      expect(await fetcher.fetchImage(new URL(`${origin}/hugeimg`))).toBeNull();
      expect(await fetcher.fetchImage(new URL(`${origin}/page`))).toBeNull();
    });
  });
});
