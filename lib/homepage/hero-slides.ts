import { publicStorefrontAction } from '../catalog/storefront-navigation';
import { assertHomepageBannerReady, hasHomepageBannerCollection, validateHomepageBannerCampaign, type HomepageBannerCampaign } from './banner-campaign';

export type HomepageHeroMediaType = 'image' | 'video';

export type HomepageHeroSlide = Readonly<{
  id: string;
  position: number;
  enabled: boolean;
  eyebrow: string;
  headingLead: string;
  highlightedPhrase: string | null;
  headingTail: string | null;
  body: string;
  primaryActionLabel: string;
  primaryActionHref: string;
  secondaryActionLabel: string | null;
  secondaryActionHref: string | null;
  mediaType: HomepageHeroMediaType;
  mediaId: string;
  imageAlt: string | null;
  posterMediaId: string | null;
  videoDescription: string | null;
  imageNote: string | null;
  campaign?: HomepageBannerCampaign;
  durationSeconds?: number;
}>;

export type HomepageHeroSlides = readonly HomepageHeroSlide[];

const slideFields = new Set([
  'id',
  'position',
  'enabled',
  'eyebrow',
  'headingLead',
  'highlightedPhrase',
  'headingTail',
  'body',
  'primaryActionLabel',
  'primaryActionHref',
  'secondaryActionLabel',
  'secondaryActionHref',
  'mediaType',
  'mediaId',
  'imageAlt',
  'posterMediaId',
  'videoDescription',
  'imageNote',
  'campaign',
  'durationSeconds',
]);

const privateDestinations = [
  '/admin',
  '/api/admin',
  '/seller',
  '/rider',
  '/staff',
  '/local-testing',
] as const;

function freezeSlides(slides: readonly HomepageHeroSlide[]): HomepageHeroSlides {
  return Object.freeze(slides.map((slide) => Object.freeze({ ...slide })));
}

export const SELLER_REGISTRATION_HERO_SLIDE: HomepageHeroSlide = Object.freeze({
  id: 'hero-seller-registration',
  position: 1,
  enabled: true,
  eyebrow: 'Sell with Hastabazaar',
  headingLead: 'Bring your craft to',
  highlightedPhrase: 'Hastabazaar.',
  headingTail: null,
  body: 'Apply as a seller or maker. Complete your details and submit for review before seller access is approved.',
  primaryActionLabel: 'Become a seller',
  primaryActionHref: '/sell#seller-application',
  secondaryActionLabel: null,
  secondaryActionHref: null,
  mediaType: 'image',
  mediaId: 'system-seller-registration-panel',
  imageAlt: 'Seller application steps: complete details, admin review and seller access after approval',
  posterMediaId: null,
  videoDescription: null,
  imageNote: null,
});

/** Only this exact image-slide pair is rendered with native interface content. */
export function isNativeSellerRegistrationSlide(
  slide: Pick<HomepageHeroSlide, 'id' | 'mediaId' | 'mediaType'>,
): boolean {
  return slide.id === SELLER_REGISTRATION_HERO_SLIDE.id &&
    slide.mediaId === SELLER_REGISTRATION_HERO_SLIDE.mediaId &&
    slide.mediaType === 'image';
}

const currentHeroSlide: HomepageHeroSlide = {
  id: 'hero-nepal-craft',
  position: 1,
  enabled: true,
  eyebrow: 'Discover Hastabazaar',
  headingLead: 'Thoughtful finds',
  highlightedPhrase: 'for every',
  headingTail: 'day.',
  body:
    'Explore gifts and everyday finds. Read each listing for materials, origin and the seller behind the product.',
  primaryActionLabel: 'Explore the collection',
  primaryActionHref: '/shop',
  secondaryActionLabel: 'Craft guide',
  secondaryActionHref: '/#craft-guide',
  mediaType: 'image',
  mediaId: 'system-nepal-craft-hero',
  imageAlt:
    'Editorial arrangement of pottery, carved wood, woven craft and patterned textile with temple rooftops and mountains',
  posterMediaId: null,
  videoDescription: null,
  imageNote: 'Craft inspiration · Explore the details',
};

export const CURRENT_HERO_RECOVERY_SLIDES: HomepageHeroSlides = freezeSlides([
  currentHeroSlide,
]);

