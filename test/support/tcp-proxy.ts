import { type Server, type Socket, connect, createServer } from 'node:net';

export interface TcpProxy {
  /** Same URL as the target, pointed at the proxy. */
  readonly url: string;
  /** Silences every connection open right now for good, like a NAT dropping its state. New ones work. */
  muteOpenConnections: () => void;
  /** Holds back the bytes of every connection (delayed, not lost) until `release`. */
  hold: () => void;
  release: () => void;
  close: () => Promise<void>;
}

/** A TCP relay in front of Postgres whose network can be made to stall, for the tests that need one. */
export async function startTcpProxy(targetUrl: string): Promise<TcpProxy> {
  const target = new URL(targetUrl);
  const open = new Set<Socket>();
  const muted = new WeakSet<Socket>();
  let held: (() => void)[] | undefined;

  const forward = (from: Socket, to: Socket, chunk: Buffer): void => {
    if (muted.has(from) || muted.has(to)) return;
    if (held) held.push(() => to.write(chunk));
    else to.write(chunk);
  };

  const server: Server = createServer((client) => {
    open.add(client);
    client.on('close', () => open.delete(client));
    client.on('error', () => undefined);
    const upstream = connect(Number(target.port), target.hostname);
    upstream.on('error', () => undefined);
    client.on('data', (chunk) => {
      forward(client, upstream, chunk);
    });
    upstream.on('data', (chunk) => {
      forward(upstream, client, chunk);
    });
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => {
      if (!muted.has(client)) client.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const url = new URL(targetUrl);
  url.hostname = '127.0.0.1';
  url.port = String(address.port);

  return {
    url: url.href,
    muteOpenConnections() {
      for (const socket of open) muted.add(socket);
    },
    hold() {
      held = [];
    },
    release() {
      const queued = held ?? [];
      held = undefined;
      for (const write of queued) write();
    },
    async close() {
      for (const socket of open) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
