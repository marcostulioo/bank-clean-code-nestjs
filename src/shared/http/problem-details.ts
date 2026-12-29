import { STATUS_CODES } from 'node:http';
import type { ErrorKind } from '../domain/domain-error.js';

/** RFC 9457 problem details, plus the stable `code` and the `requestId` of this API. */
export interface ProblemDetails {
  type: 'about:blank';
  title: string;
  status: number;
  code: string;
  detail: string;
  requestId: string;
  errors?: ProblemIssue[];
}

export interface ProblemIssue {
  path: string;
  message: string;
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

export const KIND_STATUS: Record<ErrorKind, number> = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rule_violation: 422,
};

// Fixed (not read from node:http) so titles and codes do not change when Node renames a phrase.
const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export function titleFor(status: number): string {
  return TITLES[status] ?? STATUS_CODES[status] ?? 'Error';
}

/** `Too Many Requests` becomes `TOO_MANY_REQUESTS`. */
export function codeFor(status: number): string {
  return titleFor(status)
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]+/g, '_');
}
