import { describe, expect, it, vi } from 'vitest';
import { EMAIL, PASSWORD, authFixture } from './auth-fixture.js';

const REFUSED = { code: 'INVALID_REFRESH_TOKEN', kind: 'unauthenticated' };

async function signedIn() {
  const fixture = authFixture();
  const user = await fixture.register.execute({ email: EMAIL, password: PASSWORD });
  const session = await fixture.login.execute({ email: EMAIL, password: PASSWORD });
  const refresh = (refreshToken: string) => fixture.refresh.execute({ refreshToken });
  const logout = (refreshToken: string) => fixture.logout.execute({ refreshToken });
  return { ...fixture, user, session, refresh, logout };
}

describe('RefreshSession', () => {
  it('rotates: the new token works and the old one does not', async () => {
    const { session, refresh, user } = await signedIn();

    const second = await refresh(session.refreshToken);
    expect(second).toEqual({
      accessToken: `access:${user.id}`,
      refreshToken: 'refresh-2',
      expiresInSeconds: 900,
    });
    const third = await refresh(second.refreshToken);
    expect(third.refreshToken).toBe('refresh-3');

    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);
  });

  it('revokes the whole family when a spent token comes back, including the newest token', async () => {
    const { session, refresh, refreshTokens } = await signedIn();
    const second = await refresh(session.refreshToken);
    const newest = await refresh(second.refreshToken);

    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);

    expect(refreshTokens.stored).toHaveLength(3);
    expect(refreshTokens.stored.every((row) => row.revokedAt !== undefined)).toBe(true);
    await expect(refresh(newest.refreshToken)).rejects.toMatchObject(REFUSED);
  });

  it('revokes in the unit that found the reuse, so nothing can fail between the two', async () => {
    const { session, refresh, uow } = await signedIn();
    await refresh(session.refreshToken);
    const run = vi.spyOn(uow, 'run');

    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never answers with a session when the revocation fails', async () => {
    const { session, refresh, refreshTokens } = await signedIn();
    await refresh(session.refreshToken);
    const failure = new Error('database down');
    vi.spyOn(refreshTokens, 'revokeFamily').mockRejectedValueOnce(failure);

    await expect(refresh(session.refreshToken)).rejects.toBe(failure);
    expect(refreshTokens.stored).toHaveLength(2);
  });

  it('leaves the other sessions of the user alone when it revokes a family', async () => {
    const { session, refresh, login } = await signedIn();
    const other = await login.execute({ email: EMAIL, password: PASSWORD });
    await refresh(session.refreshToken);
    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);

    await expect(refresh(other.refreshToken)).resolves.toBeDefined();
  });

  it('refuses an unknown token', async () => {
    const { refresh } = await signedIn();
    await expect(refresh('never issued')).rejects.toMatchObject(REFUSED);
  });

  it('refuses a token at the end of its lifetime, and issues nothing', async () => {
    const { session, refresh, clock, generator, refreshTokens } = await signedIn();
    clock.advanceSeconds(generator.ttlSeconds);

    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);
    expect(refreshTokens.stored).toHaveLength(1);
  });

  it('accepts a token one second before the end, and the new one gets a full lifetime', async () => {
    const { session, refresh, clock, generator } = await signedIn();
    clock.advanceSeconds(generator.ttlSeconds - 1);
    const second = await refresh(session.refreshToken);
    clock.advanceSeconds(generator.ttlSeconds - 1);
    await expect(refresh(second.refreshToken)).resolves.toBeDefined();
  });

  it('still treats a spent token as stolen after that token has expired', async () => {
    const { session, refresh, clock, generator } = await signedIn();
    clock.advanceSeconds(generator.ttlSeconds - 1);
    const newest = await refresh(session.refreshToken);
    clock.advanceSeconds(1);

    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);
    await expect(refresh(newest.refreshToken)).rejects.toMatchObject(REFUSED);
  });

  it('refuses a revoked token', async () => {
    const { session, refresh, logout } = await signedIn();
    await logout(session.refreshToken);
    await expect(refresh(session.refreshToken)).rejects.toMatchObject(REFUSED);
  });
});

describe('Logout', () => {
  it('revokes the whole family, also when given a spent token', async () => {
    const { session, refresh, logout } = await signedIn();
    const newest = await refresh(session.refreshToken);
    await logout(session.refreshToken);
    await expect(refresh(newest.refreshToken)).rejects.toMatchObject(REFUSED);
  });

  it('leaves the other sessions of the user alone', async () => {
    const { session, refresh, logout, login } = await signedIn();
    const other = await login.execute({ email: EMAIL, password: PASSWORD });
    await logout(session.refreshToken);
    await expect(refresh(other.refreshToken)).resolves.toBeDefined();
  });

  it('succeeds for an unknown token', async () => {
    const { logout } = await signedIn();
    await expect(logout('never issued')).resolves.toBeUndefined();
  });
});
