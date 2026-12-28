import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { ProductIntakeStart } from '@/components/seller/product-intake-start';
import { ProductIntakeWorkspace } from '@/components/seller/product-intake-workspace';
import { requireSellerCenterPage } from '@/lib/auth/seller-center';
import { requireDatabase } from '@/lib/db/d1';
import { getProductWorkspace } from '@/lib/products/intake-workspace';
import { listSellerIntakeStarter, recoverFirstProductSave } from '@/lib/products/intake-starter';
import { getCategoryDetailGroups } from '@/lib/products/category-contracts';
import { listActiveCategories, listActiveOccasions } from '@/lib/db/repositories/products';
import { getSellerCommissionTerms } from '@/lib/db/repositories/commission-rates';
import { DeliveryRateConflictError, getDeliveryRates } from '@/lib/db/repositories/delivery-rates';
import { CommissionRateUnavailableError, getEffectiveBusinessSetting } from '@/lib/db/repositories/business-settings';
import { getManagedTermsOffers } from '@/lib/managed-commerce/accepted-terms';
import { getProductMaterialSuggestions } from '@/lib/products/material-settings';
import type { PriceScenario } from '@/lib/products/price-guidance';
import { packedWeightSchemaAvailable } from '@/lib/shipping/packed-weight-storage';
import { ncmRateCheckout } from '@/lib/delivery/ncm-checkout';
import { ncmWeightTariff } from '@/lib/delivery/ncm-weight-price';
import { phaseOneMarketplacePolicy } from '@/lib/marketplace/policy';
import { usesGuidedProductEditor } from '@/lib/products/guided-product-steps';
import { listOwnerGiftOccasions } from '@/lib/products/seller-gift-occasions';
import { variantPricingMode } from '@/lib/products/variant-pricing';

export const dynamic = 'force-dynamic';

async function currentPricing(database: D1Database, sellerId: string): Promise<PriceScenario | null> {
  const now = Date.now();
  const participation = await database.prepare('SELECT participation_route AS route, commercial_model AS model FROM seller_participation_profiles WHERE seller_id=?')
    .bind(sellerId).first<{ route: string; model: string | null }>();
  try {
    if (participation?.route === 'managed_maker') {
      if (participation.model === null) {
        // Draft estimates can use the published fee while the maker is awaiting a commercial model.
        const retention = await getEffectiveBusinessSetting(database, 'managed_sale_linked_platform_retention_bps', now);
        if (!retention.versionId) return null;
        return { route: 'sale_linked', versionId: retention.versionId, basisPoints: retention.value,
          effectiveAt: retention.effectiveFrom ?? 0, observedAt: now, accepted: false };
      }
      if (participation.model !== 'managed_sale_linked_percentage_v1') return null;
      const { current } = await getManagedTermsOffers(database, sellerId, now);
      return { route: 'sale_linked', versionId: current.id, basisPoints: current.retentionBps, effectiveAt: current.effectiveFrom, observedAt: now, accepted: !!current.accepted };
    }
    const current = await getSellerCommissionTerms(database, sellerId, now);
    return { route: 'registered', versionId: current.version, basisPoints: current.basisPoints, effectiveAt: current.effectiveAt ?? 0, observedAt: now, accepted: current.acceptedAt !== null };
  } catch (error) {
    if (error instanceof CommissionRateUnavailableError) return null;
    throw error;
  }
}

