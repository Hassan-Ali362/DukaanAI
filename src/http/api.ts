import { timingSafeEqual, randomUUID } from 'node:crypto';
import { dashboardCanWrite, dashboardRoleFromToken, type DashboardRole } from '../auth.ts';
import { createRateLimiter, isJsonContentType } from '../security.ts';
import { core } from './core';

type Core = Awaited<ReturnType<typeof core>>;
export type ApiContext = Core & { request: Request; url: URL; role: DashboardRole; businessId: string; idempotencyKey: string };

const publicLimiter = createRateLimiter(120, 60_000);
const apiLimiter = createRateLimiter(100, 60_000);
// Brute-force protection: 10 rejected tokens per minute per client.
const authFailureLimiter = createRateLimiter(10, 60_000);

export function json(status: number, value: unknown): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}
export function equals(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8'); const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
export function clientKey(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}
export function tooMany(retryAfter: number): Response {
  const response = json(429, { error: 'Too many requests.' });
  response.headers.set('Retry-After', String(retryAfter));
  return response;
}
/** Returns a 429 response when the client is over the limit, otherwise counts the request. */
export function limited(request: Request, kind: 'public' | 'admin'): Response | undefined {
  const limiter = kind === 'public' ? publicLimiter : apiLimiter;
  const key = clientKey(request); const retryAfter = limiter.blockedFor(key);
  if (retryAfter) return tooMany(retryAfter);
  limiter.record(key);
}
export async function readBody(request: Request, max = 1_000_000): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of (request.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw Object.assign(new Error('Request body too large.'), { status: 413 });
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
export function parseJson(raw: Buffer): unknown {
  try { return JSON.parse(raw.toString('utf8')); }
  catch { throw Object.assign(new Error('Malformed JSON.'), { status: 400 }); }
}
export async function body(request: Request, max?: number): Promise<unknown> {
  return parseJson(await readBody(request, max));
}
export function failure(error: unknown, path: string): Response {
  if (error && typeof error === 'object' && 'issues' in error) return json(400, { error: 'Request validation failed.' });
  if (error && typeof error === 'object' && 'status' in error) return json(Number((error as { status: number }).status), { error: error instanceof Error ? error.message : 'Request failed.' });
  if (error instanceof Error && error.name === 'UserClarification') return json(422, { error: error.message });
  console.error(JSON.stringify({ level: 'error', event: 'http_request_failed', path, errorType: error instanceof Error ? error.name : 'UnknownError' }));
  return json(500, { error: 'The request could not be completed.' });
}

/** Wraps a Route Handler with rate limiting, token authentication, role checks and uniform errors. */
export function api<P = Record<string, never>>(handler: (context: ApiContext, params: P) => Promise<Response>) {
  return async (request: Request, segment: { params: Promise<P> }): Promise<Response> => {
    const url = new URL(request.url);
    try {
      const overLimit = limited(request, 'admin');
      if (overLimit) return overLimit;
      const lockedFor = authFailureLimiter.blockedFor(clientKey(request));
      if (lockedFor) return tooMany(lockedFor);
      const services = await core();
      const header = request.headers.get('authorization');
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      const role = dashboardRoleFromToken(token, services.config.ADMIN_API_TOKEN, services.config.ADMIN_VIEWER_TOKEN || undefined);
      if (!role) { authFailureLimiter.record(clientKey(request)); return json(401, { error: 'Authentication required.' }); }
      if (!dashboardCanWrite(role) && request.method !== 'GET') return json(403, { error: 'This dashboard token has read-only access.' });
      if ((request.method === 'POST' || request.method === 'PATCH') && !isJsonContentType(request.headers.get('content-type'))) {
        return json(415, { error: 'Content-Type must be application/json.' });
      }
      return await handler({
        ...services, request, url, role, businessId: services.config.ADMIN_BUSINESS_ID,
        idempotencyKey: request.headers.get('idempotency-key') ?? randomUUID()
      }, await segment.params);
    } catch (error) { return failure(error, url.pathname); }
  };
}
