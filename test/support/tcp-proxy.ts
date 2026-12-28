import { type Server, type Socket, connect, createServer } from 'node:net';

export interface TcpProxy {
  /** Same URL as the target, pointed at the proxy. */
  readonly url: string;
  /** Silences every connection open right now for good, like a NAT dropping its state. New ones work. */
  muteOpenConnections: () => void;
  /** Holds back the bytes of every connection (delayed, not lost) until `release`. */
  hold: () => void;
  release: () => void;
  /**
   * Breaks the connection that next sends `text`, once. `statement`: the text never reaches
   * Postgres, nor does anything after it. `answer`: Postgres runs it, but no reply comes back. The
   * client cannot tell the two apart, which is the point. `text` is a whole statement: the wire
   * protocol ends it with a zero byte, so `COMMIT` does not match `READ COMMITTED`. The function
   * returned tells whether it has happened yet.
   *
   * When the client then gives up, Postgres sees the connection close, unless `closing` is
   * `unnoticed`: a host or a network that dies sends no FIN, so the server keeps the session open.
   */
  loseNext: (
    what: 'statement' | 'answer',
    text: string,
    closing?: 'noticed' | 'unnoticed',
  ) => () => boolean;
  close: () => Promise<void>;
}

/** A TCP relay in front of Postgres whose network can be made to stall, for the tests that need one. */
export async function startTcpProxy(targetUrl: string): Promise<TcpProxy> {
  const target = new URL(targetUrl);
  const open = new Set<Socket>();
  const muted = new WeakSet<Socket>();
  const unanswered = new WeakSet<Socket>();
  /** Clients whose close is kept from Postgres. */
  const abandoned = new WeakSet<Socket>();
  const upstreams = new Set<Socket>();
  let loss:
    { what: 'statement' | 'answer'; text: string; closing: 'noticed' | 'unnoticed' } | undefined;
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
    upstreams.add(upstream);
    upstream.on('close', () => upstreams.delete(upstream));
    upstream.on('error', () => undefined);
    client.on('data', (chunk) => {
      if (loss && chunk.includes(loss.text)) {
        (loss.what === 'statement' ? muted : unanswered).add(client);
        if (loss.closing === 'unnoticed') abandoned.add(client);
        loss = undefined;
      }
      forward(client, upstream, chunk);
    });
    upstream.on('data', (chunk) => {
      if (!unanswered.has(client)) forward(upstream, client, chunk);
    });
    client.on('close', () => {
      if (!abandoned.has(client)) upstream.destroy();
    });
    upstream.on('close', () => {
      if (!muted.has(client) && !unanswered.has(client)) client.destroy();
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
    loseNext(what, text, closing = 'noticed') {
      const armed = { what, text: `${text}\0`, closing };
      loss = armed;
      return () => loss !== armed;
    },
    async close() {
      for (const socket of [...open, ...upstreams]) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
