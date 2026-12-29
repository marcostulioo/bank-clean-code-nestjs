import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  DocumentBuilder,
  type OpenAPIObject,
  type ResponseObject,
  type SchemaObject,
  SwaggerModule,
} from '@nestjs/swagger';
import type { AppConfig } from '../config/app-config.js';
import type { ProblemDetails } from './problem-details.js';

// Shown under every route, so it is an error that almost any of them can answer.
const PROBLEM_EXAMPLE: ProblemDetails = {
  type: 'about:blank',
  title: 'Too Many Requests',
  status: 429,
  code: 'TOO_MANY_REQUESTS',
  detail: 'Too many requests, try again later',
  requestId: '2f1c8a54-6f0e-4b43-9d0a-51b7c3e0a9d2',
};

const PROBLEM_SCHEMA: SchemaObject = {
  type: 'object',
  description: 'RFC 9457 problem details',
  required: ['type', 'title', 'status', 'code', 'detail', 'requestId'],
  properties: {
    type: { type: 'string', enum: ['about:blank'] },
    title: { type: 'string', description: 'The name of the status' },
    status: { type: 'integer', minimum: 400, maximum: 599 },
    code: { type: 'string', description: 'Stable: switch on this, not on the text of `detail`' },
    detail: { type: 'string' },
    requestId: { type: 'string', description: 'Also in X-Request-Id and in the log' },
    errors: {
      type: 'array',
      description: 'Only with the code VALIDATION_FAILED',
      items: {
        type: 'object',
        required: ['path', 'message'],
        properties: { path: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
  example: PROBLEM_EXAMPLE,
};

const PROBLEM_RESPONSE: ResponseObject = {
  description: 'Any error',
  content: {
    'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } },
  },
};

const METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
  'query',
] as const;

// Added to the finished document and not by a decorator, so a new route cannot forget it.
function documentErrors(document: OpenAPIObject): void {
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, ProblemDetails: PROBLEM_SCHEMA },
  };
  for (const item of Object.values(document.paths)) {
    for (const method of METHODS) {
      const operation = item[method];
      if (operation) operation.responses = { default: PROBLEM_RESPONSE, ...operation.responses };
    }
  }
}

/** Serves `/docs` and `/docs-json`. Off in production by default: it maps the whole API for an attacker. */
export function setupOpenApi(app: NestNodeApplication, config: AppConfig): void {
  if (!config.openApiEnabled) return;
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('Bank API').setVersion('2.0.0').addBearerAuth().build(),
  );
  documentErrors(document);
  SwaggerModule.setup('docs', app, document);
}
