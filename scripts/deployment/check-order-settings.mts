import { loadFonepaySigningKey, readMerchant } from '../../lib/payments/fonepay-checkout-config';
import { automaticPickupActor, ncmApiConfiguration } from '../../lib/shipping/nepal-can-move';

// Read-only. Never send a request or include a setting value, path or crypto error in output.
const args = process.argv.slice(2);
const mode = args.length === 1 ? args[0] : '';
if (mode === '--help') {
  console.log('Usage: node check-order-settings.mjs --restricted | --public');
} else if (mode !== '--restricted' && mode !== '--public') {
  console.error('Choose --restricted for a pilot or --public for the public checkout check.');
  process.exitCode = 1;
} else {
  const env = process.env;
  const issues: string[] = [];
  const merchant = readMerchant(env);
  if (!merchant || env.FONEPAY_CHECKOUT_MODE !== mode.slice(2)) {
    issues.push('Check the site address, production mode, Fonepay settings, payment limit and selected checkout mode.');
  } else {
    try {
      await loadFonepaySigningKey(merchant);
    } catch {
      issues.push('Check the Fonepay signing key, its location, file permissions and passphrase.');
    }
  }
  const pilot = mode === '--restricted';
  const keys = [env.ORDER_EMAIL_JOB_SECRET];
  if (pilot) {
    if (env.FONEPAY_AUTO_RELEASE === 'on' || env.NCM_AUTO_BOOK_STAFF_ID)
      issues.push('Keep the pilot order on hold. Turn off automatic release and automatic pickup.');
  } else {
    if (env.FONEPAY_AUTO_RELEASE !== 'on')
      issues.push('Automatic release of verified payments is off.');
    if (!ncmApiConfiguration(env) || env.HASTABAZAAR_RUNTIME_ENV !== 'production' || env.NCM_DEMO_API_TOKEN)
      issues.push('Check the Nepal Can Move live API address and token. Remove demo settings.');
    else if (!automaticPickupActor(env))
      issues.push('Set the staff account for automatic pickup.');
    keys.push(env.NCM_WEBHOOK_KEY);
  }
  if (keys.some(key => !key || !/^[\x21-\x7e]{32,512}$/.test(key)))
    issues.push(pilot ? 'Check the private scheduler key.' : 'Check the private scheduler and courier notification keys.');
  const secrets = [env.ORDER_EMAIL_JOB_SECRET, env.NCM_WEBHOOK_KEY, env.NCM_API_TOKEN,
    env.FONEPAY_PASSWORD, env.FONEPAY_PRIVATE_KEY_PASSPHRASE].filter(Boolean);
  if (new Set(secrets).size !== secrets.length)
    issues.push('Use separate secrets for each job, provider and signing key.');

  if (issues.length) {
    for (const issue of issues) console.error(issue);
    process.exitCode = 1;
  } else {
    console.log(pilot
      ? 'Fonepay pilot settings passed the offline check. Keep the parcel on hold and verify the payment privately.'
      : 'Order settings passed the offline check. Still verify provider access, staff permissions, pickup branches and scheduled runs.');
  }
}
