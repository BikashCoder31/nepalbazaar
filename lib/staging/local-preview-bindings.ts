import { resolveRuntimeEnvironment } from './environment';

// Forward only explicit, non-secret local preview configuration to Worker bindings.
export function localPreviewBindings(environment: Record<string, string | undefined>, command: 'serve' | 'build'): Record<string, string> {
  if (command !== 'serve' || environment.HASTABAZAAR_RUNTIME_ENV !== 'local_staging') return {};
  if (environment.NODE_ENV === 'production' || environment.DEPLOY_TARGET) {
    throw new Error('Local preview bindings are forbidden in hosted runtimes.');
  }
  resolveRuntimeEnvironment({ runtimeEnvironment: 'local_staging', nodeEnvironment: environment.NODE_ENV, appOrigin: environment.APP_ORIGIN });
  const testInvoices = environment.NODE_ENV === 'development' &&
    environment.APP_ORIGIN === 'http://localhost:3018' &&
    environment.HASTABAZAAR_MAIL_MODE === 'capture' &&
    environment.HASTABAZAAR_PAYMENT_MODE === 'simulated' &&
    environment.HASTABAZAAR_RECIPIENT_DOMAIN === 'local.hastabazaar.test';
  return { HASTABAZAAR_RUNTIME_ENV: 'local_staging', APP_ORIGIN: environment.APP_ORIGIN!,
    ...(testInvoices ? { HASTABAZAAR_LOCAL_INVOICE_TEST: 'on' } : {}),
    ...(environment.HASTABAZAAR_LOCAL_SKIP_STAFF_MFA === '1' ? { HASTABAZAAR_LOCAL_SKIP_STAFF_MFA: '1' } : {}),
    ...(environment.HASTABAZAAR_VARIANT_PRICING === 'on' ? { HASTABAZAAR_VARIANT_PRICING: 'on' } : {}),
    ...(environment.CHECKOUT_CONTACT_POLICY === 'email_only' ? { CHECKOUT_CONTACT_POLICY: 'email_only' } : {}) };
}
