import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { ProblemIssue } from './problem-details.js';

/** Thrown by the validation pipe; the problem-details filter turns it into VALIDATION_FAILED. */
export class RequestValidationError extends Error {
  constructor(readonly issues: readonly ProblemIssue[]) {
    super('Request validation failed');
    this.name = 'RequestValidationError';
  }
}

/**
 * Validates `@Body({ schema })`, `@Query({ schema })` and `@Param('id', { schema })` against a Zod
 * schema (Zod implements Standard Schema). Nest's own pipe flattens issues into strings; this one
 * keeps each path and message apart so the client can attach them to form fields.
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new RequestValidationError(
        issues.map((issue) => ({
          path: (issue.path ?? [])
            .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
            .join('.'),
          message: issue.message,
        })),
      ),
  });
}
