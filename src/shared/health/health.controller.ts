import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../http/public.decorator.js';

// Outside API versioning and the rate limit: orchestrators probe it often and must not be refused.
@Public()
@SkipThrottle()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  // Liveness only says the process answers. Readiness (database) arrives with the database module.
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
