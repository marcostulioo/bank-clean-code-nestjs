import type { Clock } from '../../../shared/application/clock.js';
import { Email } from '../domain/email.js';
import { assertPasswordAllowed } from '../domain/password-policy.js';
import type { User } from '../domain/user.js';
import type { PasswordHasher } from './ports/password-hasher.js';
import type { UserRepository } from './ports/user.repository.js';

export class Register {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
  ) {}

  async execute(input: { email: string; password: string }): Promise<User> {
    const email = Email.parse(input.email);
    assertPasswordAllowed(input.password);
    const user: User = {
      id: crypto.randomUUID(),
      email,
      passwordHash: await this.hasher.hash(input.password),
      createdAt: this.clock.now(),
    };
    await this.users.add(user);
    return user;
  }
}
