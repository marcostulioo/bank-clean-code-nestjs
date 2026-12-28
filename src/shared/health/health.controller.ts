import { Controller, Get, ServiceUnavailableException, VERSION_NEUTRAL } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../database/prisma.service.js';
import { Public } from '../http/public.decorator.js';

// Orchestrators wait on a probe: a hung database must turn into a fast "not ready", not a hung probe.
const READINESS_TIMEOUT_MS = 2_000;

// Outside API versioning and the rate limit: orchestrators probe it often and must not be refused.
@Public()
@SkipThrottle()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  // Liveness only says the process answers; it never touches a dependency, so a database outage
  // does not make an orchestrator restart a healthy process.
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: 'ok' }> {
    try {
      await this.prisma.ping(READINESS_TIMEOUT_MS);
    } catch (error) {
      // The filter logs the cause and writes a generic 503 body: the driver's message may name the host.
      throw new ServiceUnavailableException('Database unavailable', { cause: error });
    }
    return { status: 'ok' };
  }
}
