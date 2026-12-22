import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, isDecodablePath } from './security';

export function proxy(request: NextRequest) {
  // A malformed path is the client's mistake: answer 400 instead of letting it become a 500.
  if (!isDecodablePath(request.nextUrl.pathname)) {
    return NextResponse.json({ error: 'Invalid path.' }, { status: 400 });
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp); // Next.js reads the nonce from here
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
