// Generates the Prisma client after `npm ci`, so `npm run verify` works on a fresh clone.
// `prisma` is a peer dependency of @prisma/client, so even `npm ci --omit=dev` installs the CLI and
// the client is generated there too. The check only covers an install that pruned it away (for
// example a production image that deletes dev tooling): the client then ships inside dist/.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));

if (!existsSync(cli)) {
  console.log('Prisma CLI not installed (production install): skipping prisma generate.');
} else {
  const result = spawnSync(process.execPath, [cli, 'generate'], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}
