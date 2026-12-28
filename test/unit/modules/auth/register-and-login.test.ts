import { describe, expect, it } from 'vitest';
import { EMAIL, PASSWORD, authFixture } from './auth-fixture.js';

describe('Register', () => {
  it('stores the normalised email and a hash, never the password', async () => {
    const { register, users, clock } = authFixture();
    const user = await register.execute({ email: ' Ana@Example.com ', password: PASSWORD });

    expect(users.users).toEqual([user]);
    expect(user.email.value).toBe(EMAIL);
    expect(user.passwordHash).toBe(`hashed:${PASSWORD}`);
    expect(user.createdAt).toEqual(clock.now());
  });

  it('refuses an email that is already registered, whatever its case', async () => {
    const { register, users } = authFixture();
    await register.execute({ email: EMAIL, password: PASSWORD });

    await expect(
      register.execute({ email: EMAIL.toUpperCase(), password: 'another password' }),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED', kind: 'conflict' });
    expect(users.users).toHaveLength(1);
  });

  it.each([
    ['an invalid email', { email: 'nope', password: PASSWORD }, 'INVALID_EMAIL'],
    ['a short password', { email: EMAIL, password: 'x'.repeat(11) }, 'PASSWORD_NOT_ALLOWED'],
    ['a long password', { email: EMAIL, password: 'x'.repeat(129) }, 'PASSWORD_NOT_ALLOWED'],
  ])('refuses %s and stores nothing', async (_name, input, code) => {
    const { register, users } = authFixture();
    await expect(register.execute(input)).rejects.toMatchObject({ code, kind: 'validation' });
    expect(users.users).toEqual([]);
  });
});

describe('Login', () => {
  it('opens a session and stores only the hash of the refresh token', async () => {
    const { register, login, refreshTokens } = authFixture();
    const user = await register.execute({ email: EMAIL, password: PASSWORD });

    const session = await login.execute({ email: ' ANA@example.com', password: PASSWORD });

    expect(session).toEqual({
      accessToken: `access:${user.id}`,
      refreshToken: 'refresh-1',
      expiresInSeconds: 900,
    });
    expect(refreshTokens.stored.map((row) => row.token.tokenHash)).toEqual(['hash:refresh-1']);
  });

  it('starts a separate family for each login', async () => {
    const { register, login, refreshTokens } = authFixture();
    await register.execute({ email: EMAIL, password: PASSWORD });
    await login.execute({ email: EMAIL, password: PASSWORD });
    await login.execute({ email: EMAIL, password: PASSWORD });

    expect(new Set(refreshTokens.stored.map((row) => row.token.familyId)).size).toBe(2);
  });

  it('answers an unknown email and a wrong password alike, after the same work', async () => {
    const { register, login, hasher, refreshTokens } = authFixture();
    const user = await register.execute({ email: EMAIL, password: PASSWORD });
    const failure = { code: 'INVALID_CREDENTIALS', kind: 'unauthenticated' };

    const wrongPassword = login.execute({ email: EMAIL, password: 'wrong password' });
    await expect(wrongPassword).rejects.toMatchObject(failure);
    const unknownEmail = login.execute({ email: 'bia@example.com', password: PASSWORD });
    await expect(unknownEmail).rejects.toMatchObject(failure);

    const messages = await Promise.allSettled([wrongPassword, unknownEmail]).then((results) =>
      results.map((r) => (r.status === 'rejected' ? (r.reason as Error).message : 'resolved')),
    );
    expect(messages[0]).toBe(messages[1]);
    expect(hasher.verified).toEqual([user.passwordHash, hasher.dummyHash]);
    expect(refreshTokens.stored).toEqual([]);
  });

  it('refuses an unknown email even if the password matches the dummy hash', async () => {
    const { login } = authFixture();
    await expect(
      login.execute({ email: 'bia@example.com', password: '<nobody>' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });
});

describe('GetCurrentUser', () => {
  it('returns the user', async () => {
    const { register, getCurrentUser } = authFixture();
    const user = await register.execute({ email: EMAIL, password: PASSWORD });
    await expect(getCurrentUser.execute(user.id)).resolves.toBe(user);
  });

  it('treats a user that no longer exists as unauthenticated', async () => {
    const { getCurrentUser } = authFixture();
    await expect(getCurrentUser.execute('gone')).rejects.toMatchObject({
      code: 'INVALID_ACCESS_TOKEN',
      kind: 'unauthenticated',
    });
  });
});
