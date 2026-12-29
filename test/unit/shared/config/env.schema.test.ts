import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../../src/shared/config/env.schema.js';

const SECRET = 'k3J9xQ2mZp7vL0aWd5RtYb8NcHs1UeGf';

function validEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    DATABASE_URL: 'postgresql://bank:bank@localhost:5432/bank',
    JWT_SECRET: SECRET,
    ...extra,
  };
}

describe('parseEnv defaults', () => {
  it('parses a minimal valid env and applies the documented defaults', () => {
    const config = parseEnv(validEnv());

    expect(config.nodeEnv).toBe('development');
    expect(config.port).toBe(3000);
    expect(config.databaseUrl).toBe('postgresql://bank:bank@localhost:5432/bank');
    expect(config.jwt.secret).toBe(SECRET);
    expect(config.jwt.accessTtlSeconds).toBe(900);
    expect(config.refreshTtlSeconds).toBe(604_800);
    expect(config.rateLimit).toEqual({ limit: 100, ttlSeconds: 60, authLimit: 5 });
    expect(config.corsOrigins).toEqual([]);
    expect(config.trustProxy).toBe(false);
    expect(config.logLevel).toBe('info');
    expect(config.openApiEnabled).toBe(true);
  });

  it('turns OpenAPI off in production unless asked otherwise', () => {
    expect(parseEnv(validEnv({ NODE_ENV: 'production' })).openApiEnabled).toBe(false);
    expect(
      parseEnv(validEnv({ NODE_ENV: 'production', OPENAPI_ENABLED: 'true' })).openApiEnabled,
    ).toBe(true);
    expect(parseEnv(validEnv({ OPENAPI_ENABLED: 'false' })).openApiEnabled).toBe(false);
  });

  it('keeps the documented rate limits in production', () => {
    expect(parseEnv(validEnv({ NODE_ENV: 'production' })).rateLimit).toEqual({
      limit: 100,
      ttlSeconds: 60,
      authLimit: 5,
    });
  });

  it('reads overrides and treats empty values as unset', () => {
    const config = parseEnv(
      validEnv({
        PORT: '8080',
        RATE_LIMIT_MAX: '10',
        CORS_ORIGINS: 'https://a.example.com, https://b.example.com',
        TRUST_PROXY: '',
        LOG_LEVEL: '',
      }),
    );

    expect(config.port).toBe(8080);
    expect(config.rateLimit.limit).toBe(10);
    expect(config.corsOrigins).toEqual(['https://a.example.com', 'https://b.example.com']);
    expect(config.trustProxy).toBe(false);
    expect(config.logLevel).toBe('info');
  });
});

describe('parseEnv JWT_SECRET', () => {
  const rejected: [string, string | undefined][] = [
    ['missing', undefined],
    ['empty', ''],
    ['shorter than 32', 'a1b2c3d4e5f6g7h8'],
    ['a change-me placeholder', 'change-me-' + 'x9Kq2Lm8Zp4Rt7Vw1Yb5Nc3Hs6Ue0Gf'],
    ['a changeme placeholder', 'CHANGEME_' + 'x9Kq2Lm8Zp4Rt7Vw1Yb5Nc3Hs6Ue0Gf'],
    ['a secret-here placeholder', 'secret-here-' + 'x9Kq2Lm8Zp4Rt7Vw1Yb5Nc3Hs6Ue0Gf'],
    ['a your-secret placeholder', 'your-secret-' + 'x9Kq2Lm8Zp4Rt7Vw1Yb5Nc3Hs6Ue0Gf'],
    ['one repeated character', 'a'.repeat(40)],
  ];

  for (const nodeEnv of ['development', 'test', 'production']) {
    it.each(rejected)(`refuses %s in ${nodeEnv}`, (_label, secret) => {
      expect(() => parseEnv(validEnv({ NODE_ENV: nodeEnv, JWT_SECRET: secret }))).toThrow(
        /JWT_SECRET/,
      );
    });
  }
});

describe('parseEnv other validation', () => {
  it('requires DATABASE_URL', () => {
    expect(() => parseEnv({ JWT_SECRET: SECRET })).toThrow(/DATABASE_URL/);
  });

  // Past the range of a date, the API would start and then fail every login.
  it.each([
    ['JWT_ACCESS_TTL_SECONDS', 86_400],
    ['REFRESH_TTL_SECONDS', 31_536_000],
  ])('accepts %s up to %i and refuses more', (name, max) => {
    const config = parseEnv(validEnv({ [name]: String(max) }));
    expect([config.jwt.accessTtlSeconds, config.refreshTtlSeconds]).toContain(max);
    expect(() => parseEnv(validEnv({ [name]: String(max + 1) }))).toThrow(
      new RegExp(`${name}: must be at most ${String(max)}`),
    );
  });

  it('refuses a wildcard CORS origin', () => {
    expect(() => parseEnv(validEnv({ CORS_ORIGINS: '*' }))).toThrow(/CORS_ORIGINS/);
    expect(() => parseEnv(validEnv({ CORS_ORIGINS: 'https://a.example.com,*' }))).toThrow(
      /CORS_ORIGINS/,
    );
  });

  it('parses TRUST_PROXY as false or a list of explicit addresses, subnets and named ranges', () => {
    expect(parseEnv(validEnv({ TRUST_PROXY: 'false' })).trustProxy).toBe(false);
    expect(parseEnv(validEnv({ TRUST_PROXY: 'loopback, 10.0.0.0/8' })).trustProxy).toEqual([
      'loopback',
      '10.0.0.0/8',
    ]);
    expect(parseEnv(validEnv({ TRUST_PROXY: '203.0.113.7' })).trustProxy).toEqual(['203.0.113.7']);
  });

  it('refuses TRUST_PROXY=true and any /0 subnet, which let a client choose its own rate-limit key', () => {
    expect(() => parseEnv(validEnv({ TRUST_PROXY: 'true' }))).toThrow(
      /TRUST_PROXY.*every client.*explicit addresses/s,
    );
    for (const entry of ['0.0.0.0/0', '::/0', '10.0.0.0/8,0.0.0.0/0']) {
      expect(() => parseEnv(validEnv({ TRUST_PROXY: entry }))).toThrow(/TRUST_PROXY.*\/0/s);
    }
  });

  it('refuses a TRUST_PROXY hop count, which the adapter would read as "trust nobody"', () => {
    expect(() => parseEnv(validEnv({ TRUST_PROXY: '1' }))).toThrow(
      /TRUST_PROXY.*hop count.*addresses or subnets/s,
    );
    // `true` is refused too, so the message must not send anyone there.
    expect(() => parseEnv(validEnv({ TRUST_PROXY: '1' }))).not.toThrow(/\btrue\b/);
    expect(() => parseEnv(validEnv({ TRUST_PROXY: 'not an address' }))).toThrow(/TRUST_PROXY/);
  });

  it('names every invalid variable in one error and prints no value', () => {
    const leaked = 'sUpErSeCrEtV4lueThatMustNotLeak';
    const run = (): unknown =>
      parseEnv(validEnv({ PORT: leaked, JWT_SECRET: 'short', RATE_LIMIT_MAX: '-3' }));

    expect(run).toThrow(/PORT/);
    expect(run).toThrow(/JWT_SECRET/);
    expect(run).toThrow(/RATE_LIMIT_MAX/);
    expect(run).not.toThrow(new RegExp(leaked));
    expect(run).not.toThrow(/short/);
  });
});
