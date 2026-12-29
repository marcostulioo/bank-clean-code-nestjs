import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AppConfig } from '../../../shared/config/app-config.js';
import {
  type GeneratedRefreshToken,
  RefreshTokenGenerator,
} from '../application/ports/refresh-token.generator.js';

@Injectable()
export class CryptoRefreshTokenGenerator extends RefreshTokenGenerator {
  readonly ttlSeconds: number;

  constructor(config: AppConfig) {
    super();
    this.ttlSeconds = config.refreshTtlSeconds;
  }

  generate(): GeneratedRefreshToken {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: this.hash(token) };
  }

  // Plain SHA-256, unlike passwords: 256 random bits cannot be guessed, so a slow hash adds nothing.
  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
