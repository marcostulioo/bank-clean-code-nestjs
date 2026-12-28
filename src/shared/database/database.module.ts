import { Global, Module } from '@nestjs/common';
import { Idempotency } from '../application/idempotency.js';
import { UnitOfWork } from '../application/unit-of-work.js';
import { PrismaIdempotency } from './prisma-idempotency.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';
import { DATABASE_LIMITS, DEFAULT_DATABASE_LIMITS, PrismaService } from './prisma.service.js';

@Global()
@Module({
  providers: [
    { provide: DATABASE_LIMITS, useValue: DEFAULT_DATABASE_LIMITS },
    PrismaService,
    { provide: UnitOfWork, useClass: PrismaUnitOfWork },
    { provide: Idempotency, useClass: PrismaIdempotency },
  ],
  exports: [PrismaService, UnitOfWork, Idempotency],
})
export class DatabaseModule {}