export const INITIAL_HOMEPAGE_HERO_SLIDES: HomepageHeroSlides = freezeSlides([
  currentHeroSlide,
  {
    id: 'hero-maker-stories',
    position: 2,
    enabled: true,
    eyebrow: 'A closer look at craft',
    headingLead: 'Look a little closer',
    highlightedPhrase: 'at the details.',
    headingTail: null,
    body:
      'Explore material, finish and variation in our craft guide, then check each listing for its own making details.',
    primaryActionLabel: 'Craft guide',
    primaryActionHref: '/#craft-guide',
    secondaryActionLabel: 'Share your craft',
    secondaryActionHref: '/sell',
    mediaType: 'image',
    mediaId: 'system-maker-hands-hero',
    imageAlt:
      'Editorial image of anonymous hands working on a craft piece',
    posterMediaId: null,
    videoDescription: null,
    imageNote: 'Craft inspiration · Check each listing',
  },
  {
    id: 'hero-meaningful-gifts',
    position: 3,
    enabled: true,
    eyebrow: 'Thoughtful gifting',
    headingLead: 'For every moment,',
    highlightedPhrase: 'something meaningful.',
    headingTail: null,
    body:
      'Find gifts for celebrations, thank-yous, milestones, and everyday kindness.',
    primaryActionLabel: 'Shop gifts',
    primaryActionHref: '/#occasions',
    secondaryActionLabel: 'Explore the collection',
    secondaryActionHref: '/shop?category=gifts',
    mediaType: 'image',
    mediaId: 'system-meaningful-gifts-hero',
    imageAlt:
      'An editorial arrangement of pottery, paper, textile, and small gifts',
    posterMediaId: null,
    videoDescription: null,
    imageNote: 'Chosen with care · Made to be remembered',
  },
]);

function plainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function boundedText(
  label: string,
  value: unknown,
  maximum: number,
  options: { nullable?: boolean; allowNewline?: boolean } = {},
): string | null {
  if (options.nullable && value === null) return null;
  if (typeof value !== 'string') {
    throw new TypeError(`${label} must be text${options.nullable ? ' or null' : ''}.`);
  }
  if (value.length > maximum) {
    throw new RangeError(`${label} must be at most ${maximum} characters.`);
  }
  const hasDisallowedControl = Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    const isControl =
      codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f);
    return isControl && (!options.allowNewline || codePoint !== 0x0a);
  });
  if (hasDisallowedControl) {
    throw new RangeError(`${label} cannot contain control characters.`);
  }
  if (value.includes('<') || value.includes('>')) {
    throw new RangeError(`${label} cannot contain markup.`);
  }
  if (options.allowNewline && value.split('\n').length > 2) {
    throw new RangeError(`${label} must use at most two lines.`);
  }
  return value.trim();
}

function safeIdentifier(label: string, value: unknown, allowBlank: boolean): string {
  if (typeof value !== 'string') throw new TypeError(`${label} must be text.`);
  const result = value.trim();
  if (allowBlank && result === '') return '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,79}$/.test(result)) {
    throw new RangeError(`${label} must be a safe identifier.`);
  }
  return result;
}

export function safeHeroDestination(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('Hero action destination must be text.');
  }
  const destination = value.trim();
  if (
    !destination.startsWith('/') ||
    destination.startsWith('//') ||
    destination.includes('\\') ||
    /\p{Cc}/u.test(destination)
  ) {
    throw new RangeError('Hero action destination must be a safe internal path.');
  }
  let parsed: URL;
  try {
    parsed = new URL(destination, 'https://hastabazaar.invalid');
  } catch {
    throw new RangeError('Hero action destination must be a safe internal path.');
  }
  if (parsed.origin !== 'https://hastabazaar.invalid') {
    throw new RangeError('Hero action destination must be a safe internal path.');
  }
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname).toLowerCase();
  } catch {
    throw new RangeError('Hero action destination must be a safe internal path.');
  }
  if (
    privateDestinations.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )
  ) {
    throw new RangeError('Hero action destination cannot open a private area.');
  }
  return destination;
}

