const builtInOccasionImages = new Set([
  'birthday', 'festival', 'wedding', 'housewarming', 'anniversary',
  'mothers-day', 'fathers-day', 'valentines-day', 'baby', 'new-year', 'corporate-gifting',
]);

const legacyOccasionSlugs = new Map([
  ['birthday-gifts', 'birthday'],
  ['wedding-gifts', 'wedding'],
  ['dashain-tihar', 'festival'],
  ['dashain-gifts', 'festival'],
  ['tihar-gifts', 'festival'],
  ['baby-shower', 'baby'],
  ['new-baby', 'baby'],
  ['new-baby-baby-shower', 'baby'],
  ['nepali-new-year', 'new-year'],
  ['corporate-gifts', 'corporate-gifting'],
]);

export function occasionImage(occasion: {
  slug: string;
  imageId?: string | null;
  imageIsPlaceholder?: number;
}): string | undefined {
  if (occasion.imageId && !occasion.imageIsPlaceholder) {
    return `/api/occasions/image/${encodeURIComponent(occasion.imageId)}`;
  }
  const slug = occasion.slug.replace(/^lt-/, '');
  const key = legacyOccasionSlugs.get(slug) ?? slug;
  return builtInOccasionImages.has(key) ? `/occasion-images/${key}.webp` : undefined;
}
