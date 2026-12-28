import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { Public } from '../../../shared/http/public.decorator.js';
import { AuthRateLimit } from '../../../shared/http/rate-limit.module.js';
import { GetCurrentUser } from '../application/get-current-user.use-case.js';
import { Login } from '../application/login.use-case.js';
import { Logout } from '../application/logout.use-case.js';
import type { AuthenticatedUser } from '../application/ports/access-token.service.js';
import { RefreshSession } from '../application/refresh-session.use-case.js';
import { Register } from '../application/register.use-case.js';
import type { Session } from '../application/session.js';
import type { User } from '../domain/user.js';
import {
  type LoginBody,
  type RefreshTokenBody,
  type RegisterBody,
  type SessionResponse,
  type UserResponse,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  sessionResponseSchema,
  userResponseSchema,
} from './auth.schemas.js';
import { CurrentUser } from './current-user.decorator.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly register: Register,
    private readonly login: Login,
    private readonly refreshSession: RefreshSession,
    private readonly logout: Logout,
    private readonly getCurrentUser: GetCurrentUser,
  ) {}

  @Public()
  @AuthRateLimit()
  @Post('register')
  @ApiCreatedResponse({ standardSchema: userResponseSchema })
  async postRegister(@Body({ schema: registerSchema }) body: RegisterBody): Promise<UserResponse> {
    return toUserResponse(await this.register.execute(body));
  }

  @Public()
  @AuthRateLimit()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: sessionResponseSchema })
  async postLogin(@Body({ schema: loginSchema }) body: LoginBody): Promise<SessionResponse> {
    return toSessionResponse(await this.login.execute(body));
  }

  // Public, like logout: the refresh token in the body is the credential, and the access token has
  // usually expired by the time a client gets here.
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: sessionResponseSchema })
  async postRefresh(
    @Body({ schema: refreshTokenSchema }) body: RefreshTokenBody,
  ): Promise<SessionResponse> {
    return toSessionResponse(await this.refreshSession.execute(body));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse()
  async postLogout(@Body({ schema: refreshTokenSchema }) body: RefreshTokenBody): Promise<void> {
    await this.logout.execute(body);
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOkResponse({ standardSchema: userResponseSchema })
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserResponse> {
    return toUserResponse(await this.getCurrentUser.execute(user.id));
  }
}

// Field by field: spreading the user would publish `passwordHash`, and any field added later.
function toUserResponse(user: User): UserResponse {
  return { id: user.id, email: user.email.value, createdAt: user.createdAt.toISOString() };
}

function toSessionResponse(session: Session): SessionResponse {
  const { accessToken, refreshToken, expiresInSeconds } = session;
  return { accessToken, refreshToken, expiresInSeconds, tokenType: 'Bearer' };
}
