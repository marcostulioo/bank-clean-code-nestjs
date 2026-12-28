import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Clock } from '../application/clock.js';
import {
  Idempotency,
  IdempotencyKeyReusedError,
  type IdempotentRequest,
  type JsonObject,
} from '../application/idempotency.js';
import { PrismaService } from './prisma.service.js';

@Injectable()
export class PrismaIdempotency extends Idempotency {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {
    super();
  }

  run<T extends JsonObject>(
    { userId, key, fingerprint }: IdempotentRequest,
    work: () => Promise<T>,
  ): Promise<{ value: T; replayed: boolean }> {
    const requestHash = createHash('sha256').update(fingerprint).digest('hex');
    return this.prisma.inTransaction(async () => {
      const records = this.prisma.transaction.idempotencyRecord;
      // The key is claimed before anything else (`ON CONFLICT DO NOTHING`). While another request
      // holds it uncommitted, Postgres makes this insert wait: if that one commits, nothing is
      // inserted here and its response is replayed; if it rolls back, this request takes the key
      // and does the work. No account is locked yet, so waiting here cannot be part of a deadlock.
      const { count } = await records.createMany({
        data: { userId, key, requestHash, createdAt: this.clock.now() },
        skipDuplicates: true,
      });
      if (count === 0) {
        const stored = await records.findUniqueOrThrow({ where: { userId_key: { userId, key } } });
        if (stored.requestHash !== requestHash) throw new IdempotencyKeyReusedError();
        if (stored.response === null)
          throw new Error('An idempotent request ran inside another one with the same key');
        return { value: stored.response as T, replayed: true };
      }

      const value = await work();
      await records.update({
        where: { userId_key: { userId, key } },
        data: { response: value },
      });
      return { value, replayed: false };
    });
  }
}
