// On a long-running server (not Vercel) keep the background queue worker polling.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL) return;
  if (!process.env.DATABASE_URL) return;
  const { core } = await import('./http/core');
  try { (await core()).startWorker(); }
  catch { console.error(JSON.stringify({ level: 'error', event: 'worker_not_started' })); }
}
