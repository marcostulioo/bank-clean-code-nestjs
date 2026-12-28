import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  // Liveness only says the process answers. Readiness (database) arrives with the database module.
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
