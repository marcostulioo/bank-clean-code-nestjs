import {
  AccessTokenService,
  type AuthenticatedUser,
  type IssuedAccessToken,
} from '../../../src/modules/auth/application/ports/access-token.service.js';
import { PasswordHasher } from '../../../src/modules/auth/application/ports/password-hasher.js';
import {
  type GeneratedRefreshToken,
  RefreshTokenGenerator,
} from '../../../src/modules/auth/application/ports/refresh-token.generator.js';
import { RefreshTokenRepository } from '../../../src/modules/auth/application/ports/refresh-token.repository.js';
import { UserRepository } from '../../../src/modules/auth/application/ports/user.repository.js';
import type { Email } from '../../../src/modules/auth/domain/email.js';
import {
  EmailAlreadyRegisteredError,
  InvalidAccessTokenError,
} from '../../../src/modules/auth/domain/errors.js';
import type { RefreshToken } from '../../../src/modules/auth/domain/refresh-token.js';
import type { User } from '../../../src/modules/auth/domain/user.js';
import type { Restorable } from './in-memory-unit-of-work.js';

export class InMemoryUserRepository extends UserRepository {
  readonly users: User[] = [];

  findByEmail(email: Email): Promise<User | undefined> {
    return Promise.resolve(this.users.find((user) => user.email.value === email.value));
  }

  findById(id: string): Promise<User | undefined> {
    return Promise.resolve(this.users.find((user) => user.id === id));
  }

  async add(user: User): Promise<void> {
    if (await this.findByEmail(user.email)) throw new EmailAlreadyRegisteredError();
    this.users.push(user);
  }
}

interface StoredRefreshToken {
  readonly token: RefreshToken;
  readonly usedAt?: Date;
  readonly revokedAt?: Date;
}

export class InMemoryRefreshTokenRepository extends RefreshTokenRepository implements Restorable {
  private rows = new Map<string, StoredRefreshToken>();

  get stored(): StoredRefreshToken[] {
    return [...this.rows.values()];
  }

  snapshot(): () => void {
    const saved = new Map(this.rows);
    return () => {
      this.rows = saved;
    };
  }

  findByHash(tokenHash: string): Promise<RefreshToken | undefined> {
    return Promise.resolve(this.stored.find((row) => row.token.tokenHash === tokenHash)?.token);
  }

  add(token: RefreshToken): Promise<void> {
    this.rows.set(token.id, { token });
    return Promise.resolve();
  }

  spend(token: RefreshToken, at: Date): Promise<boolean> {
    const row = this.rows.get(token.id);
    if (!row || row.usedAt || row.revokedAt) return Promise.resolve(false);
    this.rows.set(token.id, { ...row, usedAt: at });
    return Promise.resolve(true);
  }

  revokeFamily(familyId: string, at: Date): Promise<void> {
    for (const row of this.stored) {
      if (row.token.familyId === familyId && !row.revokedAt)
        this.rows.set(row.token.id, { ...row, revokedAt: at });
    }
    return Promise.resolve();
  }
}

export class FakePasswordHasher extends PasswordHasher {
  readonly dummyHash = 'hashed:<nobody>';
  readonly verified: string[] = [];

  hash(password: string): Promise<string> {
    return Promise.resolve(`hashed:${password}`);
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    this.verified.push(passwordHash);
    return Promise.resolve(passwordHash === `hashed:${password}`);
  }
}

export class FakeAccessTokenService extends AccessTokenService {
  issue(userId: string): Promise<IssuedAccessToken> {
    return Promise.resolve({ token: `access:${userId}`, expiresInSeconds: 900 });
  }

  verify(token: string): Promise<AuthenticatedUser> {
    if (!token.startsWith('access:')) return Promise.reject(new InvalidAccessTokenError());
    return Promise.resolve({ id: token.slice('access:'.length) });
  }
}

export class SequentialRefreshTokenGenerator extends RefreshTokenGenerator {
  readonly ttlSeconds = 604_800;
  private count = 0;

  generate(): GeneratedRefreshToken {
    this.count += 1;
    const token = `refresh-${String(this.count)}`;
    return { token, tokenHash: this.hash(token) };
  }

  hash(token: string): string {
    return `hash:${token}`;
  }
}
