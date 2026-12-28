import { Controller, Get } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import { PrismaService } from '../../src/shared/database/prisma.service.js';
import { Public } from '../../src/shared/http/public.decorator.js';
import { createTestApp } from '../support/create-test-app.js';
import { createTestDatabase } from '../support/postgres.js';

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

@Public()
@Controller('slow')
class SlowController {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  slow(): Promise<{ ok: true }> {
    return this.uow.run(async () => {
      await this.prisma.client.$executeRaw`INSERT INTO note (label) VALUES ('first')`;
      await pause(800);
      await this.prisma.client.$executeRaw`INSERT INTO note (label) VALUES ('second')`;
      return { ok: true };
    });
  }
}

describe('shutdown', () => {
  it('lets a request that is inside a unit of work finish before the database disconnects', async () => {
    const db = await createTestDatabase();
    try {
      await db.query('CREATE TABLE note (id serial PRIMARY KEY, label text NOT NULL)');
      const testApp = await createTestApp(
        { databaseUrl: db.url },
        { controllers: [SlowController] },
      );
      await testApp.app.listen(0);
      const base = await testApp.app.getUrl();

      const inFlight = fetch(`${base}/v1/slow`);
      await pause(300);
      await testApp.close();
      const res = await inFlight;

      expect(res.status).toBe(200);
      expect((await res.json()) as unknown).toEqual({ ok: true });
      expect(
        (await db.query('SELECT label FROM note ORDER BY id')).map((r) => r['label'] as string),
      ).toEqual(['first', 'second']);
      const left = await db.query(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()',
      );
      expect(left[0]).toEqual({ n: 0 });
    } finally {
      await db.drop();
    }
  });
});
