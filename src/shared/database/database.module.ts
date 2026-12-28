import { Global, Module } from '@nestjs/common';
import { UnitOfWork } from '../application/unit-of-work.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';
import { DATABASE_LIMITS, DEFAULT_DATABASE_LIMITS, PrismaService } from './prisma.service.js';

@Global()
@Module({
  providers: [
    { provide: DATABASE_LIMITS, useValue: DEFAULT_DATABASE_LIMITS },
    PrismaService,
    { provide: UnitOfWork, useClass: PrismaUnitOfWork },
  ],
  exports: [PrismaService, UnitOfWork],
})
export class DatabaseModule {}
