import { marketplaceSecurityHeaders } from '../http/security-headers';
import { readMaintenanceWindow } from './runtime-controls';

const openPaths = new Set([
  '/login', '/security', '/auth/continue', '/forgot-password', '/reset-password',
  '/recover-account', '/staff-access-denied', '/health', '/health/live',
  '/robots.txt', '/icon.png', '/favicon.ico',
  '/api/auth/login', '/api/auth/logout', '/api/auth/password-reset/request',
  '/api/auth/password-reset/complete', '/api/auth/email-code/request', '/api/auth/email-code/verify',
]);
const openPrefixes = ['/admin', '/api/admin', '/api/security', '/api/jobs', '/api/webhooks', '/brand', '/_next'];
const nepalTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kathmandu',
});

export async function maintenanceResponse(db: D1Database, request: Request, path: string, now = Date.now()): Promise<Response | null> {
  const pagePath = path.replace(/\.rsc$/, '').replace(/\/$/, '') || '/';
  if (openPaths.has(pagePath) || openPrefixes.some(prefix => pagePath === prefix || pagePath.startsWith(prefix + '/')))
    return null;

  let endsAt: number | null = null;
  try {
    const { value } = await readMaintenanceWindow(db);
    if (!value || value.startsAt > now || value.endsAt <= now) return null;
    endsAt = value.endsAt;
  } catch {
    // Public writes stay paused if we cannot tell whether the window is active.
  }

  const html = (request.method === 'GET' || request.method === 'HEAD') && !path.endsWith('.rsc') &&
    !pagePath.startsWith('/api/') && request.headers.get('accept')?.includes('text/html');
  const headers = {
    ...marketplaceSecurityHeaders,
    'Cache-Control': 'no-store',
    'Retry-After': String(endsAt ? Math.max(1, Math.ceil((endsAt - now) / 1000)) : 60),
    'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json',
  };
  const title = endsAt ? 'Hastabazaar is being updated' : 'Hastabazaar is temporarily unavailable';
  const message = endsAt ? 'Shopping and Seller Studio will reopen when the maintenance window ends.' : 'Please try again in a moment.';
  const body = html
    ? `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f1e8;color:#14213d;font:16px/1.6 system-ui,sans-serif;padding:1rem;box-sizing:border-box}main{max-width:36rem;padding:clamp(1.5rem,6vw,3rem);border:1px solid #e4daca;background:white;border-radius:1rem}h1{font:700 clamp(1.8rem,6vw,2.75rem)/1.15 Georgia,serif;margin:1rem 0}img{max-width:100%;height:auto}p{margin:.75rem 0}a{display:inline-flex;align-items:center;min-height:44px;color:#a8232e;font-weight:600}</style></head>
<body><main><img src="/brand/hastabazaar-logo-lockup-640.png" width="200" alt="Hastabazaar"><h1>${title}</h1><p>${message}</p>
${endsAt ? `<p>Expected reopening <strong>${nepalTime.format(endsAt)} Nepal time</strong>.</p>` : ''}
<a href="/">Try again</a></main></body></html>`
    : JSON.stringify({ error: message, code: endsAt ? 'MAINTENANCE' : 'TEMPORARILY_UNAVAILABLE', ...(endsAt ? { endsAt } : {}) });
  return new Response(request.method === 'HEAD' ? null : body, { status: 503, headers });
}
