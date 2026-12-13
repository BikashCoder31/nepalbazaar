import { env } from 'cloudflare:workers';
import { requireDatabase } from '@/lib/db/d1';
import { authorizedEmailJob } from '@/lib/email/job-auth';
import { bookReadyNcmParcels } from '@/lib/delivery/automatic-ncm';
import {
  loadFonepaySigningKey,
  readMerchant,
} from '@/lib/payments/fonepay-checkout-config';
import { checkoutFonepay,paymentClient } from '@/lib/payments/fonepay-service';
import { usesLocalInvoiceNumbers } from '@/lib/staging/local-invoice-database';
import { checkOutstandingFonepay } from '@/lib/payments/fonepay-checkout-orders';
import { createFonepayCheckoutClient } from '@/lib/payments/fonepay-checkout-v2';

export async function POST(request: Request) {
  const bindings = env as unknown as {
    DB?: D1Database;
    ORDER_EMAIL_JOB_SECRET?: string;
  };
  const headers = { 'cache-control': 'no-store' };
  if (!(await authorizedEmailJob(request, bindings.ORDER_EMAIL_JOB_SECRET)))
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
  const db = requireDatabase(bindings);
  const [payments, pickup] = await Promise.allSettled([
    (async () => {
      if(usesLocalInvoiceNumbers(db)){
        // Unpaid local orders may expire. A worker can never simulate a customer payment.
        const local=checkoutFonepay(db,'local-worker',true);
        if(!local?.simulated)return 'off';
        return checkOutstandingFonepay(db,local,await paymentClient(db,local));
      }
      const config = readMerchant(process.env,true);
      if (!config) {
        const mode = process.env.FONEPAY_CHECKOUT_MODE;
        if (mode && (mode !== 'off' || process.env.FONEPAY_TERMINAL_ID))
          throw new Error('Check the Fonepay settings.');
        return 'off';
      }
      const privateKey = await loadFonepaySigningKey(config);
      return checkOutstandingFonepay(
        db,
        config,
        createFonepayCheckoutClient({ ...config, privateKey }, fetch),
      );
    })(),
    bookReadyNcmParcels(db, bindings),
  ]);
  const ok = payments.status === 'fulfilled' && pickup.status === 'fulfilled';
  return Response.json(
    {
      ok,
      payments:
        payments.status === 'fulfilled' ? payments.value : 'unavailable',
      pickup: pickup.status === 'fulfilled' ? pickup.value : 'unavailable',
    },
    { status: ok ? 200 : 503, headers },
  );
}
