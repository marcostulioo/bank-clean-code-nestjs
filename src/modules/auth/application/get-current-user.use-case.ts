import { InvalidAccessTokenError } from '../domain/errors.js';
import type { User } from '../domain/user.js';
import type { UserRepository } from './ports/user.repository.js';

export class GetCurrentUser {
  constructor(private readonly users: UserRepository) {}

  /** The guard trusts the token without a lookup, so a deleted user is noticed here. */
  async execute(userId: string): Promise<User> {
    const user = await this.users.findById(userId);
    if (user === undefined) throw new InvalidAccessTokenError();
    return user;
  }
}
