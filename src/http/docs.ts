import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function apiDocument(): Promise<Response> {
  const markdown = await readFile(resolve(process.cwd(), 'docs/API.md'), 'utf8');
  return new Response(markdown, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' } });
}
