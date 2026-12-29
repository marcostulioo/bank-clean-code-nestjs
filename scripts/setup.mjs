// Creates .env from .env.example with a fresh JWT secret and database password. Never touches an
// existing .env.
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
  // Hex, so the password needs no escaping inside DATABASE_URL.
  const dbPassword = randomBytes(24).toString('hex');
  const content = readFileSync(example, 'utf8')
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`)
    .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${dbPassword}`)
    .replace(/^(DATABASE_URL=postgresql:\/\/bank:)[^@]*@/m, `$1${dbPassword}@`);
  // wx: fail instead of overwriting if a .env appears between the check and the write.
  writeFileSync(target, content, { flag: 'wx', mode: 0o600 });
  console.log(
    'Created .env with a random JWT_SECRET and POSTGRES_PASSWORD (also in DATABASE_URL).',
  );
}
