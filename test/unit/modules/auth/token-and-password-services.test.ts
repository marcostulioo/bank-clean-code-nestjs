import { JwtService } from '@nestjs/jwt';
import argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Argon2PasswordHasher } from '../../../../src/modules/auth/infra/argon2-password-hasher.js';
import { CryptoRefreshTokenGenerator } from '../../../../src/modules/auth/infra/crypto-refresh-token.generator.js';
import { JwtAccessTokenService } from '../../../../src/modules/auth/infra/jwt-access-token.service.js';
import { FixedClock } from '../../../support/in-memory/fixed-clock.js';
import { testConfig } from '../../../support/test-config.js';

const USER_ID = '0b0c7e0e-5f0a-4c59-8f43-2a3f6a1f7c11';
const REFUSED = { code: 'INVALID_ACCESS_TOKEN', kind: 'unauthenticated' };

describe('Argon2PasswordHasher', () => {
  const hasher = new Argon2PasswordHasher();
  const PARAMETERS = '$argon2id$v=19$m=19456,t=2,p=1$';

  it('hashes with argon2id and the documented cost, and verifies', async () => {
    const hash = await hasher.hash('correct horse battery');

    expect(hash.startsWith(PARAMETERS)).toBe(true);
    await expect(hasher.verify(hash, 'correct horse battery')).resolves.toBe(true);
    await expect(hasher.verify(hash, 'correct horse batterz')).resolves.toBe(false);
  });

  // If the cost of real hashes changes and the dummy does not, login time tells whether an email exists.
  it('has a dummy hash with the shape and cost of a real one', async () => {
    const real = await hasher.hash('correct horse battery');
    const lengths = (hash: string): number[] => hash.split('$').map((part) => part.length);

    expect(hasher.dummyHash.startsWith(PARAMETERS)).toBe(true);
    expect(lengths(hasher.dummyHash)).toEqual(lengths(real));
    await expect(argon2.verify(hasher.dummyHash, 'correct horse battery')).resolves.toBe(false);
  });
});

describe('CryptoRefreshTokenGenerator', () => {
  const generator = new CryptoRefreshTokenGenerator(testConfig({ refreshTtlSeconds: 60 }));

  it('generates 32 random bytes and their SHA-256', () => {
    const { token, tokenHash } = generator.generate();

    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(generator.hash(token)).toBe(tokenHash);
    expect(generator.generate().token).not.toBe(token);
    expect(generator.ttlSeconds).toBe(60);
  });
});

describe('JwtAccessTokenService', () => {
  const { jwt } = testConfig();
  const jwtService = new JwtService();
  const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

  function setup() {
    const clock = new FixedClock();
    const service = new JwtAccessTokenService(jwtService, testConfig(), clock);
    const claims = (overrides: object = {}): object => ({
      sub: USER_ID,
      iss: jwt.issuer,
      aud: jwt.audience,
      iat: seconds(clock.now()),
      exp: seconds(clock.now()) + 60,
      ...overrides,
    });
    return { clock, service, claims };
  }

  it('issues a token it accepts until the end of its lifetime', async () => {
    const { clock, service } = setup();
    const { token, expiresInSeconds } = await service.issue(USER_ID);

    expect(expiresInSeconds).toBe(900);
    clock.advanceSeconds(899);
    await expect(service.verify(token)).resolves.toEqual({ id: USER_ID });
    clock.advanceSeconds(1);
    await expect(service.verify(token)).rejects.toMatchObject(REFUSED);
  });

  it('accepts a hand-made token with the right claims (control for the cases below)', async () => {
    const { service, claims } = setup();
    const token = jwtService.sign(claims(), { secret: jwt.secret, algorithm: 'HS256' });
    await expect(service.verify(token)).resolves.toEqual({ id: USER_ID });
  });

  it.each([
    ['a wrong issuer', { iss: 'someone-else' }],
    ['a missing issuer', { iss: undefined }],
    ['a wrong audience', { aud: 'other-clients' }],
    ['a missing audience', { aud: undefined }],
    ['no expiry', { exp: undefined }],
    ['no subject', { sub: undefined }],
    ['a subject that is not a user id', { sub: 'ana' }],
  ])('refuses a correctly signed token with %s', async (_name, overrides) => {
    const { service, claims } = setup();
    const payload = JSON.parse(JSON.stringify(claims(overrides))) as object;
    const token = jwtService.sign(payload, { secret: jwt.secret, algorithm: 'HS256' });
    await expect(service.verify(token)).rejects.toMatchObject(REFUSED);
  });

  it.each(['HS384', 'HS512'] as const)(
    'refuses %s even with the right secret',
    async (algorithm) => {
      const { service, claims } = setup();
      const token = jwtService.sign(claims(), { secret: jwt.secret, algorithm });
      await expect(service.verify(token)).rejects.toMatchObject(REFUSED);
    },
  );

  const encode = (text: string): string => Buffer.from(text).toString('base64url');

  it.each([
    ['text', 'not.a.token'],
    ['a header that is not JSON', `${encode('{oops')}.${encode('{}')}.x`],
    // The library reads the payload before the signature and lets the JSON error out as it is.
    ['a payload that is not JSON', `${encode('{"alg":"HS256","typ":"JWT"}')}.${encode('{oops')}.x`],
    ['no signature', `${encode('{"alg":"none","typ":"JWT"}')}.${encode('{}')}.`],
  ])('refuses %s', async (_name, token) => {
    const { service } = setup();
    await expect(service.verify(token)).rejects.toMatchObject(REFUSED);
  });

  it('refuses a token that is not valid yet', async () => {
    const { clock, service, claims } = setup();
    const token = jwtService.sign(claims({ nbf: seconds(clock.now()) + 30 }), {
      secret: jwt.secret,
      algorithm: 'HS256',
    });
    await expect(service.verify(token)).rejects.toMatchObject(REFUSED);
  });

  it('lets a fault that is not about the token through, instead of answering 401', async () => {
    const fault = new TypeError('broken key provider');
    const broken = new JwtService({ secretOrKeyProvider: () => Promise.reject(fault) });
    const service = new JwtAccessTokenService(broken, testConfig(), new FixedClock());
    await expect(service.verify('a.b.c')).rejects.toBe(fault);
  });
});
