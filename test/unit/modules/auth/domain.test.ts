import { describe, expect, it } from 'vitest';
import { Email } from '../../../../src/modules/auth/domain/email.js';
import { assertPasswordAllowed } from '../../../../src/modules/auth/domain/password-policy.js';
import { RefreshToken } from '../../../../src/modules/auth/domain/refresh-token.js';

const NOW = new Date('2026-01-01T12:00:00.000Z');

describe('Email', () => {
  it('trims and lowercases', () => {
    expect(Email.parse('  Ana.Souza@Example.COM \n').value).toBe('ana.souza@example.com');
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['no at sign', 'ana.example.com'],
    ['two at signs', 'ana@b@example.com'],
    ['no local part', '@example.com'],
    ['no domain', 'ana@'],
    ['no dot in the domain', 'ana@localhost'],
    ['a dot at the end of the domain', 'ana@example.'],
    ['a dot right after the at sign', 'ana@.com'],
    ['a space inside', 'ana souza@example.com'],
    ['a NUL character, which Postgres refuses to store', 'ana\0@example.com'],
    ['255 characters', `${'a'.repeat(243)}@example.com`],
  ])('refuses %s', (_name, raw) => {
    expect(Email.isValid(raw)).toBe(false);
    expect(() => Email.parse(raw)).toThrow(
      expect.objectContaining({ code: 'INVALID_EMAIL', kind: 'validation' }),
    );
  });

  it.each([
    ['text after the address', 'ana@example.com trailing'],
    ['a NUL character after the address', 'ana@example.com\0'],
  ])('refuses %s', (_name, raw) => {
    expect(Email.isValid(raw)).toBe(false);
  });

  it('accepts a domain with several labels', () => {
    expect(Email.parse('ana@mail.example.co.uk').value).toBe('ana@mail.example.co.uk');
  });

  it('accepts 254 characters', () => {
    expect(Email.isValid(`${'a'.repeat(242)}@example.com`)).toBe(true);
  });
});

describe('password policy', () => {
  it.each([11, 129])('refuses %i characters without repeating the password', (length) => {
    const password = 'x'.repeat(length);
    expect(() => {
      assertPasswordAllowed(password);
    }).toThrow(
      expect.objectContaining({
        code: 'PASSWORD_NOT_ALLOWED',
        kind: 'validation',
        message: 'The password must have 12 to 128 characters',
      }),
    );
    expect(() => {
      assertPasswordAllowed(password);
    }).not.toThrow(password);
  });

  it.each([12, 128])('accepts %i characters', (length) => {
    expect(() => {
      assertPasswordAllowed('x'.repeat(length));
    }).not.toThrow();
  });
});

describe('RefreshToken', () => {
  const first = RefreshToken.startFamily('user-1', { tokenHash: 'h1', now: NOW, ttlSeconds: 60 });

  it('expires at the end of its lifetime, not before', () => {
    expect(first.isExpired(new Date(NOW.getTime() + 59_999))).toBe(false);
    expect(first.isExpired(new Date(NOW.getTime() + 60_000))).toBe(true);
  });

  it('starts a new family for each session', () => {
    const other = RefreshToken.startFamily('user-1', { tokenHash: 'h2', now: NOW, ttlSeconds: 60 });
    expect(other.familyId).not.toBe(first.familyId);
  });

  it('has a successor in the same family with a lifetime of its own', () => {
    const later = new Date(NOW.getTime() + 30_000);
    const next = first.successor({ tokenHash: 'h2', now: later, ttlSeconds: 60 });

    expect(next).toMatchObject({ userId: 'user-1', familyId: first.familyId, tokenHash: 'h2' });
    expect(next.id).not.toBe(first.id);
    expect(next.expiresAt).toEqual(new Date(NOW.getTime() + 90_000));
  });
});
