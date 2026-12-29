import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { TemporarilyUnavailableError } from '../application/unit-of-work.js';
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

const TRY_AGAIN: Problem = {
  status: 503,
  code: codeFor(503),
  detail: 'The service is temporarily unavailable, try again later',
};
// The request already waited for seconds, so whatever it waited for is unlikely to be free at once.
const RETRY_AFTER_SECONDS = 5;

// The message of a library is never sent: V8 quotes the input it could not parse, so malformed JSON
// would echo a password or a token. Errors of the body parser carry one of these types.
const BODY_ERROR_DETAILS: Record<string, string> = {
  'entity.parse.failed': 'The request body is not valid JSON',
  'entity.too.large': 'The request body is too large',
  'encoding.unsupported': 'The content encoding of the request body is not supported',
  'charset.unsupported': 'The charset of the request body is not supported',
  'request.size.invalid': 'The request body does not match its Content-Length',
  'request.aborted': 'The request was aborted',
  'stream.error': 'The request body could not be read',
};

function libraryProblem(status: number, error: Error & { type?: unknown }): Problem {
  const known = typeof error.type === 'string' ? BODY_ERROR_DETAILS[error.type] : undefined;
  return { status, code: codeFor(status), detail: known ?? titleFor(status) };
}

// Middleware raises plain errors that carry a status instead of an HttpException. Only
// `expose === true` marks the status as meant for the client: the error of an upstream SDK can also
// carry a 4xx status, and that one is our failure, not the client's.
function statusOfHttpError(error: Error): number | undefined {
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
  if (exception instanceof TemporarilyUnavailableError) return TRY_AGAIN;
  // Nest's own answer to an unknown route repeats the URL, with whatever its query string holds.
  if (exception instanceof NotFoundException && /^Cannot [A-Z-]+ /.test(exception.message)) {
    return { status: 404, code: codeFor(404), detail: 'This route does not exist' };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const { cause } = exception;
    // Nest's adapter hands a library error over like this: its message, with the error as cause.
    if (status < 500 && cause instanceof Error && cause.message === exception.message) {
      return libraryProblem(status, cause);
    }
    // A 5xx message is for the log: it is often written about the failing dependency.
    const detail = status >= 500 ? UNEXPECTED.detail : exception.message;
    return { status, code: codeFor(status), detail };
  }
  if (!(exception instanceof Error)) return UNEXPECTED;
  const status = statusOfHttpError(exception);
  return status === undefined ? UNEXPECTED : libraryProblem(status, exception);
}

/**
 * The single exit for errors: everything leaves the API as RFC 9457 problem+json. Registered as a
 * global filter, it also sees errors that Nest's router never did (body parser, unknown routes).
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly logger: Pick<LoggerService, 'error' | 'warn'>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const req = host.switchToHttp().getRequest<{ log?: unknown }>();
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
    } else if (req.log === undefined) {
      // Refused before the request logger ran (the body parser does this), so this is its only line.
      this.logger.warn({ requestId, status: problem.status, code: problem.code });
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
    // RFC 9110 requires a 401 to name the scheme that would be accepted.
    if (problem.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
    if (problem === TRY_AGAIN) res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    res.end(JSON.stringify(body));
  }
}
