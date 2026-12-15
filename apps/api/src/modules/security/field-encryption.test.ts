import { describe, expect, it } from 'vitest';
import { FieldCipher, parseEncryptionKeys, UNREADABLE } from '@zevora/db';

const key = (byte: number) => Buffer.alloc(32, byte).toString('base64');
const cipher = (...entries: string[]) => new FieldCipher(parseEncryptionKeys(entries.join(',')));

describe('FieldCipher', () => {
  const k1 = cipher(`k1:${key(1)}`);

  it('round-trips text, including unicode, and never repeats a ciphertext', () => {
    const text = 'नमस्ते 👋 secret plan';
    const a = k1.encrypt(text);
    const b = k1.encrypt(text);
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret');
    expect(k1.decrypt(a)).toBe(text);
    expect(k1.decrypt(b)).toBe(text);
  });

  it('handles empty and very long text', () => {
    expect(k1.decrypt(k1.encrypt(''))).toBe('');
    const long = 'x'.repeat(100_000);
    expect(k1.decrypt(k1.encrypt(long))).toBe(long);
  });

  it('rejects tampering and the wrong key, and shows a placeholder instead of ciphertext', () => {
    const sealed = k1.encrypt('hello');
    const parts = sealed.split(':');
    parts[3] = Buffer.from('tampered!').toString('base64url');
    expect(k1.decrypt(parts.join(':'))).toBeUndefined();
    const other = cipher(`k1:${key(2)}`);
    expect(other.decrypt(sealed)).toBeUndefined();
    expect(other.open({ body: sealed }).body).toBe(UNREADABLE);
  });

  it('opens old data after the key rotates, and writes with the new key', () => {
    const old = k1.encrypt('from before');
    const rotated = cipher(`k2:${key(2)}`, `k1:${key(1)}`);
    expect(rotated.decrypt(old)).toBe('from before');
    expect(rotated.encrypt('new').startsWith('zv1:k2:')).toBe(true);
  });

  it('leaves ordinary text alone, including text that merely looks like ciphertext', () => {
    expect(k1.open({ body: 'zv1: not really', n: 3, ok: true, d: null })).toEqual({
      body: 'zv1: not really',
      n: 3,
      ok: true,
      d: null,
    });
    const lookalike = 'zv1:k1:AAAAAAAAAAAAAAAA:AAAA:AAAAAAAAAAAAAAAAAAAAAA';
    // Always encrypted on write, so what the user typed comes back exactly.
    expect(k1.decrypt(k1.encrypt(lookalike))).toBe(lookalike);
  });

  it('opens nested results and JSON values', () => {
    const sealed = k1.encrypt(JSON.stringify({ question: 'Lunch?' }));
    const row = {
      body: k1.encrypt('hi'),
      replyTo: { body: k1.encrypt('earlier') },
      metadata: { poll: { _enc: sealed }, ai: true },
    };
    expect(k1.open(row)).toEqual({
      body: 'hi',
      replyTo: { body: 'earlier' },
      metadata: { poll: { question: 'Lunch?' }, ai: true },
    });
  });

  it('does nothing when no key is set, but still hides ciphertext', () => {
    const off = new FieldCipher([]);
    expect(off.enabled).toBe(false);
    expect(off.encrypt('plain')).toBe('plain');
    expect(off.open({ body: k1.encrypt('x') }).body).toBe(UNREADABLE);
  });

  it('rejects a malformed key setting', () => {
    expect(() => parseEncryptionKeys('k1:short')).toThrow();
    expect(() => parseEncryptionKeys('nocolon')).toThrow();
    expect(parseEncryptionKeys(undefined)).toEqual([]);
  });
});
