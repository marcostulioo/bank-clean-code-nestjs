import type { Email } from '../../domain/email.js';
import type { User } from '../../domain/user.js';

export abstract class UserRepository {
  abstract findByEmail(email: Email): Promise<User | undefined>;
  abstract findById(id: string): Promise<User | undefined>;
  /**
   * Throws `EmailAlreadyRegisteredError` when the email is taken. The store decides, not a lookup
   * beforehand: two registrations at the same moment would both pass a lookup.
   */
  abstract add(user: User): Promise<void>;
}