export default async function NewProductPage({ searchParams }: {
  searchParams: Promise<{ draftId?: string; offer?: string; start?: string; saveId?: string }>;
}) {
  const owner = await requireSellerCenterPage('/seller/products/new');
  if (!owner.sellerId) return <div className="space-y-4">
    <h1 className="font-heading text-3xl">Finish registration to add a product</h1>
    <p>Submit your application first. You can prepare private product drafts while we review it.</p>
    <Link href="/sell/apply" className="section-link">Continue registration</Link>
  </div>;
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const { draftId: requestedDraft, offer, start, saveId } = await searchParams;
  const draftId = requestedDraft || (saveId && typeof saveId === 'string'
    ? await recoverFirstProductSave(database, owner.userId, owner.sellerId, saveId) : null);
  if (!draftId && saveId) return <section className="space-y-3">
    <h1 className="font-heading text-2xl">We couldn’t find a saved draft</h1>
    <p>Your last save may still be on the way. Check your connection, then try again or open your saved products.</p>
    <a className="section-link inline-flex min-h-11 items-center" href={'/seller/products/new?saveId=' + encodeURIComponent(saveId)}>Check save again</a>
    <Link className="section-link ml-4 inline-flex min-h-11 items-center" href="/seller/products/new">Open saved products</Link>
  </section>;
  if (!draftId && !offer && start !== 'new') {
    const starter = await listSellerIntakeStarter(database, owner.userId, owner.sellerId);
    return <ProductIntakeStart actorId={owner.userId} {...starter} />;
  }
  const [initial, categories, occasions, sellerOccasions, materialSuggestions, pricing, packedWeightAvailable, launchPricing, profitHelper, listingAi] = await Promise.all([
    draftId ? getProductWorkspace(database, owner.userId, draftId) : null,
    listActiveCategories(database),
    listActiveOccasions(database),
    listOwnerGiftOccasions(database, owner.userId),
    getProductMaterialSuggestions(database),
    currentPricing(database, owner.sellerId),
    packedWeightSchemaAvailable(database),
    variantPricingMode(database),
    getEffectiveBusinessSetting(database, 'product_profit_helper_enabled', new Date().getTime()),
    getEffectiveBusinessSetting(database, 'seller_listing_ai_enabled', new Date().getTime()).catch(() => null),
  ]);
  if (initial?.putAside) return <section className="space-y-3">
    <h1 className="font-heading text-2xl">This draft was put aside</h1>
    <p>Its photos and details are saved. Restore it before making changes.</p>
    <Link className="section-link inline-flex min-h-11 items-center" href="/seller/products/intakes?view=older">Open older drafts</Link>
  </section>;
  const initialCategoryModel = initial?.category ?? await getCategoryDetailGroups(database, null);
  const guided = usesGuidedProductEditor(initial);
  const deliveryRates = guided ? await getDeliveryRates(database).catch(error => {
    if (error instanceof DeliveryRateConflictError) return null;
    throw error;
  }) : null;
  const returnPolicy = phaseOneMarketplacePolicy.value.returns;
  // Only the parcel limit is needed in the seller editor. Keep the rate settings on the server.
  let maxPackedWeightGrams: number | null | undefined;
  if (packedWeightAvailable && ncmRateCheckout(env)) {
    try {
      maxPackedWeightGrams = ncmWeightTariff(env)?.maxGrams;
    } catch {
      // null means a configured rate is unavailable. Drafts remain editable.
      maxPackedWeightGrams = null;
    }
  }
  return <ProductIntakeWorkspace actorId={owner.userId} key={owner.userId + ':' + (initial?.id ?? 'new')}
    categories={categories} occasions={[...occasions, ...sellerOccasions]} materialSuggestions={materialSuggestions} initial={initial}
    initialOfferId={offer} initialCategoryModel={initialCategoryModel} studio guided={guided}
    returnWindowDays={returnPolicy.generalRequestWindowDays} returnPolicyEnabled={returnPolicy.changeOfMindEnabled}
    pricing={pricing} launchPricing={launchPricing} profitHelperEnabled={profitHelper.value}
    listingAiEnabled={listingAi?.value === true}
    tradingName={owner.tradingName} packedWeightAvailable={packedWeightAvailable} maxPackedWeightGrams={maxPackedWeightGrams}
    sellerId={owner.sellerId} deliveryRates={deliveryRates} />;
}
