import { Injectable } from '@nestjs/common';
import { Prisma, type User as UserRow } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/database/prisma.service.js';
import { UserRepository } from '../application/ports/user.repository.js';
import { Email } from '../domain/email.js';
import { EmailAlreadyRegisteredError } from '../domain/errors.js';
import type { User } from '../domain/user.js';

const UNIQUE_VIOLATION = 'P2002';

@Injectable()
export class PrismaUserRepository extends UserRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findByEmail(email: Email): Promise<User | undefined> {
    const row = await this.prisma.client.user.findUnique({ where: { email: email.value } });
    return row === null ? undefined : toUser(row);
  }

  async findById(id: string): Promise<User | undefined> {
    const row = await this.prisma.client.user.findUnique({ where: { id } });
    return row === null ? undefined : toUser(row);
  }

  async add(user: User): Promise<void> {
    try {
      await this.prisma.client.user.create({ data: { ...user, email: user.email.value } });
    } catch (error) {
      // The other unique column is a random id, so a violation here means the email.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION)
        throw new EmailAlreadyRegisteredError();
      throw error;
    }
  }
}

function toUser({ id, email, passwordHash, createdAt }: UserRow): User {
  // Email.parse alone would blame the client (400) for a row that something else wrote.
  if (!Email.isValid(email)) throw new Error(`User ${id} has an invalid email in the database`);
  return { id, email: Email.parse(email), passwordHash, createdAt };
}
