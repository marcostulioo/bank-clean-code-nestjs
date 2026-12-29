import { isIP } from 'node:net';
import { z } from 'zod';
import { AppConfig } from './app-config.js';

const PLACEHOLDERS = ['change-me', 'changeme', 'secret-here', 'your-secret'];
const PROXY_KEYWORDS = ['loopback', 'linklocal', 'uniquelocal'];

function integer(fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  return z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .pipe(
      z
        .number()
        .min(min, `must be at least ${String(min)}`)
        .max(max, `must be at most ${String(max)}`),
    )
    .default(fallback);
}

const jwtSecret = z
  .string({ error: 'is required' })
  .min(32, 'must have at least 32 characters')
  .refine(
    (value) => !PLACEHOLDERS.some((placeholder) => value.toLowerCase().includes(placeholder)),
    'looks like a placeholder; generate a random one (npm run setup does)',
  )
  .refine((value) => !/^(.)\1*$/s.test(value), 'must not be one repeated character');

const databaseUrl = z
  .string({ error: 'is required' })
  .regex(/^postgres(ql)?:\/\/.+/, 'must be a postgres:// or postgresql:// URL');

const corsOrigins = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
  )
  .pipe(
    z.array(
      z.string().refine((origin) => {
        if (origin === '*') return false;
        try {
          return new URL(origin).origin === origin;
        } catch {
          return false;
        }
      }, 'must list exact origins such as https://app.example.com; "*" is not accepted'),
    ),
  )
  .default([]);

function isProxyEntry(entry: string): boolean {
  if (PROXY_KEYWORDS.includes(entry)) return true;
  const [address, prefix, ...rest] = entry.split('/');
  if (address === undefined || rest.length > 0) return false;
  const version = isIP(address);
  if (version === 0) return false;
  if (prefix === undefined) return true;
  const max = version === 4 ? 32 : 128;
  // /0 matches every address, which is `true` in disguise.
  return /^\d+$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= max;
}

const trustProxy = z
  .string()
  .transform((value, ctx): false | string[] => {
    const trimmed = value.trim();
    if (trimmed === 'false') return false;
    if (trimmed === 'true') {
      ctx.addIssue({
        code: 'custom',
        message:
          'true would trust every client to name its own address through X-Forwarded-For. Use explicit addresses or subnets',
      });
      return z.NEVER;
    }
    if (/^\d+$/.test(trimmed)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a hop count is not supported: the adapter would trust no proxy. Use a list of addresses or subnets',
      });
      return z.NEVER;
    }
    const entries = trimmed.split(',').map((entry) => entry.trim());
    if (!entries.every(isProxyEntry)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'must be false, or a comma-separated list of IP addresses, subnets (never /0) or loopback/linklocal/uniquelocal',
      });
      return z.NEVER;
    }
    return entries;
  })
  .default(false);

const DAY_SECONDS = 86_400;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: integer(3000, 1, 65_535),
  DATABASE_URL: databaseUrl,
  JWT_SECRET: jwtSecret,
  JWT_ISSUER: z.string().min(1).default('bank-api'),
  JWT_AUDIENCE: z.string().min(1).default('bank-api-clients'),
  // An access token cannot be revoked, so a long one defeats logout.
  JWT_ACCESS_TTL_SECONDS: integer(900, 1, DAY_SECONDS),
  // Far past a year the expiry is no longer a valid date, and every login would fail.
  REFRESH_TTL_SECONDS: integer(604_800, 1, 365 * DAY_SECONDS),
  CORS_ORIGINS: corsOrigins,
  TRUST_PROXY: trustProxy,
  RATE_LIMIT_MAX: integer(100, 1),
  RATE_LIMIT_TTL_SECONDS: integer(60, 1),
  AUTH_RATE_LIMIT_MAX: integer(5, 1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  OPENAPI_ENABLED: z.enum(['true', 'false']).optional(),
});

/**
 * Parses and validates the environment once, at startup. The error lists every invalid
 * variable by name and never echoes a value, so a bad secret cannot leak into a log.
 */
export function parseEnv(env: Record<string, string | undefined>): AppConfig {
  // An empty value (`PORT=` in a .env file) means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(present);
  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `- ${String(issue.path[0] ?? 'environment')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const vars = result.data;
  return new AppConfig({
    nodeEnv: vars.NODE_ENV,
    port: vars.PORT,
    databaseUrl: vars.DATABASE_URL,
    jwt: {
      secret: vars.JWT_SECRET,
      issuer: vars.JWT_ISSUER,
      audience: vars.JWT_AUDIENCE,
      accessTtlSeconds: vars.JWT_ACCESS_TTL_SECONDS,
    },
    refreshTtlSeconds: vars.REFRESH_TTL_SECONDS,
    corsOrigins: vars.CORS_ORIGINS,
    trustProxy: vars.TRUST_PROXY,
    rateLimit: {
      limit: vars.RATE_LIMIT_MAX,
      ttlSeconds: vars.RATE_LIMIT_TTL_SECONDS,
      authLimit: vars.AUTH_RATE_LIMIT_MAX,
    },
    logLevel: vars.LOG_LEVEL,
    openApiEnabled: vars.OPENAPI_ENABLED
      ? vars.OPENAPI_ENABLED === 'true'
      : vars.NODE_ENV !== 'production',
  });
}

export function loadAppConfig(): AppConfig {
  return parseEnv(process.env);
}
