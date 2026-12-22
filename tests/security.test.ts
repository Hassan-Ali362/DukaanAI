import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter,isDecodablePath,isJsonContentType,contentSecurityPolicy } from '../src/security.ts';

test('rate limiter blocks after the allowance and recovers after the window',()=>{
  const limiter=createRateLimiter(3,1000);
  for(let i=0;i<3;i++){assert.equal(limiter.blockedFor('a',0),0);limiter.record('a',0);}
  assert.equal(limiter.blockedFor('a',10),1);
  assert.equal(limiter.blockedFor('b',10),0);
  assert.equal(limiter.blockedFor('a',1001),0);
});

test('malformed path encoding is detected',()=>{
  assert.equal(isDecodablePath('/api/products/a%20b'),true);
  assert.equal(isDecodablePath('/api/products/%E0'),false);
});

test('only JSON content types are accepted',()=>{
  assert.equal(isJsonContentType('application/json'),true);
  assert.equal(isJsonContentType('Application/JSON; charset=utf-8'),true);
  assert.equal(isJsonContentType('text/plain'),false);
  assert.equal(isJsonContentType(undefined),false);
});

test('the CSP carries the request nonce and blocks plugins and framing',()=>{
  const csp=contentSecurityPolicy('abc');
  assert.match(csp,/script-src 'self' 'nonce-abc' 'strict-dynamic'/);
  assert.match(csp,/object-src 'none'/);
  assert.match(csp,/frame-ancestors 'none'/);
  assert.doesNotMatch(csp,/unsafe-/);
});
