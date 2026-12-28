import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { DomainError } from '../domain/domain-error.js';
import {
  KIND_STATUS,
  PROBLEM_CONTENT_TYPE,
  type ProblemDetails,
  codeFor,
  titleFor,
} from './problem-details.js';
import { requestIdOf } from './request-id.js';
import { RequestValidationError } from './zod-types.js';

type Problem = Pick<ProblemDetails, 'status' | 'code' | 'detail' | 'errors'>;

const UNEXPECTED: Problem = { status: 500, code: 'INTERNAL_ERROR', detail: 'Unexpected error' };

// body-parser and similar middleware raise plain errors that carry a status instead of an HttpException.
// Only `expose === true` marks the message as written for the client: an upstream SDK error can
// also carry a 4xx status, and its message may name keys or hosts.
function statusOfHttpError(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const { status, statusCode, expose } = error as Error & Record<string, unknown>;
  const value = statusCode ?? status;
  if (expose !== true || typeof value !== 'number' || value < 400 || value > 499) return undefined;
  return value;
}

function toProblem(exception: unknown): Problem {
  if (exception instanceof DomainError) {
    return { status: KIND_STATUS[exception.kind], code: exception.code, detail: exception.message };
  }
  if (exception instanceof RequestValidationError) {
    return {
      status: 400,
      code: 'VALIDATION_FAILED',
      detail: exception.message,
      errors: [...exception.issues],
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    // A 5xx message is for the log: it is often written about the failing dependency.
    const detail = status >= 500 ? UNEXPECTED.detail : exception.message;
    return { status, code: codeFor(status), detail };
  }
  const status = statusOfHttpError(exception);
  if (status !== undefined && exception instanceof Error) {
    return { status, code: codeFor(status), detail: exception.message };
  }
  return UNEXPECTED;
}

/**
 * The single exit for errors: everything leaves the API as RFC 9457 problem+json. Registered as a
 * global filter, it also sees errors that Nest's router never did (body parser, unknown routes).
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly logger: Pick<LoggerService, 'error'>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<ServerResponse>();
    const requestId = requestIdOf(res);
    if (res.headersSent) {
      // Too late for a problem body. Keep the error, and cut a half-written response so the
      // client does not take a truncated body for a complete one.
      this.logger.error({ err: exception, requestId });
      if (!res.writableEnded) res.destroy();
      return;
    }

    const problem = toProblem(exception);
    if (problem === UNEXPECTED || problem.status >= 500) {
      // The cause goes to the log only: it may hold hostnames, SQL or secrets.
      this.logger.error({ err: exception, requestId });
    }

    const body: ProblemDetails = {
      type: 'about:blank',
      title: titleFor(problem.status),
      status: problem.status,
      code: problem.code,
      detail: problem.detail,
      requestId,
      ...(problem.errors ? { errors: problem.errors } : {}),
    };
    res.statusCode = problem.status;
    res.setHeader('Content-Type', PROBLEM_CONTENT_TYPE);
    res.end(JSON.stringify(body));
  }
}
