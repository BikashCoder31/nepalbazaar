import { env } from 'cloudflare:workers';
import { CustomerAuthorizationError, requireExistingCustomerApi } from '@/lib/auth/customer';
import { requireDatabase } from '@/lib/db/d1';
import { readBoundedBody } from '@/lib/http/bounded-body';
import { consumePublicRequestRateLimit, rateLimitJson } from '@/lib/http/rate-limit';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { checkoutFonepay, paymentClient } from '@/lib/payments/fonepay-service';
import {closeUnpaidFonepay} from '@/lib/payments/manual-payment-lifecycle';
import { retryFonepay, checkFonepayPayment, readFonepayIntent, requestFonepayQr } from '@/lib/payments/fonepay-checkout-orders';
import { FonepayCheckoutError } from '@/lib/payments/fonepay-checkout-v2';
import { recoverCompanyQr } from '@/lib/payments/fonepay-company-recovery';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ orderNumber: string }> }) {
  if (!isTrustedMutationRequest(request) || !request.headers.get('origin')) return new Response(null, { status: 403 });
  let viewer;
  try { viewer = await requireExistingCustomerApi(); }
  catch (error) {
    if (error instanceof CustomerAuthorizationError) return new Response(null, { status: error.status });
    throw error;
  }
  const { orderNumber } = await params;
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(orderNumber)) return new Response(null, { status: 404 });
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const config = checkoutFonepay(db,viewer.userId,true);
  if (!config) return new Response(null, {status:404});
  const limit = await consumePublicRequestRateLimit(db, request, { scope: 'fonepay-pilot', limit: 12, windowMs: 60_000 });
  if (!limit.allowed) return rateLimitJson(limit);
  const intent=await readFonepayIntent(db,config,orderNumber);
  if (!intent) return new Response(null, { status: 404 });

  const location = `/account/fonepay/${encodeURIComponent(orderNumber)}`;
  const polling = request.headers.get('accept') === 'application/json';
  const back = (notice?: 'pending' | 'verify' | 'unavailable') => polling ?
    Response.json({status: notice === 'verify' ? 'review' : notice ?? 'paid'},{headers:{'cache-control':'no-store'}}) :
    new Response(null, {
    status: 303, headers: { location: notice ? `${location}?notice=${notice}` : location, 'cache-control': 'no-store' },
  });
  let form;
  try {
    form = new URLSearchParams(new TextDecoder().decode(await readBoundedBody(request, 256)));
  } catch { return new Response(null, { status: 400 }); }
  const action = form.get('action');
  const recover = action === 'recover' && Boolean(config.deliverySellerId) && form.get('bankCheck') === 'clear';
  const simulate = config.simulated === true && action === 'simulate';
  if ((polling && action !== 'status') || (!recover && !simulate && action!=='cancel' && action!=='retry' && action !== 'qr' && action !== 'status') ||
    (action==='qr' && (config.paused || config.simulated))) return new Response(null, { status: 400 });
  try {
    if(action==='cancel') return await closeUnpaidFonepay(db,intent.orderId,config.terminalId,viewer.userId) ? back() : back('verify');
    const client = await paymentClient(db,config,simulate);
    if (recover) return await recoverCompanyQr(db,config,orderNumber,client) ? back() : back('verify');
    if(action==='retry') return !config.simulated && await retryFonepay(db,config,orderNumber,client) ? back() : back('verify');
    if (simulate) await requestFonepayQr(db,config,orderNumber,client);
    if (action === 'qr') return await requestFonepayQr(db, config, orderNumber, client) ? back() : back('verify');
    const result = await checkFonepayPayment(db, config, orderNumber, client);
    return result?.status === 'paid' ? back() : result?.status === 'pending' ? back('pending') : back('verify');
  } catch (error) {
    return back(error instanceof FonepayCheckoutError && (error.code === 'configuration' || error.code === 'unavailable') ? 'unavailable' : 'verify');
  }
}
