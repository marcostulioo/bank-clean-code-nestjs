import { RequestMethod, VERSION_NEUTRAL } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, VERSION_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';

export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** As a client calls it, parameters included: `/v1/accounts/:id`. */
  path: string;
}

const METHODS: Partial<Record<RequestMethod, Route['method']>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.DELETE]: 'delete',
};

const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

/**
 * Every controller route Nest registered, read from the metadata the router itself uses. The
 * OpenAPI document is not enough: `@ApiExcludeEndpoint()` hides a route from it, not from callers.
 * The app must import `DiscoveryModule`.
 */
export function registeredRoutes(app: NestNodeApplication): Route[] {
  const scanner = new MetadataScanner();
  return app
    .get(DiscoveryService)
    .getControllers()
    .flatMap(({ metatype }) => {
      if (typeof metatype !== 'function') return [];
      const prototype = metatype.prototype as Record<string, object>;
      const read = (key: string, target: object): unknown => Reflect.getMetadata(key, target);
      const bases = list(read(PATH_METADATA, metatype) as string | string[]);
      return scanner.getAllMethodNames(prototype).flatMap((name) => {
        const handler = prototype[name];
        const verb = handler && (read(METHOD_METADATA, handler) as RequestMethod | undefined);
        if (handler === undefined || verb === undefined) return [];
        const method = METHODS[verb];
        // Failing beats skipping: a route left out here would never be checked.
        if (method === undefined) throw new Error(`Unsupported method on ${metatype.name}.${name}`);
        const version = (read(VERSION_METADATA, handler) ??
          read(VERSION_METADATA, metatype) ??
          '1') as string | typeof VERSION_NEUTRAL;
        const prefix = version === VERSION_NEUTRAL ? '' : `v${version}`;
        return bases.flatMap((base) =>
          list(read(PATH_METADATA, handler) as string | string[]).map((path) => ({
            method,
            path: `/${[prefix, base, path]
              .flatMap((part) => part.split('/'))
              .filter(Boolean)
              .join('/')}`,
          })),
        );
      });
    });
}
