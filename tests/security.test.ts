import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRateLimiter,decodePathSegment,isJsonContentType,securityHeaders } from '../src/security.ts';

test('rate limiter blocks after the allowance and recovers after the window',()=>{
  const limiter=createRateLimiter(3,1000);
  for(let i=0;i<3;i++){assert.equal(limiter.blockedFor('a',0),0);limiter.record('a',0);}
  assert.equal(limiter.blockedFor('a',10),1);
  assert.equal(limiter.blockedFor('b',10),0);
  assert.equal(limiter.blockedFor('a',1001),0);
});

test('malformed path segments are a 400, not a server error',()=>{
  assert.equal(decodePathSegment('a%20b'),'a b');
  assert.throws(()=>decodePathSegment('%E0'),(error:any)=>error.status===400);
});

test('only JSON content types are accepted',()=>{
  assert.equal(isJsonContentType('application/json'),true);
  assert.equal(isJsonContentType('Application/JSON; charset=utf-8'),true);
  assert.equal(isJsonContentType('text/plain'),false);
  assert.equal(isJsonContentType(undefined),false);
});

test('static hosting headers match the server headers',async()=>{
  const vercel=JSON.parse(await readFile('vercel.json','utf8'));
  const hosted=Object.fromEntries(vercel.headers[0].headers.map((h:{key:string;value:string})=>[h.key,h.value]));
  assert.deepEqual(hosted,securityHeaders);
});
