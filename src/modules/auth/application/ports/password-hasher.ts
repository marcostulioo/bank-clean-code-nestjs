export abstract class PasswordHasher {
  /**
   * The hash of a password nobody knows, as costly to verify as a real one. Login checks against it
   * when the email is unknown, so the response time does not tell whether an account exists.
   */
  abstract readonly dummyHash: string;
  abstract hash(password: string): Promise<string>;
  abstract verify(passwordHash: string, password: string): Promise<boolean>;
}
