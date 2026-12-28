import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { AppConfig } from '../config/app-config.js';

/** Where log lines are written. A token so tests can capture them instead of reading stdout. */
export const LOG_DESTINATION = Symbol('LOG_DESTINATION');

// Never log credentials. The request body is not logged at all; these paths are a second wall.
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.password',
  'req.body.refreshToken',
];

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [AppConfig, LOG_DESTINATION],
      providers: [{ provide: LOG_DESTINATION, useFactory: () => pino.destination(1) }],
      useFactory: (config: AppConfig, destination: pino.DestinationStream) => ({
        pinoHttp: [
          {
            level: config.logLevel,
            redact: { paths: REDACTED_PATHS, censor: '[Redacted]' },
            // Response headers (CSP, HSTS...) are identical on every line: noise, not signal.
            serializers: { res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }) },
            // pino-http reads req.id, which the request-id middleware already set.
            autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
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
