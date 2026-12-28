import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { AppConfig } from '../config/app-config.js';
import { maskErrorMessage, serializeError } from './error-serializer.js';

/** Where log lines are written. A token so tests can capture them instead of reading stdout. */
export const LOG_DESTINATION = Symbol('LOG_DESTINATION');

const LOGGED_HEADERS = ['user-agent', 'content-type'];

function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

// An allow-list, not a redaction list: a header or query parameter nobody thought of (x-api-key,
// proxy-authorization, ?token=) stays out of the log by default. Bodies are never logged.
function serializeRequest(req: {
  id?: unknown;
  method?: string;
  url?: string;
  remoteAddress?: string;
  headers?: Record<string, unknown>;
}): object {
  const headers = Object.fromEntries(
    LOGGED_HEADERS.flatMap((name) => {
      const value = req.headers?.[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  return {
    id: req.id,
    method: req.method,
    url: pathOf(req.url),
    remoteAddress: req.remoteAddress,
    headers,
  };
}

// Orchestrators probe /health often; /healthz or /health-admin are different paths and stay logged.
function isHealthPath(url: string | undefined): boolean {
  const path = pathOf(url);
  return path === '/health' || path.startsWith('/health/');
}

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [AppConfig, LOG_DESTINATION],
      providers: [{ provide: LOG_DESTINATION, useFactory: () => pino.destination(1) }],
      useFactory: (config: AppConfig, destination: pino.DestinationStream) => ({
        pinoHttp: [
          {
            level: config.logLevel,
            hooks: { logMethod: maskErrorMessage },
            serializers: {
              err: serializeError,
              req: serializeRequest,
              // Response headers (CSP, HSTS...) are identical on every line: noise, not signal.
              res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            },
            // pino-http reads req.id, which the request-id middleware already set.
            autoLogging: { ignore: (req) => isHealthPath(req.url) },
            customLogLevel: (_req, res, error) => {
              if (error || res.statusCode >= 500) return 'error';
              return res.statusCode >= 400 ? 'warn' : 'info';
            },
          },
          destination,
        ],
      }),
    }),
  ],
})
export class LoggingModule {}
