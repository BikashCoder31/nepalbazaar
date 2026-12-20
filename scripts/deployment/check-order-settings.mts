import { loadFonepaySigningKey, readMerchant } from '../../lib/payments/fonepay-checkout-config';
import { automaticPickupActor, ncmApiConfiguration } from '../../lib/shipping/nepal-can-move';

// Read-only. Never send a request or include a setting value, path or crypto error in output.
const args = process.argv.slice(2);
const mode = args.length === 1 ? args[0] : '';
if (mode === '--help') {
  console.log('Usage: node check-order-settings.mjs --restricted | --restricted-delivery | --staging-restricted | --staging-status | --public | --public-manual');
} else if (!['--restricted', '--restricted-delivery', '--staging-restricted', '--staging-status', '--public', '--public-manual'].includes(mode)) {
  console.error('Choose a restricted pilot, staging status check or public checkout check.');
  process.exitCode = 1;
} else {
  const env = process.env;
  const issues: string[] = [];
  const merchant = readMerchant(env, mode === '--staging-status');
  if (!merchant || env.FONEPAY_CHECKOUT_MODE !== mode.slice(2)) {
    issues.push(mode.startsWith('--staging-')
      ? 'Check staging approval, database, buyer, product, payment limit and test time. Keep pickup and order release off.'
      : 'Check the site address, production mode, Fonepay settings, payment limit and selected checkout mode.');
  } else {
    try {
      await loadFonepaySigningKey(merchant);
    } catch {
      issues.push('Check the Fonepay signing key, its location, file permissions and passphrase.');
    }
  }
  const pilot = mode !== '--public' && mode !== '--public-manual';
  const keys = [env.ORDER_EMAIL_JOB_SECRET];
  if (mode === '--restricted-delivery') {
    if (!merchant?.deliverySellerId || !merchant.autoRelease || merchant.publicCheckout ||
        !ncmApiConfiguration(env) || env.NCM_AUTO_BOOK_STAFF_ID)
      issues.push('Check the test shop, Fonepay payment check and NCM connection. Keep automatic pickup off.');
    keys.push(env.NCM_WEBHOOK_KEY);
  } else if (pilot) {
    if (env.FONEPAY_AUTO_RELEASE === 'on' || env.NCM_AUTO_BOOK_STAFF_ID)
      issues.push('Keep the pilot order on hold. Turn off automatic release and automatic pickup.');
  } else {
    if (env.FONEPAY_AUTO_RELEASE !== 'on')
      issues.push('Automatic release of verified payments is off.');
    if (!ncmApiConfiguration(env) || env.HASTABAZAAR_RUNTIME_ENV !== 'production' || env.NCM_DEMO_API_TOKEN)
      issues.push('Check the Nepal Can Move live API address and token. Remove demo settings.');
    else if (mode === '--public' && !automaticPickupActor(env))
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
    console.log(mode === '--restricted-delivery'
      ? 'Test settings passed offline. Check the buyer, item, shop and delivery price. Staff must request pickup.'
      : mode.startsWith('--staging-')
      ? 'Private staging settings passed offline. No payment was made. Keep the order on hold.'
      : mode === '--public-manual'
      ? 'Public payment settings passed the offline check. Staff must book each pickup. Check rates and pickup branches before launch.'
      : pilot
      ? 'Fonepay pilot settings passed the offline check. Keep the parcel on hold and verify the payment privately.'
      : 'Order settings passed the offline check. Still verify provider access, staff permissions, pickup branches and scheduled runs.');
  }
}
