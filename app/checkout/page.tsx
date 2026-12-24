import {getDeliveryRates} from '@/lib/db/repositories/delivery-rates';
import {readCheckoutPaymentCapabilities} from '@/lib/checkout/payment-capabilities';
import {CART_COOKIE,hashOpaqueToken} from '@/lib/cart/session';
import { buyNowCartHash, isBuyNowReference } from '@/lib/cart/checkout-scope';
import Link from 'next/link';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { getWallet } from '@/lib/db/repositories/wallet';

import { CheckoutForm } from '@/components/commerce/checkout-form';
import { CheckoutHeader } from '@/components/commerce/checkout-header';
import { SiteFooter } from '@/components/layout/site-footer';
import { getCustomerUser } from '@/lib/auth/customer';
import { env } from 'cloudflare:workers';
import { requireDatabase } from '@/lib/db/d1';
import { listCustomerAddresses } from '@/lib/db/repositories/customers';
import {getContactVerificationStatus, resolveCheckoutContactPolicy} from '@/lib/auth/contact-verification';
import { getCheckoutPolicyContext } from '@/lib/checkout/policy-context';
import { getPlatformServiceFee } from '@/lib/db/repositories/platform-service-fee';
import { VARIANT_PRICING_RULE_VERSION, variantPricingMode } from '@/lib/products/variant-pricing';
import { ncmRateCheckout } from '@/lib/delivery/ncm-checkout';
import { ncmDemoCheckout } from '@/lib/shipping/ncm-demo-checkout';
import { customerMustConfirmCod } from '@/lib/orders/first-cod-review';
import { checkoutFonepay } from '@/lib/payments/fonepay-service';

export const metadata: Metadata = { title: 'Secure checkout' };
export const dynamic = 'force-dynamic';

export default async function CheckoutPage({ searchParams }: {
  searchParams?: Promise<{ buyNow?: string | string[] }>;
} = {}) {
  const buyNow = (await searchParams)?.buyNow;
  const cookieStore = await cookies();
  const cartToken = cookieStore.get(CART_COOKIE)?.value;
  if (buyNow !== undefined && (!isBuyNowReference(buyNow) || !cartToken)) {
    return <><CheckoutHeader /><main id="main-content" className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-semibold">We can’t find this choice</h1>
      <p className="mt-2">Open the product and choose Buy now again. Your cart stays as it is.</p>
      <Link href="/shop" className="inline-flex min-h-11 items-center underline">Back to the shop</Link>
    </main></>;
  }
  const regularHash = cartToken ? await hashOpaqueToken(cartToken) : null;
  const cartHash = buyNow && regularHash ? await buyNowCartHash(regularHash, buyNow) : regularHash;
  const database=requireDatabase(env as unknown as {DB?:D1Database});
  const [deliveryRates, customer] = await Promise.all([getDeliveryRates(database), getCustomerUser()]);
  const ncm = ncmRateCheckout(env);
  const paymentCapabilities=await readCheckoutPaymentCapabilities(database,{
    cartHash,customerId:customer?.userId,fonepay:checkoutFonepay(database,customer?.userId),ncm,
    bankMedia:env as unknown as {APP_ORIGIN?:string;MEDIA?:R2Bucket},
  });
  const contactStatus=customer?await getContactVerificationStatus(database,customer):null;
  const contactPolicy=resolveCheckoutContactPolicy((env as unknown as {CHECKOUT_CONTACT_POLICY?:string}).CHECKOUT_CONTACT_POLICY);
  const wallet = customer
    ? await getWallet(database, customer.userId)
    : null;
  const referralCode =
    (await cookies()).get('hastabazaar_referral')?.value || '';
  const addresses = customer
    ? await listCustomerAddresses(database, customer.userId)
    : [];
  return (
    <div className="min-h-dvh bg-[#f5efe3] text-[#14213d]">
      <CheckoutHeader />
      <main tabIndex={-1} id="main-content" className="work-screen mx-auto w-full max-w-[1264px] px-4 pb-16 pt-6 md:px-12 md:pb-20 md:pt-9 min-[1360px]:px-0">
        <h1 className="font-heading text-4xl leading-none tracking-tight sm:text-5xl">Checkout</h1>
        <div className="mt-6">
          <CheckoutForm
            cartScope={cartHash??'no-cart'}
            buyNow={buyNow}
            paymentCapabilities={paymentCapabilities}
            pricingRuleVersion={await variantPricingMode(database) ? VARIANT_PRICING_RULE_VERSION : undefined}
            serviceFee={await getPlatformServiceFee(database)}
            policyContext={await getCheckoutPolicyContext()}
            deliveryRates={deliveryRates}
            ncmQuotesEnabled={Boolean(ncm || (paymentCapabilities.deliveryTest && paymentCapabilities.fonepay && ncmRateCheckout(env,true)))}
            ncmDemoQuotesEnabled={Boolean(ncmDemoCheckout(env))}
            walletBalancePaisa={wallet?.balancePaisa ?? 0}
            referralCampaign={wallet?.campaign}
            initialReferralCode={referralCode}
            customerEmail={customer?.email}
            customerPhone={customer?.phone ?? undefined}
            contactStatus={contactStatus}
            contactPolicy={contactPolicy}
            customerId={customer?.userId}
            customerDisplayName={customer?.displayName}
            codConfirmationRequired={customer ? await customerMustConfirmCod(database, customer.userId) : false}
            savedAddresses={addresses}
          />
        </div>
      </main>
      <SiteFooter compact />
    </div>
  );
}
