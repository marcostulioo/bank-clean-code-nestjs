interface Issue {
  readonly tokenHash: string;
  readonly now: Date;
  readonly ttlSeconds: number;
}

/**
 * One link in the chain of tokens that keeps a session alive. Every token issued by rotation shares
 * the `familyId` of the login that started it, so the whole session can be revoked at once.
 *
 * "Spent" and "revoked" are not fields here: they change under concurrency, so only the repository
 * can answer them, and a copy read earlier would be stale.
 */
export class RefreshToken {
  constructor(
    readonly id: string,
    readonly userId: string,
    readonly familyId: string,
    readonly tokenHash: string,
    readonly expiresAt: Date,
  ) {}

  static startFamily(userId: string, issue: Issue): RefreshToken {
    return RefreshToken.issue(userId, crypto.randomUUID(), issue);
  }

  successor(issue: Issue): RefreshToken {
    return RefreshToken.issue(this.userId, this.familyId, issue);
  }

  isExpired(now: Date): boolean {
    return now >= this.expiresAt;
  }

  private static issue(userId: string, familyId: string, issue: Issue): RefreshToken {
    const expiresAt = new Date(issue.now.getTime() + issue.ttlSeconds * 1000);
    return new RefreshToken(crypto.randomUUID(), userId, familyId, issue.tokenHash, expiresAt);
  }
}
