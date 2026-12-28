// Creates .env from .env.example with a fresh JWT secret. Never touches an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const example = fileURLToPath(new URL('.env.example', root));
const target = fileURLToPath(new URL('.env', root));

if (existsSync(target)) {
  console.log('.env already exists, left untouched.');
} else {
  const secret = randomBytes(48).toString('base64url');
  const content = readFileSync(example, 'utf8').replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`);
  // wx: fail instead of overwriting if a .env appears between the check and the write.
  writeFileSync(target, content, { flag: 'wx', mode: 0o600 });
  console.log('Created .env with a random JWT_SECRET. Review DATABASE_URL before starting.');
}
