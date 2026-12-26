'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { checkoutPath } from '@/lib/cart/checkout-scope';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {canonicalKey} from '@/lib/forms/field-keys';
import { SellerDisclosure } from './seller-disclosure';
import { CustomerServiceFeeBreakdown } from './customer-service-fee-breakdown';

import { FieldLine } from '@/components/ui/field';
import { FormGuide } from '@/components/forms/form-guide';
import Image from 'next/image';
import Link from 'next/link';
import {ContactVerificationPanel} from '@/components/account/contact-verification';
import type {CheckoutContactPolicy, ContactVerificationStatus} from '@/lib/auth/contact-verification';
import {
  DEFAULT_DELIVERY_RATES,
  type DeliveryRates,
} from '@/lib/checkout/delivery-rates';
import {
  DISTRICTS_BY_PROVINCE,
  normalizeProvince,
  normalizeDistrict,
  districtBelongsToProvince,
} from '@/lib/checkout/nepal-address';
import { LocationPicker } from '@/components/delivery/location-picker';
import { ArrowRight, Banknote, Check, Landmark, Package, Truck, Wallet } from 'lucide-react';
import { CheckoutStep, type CheckoutStepNumber } from './checkout-steps';
import { checkoutParcelCash, formatParcelEstimate, groupCheckoutParcels } from '@/lib/checkout/parcel-display';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import { CustomerParcelCash } from '@/components/storefront/customer-parcel-cash';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { configuredJsonPayload, readConfiguredSubmission, digestFormRequest } from '@/lib/forms/client-submission';
import { clearSessionAttempt, getOrCreateSessionAttempt, hasSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  checkoutFieldError,
  getDeliveryEstimate,
  parseCheckoutInput,
  NEPAL_PROVINCES,
  type CheckoutPaymentMethod,
} from '@/lib/checkout/validation';
import { DELIVERY_ESTIMATE_NOTICE, explainShopDelivery } from '@/lib/checkout/delivery-presentation';
import { BANK_TRANSFER_REPORT_REQUIREMENTS, COD_CONFIRMATION_NOTICE } from '@/lib/commerce/order-presentation';
import { companyPublicContacts } from '@/lib/content/company-details';
import type { NcmQuoteReason } from '@/lib/delivery/ncm-checkout';
import { normalizeNepalMobile } from '@/lib/auth/nepal-phone';
import type { CustomerAddressRow } from '@/lib/db/repositories/customers';
import type { CheckoutPromoQuote } from '@/lib/incentives/types';
import { normalizePromoCode } from '@/lib/incentives/promo-policy';
import {calculateBenefitTotals} from '@/lib/incentives/benefit-combinations';
import type { ReferralCampaign } from '@/lib/db/repositories/wallet';
import { parseNcmParcelWeight, parseReviewedCheckoutQuote, type NcmDeliveryQuote, type ReviewedCheckoutQuote } from '@/lib/checkout/reviewed-quote';
import { packedWeightLabel } from '@/lib/shipping/packed-weight';

type CartData = import('@/lib/db/repositories/cart').CartView & { buyNow?: string; inCartQuantity?: number };

const checkoutBaseKeys = [
  'paymentMethod','customerEmail', 'customerPhone', 'recipientEmail', 'recipientName',
  'recipientPhone', 'province', 'district', 'municipality', 'ward',
  'locality', 'landmark', 'postalCode', 'latitude', 'longitude',
  'saveAddressLabel', 'deliveryFor', 'termsAccepted', 'referralCode', 'promoCode', 'promoRevision', 'promoQuoteIntent',
];

const checkoutBuiltInKeys = new Set(checkoutBaseKeys.map(canonicalKey));

type FieldIssue = { id: string; message: string; label?: string; customId?: string };
const CheckoutIssue = createContext<FieldIssue | null>(null);

function focusCheckoutField(form: HTMLFormElement | null, id: string) {
  if (!form) return;
  // Base UI gives the terms id to its hidden input. Focus the visible control.
  const field = form.querySelector<HTMLElement>(id === 'checkout-terms'
    ? 'label[for="checkout-terms"] [role="checkbox"]' : '#' + CSS.escape(id));
  if (!field) return;
  const target = id === 'checkout-contact'
    ? field.querySelector<HTMLElement>('[data-contact-action="retry"]:enabled') ??
      field.querySelector<HTMLElement>('[data-contact-action]:not(:disabled)') ?? field
    : field;
  const details = target.closest('details');
  if (details) details.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
}

function firstCheckoutIssue(form: HTMLFormElement, step: CheckoutStepNumber, province: string, skipReferral = false): FieldIssue | null {
  if (step === 2 && !normalizeProvince(province)) return { id: 'province', label: 'Province', message: 'Choose your province.' };
  const fields = form.querySelectorAll(
    `[data-checkout-fields="${step}"] :is(input,select,textarea)`,
  );
  for (const field of fields) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) continue;
    if (!field.id || field.disabled || (!field.getClientRects().length && field.id !== 'referral-code')) continue;
    if (field.id === 'referral-code' && skipReferral) continue;
    if (field.id === 'district' && !districtBelongsToProvince(field.value, province))
      return { id: field.id, label: 'District', message: `Choose a district in ${province}.` };
    const customId = field.closest<HTMLElement>('[data-configured-field]')?.dataset.configuredField;
    const domainError = checkoutFieldError(field.id === 'referral-code' ? 'referralCode' : field.id, field.value);
    const message = domainError || field.validationMessage || (field.required && !field.value.trim() && 'Fill in this field.');
    if (message) {
      const label = field.labels?.[0]?.firstChild?.textContent?.trim();
      return { id: field.id, label, message, customId };
    }
  }
  return null;
}

function money(paisa: number): string {
  return formatPaisaExact(paisa).replace(/\.00$/, '');
}

export function CheckoutParcelWeight({ quote }: { quote?: NcmDeliveryQuote }) {
  if (quote?.packedWeightGrams === undefined || quote.basePaisa === undefined) return null;
  const grams = quote.packedWeightGrams;
  const extra = quote.amountPaisa - quote.basePaisa;
  return (
    <p className="text-sm leading-5 text-[#465573]">
      Estimated packed weight {grams < 1000 ? `${grams} g` : packedWeightLabel(grams)}.
      {extra > 0 ? ` Delivery includes ${money(extra)} for extra weight.` : null}
    </p>
  );
}

import type {CheckoutPaymentCapabilities} from '@/lib/checkout/payment-capabilities';
import { serviceFeeSnapshot, INITIAL_PLATFORM_SERVICE_FEE, type PlatformServiceFeeSnapshot } from '@/lib/checkout/platform-service-fee';

export function CheckoutForm(props:Omit<Parameters<typeof ScopedCheckoutForm>[0],'attemptScope'|'isCurrentScope'>){
  const scope=JSON.stringify([props.customerId??null,props.cartScope??null]);
  const lease=useMemo(()=>({scope}),[scope]);
  const currentScope=useRef<typeof lease|null>(null);
  useLayoutEffect(()=>{currentScope.current=lease;return()=>{if(currentScope.current===lease)currentScope.current=null;};},[lease]);
  return <ScopedCheckoutForm key={scope} {...props} attemptScope={scope} isCurrentScope={()=>currentScope.current===lease}/>;
}

