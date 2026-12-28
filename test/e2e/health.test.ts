import { type Server, type Socket, connect, createServer } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DATABASE_LIMITS,
  DEFAULT_DATABASE_LIMITS,
} from '../../src/shared/database/prisma.service.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

const PROBLEM_JSON = /^application\/problem\+json/;

// Nothing the driver or the connection string says may reach a probe's response body.
function expectGenericProblem(body: unknown, serialized: string, db: TestDatabase): void {
  expect(body).toMatchObject({
    type: 'about:blank',
    status: 503,
    code: 'SERVICE_UNAVAILABLE',
    detail: 'Unexpected error',
  });
  const { username, hostname, pathname } = new URL(db.url);
  for (const leak of [username, hostname, pathname.slice(1), 'ECONNREFUSED', 'password']) {
    expect(serialized).not.toContain(leak);
  }
}

describe('health', () => {
  let db: TestDatabase;
  let testApp: TestApp;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({ databaseUrl: db.url });
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const http = (): ReturnType<typeof request> => request(testApp.app.getHttpServer());

  it('answers liveness without touching any dependency', async () => {
    const res = await http().get('/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers readiness 200 while the database is up', async () => {
    const res = await http().get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers readiness 503 problem+json once the database is gone, and keeps liveness at 200', async () => {
    // This file's own database, not the shared container: other files keep running.
    await db.drop();

    const ready = await http().get('/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(ready.body).toMatchObject({ requestId: ready.headers['x-request-id'] });
    expectGenericProblem(ready.body, ready.text, db);

    // The cause is kept for the operator, in the log.
    expect(testApp.logLines().join('\n')).toContain('Database unavailable');

    const live = await http().get('/health/live');
    expect(live.status).toBe(200);
  });
});

describe('health with a database that never answers', () => {
  let blackHole: Server;
  const sockets = new Set<Socket>();
  let testApp: TestApp;
  let url: string;

  beforeAll(async () => {
    // Accepts TCP connections and stays silent, like a database behind a dropped network.
    blackHole = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => blackHole.listen(0, '127.0.0.1', resolve));
    const address = blackHole.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    url = `postgresql://user:secret@127.0.0.1:${String(address.port)}/db`;
    testApp = await createTestApp({ databaseUrl: url });
  });

  afterAll(async () => {
    await testApp.close();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      blackHole.close(() => {
        resolve();
      });
    });
  });

  it('gives up after 2 seconds with a generic 503', async () => {
    const started = performance.now();
    const res = await request(testApp.app.getHttpServer()).get('/health/ready');
    const elapsed = performance.now() - started;

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', detail: 'Unexpected error' });
    expect(res.text).not.toContain('secret');
    expect(elapsed).toBeGreaterThanOrEqual(1_900);
    expect(elapsed).toBeLessThan(3_500);
  });
});

describe('health when the database refuses connections', () => {
  it('logs the driver cause of the failure, not only the generic message', async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const address = probe.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    await new Promise<void>((resolve) => {
      probe.close(() => {
        resolve();
      });
    });
    const testApp = await createTestApp({
      databaseUrl: `postgresql://u:secret@127.0.0.1:${String(address.port)}/db`,
    });
    try {
      const res = await request(testApp.app.getHttpServer()).get('/health/ready');
      expect(res.status).toBe(503);

      const line = testApp
        .logLines()
        .map((l) => JSON.parse(l) as { level: number; err?: { message?: string; code?: string } })
        .find(
          (entry) => entry.level === 50 && entry.err?.message?.includes('Database unavailable'),
        );
      expect(JSON.stringify(line)).toContain('ECONNREFUSED');
      expect(JSON.stringify(line)).not.toContain('secret');
    } finally {
      await testApp.close();
    }
  });
});

describe('health when established connections go silent', () => {
  let db: TestDatabase;
  let proxy: Server;
  let testApp: TestApp;
  const live = new Set<Socket>();
  const muted = new WeakSet<Socket>();

  beforeAll(async () => {
    db = await createTestDatabase();
    const target = new URL(db.url);
    // Forwards bytes, except on sockets added to `muted`, which then stay dead for good, like
    // connections lost behind a NAT or a failover. New connections keep working.
    proxy = createServer((client) => {
      live.add(client);
      client.on('close', () => live.delete(client));
      client.on('error', () => undefined);
      const upstream = connect(Number(target.port), target.hostname);
      upstream.on('error', () => undefined);
      client.on('data', (chunk) => {
        if (!muted.has(client)) upstream.write(chunk);
      });
      upstream.on('data', (chunk) => {
        if (!muted.has(client)) client.write(chunk);
      });
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => {
        if (!muted.has(client)) client.destroy();
      });
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const url = new URL(db.url);
    url.hostname = '127.0.0.1';
    url.port = String(address.port);
    testApp = await createTestApp(
      { databaseUrl: url.href },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: { ...DEFAULT_DATABASE_LIMITS, statementTimeoutMs: 800, queryTimeoutMs: 1_000 },
          },
        ],
      },
    );
  });

  afterAll(async () => {
    await testApp.close();
    for (const socket of live) socket.destroy();
    await new Promise<void>((resolve) => {
      proxy.close(() => {
        resolve();
      });
    });
    await db.drop();
  });

  const ready = async (): Promise<number> =>
    (await request(testApp.app.getHttpServer()).get('/health/ready')).status;

  it('answers 503 while the network is silent and 200 again once it is back', async () => {
    // Fill the pool, as real traffic would, so every connection is an old one.
    expect(await Promise.all(Array.from({ length: 12 }, ready))).toEqual(Array(12).fill(200));
    for (const socket of live) muted.add(socket);

    // Polls that land on a dead connection fail within the bound; they must not hold a slot forever.
    for (let round = 0; round < 3; round += 1) {
      const statuses = await Promise.all(Array.from({ length: 12 }, ready));
      if (round === 0) expect(statuses).toContain(503);
    }

    // The network is back: new connections work, the dead ones must have been discarded.
    let status = 0;
    const deadline = performance.now() + 8_000;
    while (status !== 200 && performance.now() < deadline) {
      status = await ready();
      if (status !== 200) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(status).toBe(200);
    expect(await Promise.all(Array.from({ length: 12 }, ready))).toEqual(Array(12).fill(200));
  }, 60_000);
});
