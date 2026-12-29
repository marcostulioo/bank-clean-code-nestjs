import { z } from 'zod';
import { Email } from '../domain/email.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../domain/password-policy.js';

// The rules live in the domain; these schemas apply them early so the client gets the field name.
const email = z
  .string()
  .refine((value) => Email.isValid(value), 'must be a valid email address')
  .meta({ format: 'email', example: 'ana@example.com' });

export const registerSchema = z.strictObject({
  email,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const loginSchema = z.strictObject({
  email,
  // No minimum: a short password is a wrong one, answered like any other.
  password: z.string().max(PASSWORD_MAX_LENGTH),
});

export const refreshTokenSchema = z.strictObject({ refreshToken: z.string().min(1).max(256) });

export const userResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  createdAt: z.iso.datetime(),
});

export const sessionResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresInSeconds: z.int().positive(),
  tokenType: z.literal('Bearer'),
});

export type RegisterBody = z.infer<typeof registerSchema>;
export type LoginBody = z.infer<typeof loginSchema>;
export type RefreshTokenBody = z.infer<typeof refreshTokenSchema>;
export type UserResponse = z.infer<typeof userResponseSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