function ScopedCheckoutForm({
  attemptScope,isCurrentScope,buyNow,
  paymentCapabilities={cod:false,manual_bank:false,state:'unknown'},
  pricingRuleVersion,
  serviceFee = serviceFeeSnapshot(INITIAL_PLATFORM_SERVICE_FEE, null),
  deliveryRates = DEFAULT_DELIVERY_RATES,
  ncmQuotesEnabled = false,
  ncmDemoQuotesEnabled = false,
  customerEmail,
  customerPhone,
  contactStatus,
  contactPolicy = 'email_and_phone',
  customerId,
  customerDisplayName,
  codConfirmationRequired = false,
  savedAddresses = [],
  walletBalancePaisa = 0,
  referralCampaign,
  initialReferralCode = '',
  policyContext,
}: {
  attemptScope:string;
  isCurrentScope:()=>boolean;
  cartScope?:string;
  buyNow?:string;
  paymentCapabilities?:CheckoutPaymentCapabilities;
  pricingRuleVersion?: ReviewedCheckoutQuote['lines'][number]['pricingRuleVersion'];
  serviceFee?: PlatformServiceFeeSnapshot;
  deliveryRates?: DeliveryRates;
  ncmQuotesEnabled?: boolean;
  ncmDemoQuotesEnabled?: boolean;
  customerEmail?: string;
  customerPhone?: string;
  contactStatus?: ContactVerificationStatus|null;
  contactPolicy?: CheckoutContactPolicy;
  customerId?:string;
  codConfirmationRequired?: boolean;
  customerDisplayName?: string;
  savedAddresses?: readonly CustomerAddressRow[];
  walletBalancePaisa?: number;
  referralCampaign?: ReferralCampaign;
  initialReferralCode?: string;
  policyContext?: string;
}) {
  const stillCurrent=useRef(true);
  useEffect(()=>{stillCurrent.current=true;return()=>{stillCurrent.current=false;};},[]);
  const [legacyAcknowledged,setLegacyAcknowledged]=useState(false);
  const legacyAttempt=useSyncExternalStore(subscribeToCheckoutAttempt,()=>hasSessionAttempt(sessionAttemptKey('commerce.checkout','cart')),()=>false);
  const published = usePublishedFormConfig('commerce.checkout', { enabled: Boolean(customerId) });
  const initialAddress =
    savedAddresses.find((item) => item.isDefault) ?? savedAddresses[0];
  const [cart, setCart] = useState<CartData | null>(null);
  const [paymentMethod,setPaymentMethod]=useState<CheckoutPaymentMethod>(paymentCapabilities.cod ? 'cod' :
    paymentCapabilities.manual_bank ? 'manual_bank' : paymentCapabilities.fonepay ? 'fonepay' : 'cod');
  const bankLabel = paymentCapabilities.bankQr ? 'Manual bank QR or transfer' : 'Manual bank transfer';
  const placeOrderLabel = paymentCapabilities.deliveryTest && !paymentCapabilities.fonepay ? 'Order unavailable' :
    paymentMethod === 'fonepay' ? 'Continue to Fonepay' : 'Place order';
  const [useWallet, setUseWallet] = useState(false);
  const [promoQuote, setPromoQuote] = useState<CheckoutPromoQuote | null>(null);
  const [promoPendingFor, setPromoPendingFor] = useState<{subtotalPaisa:number;pending:boolean}|null>(null);
  const promoPending=promoPendingFor?.subtotalPaisa===cart?.itemSubtotalPaisa && promoPendingFor?.pending===true;
  const currentPromoQuote=promoQuote?.subtotalPaisa===cart?.itemSubtotalPaisa?promoQuote:null;
  const checkoutIntent = useRef<string | null>(null);
  const freshAttempts = useRef(new Set<string>());
  const [,setAttemptRevision] = useState(0);
  const checkoutFormRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);
  const [referralCode, setReferralCode] = useState(
    customerEmail && !paymentCapabilities.deliveryTest ? initialReferralCode : '',
  );
  const [province, setProvince] = useState<string>(
    normalizeProvince(initialAddress?.province ?? '') ?? '',
  );
  const [district, setDistrict] = useState(
    normalizeDistrict(initialAddress?.district ?? '') ??
      initialAddress?.district ??
      '',
  );
  const [acceptedPolicyContext, setAcceptedPolicyContext] = useState<string | null>(null);
  const accepted = Boolean(policyContext) && acceptedPolicyContext === policyContext;
  const [submitting, setSubmitting] = useState(false);
  const [currentContacts,setCurrentContacts]=useState<ContactVerificationStatus|null>(contactStatus??null);
  const originalPhone = normalizeNepalMobile(customerPhone);
  const accountPhone = currentContacts ? currentContacts.phone : originalPhone;
  const phoneForOrder = accountPhone === originalPhone ? customerPhone ?? '' : accountPhone ?? '';
  const missingAccountPhone = Boolean(customerId) && !accountPhone;
  const savePhone = useRef<((phone: string) => Promise<ContactVerificationStatus | undefined>) | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [buyerPhone, setBuyerPhone] = useState('');
  const contactsVerified=Boolean(accountPhone)&&
    normalizeNepalMobile(currentContacts?.phone ?? '') === accountPhone &&
    currentContacts?.emailVerified===true&&
    (contactPolicy==='email_only'||currentContacts?.phoneVerified===true);
  const [error, setError] = useState('');
  const [accessDenied,setAccessDenied]=useState(false);
  useEffect(()=>{
    if(!customerId)return;
    const denied=(event:Event)=>{
      if((event as CustomEvent<{actorId?:unknown}>).detail?.actorId!==customerId||!stillCurrent.current||!isCurrentScope())return;
      checkoutFormRef.current?.reset();setCurrentContacts(null);setAccessDenied(true);
    };
    window.addEventListener('hb:account-access-denied',denied);
    return()=>window.removeEventListener('hb:account-access-denied',denied);
  },[customerId,isCurrentScope]);
  const [contactReload,setContactReload]=useState(0);
  const [quoteChanged, setQuoteChanged] = useState(false);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && cart) errorSummary.current?.focus();
  }, [error, cart]);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const checkoutAttemptKey = sessionAttemptKey('commerce.checkout', attemptScope);
  const retainedAttempt = useSyncExternalStore(subscribeToCheckoutAttempt,()=>hasSessionAttempt(checkoutAttemptKey),()=>false);
  const [selectedAddress, setSelectedAddress] = useState<
    CustomerAddressRow | undefined
  >(initialAddress);
  const [deliveryFor, setDeliveryFor] = useState<'self' | 'other'>('self');
  const [recipient, setRecipient] = useState({ name: initialAddress?.recipientName ?? customerDisplayName ?? '', phone: missingAccountPhone ? '' : initialAddress?.phone ?? customerPhone ?? '' });
  const [activeStep, setActiveStep] = useState<CheckoutStepNumber>(1);
  const [completedThrough, setCompletedThrough] = useState(0);
  const [addressSummary, setAddressSummary] = useState('');
  const [estimateFrom] = useState(() => Date.now());
  const [issue, setIssue] = useState<FieldIssue | null>(null);
  const stepToFocus = useRef<{step: CheckoutStepNumber; id: string} | null>(null);
  useLayoutEffect(() => {
    if (stepToFocus.current?.step !== activeStep) return;
    focusCheckoutField(checkoutFormRef.current, stepToFocus.current.id);
    stepToFocus.current = null;
  }, [activeStep]);
  useLayoutEffect(() => {
    if (issue) focusCheckoutField(checkoutFormRef.current, issue.id);
  }, [issue]);

  function showStep(step: CheckoutStepNumber, id = `checkout-step-${step}-title`) {
    if (submitting) return;
    if (step === activeStep) return focusCheckoutField(checkoutFormRef.current, id);
    setIssue(null);
    stepToFocus.current = { step, id };
    if (step === 2 && ncmQuotesEnabled) {
      setQuoteAddress(null);
      setAcceptedPolicyContext(null);
      setCompletedThrough(1);
    }
    setActiveStep(step);
  }

  async function completeStep(step: 1 | 2) {
    const form = checkoutFormRef.current;
    if (!form) return;
    const problem = firstCheckoutIssue(form, step, province);
    if (problem) return setIssue(problem);
    if (step === 1 && missingAccountPhone && currentContacts && !retainedAttempt) {
      const self = deliveryFor === 'self';
      const phone = normalizeNepalMobile(self ? recipient.phone : buyerPhone);
      if (!phone) return setIssue({id:self?'recipientPhone':'buyerPhone',label:'Your phone',message:'Enter your Nepal mobile number.'});
      if (savingPhone || !isCurrentScope()) return;
      setSavingPhone(true);
      try {
        const next = await savePhone.current?.(phone);
        if (!next || !isCurrentScope() || !next.emailVerified || (contactPolicy !== 'email_only' && !next.phoneVerified)) {
          focusCheckoutField(form,'checkout-contact');
          return;
        }
      } finally { setSavingPhone(false); }
    }
    if (step === 2) {
      const values = new FormData(form);
      const municipality = values.get('municipality');
      const locality = values.get('locality');
      if (ncmQuotesEnabled && typeof municipality === 'string' && typeof locality === 'string') {
        setQuoteAddress({ municipality, locality });
      }
      setAddressSummary(['locality', 'ward', 'municipality', 'district', 'province', 'landmark']
        .flatMap(key => {
          const value = values.get(key);
          return typeof value === 'string' && value ? [value] : [];
        }).join(' · '));
    }
    setCompletedThrough(previous => Math.max(previous, step));
    showStep(step === 1 ? 2 : 4);
  }
  const [recipientEmail, setRecipientEmail] = useState('');
  // Keep these legacy controls available only when reconstructing a retained request.
  const [saveAddressForFuture, setSaveAddressForFuture] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch(checkoutPath('/api/cart', buyNow), { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(buyNow ? 'We couldn’t load this choice. Open the product and try again.' : 'Cart could not be loaded.');
        const nextCart = (await response.json()) as CartData;
        if (nextCart.buyNow !== buyNow || (buyNow && nextCart.items.length > 1))
          throw new Error('We couldn’t match this checkout to your choice. Please try again.');
        if (active) setCart(nextCart);
      })
      .catch(
        (reason: unknown) =>
          active &&
          setError(
            reason instanceof Error
              ? reason.message
              : 'Cart could not be loaded.',
          ),
      );
    return () => {
      active = false;
    };
  }, [loadAttempt, buyNow]);

  const estimatedDelivery = useMemo(
    () =>
      cart && districtBelongsToProvince(district, province)
        ? getDeliveryEstimate(
            district,
            cart.items.map((item) => item.preparationDays),
            deliveryRates,
            new Set(cart.items.map((item) => item.sellerId)).size,
          )
        : null,
    [district, province, cart, deliveryRates],
  );
  const [quoteAddress, setQuoteAddress] = useState<{ municipality: string; locality: string } | null>(null);
  const useCourierRates = ncmQuotesEnabled || ncmDemoQuotesEnabled;
  const [ncmQuoteAttempt, setNcmQuoteAttempt] = useState(0);
  const ncmQuoteRequest = useMemo(() => {
    if (!useCourierRates || (ncmQuotesEnabled && !quoteAddress) || quoteChanged || !cart?.items.length || cart.hasUnavailableItems || !districtBelongsToProvince(district, province)) return null;
    return { address: { district, ...quoteAddress }, attempt: ncmQuoteAttempt };
  }, [useCourierRates, ncmQuotesEnabled, quoteAddress, quoteChanged, cart, district, province, ncmQuoteAttempt]);
  const [ncmQuoteResult, setNcmQuoteResult] = useState<{
    request: NonNullable<typeof ncmQuoteRequest>;
    quote?: { quotes: NcmDeliveryQuote[]; deliveryPaisa: number };
    error?: string;
    reason?: NcmQuoteReason;
    sellerIds?: string[];
  }>();
  useEffect(() => {
    if (!ncmQuoteRequest) return;
    const controller = new AbortController();
    fetch(checkoutPath(ncmQuotesEnabled ? '/api/checkout/ncm-quote' : '/api/checkout/ncm-demo-quote', buyNow), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: controller.signal, body: JSON.stringify(ncmQuoteRequest.address),
    }).then(async response => {
      const result = await response.json().catch(() => null) as {
        quotes?: NcmDeliveryQuote[]; deliveryPaisa?: number; error?: unknown; reason?: unknown; sellerIds?: unknown;
      } | null;
      if (!response.ok || !Array.isArray(result?.quotes) || typeof result.deliveryPaisa !== 'number' ||
        !Number.isSafeInteger(result.deliveryPaisa) || result.deliveryPaisa < 0) {
        const reason = result?.reason;
        if (!controller.signal.aborted) setNcmQuoteResult({
          request: ncmQuoteRequest,
          error: typeof result?.error === 'string' ? result.error : 'We could not check delivery fees. Please try again.',
          reason: reason === 'pickup' || reason === 'address' || reason === 'bag' ? reason : 'courier',
          sellerIds: (reason === 'pickup' || reason === 'bag') && Array.isArray(result?.sellerIds) ? result.sellerIds : [],
        });
        return;
      }
      if (ncmQuotesEnabled) result.quotes.forEach(parseNcmParcelWeight);
      if (!controller.signal.aborted) setNcmQuoteResult({
        request: ncmQuoteRequest, quote: { quotes: result.quotes, deliveryPaisa: result.deliveryPaisa },
      });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setNcmQuoteResult({
        request: ncmQuoteRequest,
        error: error instanceof Error ? error.message : 'We could not check delivery fees. Please try again.',
      });
    });
    return () => controller.abort();
  }, [ncmQuoteRequest, ncmQuotesEnabled, buyNow]);
  const currentNcmQuote = ncmQuoteResult?.request === ncmQuoteRequest ? ncmQuoteResult : undefined;
  const delivery = !useCourierRates ? estimatedDelivery : estimatedDelivery && currentNcmQuote?.quote
    ? { ...estimatedDelivery, chargePaisa: currentNcmQuote.quote.deliveryPaisa } : null;

  const itemSubtotal = cart?.itemSubtotalPaisa ?? 0;
  const referralDiscount = !currentPromoQuote && referralCode.trim() && referralCampaign?.enabled &&
    itemSubtotal >= referralCampaign.minimumSubtotalPaisa ? referralCampaign.friendDiscountPaisa : 0;
  const walletUsed = useWallet
    ? Math.min(walletBalancePaisa, itemSubtotal - referralDiscount - (currentPromoQuote?.discountPaisa ?? 0)) : 0;
  let total:number|null=null;
  try{total=calculateBenefitTotals({merchandisePaisa:itemSubtotal,promoPaisa:currentPromoQuote?.discountPaisa??0,referralPaisa:referralDiscount,creditPaisa:walletUsed,deliveryPaisa:delivery?.chargePaisa??0,customerFeePaisa:serviceFee.chargedPaisa}).payablePaisa;}catch{/* Preserve the cart and require a new review of invalid benefit amounts. */}

  const fonepayOutOfRange = Boolean(paymentCapabilities.fonepayLimit && total !== null &&
    (total<100 || total>paymentCapabilities.fonepayLimit));

  // The submit event supplies the clock; read it only when checking a new order.
  async function submit(event: {
    preventDefault(): void;
    currentTarget: HTMLFormElement;
    nativeEvent?: Event;
  },now:()=>number) {
    event.preventDefault();
    if(!isCurrentScope() || activeStep !== 4)return;
    const retryPrior = (event.nativeEvent as SubmitEvent | undefined)?.submitter?.hasAttribute('data-checkout-retry') === true;
    if(!retryPrior&&legacyAttempt&&!legacyAcknowledged){setError('Check your orders before explicitly starting a new attempt.');return;}
    if(!retryPrior&&!paymentCapabilities[paymentMethod]){setError('This payment method is currently unavailable. Choose an available method; your cart remains saved.');return;}
    if(total===null&&!retryPrior){setError('Review the updated merchandise and benefits before placing this order.');return;}
    if (
      !cart ||
      (!retryPrior && (!cart.items.length || !delivery)) ||
      submittingRef.current || (!retryPrior && promoPending) ||
      (!retryPrior && cart.hasUnavailableItems) ||
      !published.canSubmit || !published.config
    )
      return;
    setError('');
    // A promo excludes the referral draft. Retries use the offer from the saved request.
    const problem = firstCheckoutIssue(event.currentTarget, 4, province, Boolean(currentPromoQuote || retryPrior));
    if (problem) return setIssue(problem);
    setIssue(null);
    const data = new FormData(event.currentTarget);
    let configured;
    let requestId: string;
    let retainedRetry: CheckoutRetryMetadata | null;
    try {
      configured = readConfiguredSubmission(event.currentTarget, published.config, checkoutBaseKeys);
      const hadAttempt = hasSessionAttempt(checkoutAttemptKey);
      requestId = getOrCreateSessionAttempt(checkoutAttemptKey);
      if (!hadAttempt) freshAttempts.current.add(requestId);
      retainedRetry = readCheckoutRetry(checkoutAttemptKey,requestId);
      if ((hadAttempt && !retainedRetry && !freshAttempts.current.has(requestId)) || (retryPrior && !retainedRetry))
        throw new Error('The prior order retry metadata is unavailable. Check your orders before explicitly starting a new attempt.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Form answers could not be read.');
      return;
    }
    const requestPromo = retryPrior ? retainedRetry?.promo : currentPromoQuote ? {code:currentPromoQuote.code,revision:currentPromoQuote.revision,quoteIntent:currentPromoQuote.quoteIntent} : undefined;
    if (retryPrior && !requestPromo) {
      const message = checkoutFieldError('referralCode', referralCode);
      if (message) return setIssue({ id: 'referral-code', label: 'Referral code', message });
    }
    const request = {
      paymentMethod:retryPrior?retainedRetry?.paymentMethod??'cod':paymentMethod,
      customerEmail: data.get('customerEmail'),
      customerPhone: data.get('customerPhone'),
      deliveryFor,
      recipientEmail:
        deliveryFor === 'other' ? data.get('recipientEmail') : undefined,
      selectedAddressId: selectedAddress?.id,
      saveAddressForFuture:
        Boolean(customerEmail) && !selectedAddress && saveAddressForFuture,
      saveAddressLabel: data.get('saveAddressLabel'),
      locale: 'en-NP',
      termsAccepted: accepted,
      idempotencyKey: requestId,
      deliveryRateVersion: retryPrior ? retainedRetry?.deliveryRateVersion : deliveryRates.version,
      useWallet: retryPrior ? retainedRetry?.useWallet : useWallet,
      referralCode: requestPromo ? undefined : referralCode.trim().toUpperCase(),
      reviewedQuote: retryPrior ? retainedRetry?.reviewedQuote : {
        lines: cart.items.map(item => {
          const { id, sellerId, pricePaisa, quantity, offerId, offerVersionId, publicVersionId, revision } = item;
          const pricedOffer = pricingRuleVersion
            && item.selectedOffer?.pricingRuleVersion === pricingRuleVersion
            && offerId && offerVersionId && publicVersionId && Number.isSafeInteger(revision);
          return {
            id, sellerId, pricePaisa, quantity,
            ...(offerId ? { offerId, offerVersionId, publicVersionId, revision } : {}),
            ...(pricedOffer ? { pricingRuleVersion } : {}),
          };
        }),
        deliveryPaisa: delivery?.chargePaisa ?? 0, walletPaisa: walletUsed,
        ...(currentNcmQuote?.quote ? ncmQuotesEnabled
          ? { ncmQuotes: currentNcmQuote.quote.quotes }
          : { ncmDemoQuotes: currentNcmQuote.quote.quotes } : {}),
        referralPaisa: referralDiscount, promoPaisa: currentPromoQuote?.discountPaisa ?? 0,
        payablePaisa: total, policyContext, serviceFee,
        referralCampaign: !requestPromo && referralCode.trim() ? referralCampaign ?? null : null,
      },
      ...(requestPromo ? {promoCode:requestPromo.code,promoRevision:requestPromo.revision,promoQuoteIntent:requestPromo.quoteIntent} : {}),
      address: {
        recipientName: data.get('recipientName'),
        phone: data.get('recipientPhone'),
        province,
        district: data.get('district'),
        municipality: data.get('municipality'),
        ward: data.get('ward'),
        locality: data.get('locality'),
        landmark: data.get('landmark'),
        postalCode: data.get('postalCode'),
        location:
          data.get('latitude') && data.get('longitude')
            ? {
                latitude: Number(data.get('latitude')),
                longitude: Number(data.get('longitude')),
              }
            : undefined,
      },
      ...configuredJsonPayload(published.config, configured.answers, checkoutBaseKeys),
      ...(retryPrior && retainedRetry ? {formVersion:retainedRetry.formVersion} : {}),
    };
    const parsed = parseCheckoutInput(request);
    if (!parsed.value) {
      setError(parsed.errors.join(' '));
      return;
    }
    if (!retainedRetry && !checkoutIntent.current && currentPromoQuote && (currentPromoQuote.subtotalPaisa !== cart.itemSubtotalPaisa || currentPromoQuote.expiresAt <= now())) {
      setError('Promo terms need a fresh quote. Apply again and review the discount.'); return;
    }
    const intent = JSON.stringify(parsed.value);
    if (checkoutIntent.current && checkoutIntent.current !== intent) {
      setError('This order differs from the prior attempt. Check whether it completed, then explicitly start a new attempt.'); return;
    }
    // Guard before hashing or storage: an async digest must not allow another submit to dispatch.
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const intentHash = await digestFormRequest(parsed.value);
      if(!stillCurrent.current||!isCurrentScope())return;
      if (retainedRetry && retainedRetry.intentHash !== intentHash)
        throw new Error('This order differs from the prior attempt. Re-enter the original fields and use Try the same order again. If the form cannot reproduce those fields, check your orders before explicitly starting a new attempt.');
      if (!retainedRetry) {
        if (typeof parsed.value.formVersion !== 'number' || !Number.isSafeInteger(parsed.value.formVersion) || typeof parsed.value.deliveryRateVersion !== 'string')
          throw new Error('Order version information is unavailable. Refresh before submitting.');
        const metadata:CheckoutRetryMetadata = {version:1,requestId,intentHash,...(parsed.value.paymentMethod?{paymentMethod:parsed.value.paymentMethod}:{}),formVersion:parsed.value.formVersion,
          deliveryRateVersion:parsed.value.deliveryRateVersion,useWallet:parsed.value.useWallet===true,reviewedQuote:parsed.value.reviewedQuote,...(requestPromo?{promo:requestPromo}:{})};
        saveCheckoutRetry(checkoutAttemptKey,metadata);
      }
      checkoutIntent.current = intent;
      setAttemptRevision(value=>value+1);
      const response = await fetch(checkoutPath('/api/checkout', buyNow), {
        method: 'POST',
        headers: { 'content-type': 'application/json', [ACTOR_INTENT_HEADER]:customerId??'' },
        body: JSON.stringify(parsed.value),
      });
      const decoded: unknown = await response.json().catch(() => null);
      const result = decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)
        ? decoded as Record<string, unknown> : null;
      if(!stillCurrent.current||!isCurrentScope())return;
      if(response.status===401||response.status===403&&result?.code!=='contact_verification_required'){
        checkoutFormRef.current?.reset();setAccessDenied(true);
        throw new Error('The signed-in account or access changed. Reload checkout for the current account. The original attempt reference remains with its original account and cart.');
      }
      if(response.status===403&&result?.code==='contact_verification_required'){setCurrentContacts(null);setContactReload(value=>value+1);}
      if (response.status === 400 && typeof result?.fieldId === 'string') {
        const field = Array.from(checkoutFormRef.current?.querySelectorAll<HTMLElement>('[data-configured-field]') ?? [])
          .find(wrapper => wrapper.dataset.configuredField === result.fieldId)?.querySelector('input,select,textarea');
        if (field?.id) {
          setIssue({ id: field.id, customId: result.fieldId, message: typeof result.error === 'string' ? result.error : 'Check this answer.' });
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
      }
      if (response.status === 409 && result?.code === 'stale_version')
        published.handleSubmissionResponse(response, 'stale_version');
      if ((response.status === 409 && result?.code === 'quote_changed') ||
        (useCourierRates && response.status === 503 && result?.code === 'ncm_quote_unavailable')) {
        setQuoteChanged(true);
        if (useCourierRates) setNcmQuoteResult(undefined);
      }
      if (!response.ok)
        throw new Error(typeof result?.error === 'string' ? result.error : 'Order could not be placed.');
      if (typeof result?.orderNumber !== 'string' || result.orderNumber.trim().length === 0 || result.orderNumber.length > 100)
        throw new Error('The order result could not be confirmed. Retry this same request to check its result.');
      clearCheckoutRetry(checkoutAttemptKey);
      const orderNumber = encodeURIComponent(result.orderNumber);
      window.location.assign(parsed.value.paymentMethod === 'fonepay' ? `/account/fonepay/${orderNumber}` : `/orders/${orderNumber}?placed=1`);
    } catch (reason) {
      if(!stillCurrent.current||!isCurrentScope())return;
      setError(
        reason instanceof Error ? reason.message : 'Order could not be placed.',
      );
      submittingRef.current = false;
      if(stillCurrent.current)setSubmitting(false);
    }
  }

  if(accessDenied)return <section className="space-y-4 rounded-xl border p-5"><p role="alert">The signed-in account or access changed. Previous private checkout fields are hidden. Reload checkout for the current account.{retainedAttempt?' The original attempt reference has been kept; check the original account’s orders before starting another attempt.':''}</p><Button type="button" onClick={()=>window.location.reload()}>Reload current checkout</Button></section>;
  if (!cart && !error)
    return (
      <div className="grid gap-6 lg:grid-cols-[1fr_23rem]">
        <Skeleton className="h-96 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
        <output className="sr-only">Preparing your checkout…</output>
      </div>
    );
  if (!cart || (cart.items.length === 0 && !retainedAttempt))
    return (
      <div className="rounded-3xl border bg-card p-8">
        <p role={error ? 'alert' : undefined} className="font-semibold">
          {error || (buyNow ? 'This Buy now checkout has ended. Check your orders before trying again.' : 'Your cart is empty.')}
        </p>
        {error ? (
          <Button
            className="mr-3 mt-5 rounded-full"
            onClick={() => {
              setError('');
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            Try loading again
          </Button>
        ) : null}
        {buyNow && <Link className="mr-4 inline-flex min-h-11 items-center underline" href="/account/orders">Check my orders</Link>}
        <Button nativeButton={false} render={<Link href="/shop" />} className="mt-5 rounded-full">
          Return to collection
        </Button>
      </div>
    );

  const recoveryOnly = cart.items.length === 0 && retainedAttempt;
  const choice = buyNow ? cart.items[0] : undefined;
  const reviewPath = choice ? `/products/${encodeURIComponent(choice.slug)}${choice.offerId ? '?offer=' + encodeURIComponent(choice.offerId) : ''}` : '/cart';
  const parcels = groupCheckoutParcels(cart.items);
  const affectedShops = parcels.filter(parcel => currentNcmQuote?.sellerIds?.includes(parcel.sellerId));
  const quoteForShop = (sellerId: string) => currentNcmQuote?.quote?.quotes.find(row => row.sellerId === sellerId);
  const deliveryBySeller = currentNcmQuote?.quote ? new Map(currentNcmQuote.quote.quotes.map(quote => [quote.sellerId, quote.amountPaisa])) : undefined;
  const parcelCash = delivery && total !== null && !cart.hasUnavailableItems
    ? checkoutParcelCash(parcels, {
      totalPaisa: total, paymentMethod, discountsPaisa: referralDiscount + (currentPromoQuote?.discountPaisa ?? 0) + walletUsed,
      feePaisa: serviceFee.chargedPaisa,
      pricedVariant: Boolean(pricingRuleVersion && cart.items.some(item => item.selectedOffer?.pricingRuleVersion === pricingRuleVersion)),
      deliveryBySeller,
    }) : null;
  const recipientSummary = [deliveryFor === 'other' ? 'For someone else' : 'For you', recipient.name, recipient.phone].filter(Boolean).join(' · ');
  const deliverySummary = delivery
    ? parcels.length > 1
      ? `${parcels.length} shops · ${parcels.length} parcels · ${money(delivery.chargePaisa)} delivery`
      : `1 parcel · ${money(delivery.chargePaisa)} delivery`
    : undefined;
  const card = 'rounded-2xl border border-[#e3d6c3] bg-[#fdfaf5]';
  const continueButton = 'min-h-12 rounded-lg bg-[#a8232e] px-5 text-white hover:bg-[#8d1b25]';
  const contactAction = !customerId ? 'Sign in to verify your details'
    : !currentContacts ? 'Check your contact details'
    : missingAccountPhone ? 'Enter your phone and continue'
    : !currentContacts.emailVerified ? 'Verify your email' : 'Verify your phone';
  const fixLink = 'inline-flex min-h-11 items-center text-left font-semibold text-[#a8232e] underline underline-offset-2';
  const contactGuide = !contactsVerified ? (
    <p className="text-sm text-[#344766]">
      <button type="button" className={fixLink} onClick={() => showStep(1, 'checkout-contact')}>
        {contactAction} before paying
      </button>
    </p>
  ) : null;
  const fieldGuide = issue ? (
    <button type="button" className={fixLink} onClick={() => focusCheckoutField(checkoutFormRef.current, issue.id)}>
      Go to {issue.label || 'the field that needs attention'}
    </button>
  ) : null;

  return (
    <CheckoutIssue.Provider value={issue}>
    <form ref={checkoutFormRef} data-form-id="commerce.checkout" noValidate
      onSubmit={event => void submit(event, Date.now)}
      onInput={event => { if (issue?.id === (event.target as HTMLElement).id) setIssue(null); }}
      className="work-screen customer-form min-w-0 text-[#14213d] max-md:[&_button[data-slot=button]]:min-h-11 [&_:focus]:scroll-mt-40 [&_[role=checkbox]:focus]:outline-2 [&_[role=checkbox]:focus]:outline-offset-2">
      <FormGuide formId="commerce.checkout" />
      {choice && <section aria-label="Buy now" className="mb-5 rounded-xl border border-[#e3d6c3] bg-white px-4 py-3 text-sm lg:mr-[36%]">
        <h2 className="wrap-anywhere text-base font-semibold">
          Buy now · {choice.quantity} × {choice.nameEn}
          {choice.selectedOffer?.selection.map(option => ' · ' + option.value)}
        </h2>
        <p className="mt-1">{cart.inCartQuantity
          ? `You already have ${cart.inCartQuantity} of this choice in your cart. That count will stay the same.`
          : 'Only this choice is in your order. Your cart stays as it is.'}</p>
        {cart.hasUnavailableItems && <p role="alert" className="mt-1 text-destructive">{choice.unavailableReason || 'This item is no longer available in that quantity. Choose again.'}</p>}
        <div className="flex flex-wrap gap-x-5">
          <Link className={fixLink} href={reviewPath}>{cart.hasUnavailableItems ? 'Choose again' : 'View choice'}</Link>
          <Link className={fixLink} href="/cart">Back to cart</Link>
        </div>
      </section>}
      {legacyAttempt && !legacyAcknowledged ? <p role="alert" className="mb-4 rounded-xl border bg-white p-4">A prior order attempt could not be matched safely to this account and cart. Check your orders before explicitly starting a new attempt.</p> : null}
      {retainedAttempt && !submitting ? (
        <section aria-live="polite" className="mb-4 space-y-1 rounded-xl border border-[#dec795] bg-[#fff8eb] p-4">
          <h2 className="font-semibold">Your order may have gone through.</h2>
          <p className="text-sm">Check your orders first. If you see it there, you’re done.</p>
          {customerId && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/account/orders">Check my orders</Link>}
          <p className="text-sm">If it’s missing, enter the same details. At Payment, you can try the same order again. This can place the order.</p>
        </section>
      ) : null}
      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,31.65%)] lg:gap-10">
        <div className="min-w-0 space-y-4">
          <CheckoutStep number={1} title="Who is it for?" active={activeStep === 1} complete={completedThrough >= 1}
            summary={recipientSummary} onChange={() => showStep(1)}>
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="sr-only">Who will receive this order?</legend>
              {(['self', 'other'] as const).map(value => (
                <label key={value} htmlFor={"checkout-for-" + value} aria-label={value === "self" ? "For me" : "For someone else"} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-white p-3.5 text-sm ${deliveryFor === value ? 'border-[#14213d] ring-1 ring-[#14213d]' : 'border-[#d5c1a5]'}`}>
                  <input className="mt-1 size-4 shrink-0 accent-[#14213d]" type="radio" name="deliveryFor" id={"checkout-for-" + value} aria-label={value === "self" ? "For me" : "For someone else"} value={value}
                    checked={deliveryFor === value} onChange={() => setDeliveryFor(value)} />
                  <span><strong className="block">{value === 'self' ? 'For me' : 'For someone else'}</strong>
                    <span className="block text-[#465573]">{value === 'self' ? [customerDisplayName, customerPhone].filter(Boolean).join(' · ') || 'Your own delivery' : 'A gift, or family in another town'}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="field-pair grid gap-x-4 gap-y-2 sm:grid-cols-2">
              <Field id="recipientName" label="Recipient name" autoComplete="name" value={recipient.name} required
                onChange={event => setRecipient(previous => ({ ...previous, name: event.target.value }))} />
              <Field id="recipientPhone" label="Recipient phone" type="tel" autoComplete="tel" placeholder="98XXXXXXXX"
                value={recipient.phone} required onChange={event => setRecipient(previous => ({ ...previous, phone: event.target.value }))} />
              {deliveryFor === 'other' ? (
                <div className="space-y-2 sm:col-span-2">
                  <Field id="recipientEmail" label="Recipient email (optional)" type="email" autoComplete="email" value={recipientEmail}
                    onChange={event => setRecipientEmail(event.target.value)} aria-describedby="recipient-email-help" />
                  <p id="recipient-email-help" className="text-xs leading-relaxed text-[#465573]">Used only for delivery authorization. The recipient does not get access to your account or order history.</p>
                </div>
              ) : null}
            </div>
            <div className="rounded-xl border border-[#e3d6c3] bg-white p-3.5">
              {contactsVerified && customerEmail ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#344766]">
                  <span className="flex min-w-0 flex-wrap items-center gap-2 wrap-anywhere"><Check className="size-4 shrink-0 text-[#286649]" aria-hidden="true" />{customerEmail} <span className="text-xs font-semibold text-[#205d42]">Verified</span></span>
                  <span>{phoneForOrder} · used by the courier</span>
                  <Link href="/account/profile" className="inline-flex min-h-11 items-center font-semibold text-[#a8232e] underline">Change contact details</Link>
                </div>
              ) : null}
              <div className={contactsVerified && customerEmail ? 'hidden' : 'grid gap-4 sm:grid-cols-2'}>
                <Field id="customerEmail" label="Order email" type="email" autoComplete="email" defaultValue={customerEmail} readOnly={Boolean(customerEmail)} required />
                {missingAccountPhone || (deliveryFor==='self' && accountPhone) ? <>
                  <input type="hidden" name="customerPhone" value={phoneForOrder} />
                  {missingAccountPhone && deliveryFor==='other' && <Field id="buyerPhone" label="Your phone" required type="tel" autoComplete="tel" value={buyerPhone} onChange={e=>setBuyerPhone(e.target.value)} />}
                </> : <div className="space-y-2">
                  <Field key={phoneForOrder} id="customerPhone" label="Contact phone" type="tel" autoComplete="tel" placeholder="98XXXXXXXX" defaultValue={phoneForOrder}
                    readOnly={Boolean(customerEmail)} aria-describedby="checkout-contact-phone-help" required />
                  <p id="checkout-contact-phone-help" className="text-xs leading-relaxed text-[#465573]">
                    {accountPhone ? 'Uses the Nepal mobile saved in your account.' : 'Add a valid Nepal mobile to your account before ordering.'}{' '}
                    <Link href="/account/profile" className="inline-flex min-h-11 items-center underline">Update contact phone</Link>.
                  </p>
                </div>}
              </div>
              <div hidden={contactsVerified} id="checkout-contact" tabIndex={-1}
                className="mt-3 [&_[data-contact-action]:focus]:outline-2 [&_[data-contact-action]:focus]:outline-offset-2 [&_[data-contact-action]:focus]:outline-[#a8232e]">
                <ContactVerificationPanel key={`${customerId ?? 'guest'}:${customerEmail ?? ''}:${customerPhone ?? ''}:${contactReload}`}
                  checkoutPath={checkoutPath('/checkout', buyNow)}
                  ownerKey={customerId} initialStatus={contactStatus} allowMissingPhone saveOnContinue={savePhone} contactPolicy={contactPolicy}
                  onStatusChange={status => {
                    setCurrentContacts(status);
                    const phone = status?.phone;
                    if (phone && deliveryFor === 'self') setRecipient(previous => previous.phone ? previous : { ...previous, phone });
                  }} />
              </div>
            </div>
            {!missingAccountPhone && contactGuide}
            {activeStep === 1 && fieldGuide}
            <Button type="button" className={continueButton} disabled={savingPhone} onClick={() => void completeStep(1)}>{savingPhone ? 'Saving…' : 'Continue'} <ArrowRight className="size-4" aria-hidden="true" /></Button>
          </CheckoutStep>
          <CheckoutStep number={2} title="Where should it go?" active={activeStep === 2} complete={completedThrough >= 2}
            summary={addressSummary} onChange={() => showStep(2)}>
            <p className="text-sm text-[#465573]">Choose a saved address or enter a delivery address in Nepal.</p>
          {savedAddresses.length ? (
            <div className="space-y-2">
              <Label htmlFor="savedAddress">Saved address</Label>
              <select
                id="savedAddress"
                className="h-11 w-full rounded-lg border bg-background px-3 text-sm"
                value={selectedAddress?.id ?? ''}
                onChange={(event) => {
                  const address = savedAddresses.find(
                    (item) => item.id === event.target.value,
                  );
                  setSelectedAddress(address);
                  if (address) setRecipient({ name: address.recipientName, phone: address.phone });
                  setProvince(
                    normalizeProvince(address?.province ?? '') ?? '',
                  );
                  setDistrict(
                    normalizeDistrict(address?.district ?? '') ??
                      address?.district ??
                      '',
                  );
                }}
              >
                <option value="">Enter another address</option>
                {savedAddresses.map((address) => (
                  <option key={address.id} value={address.id}>
                    {address.label} — {address.locality}, {address.district}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div
            key={selectedAddress?.id ?? 'new'}
            className="mt-6 grid gap-5 sm:grid-cols-2"
          >
            <div className="space-y-2">
              <FieldLabel htmlFor="province" required>Province</FieldLabel>
              <Select
                name="province"
                required
                value={province || null}
                onValueChange={(value) => { setProvince(value ?? ''); setIssue(null); }}
              >
                <SelectTrigger id="province" aria-required="true" aria-invalid={issue?.id === 'province'}
                  aria-describedby={issue?.id === 'province' ? 'province-error' : undefined} className="h-11 w-full">
                  <SelectValue placeholder="Select a province" />
                </SelectTrigger>
                <SelectContent>
                  {NEPAL_PROVINCES.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {issue?.id === 'province' ? <FieldError issue={issue} /> : null}
            </div>
            <div className="space-y-2">
              <Field
                id="district"
                label="District"
                autoComplete="address-level2"
                list="checkout-districts"
                aria-describedby="district-help"
                aria-invalid={Boolean(
                  district && !districtBelongsToProvince(district, province),
                )}
                value={district}
                disabled={!normalizeProvince(province)}
                onChange={(event) => setDistrict(event.target.value)}
                required
              />
              <datalist id="checkout-districts">
                {(normalizeProvince(province) ? DISTRICTS_BY_PROVINCE[normalizeProvince(province)!] : []).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </datalist>
              <p
                id="district-help"
                className="text-xs leading-5 text-muted-foreground"
              >
                {!province ? 'Select a province first, then choose your district.' : district && !districtBelongsToProvince(district, province)
                  ? 'Choose a district in this province. Nawalparasi and Rukum need East or West.'
                  : ncmQuotesEnabled ? 'Enter your address. We’ll check the delivery fee for each shop.'
                  : ncmDemoQuotesEnabled ? 'Choose Kathmandu to request an NCM demo delivery quote for each seller.'
                    : `Choose or type your district. ${DELIVERY_ESTIMATE_NOTICE}`}
              </p>
            </div>
            <Field
              id="municipality"
              label="Municipality / rural municipality"
              autoComplete="address-level3"
              defaultValue={selectedAddress?.municipality}
              required
            />
            <Field
              id="ward"
              label="Ward number"
              pattern="0?[1-9]|[1-9][0-9]"
              title="Ward number from 1 to 99"
              inputMode="numeric"
              placeholder="Optional"
              defaultValue={selectedAddress?.ward ?? ''}
            />
            <div className="sm:col-span-2">
              <Field
                id="locality"
                label="Street, tole or locality"
                autoComplete="street-address"
                defaultValue={selectedAddress?.locality}
                required
              />
            </div>
            <LocationPicker
              key={selectedAddress?.id ?? 'new-pin'}
              initial={
                selectedAddress?.latitude != null &&
                selectedAddress?.longitude != null
                  ? {
                      latitude: selectedAddress.latitude,
                      longitude: selectedAddress.longitude,
                    }
                  : undefined
              }
            />
            <Field
              id="landmark"
              label="Nearby landmark"
              placeholder="Optional"
              defaultValue={selectedAddress?.landmark ?? ''}
            />
            <Field
              id="postalCode"
              label="Postal code"
              autoComplete="postal-code"
              placeholder="Optional"
              defaultValue={selectedAddress?.postalCode ?? ''}
            />
            <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">
              Your delivery address is saved automatically after your order is placed. An unchanged saved address is reused. Edited details are saved as a new address; existing saved addresses stay unchanged.
            </p>
            {retainedAttempt && customerEmail && !selectedAddress ? (
              <div className="space-y-3 sm:col-span-2 rounded-xl border bg-muted/25 p-4">
                <p className="text-xs leading-5 text-muted-foreground">For an older order retry, restore its original save choice and label. New delivery addresses are now saved automatically.</p>
                <label htmlFor="save-address-for-future" className="flex items-start gap-3 text-sm">
                  <Checkbox
                    id="save-address-for-future"
                    checked={saveAddressForFuture}
                    onCheckedChange={(value) => setSaveAddressForFuture(value === true)}
                  />
                  <span>
                    Save this address for future orders
                    <span className="mt-1 block text-xs text-muted-foreground">
                      This does not change your profile or any existing saved address.
                    </span>
                  </span>
                </label>
                {saveAddressForFuture ? (
                  <Field id="saveAddressLabel" label="Address label" maxLength={80} placeholder="Home, workshop, gift recipient…" required />
                ) : null}
              </div>
            ) : null}
          </div>
            {activeStep === 2 && fieldGuide}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Button type="button" className={continueButton} onClick={() => completeStep(2)}>Continue <ArrowRight className="size-4" aria-hidden="true" /></Button>
              <a href={companyPublicContacts.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-[#a8232e] underline underline-offset-2">Get address help on WhatsApp</a>
            </div>
          </CheckoutStep>
          <CheckoutStep number={4} displayNumber={3} title="Payment" active={activeStep === 4} complete={false} onChange={() => showStep(4)}>
            <details key={currentNcmQuote?.error ? 'error' : 'charge'} open={!delivery && !retainedAttempt}>
              <summary className="flex min-h-12 cursor-pointer items-center font-semibold">{deliverySummary || 'Delivery charge'}</summary>
            <p className="text-sm leading-relaxed text-[#465573]">{explainShopDelivery(parcels.length)}</p>
            {delivery ? (
              <div className="min-w-0 divide-y divide-[#e3d6c3] rounded-xl border border-[#e3d6c3] bg-white">
                {parcels.map((parcel, index) => {
                  const quote = quoteForShop(parcel.sellerId);
                  const preparation = parcel.preparationDays ?? delivery.preparationDays;
                  const min = preparation + delivery.transitMinDays, max = preparation + delivery.transitMaxDays;
                  return (
                    <div key={parcel.sellerId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 p-3.5 sm:p-4">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <Truck className="mt-0.5 size-5 shrink-0 text-[#344766]" aria-hidden="true" />
                        <div className="min-w-0 wrap-anywhere">
                          <p className="font-semibold">Parcel {index + 1} · {parcel.sellerName}</p>
                          <p className="text-sm text-[#465573]">{quote ? `${quote.originBranch} to ${quote.destinationBranch}` : `Courier delivery to ${district}`}</p>
                          {ncmQuotesEnabled ? <CheckoutParcelWeight quote={quote} /> : null}
                          <p className="text-sm text-[#205d42]">{paymentMethod !== 'cod' ? `Estimated ${min}–${max} days after payment is verified` : `Estimated arrival: ${formatParcelEstimate(estimateFrom, min, max)}`}</p>
                        </div>
                      </div>
                      {quote ? <p className="font-semibold">{money(quote.amountPaisa)}</p> : null}
                    </div>
                  );
                })}
                <p className="flex flex-wrap justify-between gap-2 p-4 text-sm font-semibold"><span>Delivery for this order</span><span>{money(delivery.chargePaisa)}</span></p>
              </div>
            ) : null}
            {ncmQuoteRequest && !currentNcmQuote ? <output className="block text-sm">Checking delivery fees with Nepal Can Move…</output> : null}
            {currentNcmQuote?.error ? (
              <div className="space-y-2 text-sm">
                <p role="alert" className="wrap-anywhere">
                  {affectedShops.length > 0 ? <strong className="block">{affectedShops.map(shop => shop.sellerName).join(', ')}</strong> : null}
                  {currentNcmQuote.error}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  {currentNcmQuote.reason === 'address' ?
                    <button type="button" className={fixLink} onClick={() => showStep(2, 'municipality')}>Check your delivery address</button>
                    : currentNcmQuote.reason !== 'pickup' && currentNcmQuote.reason !== 'bag' ?
                      <Button type="button" variant="outline" className="min-h-11" onClick={() => setNcmQuoteAttempt(attempt => attempt + 1)}>Try again</Button> : null}
                  {currentNcmQuote.reason !== 'bag' ? <Link href="/contact-us" className={fixLink}>Contact us</Link> : null}
                  {currentNcmQuote.reason === 'pickup' || currentNcmQuote.reason === 'bag'
                    ? <Link href={reviewPath} className={fixLink}>{choice ? 'Review this choice' : 'Review your bag'}</Link> : null}
                  {currentNcmQuote.reason === 'bag' && affectedShops.length > 0 ?
                    <Link href="/contact-us#contact-form-heading" className={fixLink}>Ask for delivery help</Link> : null}
                </div>
              </div>
            ) : null}
            {!delivery && !recoveryOnly && !ncmQuoteRequest && !quoteChanged ? (
              cart.hasUnavailableItems ? <Link href={reviewPath} className={fixLink}>{choice ? 'Choose again' : 'Review unavailable items in your cart'}</Link>
                : <button type="button" className={fixLink} onClick={() => showStep(2, 'municipality')}>Check your delivery address</button>
            ) : null}
            {delivery ? <p className="text-xs leading-relaxed text-[#465573]">{ncmQuotesEnabled
              ? 'Nepal Can Move sets the fee for each route. We’ll check the prices again when you place your order. Arrival dates are estimates.'
              : DELIVERY_ESTIMATE_NOTICE}</p> : null}
            </details>
            {!recoveryOnly ? (
              <div className="space-y-3">
                {paymentCapabilities.cod ? (
                  <label htmlFor="checkout-pay-cod" aria-label="Cash on delivery" className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-white p-3.5 ${paymentMethod === 'cod' ? 'border-[#14213d] ring-1 ring-[#14213d]' : 'border-[#d5c1a5]'}`}>
                    <input className="mt-1 size-4 shrink-0 accent-[#14213d]" type="radio" name="paymentMethod" id="checkout-pay-cod" aria-label="Cash on delivery" value="cod" checked={paymentMethod === 'cod'} onChange={() => setPaymentMethod('cod')} disabled={submitting} />
                    <span><span className="flex items-center gap-2 font-semibold"><Banknote className="size-4" aria-hidden="true" />Cash on delivery</span>
                      <span className="mt-1 block text-sm leading-relaxed text-[#465573]">Pay the courier when each parcel arrives. See the cash due for each parcel.</span></span>
                  </label>
                ) : null}
                {paymentCapabilities.manual_bank ? (
                  <label htmlFor="checkout-pay-bank" aria-label={bankLabel} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-white p-3.5 ${paymentMethod === 'manual_bank' ? 'border-[#14213d] ring-1 ring-[#14213d]' : 'border-[#d5c1a5]'}`}>
                    <input className="mt-1 size-4 shrink-0 accent-[#14213d]" type="radio" name="paymentMethod" id="checkout-pay-bank" aria-label={bankLabel} value="manual_bank" checked={paymentMethod === 'manual_bank'} onChange={() => setPaymentMethod('manual_bank')} disabled={submitting} />
                    <span><span className="flex items-center gap-2 font-semibold"><Landmark className="size-4" aria-hidden="true" />{bankLabel}</span>
                      <span className="mt-1 block text-sm leading-relaxed text-[#465573]">{paymentCapabilities.bankQr
                        ? 'Place your order to see the bank QR and account details.'
                        : 'Place your order to see the bank details.'} Pay once and report it within one hour. {BANK_TRANSFER_REPORT_REQUIREMENTS} Our team checks that the money arrived.</span></span>
                  </label>
                ) : null}
                {paymentCapabilities.fonepay ? (
                  <label htmlFor="checkout-pay-fonepay" aria-label="Fonepay" className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-white p-3.5 ${paymentMethod === 'fonepay' ? 'border-[#14213d] ring-1 ring-[#14213d]' : 'border-[#d5c1a5]'}`}>
                    <input className="mt-1 size-4 shrink-0 accent-[#14213d]" type="radio" name="paymentMethod" id="checkout-pay-fonepay" value="fonepay" checked={paymentMethod === 'fonepay'} onChange={() => setPaymentMethod('fonepay')} disabled={submitting || fonepayOutOfRange} />
                    <span><strong>Fonepay</strong>
                      {paymentCapabilities.fonepayStaging ? <strong className="block text-sm text-[#A8232E]">This test uses real money. We won’t ship this order.</strong> : null}
                      {paymentCapabilities.deliveryTest ? <strong className="block text-sm text-[#A8232E]">This is a real payment. Staff will check the parcel before they request pickup.</strong> : null}
                      <span className="block text-sm text-[#465573]">Pay with your banking app. We’ll check the payment for you.{paymentCapabilities.fonepayPilot && !paymentCapabilities.deliveryTest ? ' For this test, leave out credit and discount codes.' : ''}{fonepayOutOfRange ? <span className="block font-semibold text-[#A8232E]">{paymentCapabilities.deliveryTest ? 'Check the delivery price.' : 'Choose another way to pay.'} Fonepay accepts totals from NPR 1 to {money(paymentCapabilities.fonepayLimit!)}.</span> : null}</span></span>
                  </label>
                ) : null}
                {paymentCapabilities.cod && paymentMethod === 'cod' && codConfirmationRequired ? <p className="rounded-xl bg-[#f1e4c5] p-3.5 text-sm leading-relaxed">{COD_CONFIRMATION_NOTICE}</p> : null}
                {!paymentCapabilities.cod && !paymentCapabilities.manual_bank && !paymentCapabilities.fonepay ? <p className="text-sm">{paymentCapabilities.deliveryTest ? 'This shop is testing delivery. Remove its items to order from other shops.' : 'New payment methods are unavailable for this cart. You can still check a retained prior attempt.'}</p> : null}
              </div>
            ) : null}
            {customerEmail && !recoveryOnly && !paymentCapabilities.deliveryTest ? (
              <>
                <label htmlFor="checkout-use-credit" className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e3d6c3] bg-white p-3.5 text-sm">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#ddece3] text-[#205d42]"><Wallet className="size-4" aria-hidden="true" /></span>
                    <span><strong id="checkout-use-credit-label" className="block">Use shopping credit</strong>
                      <span id="checkout-use-credit-help" className="block text-[#465573]">{money(walletBalancePaisa)} available
                        <span className="mt-1 block text-xs text-[#465573]">Applies to products. {serviceFee.chargedPaisa > 0 ? 'Delivery and the customer service fee remain' : 'Delivery remains'} payable {paymentMethod === 'fonepay' ? 'through Fonepay' : paymentMethod === 'manual_bank' ? 'by bank transfer' : 'in cash'}.</span></span></span>
                  </span>
                  <Switch id="checkout-use-credit" aria-labelledby="checkout-use-credit-label" aria-describedby="checkout-use-credit-help" checked={useWallet} onCheckedChange={setUseWallet} disabled={!walletBalancePaisa || submitting} />
                </label>
                <CheckoutPromoControl buyNow={buyNow} key={cart.itemSubtotalPaisa} subtotalPaisa={cart.itemSubtotalPaisa} referralCode={referralCode} onQuote={setPromoQuote}
                  onPending={pending => setPromoPendingFor({ subtotalPaisa: cart.itemSubtotalPaisa, pending })} disabled={submitting} />
                <details open={initialReferralCode ? true : undefined}>
                  <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-[#a8232e] underline underline-offset-2">Have a friend’s referral code?</summary>
                  <div className="space-y-2 rounded-xl border border-[#e3d6c3] bg-white p-3.5">
                    <Label htmlFor="referral-code">Referral code</Label>
                    <Input id="referral-code" className="h-11 uppercase" value={referralCode} maxLength={16}
                      aria-invalid={issue?.id === 'referral-code'} aria-describedby={issue?.id === 'referral-code' ? 'referral-code-error' : undefined}
                      onChange={event => setReferralCode(event.target.value.toUpperCase())} placeholder="16-character code" autoComplete="off" />
                    {issue?.id === 'referral-code' ? <FieldError issue={issue} /> : null}
                    <p className="text-xs leading-relaxed text-[#465573]">First order only.{' '}
                      {referralCampaign ? `${money(referralCampaign.friendDiscountPaisa)} off ${money(referralCampaign.minimumSubtotalPaisa)}+ in products. ` : ''}
                      Eligibility is checked when you order. Clear the code to order without the offer.
                    </p>
                  </div>
                </details>
              </>
            ) : null}
        {published.config && published.config.fields.some((field) =>
          field.status === 'active' && !checkoutBuiltInKeys.has(canonicalKey(field.key))) ? (
          <section className="rounded-xl border border-[#e3d6c3] bg-white p-4">
            <h2 className="text-lg font-semibold">Order details</h2>
            <ConfiguredFields config={published.config} baseKeys={checkoutBaseKeys}
              errors={issue?.customId ? { [issue.customId]: issue.message } : undefined} />
          </section>
        ) : published.config ? (
          <input type="hidden" name="formVersion" value={published.config.version} />
        ) : null}
        {published.status !== 'inactive' && !published.canSubmit ? (
          <section id="checkout-preparation" tabIndex={-1} className="space-y-3 rounded-2xl border bg-card p-5 sm:p-7" aria-label="Checkout preparation">
            <output className="block" aria-live="polite">
              {published.status === 'loading'
                ? 'Preparing checkout…'
                : published.status === 'stale'
                  ? 'Checkout details changed. Reload checkout and review your answers before trying again.'
                  : 'We couldn’t prepare checkout. Please retry.'}
            </output>
            <p className="text-sm text-muted-foreground">
              Your entered details stay in this page while checkout reloads. Review them before placing your order.
            </p>
            <Button type="button" id="checkout-refresh" variant="outline" disabled={published.status === 'loading' || submitting}
              onClick={published.refresh}>
              {published.status === 'loading' ? 'Loading checkout…' : 'Retry loading checkout'}
            </Button>
          </section>
        ) : null}
        <label
          htmlFor="checkout-terms"
          className="mt-6 flex cursor-pointer items-start gap-3 text-sm leading-6"
        >
          <Checkbox
            id="checkout-terms"
            checked={accepted}
            onCheckedChange={(value) => setAcceptedPolicyContext(value === true ? policyContext ?? null : null)}
            className="mt-1"
          />
          <span>
            I agree to the{' '}
            <Link
              href="/terms"
              className="font-semibold text-primary underline"
              target="_blank"
            >
              customer terms
            </Link>
            {' '}and the{' '}
            <Link href="/returns" className="font-semibold text-primary underline" target="_blank">
              returns & refunds policy
            </Link>
            . <span className="text-xs text-muted-foreground">(required)</span>
          </span>
        </label>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Your information is handled under our{' '}
            <Link
              href="/privacy"
              className="font-semibold text-primary underline"
              target="_blank"
            >
              Privacy Policy
            </Link>{' '}
          . Read our{' '}
          <Link href="/shipping" className="font-semibold text-primary underline" target="_blank">
            Shipping & Delivery Policy
          </Link>
          .
        </p>
        {error ? (
          <p
            role="alert"
            ref={errorSummary}
            tabIndex={-1}
            className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm font-medium text-destructive"
          >
            {error}
          </p>
        ) : null}
        {cart.hasUnavailableItems ? (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-destructive/10 p-4 text-sm text-destructive"
          >
            {choice ? 'This choice changed. Open the product and choose again.' : 'An item’s availability changed. Return to your cart to update it before placing the order.'}
          </p>
        ) : null}
        {activeStep === 4 && fieldGuide}
        {quoteChanged ? <Button type="button" variant="outline" className="mt-3 w-full" disabled={submitting} onClick={() => {
          if (submittingRef.current) return;
          clearCheckoutRetry(checkoutAttemptKey);
          window.location.reload();
        }}>Review updated checkout</Button> : null}
        {paymentCapabilities.deliveryTest && (!paymentCapabilities.fonepay || fonepayOutOfRange) ?
          <output className="mt-3 block text-sm">{fonepayOutOfRange ? 'The total is outside the test limit. Check the delivery address or ask the shop for help.' : 'Only the test buyer can order one test item. Check your account and bag.'}</output> : null}
        {!recoveryOnly && !submitting ? (
          <div id="checkout-next" className="grid justify-items-start text-sm text-[#344766] empty:hidden" aria-live="polite">
            {contactGuide}
            {!published.canSubmit && published.status !== 'inactive' ? (
              <button type="button" className={fixLink}
                onClick={() => showStep(4, published.status === 'loading' ? 'checkout-preparation' : 'checkout-refresh')}>
                Check why checkout is waiting
              </button>
            ) : null}
            {!accepted && policyContext ? <button type="button" className={fixLink}
              onClick={() => showStep(4, 'checkout-terms')}>Review and accept the terms to continue</button> : null}
            {!policyContext ? <p>Reload checkout to get the latest terms.</p> : null}
            {cart.hasUnavailableItems || !paymentCapabilities[paymentMethod] || total === null
              ? <Link className={fixLink} href={reviewPath}>{choice ? 'Review this choice before paying' : 'Review your cart before paying'}</Link>
              : currentNcmQuote?.error
                ? <button type="button" className={fixLink} onClick={() => showStep(2,'municipality')}>Check delivery address</button>
              : !quoteChanged && ((!delivery && !ncmQuoteRequest) || (paymentMethod === 'fonepay' && fonepayOutOfRange))
                ? <button type="button" className={fixLink} onClick={() => showStep(2, 'municipality')}>Check your delivery address and fee</button>
                : promoPending ? <p>Checking your discount…</p> : null}
            {legacyAttempt && !legacyAcknowledged ? <Link className={fixLink} href="/account/orders">Check your earlier orders first</Link> : null}
          </div>
        ) : null}
        {!recoveryOnly?<Button
          aria-label={submitting ? 'Placing order…' : placeOrderLabel}
          aria-describedby={submitting ? undefined : 'checkout-next'}
          type="submit"
          disabled={(legacyAttempt&&!legacyAcknowledged) || !paymentCapabilities[paymentMethod] || (paymentMethod==='fonepay' && fonepayOutOfRange) || submitting || promoPending || cart.items.length === 0 || cart.hasUnavailableItems || !published.canSubmit || !contactsVerified || !accepted || !delivery || total === null}
          className="mt-2 min-h-[3.5rem] w-full rounded-lg bg-[#a8232e] px-3 text-base text-white hover:bg-[#8d1b25]"
        >
          {submitting ? 'Placing order…' : placeOrderLabel}
          {!submitting && total !== null ? <span aria-hidden="true"> · {money(total)}</span> : null}
        </Button>:null}
        {retainedAttempt ? <div className="mt-3 space-y-2 rounded-xl border p-3">
          <p className="text-sm">Try again only if you still want this order. If it went through, we’ll show it to you. Otherwise, this can place it. We use the same offer and your original shopping-credit choice, even if your balance changed.</p>
          <Button type="submit" data-checkout-retry className="w-full" variant="outline" disabled={submitting || !published.canSubmit}>Try the same order again</Button>
        </div> : null}
        {retainedAttempt || legacyAttempt || error ? <div className="mt-6 border-t pt-4">
          <p className="text-sm">Starting over won’t cancel an order you already placed.</p>
          <Button type="button" variant="outline" className="mt-3 w-full"  disabled={submitting} onClick={async () => {
          if (!(await askBeforeChange("Have you checked your orders? Starting over does not cancel the first order. You could end up with two orders. Continue?"))) return;
          setLegacyAcknowledged(true); clearCheckoutRetry(checkoutAttemptKey); freshAttempts.current.clear(); checkoutIntent.current = null; setAttemptRevision(value=>value+1); setError(""); setQuoteChanged(false); published.refresh();
        }}>Start a different order</Button></div> : null}
        <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">
          Availability and price are verified again before confirmation.
        </p>

          </CheckoutStep>
        </div>
        <aside className={`${card} min-w-0 p-5 sm:p-6 lg:-mt-[4.5rem]`}>
          <h2 className="text-lg font-semibold">{recoveryOnly ? 'Check your last order' : `Your order · ${cart.itemCount} ${cart.itemCount === 1 ? 'item' : 'items'}`}</h2>
          {recoveryOnly ? <p className="mt-3 text-sm leading-relaxed text-[#465573]">{buyNow ? 'This Buy now checkout has ended.' : 'Your cart is empty.'} Check your orders before trying again.</p> : (
            <>
              <div className="mt-5 space-y-4">
                {parcels.map((parcel, index) => {
                  const quoteCharge = deliveryBySeller?.get(parcel.sellerId);
                  const cash = parcelCash?.get(parcel.sellerId);
                  return (
                    <section key={parcel.sellerId} className="min-w-0 space-y-3 border-b border-dashed border-[#e3d6c3] pb-4" aria-labelledby={`checkout-summary-parcel-${index}`}>
                      <div className="flex flex-wrap justify-between gap-x-2 text-sm text-[#655848]">
                        <h3 id={`checkout-summary-parcel-${index}`} className="wrap-anywhere">Parcel {index + 1} · {parcel.sellerName}</h3>
                        {quoteCharge !== undefined ? <span>Delivery {money(quoteCharge)}</span> : null}
                      </div>
                      {ncmQuotesEnabled ? <CheckoutParcelWeight quote={quoteForShop(parcel.sellerId)} /> : null}
                      <ul className="space-y-2">
                        {parcel.items.map(item => (
                          <li key={item.id} className="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                            <span className="relative grid size-11 place-items-center overflow-hidden rounded-lg border border-[#e3d6c3] bg-white">
                              {item.primaryMediaId ? <Image src={`/api/product-media/${item.primaryMediaId}`} alt="" width={44} height={44} data-media-mode="cover" sizes="44px" unoptimized className="size-11 object-cover" /> : <Package className="size-4 text-muted-foreground" aria-hidden="true" />}
                            </span>
                            <div className="min-w-0 wrap-anywhere">
                              <span>{item.nameEn}{item.quantity > 1 ? ` × ${item.quantity}` : ''}</span>
                              {item.selectedOffer ? <span className="block text-xs text-muted-foreground">{item.selectedOffer.selection.map(option => `${option.name}: ${option.value}`).join(' / ')}{item.selectedOffer.unitsPerOffer > 1 ? ' · '+item.selectedOffer.unitsPerOffer+' '+item.selectedOffer.baseUnit+(item.selectedOffer.baseUnit === 'piece' ? 's' : '') : ''}</span> : null}
                              <SellerDisclosure companyOwned={item.companyOwned} managed={item.participationRoute === 'managed_maker'} supplierName={item.makerName ?? item.tradingName} legalSellerName={item.legalSellerName} />
                            </div>
                            <strong className="text-right">{item.pricePaisa === null ? 'Review price' : money(item.pricePaisa * item.quantity)}</strong>
                          </li>
                        ))}
                      </ul>
                      {cash !== undefined ? <CustomerParcelCash amountPaisa={cash} /> : null}
                    </section>
                  );
                })}
              </div>
              {parcels.length > 1 ? <p className="mt-3 rounded-lg bg-white p-3 text-sm leading-5 text-[#344766]">{explainShopDelivery(parcels.length)}</p> : null}
              {delivery && paymentMethod === 'cod' && !parcelCash ? <p className="mt-3 text-sm text-[#465573]">The exact cash for each parcel will appear after your order is placed.</p> : null}
              <dl data-promo-discount-paisa={currentPromoQuote?.discountPaisa ?? 0} className="mt-5 space-y-3 text-sm">
                <div className="flex flex-wrap justify-between gap-x-3"><dt>Items</dt><dd>{money(cart.itemSubtotalPaisa)}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-3"><dt>Delivery</dt><dd>{delivery ? money(delivery.chargePaisa) : currentNcmQuote?.error ? 'Quote unavailable' : ncmQuoteRequest ? 'Quote pending' : 'Next step'}</dd></div>
                {currentPromoQuote ? <div className="flex flex-wrap justify-between gap-x-3"><dt>Promo discount · {currentPromoQuote.code}</dt><dd>−{money(currentPromoQuote.discountPaisa)}</dd></div> : null}
                {referralDiscount > 0 ? <div className="flex flex-wrap justify-between gap-x-3"><dt>Referral discount (subject to eligibility)</dt><dd>−{money(referralDiscount)}</dd></div> : null}
                {walletUsed > 0 ? <div className="flex flex-wrap justify-between gap-x-3"><dt>Shopping credit</dt><dd>−{money(walletUsed)}</dd></div> : null}
              </dl>
              <CustomerServiceFeeBreakdown className="mt-3"
                standardPaisa={'standardPaisa' in serviceFee ? serviceFee.standardPaisa : serviceFee.chargedPaisa}
                waivedPaisa={'waivedPaisa' in serviceFee ? serviceFee.waivedPaisa : 0}
                netPaisa={serviceFee.chargedPaisa}
                campaignName={'campaign' in serviceFee ? serviceFee.campaign?.name ?? null : null}
                source="estimate" />
              <dl className="mt-4 border-t border-[#e3d6c3] pt-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
                  <dt>{delivery ? paymentMethod === 'fonepay' ? 'Total by Fonepay' : paymentMethod === 'manual_bank' ? 'Total by bank transfer' : 'Total on delivery' : 'Subtotal before delivery'}</dt>
                  <dd className="text-2xl font-bold tabular-nums">{total === null ? 'Review updated benefits' : money(total)}</dd>
                </div>
              </dl>
            </>
          )}
          <Link href={reviewPath} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-[#a8232e] underline">{choice ? 'Change this choice' : 'Edit your cart'}</Link>
        </aside>
      </div>
    </form>
    </CheckoutIssue.Provider>
  );
}

