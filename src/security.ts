// Small, dependency-free security helpers used by the HTTP server.

export const securityHeaders: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()'
};

/** Fixed-window counter. State is per process, so it is not shared between instances. */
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
    /** Records one event for the key. */
    record(key: string, now = Date.now()): void {
      const entry = current(key, now);
      if (entry) { entry.count += 1; return; }
      if (hits.size >= maxKeys) hits.clear(); // keep memory bounded under a flood of keys
      hits.set(key, { count: 1, until: now + windowMs });
    }
  };
}

/** decodeURIComponent throws URIError on input such as "%E0"; that is a client error, not a 500. */
export function decodePathSegment(value: string): string {
  try { return decodeURIComponent(value); }
  catch { throw Object.assign(new Error('Invalid path.'), { status: 400 }); }
}

export function isJsonContentType(header: string | undefined): boolean {
  return (header ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
}
