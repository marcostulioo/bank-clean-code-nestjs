import type { NestNodeApplication } from '@nestjs/platform-node';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

export const TEST_PASSWORD = 'correct horse battery';

export interface SignedUpUser {
  accessToken: string;
  refreshToken: string;
  userId: string;
}

/**
 * Registers a new user and logs in, over HTTP. Both routes have the strict auth rate limit (5 per
 * minute by default), so a file that signs up more users than that needs a higher `authLimit`.
 */
export async function signUp(
  app: NestNodeApplication,
  email = `user-${randomUUID()}@example.com`,
): Promise<SignedUpUser> {
  const http = request(app.getHttpServer());
  const registered = await http
    .post('/v1/auth/register')
    .send({ email, password: TEST_PASSWORD })
    .expect(201);
  const session = await http
    .post('/v1/auth/login')
    .send({ email, password: TEST_PASSWORD })
    .expect(200);
  const { accessToken, refreshToken } = session.body as SignedUpUser;
  return { accessToken, refreshToken, userId: (registered.body as { id: string }).id };
}