function Field({
  id,
  label,
  required,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  const issue = useContext(CheckoutIssue);
  const error = issue?.id === id ? issue : null;
  const optional = !required && !/\(optional\)/i.test(label);
  return <FieldLine id={id} label={optional ? label + ' (optional)' : label} error={error?.message}>
    {control => <Input name={id} className="h-12 text-base" required={required} {...props} {...control}
      aria-invalid={control['aria-invalid'] || props['aria-invalid']}
      aria-describedby={[props['aria-describedby'], control['aria-describedby']].filter(Boolean).join(' ') || undefined} />}
  </FieldLine>;
}

function FieldError({issue}: {issue: FieldIssue}) {
  return <p id={issue.id + '-error'} role="alert" className="text-sm font-medium text-[#a8232e]">{issue.message}</p>;
}

function FieldLabel({ htmlFor, required, children }: { htmlFor: string; required?: boolean; children: React.ReactNode }) {
  const alreadyOptional = typeof children === 'string' && /\(optional\)/i.test(children);
  return <Label htmlFor={htmlFor}>
    {children}
    {required ? null
      : !alreadyOptional ? <span className="text-xs text-muted-foreground">(optional)</span> : null}
  </Label>;
}

/** Mounted only for authenticated checkout. Guests do not load quote configuration. */
function CheckoutPromoControl({ buyNow, subtotalPaisa, referralCode, onQuote, onPending, disabled }: {
 buyNow?:string;
 subtotalPaisa:number; referralCode:string; onQuote:(quote:CheckoutPromoQuote|null)=>void; onPending:(pending:boolean)=>void; disabled:boolean;
}) {
 const published=usePublishedFormConfig('commerce.promo-quote');
 const [code,setCode]=useState(''); const [quote,setQuote]=useState<CheckoutPromoQuote|null>(null);
 const [loading,setLoading]=useState(false); const [message,setMessage]=useState('');
 const generation=useRef(0);
 useEffect(()=>{const requestGeneration=generation;return ()=>{requestGeneration.current++;};},[]);
 function remove(){generation.current++;setCode('');setQuote(null);onQuote(null);setLoading(false);onPending(false);setMessage('');}
 async function apply(){
  if(disabled||!published.canSubmit||!published.config)return;
  let normalized;
  try{normalized=normalizePromoCode(code);}catch{setMessage('Use 3–32 letters, numbers, hyphens or underscores.');return;}
  const token=++generation.current;setLoading(true);onPending(true);setMessage('');
  try{
   const response=await fetch(checkoutPath('/api/checkout/promo', buyNow),{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({code:normalized,formVersion:published.config.version,customAnswers:[]})});
   const decoded:unknown=await response.json();
   if(token!==generation.current)return;
   const result=decoded!==null&&typeof decoded==='object'&&!Array.isArray(decoded)?decoded as Record<string,unknown>:{};
   if(response.status===409&&result.code==='stale_version')published.handleSubmissionResponse(response,'stale_version');
   if(!response.ok)throw new Error(typeof result.error==='string'?result.error:'Promo could not be quoted.');
   if(!validCheckoutPromoQuote(decoded)||decoded.code!==normalized||decoded.subtotalPaisa!==subtotalPaisa||decoded.discountPaisa>subtotalPaisa||decoded.expiresAt<=Date.now())
    throw new Error('The promo quote could not be verified. Review your cart and try again.');
   const nextQuote=decoded;
   if(quote&&(quote.revision!==nextQuote.revision||quote.discountPaisa!==nextQuote.discountPaisa||quote.quoteIntent!==nextQuote.quoteIntent)&&
    !(await askBeforeChange('Promo terms changed. Apply the newly quoted discount of '+money(nextQuote.discountPaisa)+'?'))){
     setQuote(null);onQuote(null);setMessage('Changed promo terms were not accepted. Apply again to review them.');return;}
   setQuote(nextQuote);onQuote(nextQuote);setCode(normalized);setMessage('Applied '+normalized+' · '+nextQuote.label);
  }catch(reason){if(token===generation.current){setQuote(null);onQuote(null);setMessage(reason instanceof Error?reason.message:'Promo could not be quoted.');}}
  finally{if(token===generation.current){setLoading(false);onPending(false);}}
 }
 return <div className="space-y-2">
  <Label htmlFor="promo-code">Promo code</Label>
  <Input id="promo-code" autoComplete="off" maxLength={32} value={code} disabled={disabled}
   onChange={event=>{generation.current++;setCode(event.target.value);setQuote(null);onQuote(null);setLoading(false);onPending(false);setMessage('');}}/>
  <div className="flex flex-wrap gap-2"><Button type="button" onClick={()=>void apply()} disabled={disabled||!code.trim()||!published.canSubmit}>Apply promo</Button>
   {code && <Button type="button" variant="outline" onClick={remove} disabled={disabled}>Remove promo</Button>}</div>
  {loading?<output data-promo-loading>Checking promo…</output>:null}
  {message?<p role={quote?'status':'alert'} className="text-sm">{message}</p>:null}
  {published.message?<p role="alert">{published.message}<Button type="button" onClick={published.refresh}>Refresh promo form</Button></p>:null}
  {quote?<p className="text-xs">Minimum products: {money(quote.minimumSubtotalPaisa)}. Ends {new Date(quote.expiresAt).toLocaleString('en-NP',{timeZone:'Asia/Kathmandu'})}. Live revision {quote.revision}.</p>:null}
  <p className="text-xs text-muted-foreground">Promo and referral discounts cannot be combined.{referralCode.trim()&&quote?' Your promo is selected; the referral code will not be submitted.':''} Delivery remains payable. Apply again to review updated terms.</p>
  <Link href="/promo-code-terms" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4">Promo code terms</Link>
 </div>;
}


function validCheckoutPromoQuote(value:unknown):value is CheckoutPromoQuote {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const q=value as Record<string,unknown>;
 return typeof q.campaignId==='string'&&q.campaignId.length>0&&typeof q.code==='string'&&typeof q.label==='string'&&
 typeof q.revision==='number'&&Number.isSafeInteger(q.revision)&&q.revision>0&&
 typeof q.discountPaisa==='number'&&Number.isSafeInteger(q.discountPaisa)&&q.discountPaisa>=0&&
 typeof q.subtotalPaisa==='number'&&Number.isSafeInteger(q.subtotalPaisa)&&q.subtotalPaisa>=0&&
 typeof q.minimumSubtotalPaisa==='number'&&Number.isSafeInteger(q.minimumSubtotalPaisa)&&q.minimumSubtotalPaisa>=0&&
 typeof q.expiresAt==='number'&&Number.isSafeInteger(q.expiresAt)&&typeof q.quoteIntent==='string'&&/^[0-9a-f]{64}$/.test(q.quoteIntent);
}


const subscribeToCheckoutAttempt = () => () => undefined;
interface CheckoutRetryMetadata {
  paymentMethod?:CheckoutPaymentMethod;
  version: 1;
  requestId: string;
  intentHash: string;
  formVersion: number;
  deliveryRateVersion: string;
  useWallet: boolean;
  promo?: { code: string; revision: number; quoteIntent: string };
  reviewedQuote?: ReviewedCheckoutQuote;
}
function validCheckoutRetry(value: unknown, requestId: string): value is CheckoutRetryMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const metadata = value as Record<string,unknown>;
  if (Object.keys(metadata).some(key=>!['version','requestId','intentHash','formVersion','deliveryRateVersion','useWallet','promo','reviewedQuote','paymentMethod'].includes(key)) ||
    metadata.version !== 1 || typeof metadata.useWallet !== 'boolean' || metadata.requestId !== requestId || !/^[0-9a-f-]{36}$/i.test(requestId) ||
    typeof metadata.intentHash !== 'string' || !/^[0-9a-f]{64}$/.test(metadata.intentHash) ||
    typeof metadata.formVersion !== 'number' || !Number.isSafeInteger(metadata.formVersion) || metadata.formVersion < 1 ||
    typeof metadata.deliveryRateVersion !== 'string' || !metadata.deliveryRateVersion.trim() || metadata.deliveryRateVersion.length > 120)
    return false;
  if(metadata.paymentMethod!==undefined&&metadata.paymentMethod!=='cod'&&metadata.paymentMethod!=='manual_bank'&&metadata.paymentMethod!=='fonepay')return false;
  if (metadata.reviewedQuote !== undefined) {
    try { parseReviewedCheckoutQuote(metadata.reviewedQuote); } catch { return false; }
  }
  if (metadata.promo === undefined) return true;
  if (!metadata.promo || typeof metadata.promo !== 'object' || Array.isArray(metadata.promo)) return false;
  const promo = metadata.promo as Record<string,unknown>;
  if (Object.keys(promo).some(key=>!['code','revision','quoteIntent'].includes(key)) ||
    typeof promo.code !== 'string' || typeof promo.revision !== 'number' || !Number.isSafeInteger(promo.revision) || promo.revision < 1 ||
    typeof promo.quoteIntent !== 'string' || !/^[0-9a-f]{64}$/.test(promo.quoteIntent)) return false;
  try { return normalizePromoCode(promo.code) === promo.code; } catch { return false; }
}
function readCheckoutRetry(key: string, requestId: string): CheckoutRetryMetadata | null {
  try {
    const raw = sessionStorage.getItem(key+':retry-metadata');
    if (raw === null) return null;
    if (raw.length > 16384) throw new Error();
    const decoded:unknown = JSON.parse(raw);
    if (!validCheckoutRetry(decoded,requestId)) throw new Error();
    return decoded;
  } catch {
    throw new Error('The prior order retry metadata could not be verified. Check your orders before explicitly starting a new attempt.');
  }
}
function saveCheckoutRetry(key: string, metadata: CheckoutRetryMetadata): void {
  try {
    if (!validCheckoutRetry(metadata,metadata.requestId)) throw new Error();
    const raw = JSON.stringify(metadata);
    if (raw.length > 16384) throw new Error();
    sessionStorage.setItem(key+':retry-metadata',raw);
  } catch {
    throw new Error('Browser session storage could not retain this order attempt. No order was sent. Enable storage before retrying.');
  }
}
function clearCheckoutRetry(key: string): void {
  clearSessionAttempt(key);
  try { sessionStorage.removeItem(key+':retry-metadata'); }
  catch { /* A confirmed result cannot be reversed by storage failure. */ }
}
