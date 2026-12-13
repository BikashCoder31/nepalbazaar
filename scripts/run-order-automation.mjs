import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requestJson } from './email-automation-watchdog.mjs';

// One bounded check for the host scheduler. Never follow redirects with a job secret.
async function runJob(environment, transport, updates) {
  const secret = environment.ORDER_EMAIL_JOB_SECRET;
  if (
    environment.HASTABAZAAR_RUNTIME_ENV !== 'production' ||
    environment.APP_ORIGIN !== 'https://hastabazaar.com' ||
    typeof secret !== 'string' ||
    secret.length < 32 ||
    secret.length > 512
  ) {
    throw new Error(
      'Order automation needs the production host and its private job settings.',
    );
  }
  const { ok, data } = await requestJson(
    environment.APP_ORIGIN + (updates ? '/api/jobs/ncm-updates' : '/api/jobs/order-automation'),
    { secret, timeoutMs: 55000, maxBytes: 2048 },
    transport,
  );
  if (updates) {
    if (!ok || data?.ok !== true || data.enabled !== true ||
        !Number.isSafeInteger(data.checked) || data.checked < 0 ||
        !Number.isSafeInteger(data.processed) || data.processed < 0 ||
        typeof data.deferred !== 'boolean') {
      throw new Error('Check the Nepal Can Move connection in Super Admin.');
    }
    return { checked: data.checked, processed: data.processed, deferred: data.deferred };
  }
  const validCount = (value) =>
    Number.isInteger(value) && value >= 0 && value <= 8;
  if (
    !ok ||
    data?.ok !== true ||
    !validCount(data.pickup?.booked) ||
    !validCount(data.pickup?.review) ||
    data.pickup.booked + data.pickup.review > 8 ||
    (data.pickup.deferred !== undefined && typeof data.pickup.deferred !== 'boolean') ||
    !['off', 'idle', 'pending', 'failed', 'review', 'paid'].includes(
      data.payments,
    )
  ) {
    throw new Error('Check the payment and pickup jobs in Super Admin.');
  }
  // Keep credentials, customer details and any unexpected fields out of cron logs.
  return {
    payments: data.payments,
    booked: data.pickup.booked,
    review: data.pickup.review,
    ...(data.pickup.deferred ? { deferred: true } : {}),
  };
}

export function runOrderAutomation(environment, transport = globalThis.fetch) {
  return runJob(environment, transport, false);
}

export function runNcmUpdates(environment, transport = globalThis.fetch) {
  return runJob(environment, transport, true);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') {
      console.log('Usage: node run-order-automation.mjs [--ncm-updates]');
    } else {
      if (args.length && (args.length !== 1 || args[0] !== '--ncm-updates'))
        throw new Error('Unexpected job option.');
      const run = args.length ? runNcmUpdates : runOrderAutomation;
      console.log(JSON.stringify(await run(process.env)));
    }
  } catch {
    console.error(
      'Order check failed. Review payments and Dispatch before retrying.',
    );
    process.exitCode = 1;
  }
}
