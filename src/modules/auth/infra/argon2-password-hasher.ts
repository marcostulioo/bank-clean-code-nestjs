import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { PasswordHasher } from '../application/ports/password-hasher.js';

// OWASP's minimum for Argon2id: 19 MiB, two passes, one lane.
const PARAMETERS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class Argon2PasswordHasher extends PasswordHasher {
  // The hash of 32 random bytes that were thrown away. Verifying uses the parameters written in the
  // hash, so generate a new one whenever PARAMETERS change (a unit test compares them).
  readonly dummyHash =
    '$argon2id$v=19$m=19456,t=2,p=1$Q3jjB8Ihp4479o0zaGrOCA$ATEfTRoEKLuXD87/WfWtOT2WW4pBa5JmAKiH5/3xkyM';

  hash(password: string): Promise<string> {
    return argon2.hash(password, PARAMETERS);
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    return argon2.verify(passwordHash, password);
  }
}
