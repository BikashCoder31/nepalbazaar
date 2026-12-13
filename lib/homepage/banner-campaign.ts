import type { HomepageHeroSlide, HomepageHeroSlides } from './hero-slides';

export const homepageBannerPlacements = {
  hero: 'Top slideshow',
  'below-hero': 'Below the top slideshow',
  category: 'Top of a category page',
} as const;

export const homepageBannerTypes = {
  owned: 'Hastabazaar promotion',
  featured: 'Featured shop or collection',
  sponsored: 'Paid sponsorship',
} as const;

export type HomepageBannerCampaign = Readonly<{
  type: keyof typeof homepageBannerTypes;
  placement: keyof typeof homepageBannerPlacements;
  label?: string;
  placementCategoryId?: string;
  destinationCategoryId?: string;
  productIds?: readonly string[];
  startsOn?: string;
  endsOn?: string;
}>;

export const defaultHomepageBannerCampaign: HomepageBannerCampaign = {
  type: 'owned', placement: 'hero',
};

const campaignKeys = new Set(['type', 'placement', 'label', 'placementCategoryId', 'destinationCategoryId', 'productIds', 'startsOn', 'endsOn']);
export const homepageBannerProductLimit = 24;
const msPerDay = 86_400_000;

function optionalIdentifier(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value)) {
    throw new RangeError('Choose a valid category or product.');
  }
  return value;
}

function nepalDayStart(date: string): number {
  return Date.parse(`${date}T00:00:00+05:45`);
}

function optionalDate(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RangeError('Choose a valid banner date.');
  }
  const day = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== value) {
    throw new RangeError('Choose a valid banner date.');
  }
  return value;
}

export function validateHomepageBannerCampaign(value: unknown): HomepageBannerCampaign {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Banner settings must be an object.');
  const campaign = value as Record<string, unknown>;
  if (Object.keys(campaign).some(key => !campaignKeys.has(key))) throw new RangeError('Banner settings contain an unknown field.');
  const { type, placement } = campaign;
  if (typeof type !== 'string' || !Object.hasOwn(homepageBannerTypes, type)) throw new RangeError('Choose a banner type.');
  if (typeof placement !== 'string' || !Object.hasOwn(homepageBannerPlacements, placement)) throw new RangeError('Choose where the banner appears.');
  const label = campaign.label;
  if (label !== undefined && (typeof label !== 'string' || label.length > 60 || /\p{Cc}/u.test(label))) {
    throw new RangeError('Keep the campaign label to 60 characters.');
  }
  const products = campaign.productIds;
  if (products !== undefined && (!Array.isArray(products) || products.length > homepageBannerProductLimit)) {
    throw new RangeError(`Choose up to ${homepageBannerProductLimit} products per banner.`);
  }
  const productIds = [...new Set((products ?? []).map(optionalIdentifier).filter((id): id is string => Boolean(id)))];
  const placementCategoryId = optionalIdentifier(campaign.placementCategoryId);
  const destinationCategoryId = optionalIdentifier(campaign.destinationCategoryId);
  const startsOn = optionalDate(campaign.startsOn);
  const endsOn = optionalDate(campaign.endsOn);
  if (startsOn && endsOn && startsOn > endsOn) throw new RangeError('The banner must end on or after the start date.');
  return Object.freeze({
    type: type as HomepageBannerCampaign['type'],
    placement: placement as HomepageBannerCampaign['placement'],
    ...(label?.trim() ? { label: label.trim() } : {}),
    ...(placementCategoryId ? { placementCategoryId } : {}),
    ...(destinationCategoryId ? { destinationCategoryId } : {}),
    ...(productIds.length ? { productIds: Object.freeze(productIds) } : {}),
    ...(startsOn ? { startsOn } : {}),
    ...(endsOn ? { endsOn } : {}),
  });
}

export function assertHomepageBannerReady(campaign: HomepageBannerCampaign): void {
  if ((campaign.type === 'sponsored' || campaign.startsOn || campaign.endsOn) && (!campaign.startsOn || !campaign.endsOn)) {
    throw new RangeError('Enter both start and end dates for a scheduled banner.');
  }
  if (campaign.placement === 'category' && !campaign.placementCategoryId) {
    throw new RangeError('Choose the category page that shows the banner.');
  }
}

export function hasHomepageBannerCollection(campaign?: HomepageBannerCampaign): boolean {
  return Boolean(campaign?.destinationCategoryId || campaign?.productIds?.length);
}

export function homepageBannerHref(slide: HomepageHeroSlide): string {
  return hasHomepageBannerCollection(slide.campaign)
    ? `/shop?banner=${encodeURIComponent(slide.id)}`
    : slide.primaryActionHref;
}

export function activeHomepageBanners(slides: HomepageHeroSlides, now: number): HomepageHeroSlides {
  return slides.filter(({ enabled, campaign }) => enabled && campaign &&
    (!campaign.startsOn || nepalDayStart(campaign.startsOn) <= now) &&
    (!campaign.endsOn || nepalDayStart(campaign.endsOn) + msPerDay > now));
}
