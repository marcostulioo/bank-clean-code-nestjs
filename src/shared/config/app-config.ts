export type NodeEnv = 'development' | 'test' | 'production';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface AppConfigValues {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly databaseUrl: string;
  readonly jwt: {
    readonly secret: string;
    readonly issuer: string;
    readonly audience: string;
    readonly accessTtlSeconds: number;
  };
  readonly refreshTtlSeconds: number;
  readonly corsOrigins: readonly string[];
  /** `false` trusts no proxy; a list holds explicit addresses, subnets or named ranges. Never "all". */
  readonly trustProxy: false | readonly string[];
  readonly rateLimit: {
    readonly limit: number;
    readonly ttlSeconds: number;
    readonly authLimit: number;
  };
  readonly logLevel: LogLevel;
  readonly openApiEnabled: boolean;
}

// A class (not an interface) so it doubles as the DI token; no decorator is needed
// because it is provided by value, never constructed by Nest.
export class AppConfig implements AppConfigValues {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly databaseUrl: string;
  readonly jwt: AppConfigValues['jwt'];
  readonly refreshTtlSeconds: number;
  readonly corsOrigins: readonly string[];
  readonly trustProxy: false | readonly string[];
  readonly rateLimit: AppConfigValues['rateLimit'];
  readonly logLevel: LogLevel;
  readonly openApiEnabled: boolean;

  constructor(values: AppConfigValues) {
    this.nodeEnv = values.nodeEnv;
    this.port = values.port;
    this.databaseUrl = values.databaseUrl;
    this.jwt = values.jwt;
    this.refreshTtlSeconds = values.refreshTtlSeconds;
    this.corsOrigins = values.corsOrigins;
    this.trustProxy = values.trustProxy;
    this.rateLimit = values.rateLimit;
    this.logLevel = values.logLevel;
    this.openApiEnabled = values.openApiEnabled;
  }
}