export function validateHomepageHeroDraft(value: unknown): HomepageHeroSlides {
  if (!Array.isArray(value)) {
    throw new TypeError('Homepage hero slides must be a list.');
  }
  if (value.length > 8) {
    throw new RangeError('Homepage hero slides may contain at most 8 cards.');
  }
  const ids = new Set<string>();
  const slides = value.map((entry, index): HomepageHeroSlide => {
    const candidate = plainObject(entry, `Hero slide ${index + 1}`);
    if (Object.keys(candidate).some((field) => !slideFields.has(field))) {
      throw new RangeError(`Hero slide ${index + 1} contains an unknown field.`);
    }
    const id = safeIdentifier('Hero slide ID', candidate.id, false);
    if (ids.has(id)) throw new RangeError('Homepage hero slides contain a duplicate ID.');
    ids.add(id);
    if (!Number.isSafeInteger(candidate.position) || candidate.position !== index + 1) {
      throw new RangeError('Homepage hero slide positions must be contiguous from 1.');
    }
    if (typeof candidate.enabled !== 'boolean') {
      throw new TypeError('Hero slide enabled must be true or false.');
    }
    if (candidate.mediaType !== 'image' && candidate.mediaType !== 'video') {
      throw new RangeError('Hero slide media type must be image or video.');
    }
    const duration = candidate.durationSeconds;
    if (duration !== undefined && (typeof duration !== 'number' || duration < 1 ||
      Math.round(duration * 1000) / 1000 !== duration || duration * 1000 > 2_147_483_647)) {
      throw new RangeError('Enter at least one second for the time on screen, with up to three decimal places.');
    }
    const primaryActionHref = boundedText(
      'Primary action destination',
      candidate.primaryActionHref,
      200,
    ) as string;
    const secondaryActionHref = boundedText(
      'Secondary action destination',
      candidate.secondaryActionHref,
      200,
      { nullable: true },
    );
    if (primaryActionHref) safeHeroDestination(primaryActionHref);
    if (secondaryActionHref) safeHeroDestination(secondaryActionHref);
    return Object.freeze({
      id,
      position: candidate.position as number,
      enabled: candidate.enabled,
      eyebrow: boundedText('Eyebrow', candidate.eyebrow, 60) as string,
      headingLead: boundedText('Heading lead', candidate.headingLead, 90) as string,
      highlightedPhrase: boundedText(
        'Highlighted phrase',
        candidate.highlightedPhrase,
        60,
        { nullable: true },
      ),
      headingTail: boundedText('Heading tail', candidate.headingTail, 90, {
        nullable: true,
      }),
      body: boundedText('Body copy', candidate.body, 240) as string,
      primaryActionLabel: boundedText(
        'Primary action label',
        candidate.primaryActionLabel,
        40,
      ) as string,
      primaryActionHref,
      secondaryActionLabel: boundedText(
        'Secondary action label',
        candidate.secondaryActionLabel,
        40,
        { nullable: true },
      ),
      secondaryActionHref,
      mediaType: candidate.mediaType,
      mediaId: safeIdentifier('Hero media ID', candidate.mediaId, true),
      imageAlt: boundedText('Image alternative text', candidate.imageAlt, 180, {
        nullable: true,
      }),
      posterMediaId:
        candidate.posterMediaId === null
          ? null
          : safeIdentifier('Video poster media ID', candidate.posterMediaId, true),
      videoDescription: boundedText(
        'Video accessible description',
        candidate.videoDescription,
        180,
        { nullable: true },
      ),
      imageNote: boundedText('Image note', candidate.imageNote, 100, {
        nullable: true,
        allowNewline: true,
      }),
      ...(candidate.campaign === undefined ? {} : { campaign: validateHomepageBannerCampaign(candidate.campaign) }),
      ...(duration === undefined ? {} : { durationSeconds: duration }),
    });
  });
  return Object.freeze(slides);
}

function requiredText(label: string, value: string | null, minimum: number): void {
  if (value === null || value.length < minimum) {
    throw new RangeError(`${label} must contain at least ${minimum} characters.`);
  }
}

export function hasHomepageHeroMinimum(value: HomepageHeroSlides): boolean {
  const enabled = value.filter(slide => slide.enabled);
  return enabled.length >= 3 || enabled.some(slide => slide.id === currentHeroSlide.id || slide.campaign?.placement === 'hero') ||
    (value.some(slide => slide.campaign) && enabled.some(slide => !slide.campaign));
}

