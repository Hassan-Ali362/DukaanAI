import { dashboardRoleFromToken } from '@/auth';
import { json } from '@/http/api';
import { core } from '@/http/core';

export async function GET(request: Request) {
  try {
    const { databaseReady, whatsapp, config } = await core();
    const ready = await databaseReady(); const status = ready ? 'ok' : 'degraded';
    // Public callers only learn up/down; integration details need a dashboard token.
    const header = request.headers.get('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!dashboardRoleFromToken(token, config.ADMIN_API_TOKEN, config.ADMIN_VIEWER_TOKEN || undefined)) return json(ready ? 200 : 503, { status });
    return json(ready ? 200 : 503, { status, database: ready ? 'ready' : 'unavailable', whatsapp: await whatsapp.health(), appMode: config.APP_MODE });
  } catch { return json(503, { status: 'degraded' }); }
}
