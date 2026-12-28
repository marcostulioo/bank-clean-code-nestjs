// Generates the Prisma client after `npm ci`, so `npm run verify` works on a fresh clone.
// A production install (`npm ci --omit=dev`) has no Prisma CLI: there the client is generated at
// build time and ships inside dist/, so this script does nothing.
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