export function assertHomepageHeroPublicationReady(
  value: HomepageHeroSlides,
): HomepageHeroSlides {
  const enabled = value.filter((slide) => slide.enabled);
  if (!hasHomepageHeroMinimum(value)) {
    throw new RangeError('Homepage hero publication requires at least 3 enabled slides.');
  }
  if (enabled.length > 8) {
    throw new RangeError('Homepage hero publication supports at most 8 enabled slides.');
  }
  for (const slide of enabled) {
    if (slide.campaign) assertHomepageBannerReady(slide.campaign);
    if (!slide.campaign) requiredText('Eyebrow', slide.eyebrow, 3);
    requiredText('Heading lead', slide.headingLead, 3);
    if (!slide.campaign) requiredText('Body copy', slide.body, 20);
    requiredText('Primary action label', slide.primaryActionLabel, 2);
    if (!hasHomepageBannerCollection(slide.campaign)) {
      requiredText('Primary action destination', slide.primaryActionHref, 1);
      safeHeroDestination(slide.primaryActionHref);
    }
    requiredText('Hero media ID', slide.mediaId, 4);
    if ((slide.secondaryActionLabel === null) !== (slide.secondaryActionHref === null)) {
      throw new RangeError(
        'Secondary action label and destination must be supplied together.',
      );
    }
    if (slide.secondaryActionLabel !== null && slide.secondaryActionHref !== null) {
      requiredText('Secondary action label', slide.secondaryActionLabel, 2);
      requiredText('Secondary action destination', slide.secondaryActionHref, 1);
      safeHeroDestination(slide.secondaryActionHref);
    }
    if (slide.mediaType === 'image') {
      requiredText('Image alternative text', slide.imageAlt, 10);
      if (slide.posterMediaId !== null || slide.videoDescription !== null) {
        throw new RangeError('Image slides cannot contain video-only fields.');
      }
    } else {
      requiredText('Video poster media ID', slide.posterMediaId, 4);
      requiredText('Video accessible description', slide.videoDescription, 10);
      if (slide.imageAlt !== null) {
        throw new RangeError('Video slides cannot contain image alternative text.');
      }
    }
  }
  return value;
}

// Present known earlier stock copy truthfully without rewriting saved settings
// or changing seller-specific/custom approved content.
const legacyHeroText: ReadonlyMap<string, string> = new Map([
  ['Nepal’s handicraft marketplace', 'Discover Hastabazaar'],
  ['Discover authentic handmade products, support independent Nepali artisans, and bring home craft with a human story.', 'Explore gifts and everyday finds. Read each listing for materials, origin and the seller behind the product.'],
  ['Meet the spirit of Hastabazaar', 'A closer look at craft'],
  ['Discover the care, patience, and imagination behind handmade work from Nepal.', 'Explore material, finish and variation in our craft guide, then check each listing for its own making details.'],
  ['Thoughtful gifts from Nepal', 'Thoughtful gifting'],
  ['Find handmade gifts for celebrations, thank-yous, milestones, and everyday kindness.', 'Find gifts for celebrations, thank-yous, milestones, and everyday kindness.'],
  ['Small hands · Big stories · Brighter tomorrows', 'Craft inspiration · Explore the details'],
  ['Made by hand · Shared with heart', 'Craft inspiration · Check each listing'],
  ['Nepali pottery, carved wood, woven craft and Dhaka textile overlooking temple rooftops and the Himalayas', 'Editorial arrangement of pottery, carved wood, woven craft and patterned textile with temple rooftops and mountains'],
  ['Anonymous artisan hands carefully shaping a handmade Nepali craft piece', 'Editorial image of anonymous hands working on a craft piece'],
  ['An editorial arrangement of Nepali pottery, paper, textile, and small handmade gifts', 'An editorial arrangement of pottery, paper, textile, and small gifts'],
]);
export function presentHomepageHeroSlide(slide: HomepageHeroSlide): HomepageHeroSlide {
  const firstHeading = slide.headingLead === 'Handmade today' &&
    slide.highlightedPhrase === 'brighter' && slide.headingTail === 'Nepal.';
  const guideHeading = slide.headingLead === 'Every piece begins' &&
    slide.highlightedPhrase === 'with a pair of hands.' && slide.headingTail === null;
  const primary = publicStorefrontAction(slide.primaryActionLabel, slide.primaryActionHref);
  const secondary = slide.secondaryActionLabel && slide.secondaryActionHref
    ? publicStorefrontAction(slide.secondaryActionLabel, slide.secondaryActionHref) : null;
  return {
    ...slide,
    eyebrow: legacyHeroText.get(slide.eyebrow) ?? slide.eyebrow,
    headingLead: firstHeading ? 'Thoughtful finds' : guideHeading ? 'Look a little closer' : slide.headingLead,
    highlightedPhrase: firstHeading ? 'for every' : guideHeading ? 'at the details.' : slide.highlightedPhrase,
    headingTail: firstHeading ? 'day.' : slide.headingTail,
    body: legacyHeroText.get(slide.body) ?? slide.body,
    imageNote: slide.imageNote ? legacyHeroText.get(slide.imageNote) ?? slide.imageNote : slide.imageNote,
    imageAlt: slide.imageAlt ? legacyHeroText.get(slide.imageAlt) ?? slide.imageAlt : slide.imageAlt,
    primaryActionLabel: primary.label,
    primaryActionHref: primary.href,
    secondaryActionLabel: secondary?.label ?? slide.secondaryActionLabel,
    secondaryActionHref: secondary?.href ?? slide.secondaryActionHref,
  };
}
