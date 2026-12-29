import { type DynamicModule, Module } from '@nestjs/common';
import { AccountsModule } from './modules/accounts/index.js';
import { AuthModule } from './modules/auth/index.js';
import { TransactionsModule } from './modules/transactions/index.js';
import type { AppConfig } from './shared/config/app-config.js';
import { ConfigModule } from './shared/config/config.module.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { HealthModule } from './shared/health/health.module.js';
import { RateLimitModule } from './shared/http/rate-limit.module.js';
import { LoggingModule } from './shared/logging/logging.module.js';
import { ClockModule } from './shared/nest/clock.module.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggingModule,
        ClockModule,
        DatabaseModule,
        // Before AuthModule: global guards run in import order, and requests with a bad token must
        // count against the rate limit too.
        RateLimitModule,
        AuthModule,
        AccountsModule,
        TransactionsModule,
        HealthModule,
      ],
    };
  }
}
