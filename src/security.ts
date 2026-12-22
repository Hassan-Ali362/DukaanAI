// Security helpers shared by next.config, the proxy and the Route Handlers.

/** Static headers, sent on every response by next.config. */
export const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' }
];

/** Nonce-based policy: only scripts carrying this request's nonce may run. */
export function contentSecurityPolicy(nonce: string, dev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
    "img-src 'self' data:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

/** Fixed-window counter. State is per server instance. */
export function createRateLimiter(max: number, windowMs: number, maxKeys = 10_000) {
  const hits = new Map<string, { count: number; until: number }>();
  function current(key: string, now: number) {
    const entry = hits.get(key);
    return entry && entry.until > now ? entry : undefined;
  }
  return {
    /** Seconds left if the key has used up its allowance, otherwise 0. Does not count. */
    blockedFor(key: string, now = Date.now()): number {
      const entry = current(key, now);
      return entry && entry.count >= max ? Math.ceil((entry.until - now) / 1000) : 0;
    },
    record(key: string, now = Date.now()): void {
      const entry = current(key, now);
      if (entry) { entry.count += 1; return; }
      if (hits.size >= maxKeys) hits.clear();
      hits.set(key, { count: 1, until: now + windowMs });
    }
  };
}

/** True when a URL path can be percent-decoded; "%E0" cannot. */
export function isDecodablePath(path: string): boolean {
  try { decodeURIComponent(path); return true; }
  catch { return false; }
}

export function isJsonContentType(header: string | null | undefined): boolean {
  return (header ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
}
