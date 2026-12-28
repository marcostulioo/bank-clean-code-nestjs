import { type Server, type Socket, createServer } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
