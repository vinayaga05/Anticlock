import type { MiddlewareHandler } from 'hono';

/** Legacy edition headers no longer limit the available service catalog. */
export const personalPlayEdition: MiddlewareHandler = async (_c, next) => {
  await next();
};
