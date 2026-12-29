import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TemporarilyUnavailableError } from '../../../../src/shared/application/unit-of-work.js';
import { DomainError, type ErrorKind } from '../../../../src/shared/domain/domain-error.js';
import { ProblemDetailsFilter } from '../../../../src/shared/http/problem-details.filter.js';
import { RequestValidationError } from '../../../../src/shared/http/zod-types.js';

class SampleError extends DomainError {
  readonly code = 'SAMPLE_FAILED';
  constructor(
    readonly kind: ErrorKind,
    message = 'Sample failed',
  ) {
    super(message);
  }
}

const REQUEST_ID = 'req-1234567890';

interface Sent {
  status: number;
  contentType: string | undefined;
  body: Record<string, unknown>;
  raw: string;
}

describe('ProblemDetailsFilter', () => {
  const logger = { error: vi.fn(), warn: vi.fn() };
  let filter: ProblemDetailsFilter;

  beforeEach(() => {
    logger.error.mockReset();
    logger.warn.mockReset();
    filter = new ProblemDetailsFilter(logger);
  });

  let lastRes: ServerResponse;

  function respondTo(
    exception: unknown,
    { headersSent = false, log }: { headersSent?: boolean; log?: object } = {},
  ): Sent | undefined {
    const req = Object.assign(new IncomingMessage(new Socket()), log === undefined ? {} : { log });
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    lastRes = res;
    res.setHeader('X-Request-Id', REQUEST_ID);
    if (headersSent) res.flushHeaders();
    let raw: string | undefined;
    vi.spyOn(res, 'end').mockImplementation((chunk: unknown) => {
      raw = String(chunk);
      return res;
    });
    filter.catch(exception, new ExecutionContextHost([req, res]));
    if (raw === undefined) return undefined;
    return {
      status: res.statusCode,
      contentType: res.getHeader('content-type') as string | undefined,
      body: JSON.parse(raw) as Record<string, unknown>,
      raw,
    };
  }

  it.each<[ErrorKind, number, string]>([
    ['validation', 400, 'Bad Request'],
    ['unauthenticated', 401, 'Unauthorized'],
    ['forbidden', 403, 'Forbidden'],
    ['not_found', 404, 'Not Found'],
    ['conflict', 409, 'Conflict'],
    ['rule_violation', 422, 'Unprocessable Entity'],
  ])('maps a %s domain error to %i', (kind, status, title) => {
    const sent = respondTo(new SampleError(kind, 'Something specific'));

    expect(sent?.status).toBe(status);
    expect(sent?.contentType).toBe('application/problem+json; charset=utf-8');
    expect(sent?.body).toEqual({
      type: 'about:blank',
      title,
      status,
      code: 'SAMPLE_FAILED',
      detail: 'Something specific',
      requestId: REQUEST_ID,
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reports request validation as VALIDATION_FAILED with one entry per issue', () => {
    const sent = respondTo(
      new RequestValidationError([
        { path: 'email', message: 'Invalid email address' },
        { path: '', message: 'Unrecognized key: "extra"' },
      ]),
    );

    expect(sent?.status).toBe(400);
    expect(sent?.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      title: 'Bad Request',
      detail: 'Request validation failed',
      requestId: REQUEST_ID,
      errors: [
        { path: 'email', message: 'Invalid email address' },
        { path: '', message: 'Unrecognized key: "extra"' },
      ],
    });
  });

  it('maps Nest HttpExceptions to the same shape', () => {
    expect(respondTo(new NotFoundException('No such report'))?.body).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      detail: 'No such report',
      requestId: REQUEST_ID,
    });
    expect(respondTo(new ForbiddenException())?.body).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(respondTo(new HttpException('Slow down', 429))?.body).toMatchObject({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
      detail: 'Slow down',
    });
  });

  it.each(['Cannot GET /nope?token=hunter2', 'Cannot M-SEARCH http://ana:hunter2@host/nope'])(
    'answers a route that does not exist with a fixed detail, not with "%s"',
    (message) => {
      const sent = respondTo(new NotFoundException(message));
      expect(sent?.body).toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
        detail: 'This route does not exist',
      });
      expect(sent?.raw).not.toContain('hunter2');
    },
  );

  // The body parser runs before the request logger, so nothing else would log its refusals.
  it('logs a refusal of a request that never reached the request logger', () => {
    respondTo(
      Object.assign(new Error('echo: hunter2'), {
        status: 400,
        expose: true,
        type: 'entity.parse.failed',
        body: 'hunter2',
      }),
    );
    expect(logger.warn.mock.calls).toEqual([
      [{ requestId: REQUEST_ID, status: 400, code: 'BAD_REQUEST' }],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('leaves the line to the request logger when there is one, and a 5xx to the error line', () => {
    respondTo(new SampleError('conflict'), { log: {} });
    respondTo(new Error('boom'));
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  // The message of a library may quote the request, so only the status and the type are used. Nest's
  // adapter hands such an error over inside an HttpException that repeats its message.
  describe.each<[string, (error: Error, status: number) => unknown]>([
    ['as it was raised', (error) => error],
    [
      'wrapped by the adapter',
      (error, status) => new HttpException(error.message, status, { cause: error }),
    ],
  ])('an error of the body parser, %s', (_name, wrap) => {
    const parserError = (status: number, type?: string): unknown =>
      wrap(
        Object.assign(new Error('echo: hunter2'), {
          status,
          statusCode: status,
          expose: true,
          type,
        }),
        status,
      );

    it.each([
      [400, 'entity.parse.failed', 'BAD_REQUEST', 'The request body is not valid JSON'],
      [413, 'entity.too.large', 'PAYLOAD_TOO_LARGE', 'The request body is too large'],
      [400, 'request.aborted', 'BAD_REQUEST', 'The request was aborted'],
      [400, 'something.new', 'BAD_REQUEST', 'Bad Request'],
      [415, undefined, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported Media Type'],
    ])('%i %s gets a fixed detail', (status, type, code, detail) => {
      const sent = respondTo(parserError(status, type));
      expect(sent?.body).toMatchObject({ status, code, detail });
      expect(sent?.raw).not.toContain('hunter2');
    });
  });

  it('keeps the message of an HttpException written by the application, whatever its cause', () => {
    const exception = new HttpException('Written for the client', 400, {
      cause: new Error('internal'),
    });
    expect(respondTo(exception)?.body).toMatchObject({ detail: 'Written for the client' });
  });

  it('tells the client how to authenticate on a 401, and only there', () => {
    respondTo(new SampleError('unauthenticated'));
    expect(lastRes.getHeader('www-authenticate')).toBe('Bearer');
    respondTo(new SampleError('forbidden'));
    expect(lastRes.getHeader('www-authenticate')).toBeUndefined();
  });

  it('answers 500 INTERNAL_ERROR for an unknown error, logs the cause and hides it from the client', () => {
    const cause = new Error('connect ECONNREFUSED db.internal:5432 password=hunter2');
    const sent = respondTo(cause);

    expect(sent?.status).toBe(500);
    expect(sent?.body).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
      detail: 'Unexpected error',
      requestId: REQUEST_ID,
    });
    expect(sent?.raw).not.toContain('hunter2');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: cause, requestId: REQUEST_ID }),
    );
  });

  it('answers 503 with Retry-After when the work can be tried again, and logs the cause', () => {
    const error = new TemporarilyUnavailableError(new Error('lock on db.internal hunter2'));
    const sent = respondTo(error);

    expect(sent?.status).toBe(503);
    expect(sent?.body).toEqual({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      detail: 'The service is temporarily unavailable, try again later',
      requestId: REQUEST_ID,
    });
    expect(lastRes.getHeader('retry-after')).toBe('5');
    expect(logger.error).toHaveBeenCalledWith({ err: error, requestId: REQUEST_ID });

    // Only there: for another failure nothing says that trying again would help.
    respondTo(new HttpException('down', 503));
    expect(lastRes.getHeader('retry-after')).toBeUndefined();
    respondTo(new Error('boom'));
    expect(lastRes.getHeader('retry-after')).toBeUndefined();
  });

  it('treats a thrown non-error value as unknown too', () => {
    expect(respondTo('boom')?.body).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });

  it('logs the error and destroys a response that already started, instead of dropping it', () => {
    const cause = new Error('failed mid-stream');
    const destroy = vi.spyOn(ServerResponse.prototype, 'destroy');

    expect(respondTo(cause, { headersSent: true })).toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: cause, requestId: REQUEST_ID }),
    );
    expect(lastRes.destroyed).toBe(true);
    destroy.mockRestore();
  });

  it('does not destroy a response that was already completely sent', () => {
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    res.setHeader('X-Request-Id', REQUEST_ID);
    res.flushHeaders();
    Object.defineProperty(res, 'writableEnded', { value: true });

    filter.catch(
      new SampleError('conflict'),
      new ExecutionContextHost([new IncomingMessage(new Socket()), res]),
    );

    expect(res.destroyed).toBe(false);
    expect(logger.error).toHaveBeenCalled();
  });

  it('does not trust a status carried by an error that is not marked as safe to expose', () => {
    const upstream = Object.assign(new Error('Stripe key sk_live_123 rejected'), {
      status: 401,
      statusCode: 401,
    });
    const exposeFalse = Object.assign(new Error('internal'), { status: 400, expose: false });
    const sent = respondTo(upstream);

    expect(sent?.status).toBe(500);
    expect(sent?.body).toMatchObject({ code: 'INTERNAL_ERROR', detail: 'Unexpected error' });
    expect(sent?.raw).not.toContain('sk_live_123');
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: upstream }));
    expect(respondTo(exposeFalse)?.status).toBe(500);
  });

  it('hides the message of an HttpException with status 500 or above and logs it', () => {
    const cause = new HttpException('database password=hunter2', 503);
    const sent = respondTo(cause);

    expect(sent?.status).toBe(503);
    expect(sent?.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', detail: 'Unexpected error' });
    expect(sent?.raw).not.toContain('hunter2');
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: cause }));
  });
});
