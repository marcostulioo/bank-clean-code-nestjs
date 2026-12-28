import { type DynamicModule, Module } from '@nestjs/common';
import type { AppConfig } from './shared/config/app-config.js';
import { ConfigModule } from './shared/config/config.module.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { HealthModule } from './shared/health/health.module.js';
import { RateLimitModule } from './shared/http/rate-limit.module.js';
import { LoggingModule } from './shared/logging/logging.module.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule,
        DatabaseModule,
        RateLimitModule,
        HealthModule,
      ],
    };
  }
}
