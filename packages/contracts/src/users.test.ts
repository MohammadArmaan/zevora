import { describe, expect, it } from 'vitest';
import { emailSchema, passwordSchema } from './auth';
import { timezoneSchema, usernameSchema } from './users';

describe('usernameSchema', () => {
  it.each(['armaan', 'a.b_c', 'user123'])('accepts %s', (value) => {
    expect(usernameSchema.safeParse(value).success).toBe(true);
  });
  it('normalises case', () => {
    expect(usernameSchema.parse('Armaan')).toBe('armaan');
  });
  it.each(['ab', '.lead', 'trail.', 'dou..ble', 'sp ace', 'admin', 'x'.repeat(31)])(
    'rejects %s',
    (value) => {
      expect(usernameSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('emailSchema', () => {
  it('trims and lowercases', () => {
    expect(emailSchema.parse('  User@Example.COM ')).toBe('user@example.com');
  });
});

describe('passwordSchema', () => {
  it('enforces length bounds', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('x'.repeat(129)).success).toBe(false);
    expect(passwordSchema.safeParse('correct horse battery').success).toBe(true);
  });
});

describe('timezoneSchema', () => {
  it('accepts IANA zones and rejects garbage', () => {
    expect(timezoneSchema.safeParse('Asia/Kolkata').success).toBe(true);
    expect(timezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
  });
});
