import { readStorefrontSections } from '../catalog/storefront-reads';
import { getEffectiveBusinessSetting } from '../db/repositories/business-settings';
import { countPublishedProducts, type PublicCatalogueFilters } from '../db/repositories/products';
import { PublicCatalogueRequest } from '../products/public-catalogue-query';
import { activeHomepageBanners, hasHomepageBannerCollection } from './banner-campaign';
import type { HomepageHeroSlide, HomepageHeroSlides } from './hero-slides';

type CategoryReference = { id: string; slug: string };

export function homepageBannerCatalogue(
  slide: HomepageHeroSlide, categories: readonly CategoryReference[],
): Pick<PublicCatalogueFilters, 'productIds' | 'categorySlugs'> | null {
  const campaign = slide.campaign;
  if (!campaign || !hasHomepageBannerCollection(campaign)) return null;
  const category = categories.find(({ id }) => id === campaign.destinationCategoryId);
  if (campaign.destinationCategoryId && !category) return null;
  return { productIds: campaign.productIds, categorySlugs: category ? [category.slug] : undefined };
}

export async function homepageBannerHasDestination(
  database: D1Database, slide: HomepageHeroSlide, categories: readonly CategoryReference[],
  request?: PublicCatalogueRequest,
): Promise<boolean> {
  const campaign = slide.campaign;
  if (!campaign) return false;
  if (campaign.placement === 'category' && !categories.some(({ id }) => id === campaign.placementCategoryId)) return false;
  if (!hasHomepageBannerCollection(campaign)) return Boolean(slide.primaryActionHref);
  const filters = homepageBannerCatalogue(slide, categories);
  return filters !== null && (await countPublishedProducts(database, filters, request)) > 0;
}

export async function visibleHomepageBanners(
  database: D1Database, slides: HomepageHeroSlides, categories: readonly CategoryReference[], now: number,
  predicate: (slide: HomepageHeroSlide) => boolean,
  request = new PublicCatalogueRequest(database, now),
): Promise<HomepageHeroSlides> {
  const possible = activeHomepageBanners(slides, now).filter(predicate);
  const available = await readStorefrontSections(possible.map(slide => () => homepageBannerHasDestination(database, slide, categories, request)));
  return possible.filter((_, index) => available[index]);
}

export async function readShopHomepageBanners(database: D1Database, categories: readonly CategoryReference[],
  options: { categoryId?: string; bannerId?: string }, now = Date.now(),
  request = new PublicCatalogueRequest(database, now)): Promise<HomepageHeroSlides> {
  if (!options.categoryId && !options.bannerId) return [];
  const effective = await getEffectiveBusinessSetting(database, 'homepage_hero_slides', now);
  return visibleHomepageBanners(database, effective.value, categories, now, slide => options.bannerId
    ? slide.id === options.bannerId && hasHomepageBannerCollection(slide.campaign)
    : slide.campaign?.placement === 'category' && slide.campaign.placementCategoryId === options.categoryId, request);
}
