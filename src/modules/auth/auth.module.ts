import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { Clock } from '../../shared/application/clock.js';
import { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { provideUseCase } from '../../shared/nest/provide-use-case.js';
import { GetCurrentUser } from './application/get-current-user.use-case.js';
import { Login } from './application/login.use-case.js';
import { Logout } from './application/logout.use-case.js';
import { AccessTokenService } from './application/ports/access-token.service.js';
import { PasswordHasher } from './application/ports/password-hasher.js';
import { RefreshTokenGenerator } from './application/ports/refresh-token.generator.js';
import { RefreshTokenRepository } from './application/ports/refresh-token.repository.js';
import { UserRepository } from './application/ports/user.repository.js';
import { RefreshSession } from './application/refresh-session.use-case.js';
import { Register } from './application/register.use-case.js';
import { AuthController } from './http/auth.controller.js';
import { AuthGuard } from './http/auth.guard.js';
import { Argon2PasswordHasher } from './infra/argon2-password-hasher.js';
import { CryptoRefreshTokenGenerator } from './infra/crypto-refresh-token.generator.js';
import { JwtAccessTokenService } from './infra/jwt-access-token.service.js';
import { PrismaRefreshTokenRepository } from './infra/prisma-refresh-token.repository.js';
import { PrismaUserRepository } from './infra/prisma-user.repository.js';

@Module({
  // No options here: JwtAccessTokenService passes the key and the checks on every call.
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    { provide: UserRepository, useClass: PrismaUserRepository },
    { provide: RefreshTokenRepository, useClass: PrismaRefreshTokenRepository },
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: AccessTokenService, useClass: JwtAccessTokenService },
    { provide: RefreshTokenGenerator, useClass: CryptoRefreshTokenGenerator },
    provideUseCase(Register, [UserRepository, PasswordHasher, Clock]),
    provideUseCase(Login, [
      UserRepository,
      RefreshTokenRepository,
      PasswordHasher,
      AccessTokenService,
      RefreshTokenGenerator,
      Clock,
    ]),
    provideUseCase(RefreshSession, [
      UnitOfWork,
      RefreshTokenRepository,
      AccessTokenService,
      RefreshTokenGenerator,
      Clock,
    ]),
    provideUseCase(Logout, [UnitOfWork, RefreshTokenRepository, RefreshTokenGenerator, Clock]),
    provideUseCase(GetCurrentUser, [UserRepository]),
    // Global for the whole app, although it is declared here.
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AuthModule {}
