const builtInCategoryImages: Record<string, { src: string; alt: string }> = {
  gifts: {
    src: '/homepage/category-gifts.webp',
    alt: 'Handmade crimson Lokta paper gift box',
  },
  'home-decor': {
    src: '/homepage/category-home-living.webp',
    alt: 'Hand-carved wooden table lamp',
  },
  'jewelry-accessories': {
    src: '/homepage/category-jewellery.webp',
    alt: 'Handmade silver and turquoise earrings',
  },
  'traditional-textiles': {
    src: '/homepage/category-textiles.webp',
    alt: 'Folded crimson and indigo Dhaka textile',
  },
  'art-paintings': {
    src: '/homepage/category-art-decor.webp',
    alt: 'Framed Nepali mountain landscape painting',
  },
  pottery: {
    src: '/homepage/category-pottery.webp',
    alt: 'Hand-thrown engraved terracotta vase',
  },
  'lt-pottery-clay': {
    src: '/homepage/category-pottery.webp',
    alt: 'Hand-thrown engraved terracotta vase',
  },
  'lt-dhaka-textiles': {
    src: '/homepage/category-dhaka-accessories.webp',
    alt: 'Brick-red patterned Dhaka zip pouch',
  },
  'lt-lokta-paper': {
    src: '/homepage/category-gifts.webp',
    alt: 'Handmade crimson Lokta paper gift box',
  },
  'lt-singing-bowls-metalwork': {
    src: '/homepage/category-metalwork.webp',
    alt: 'Hand-hammered brass tray and bowl',
  },
  'lt-jewellery': {
    src: '/homepage/category-jewellery.webp',
    alt: 'Handmade silver and turquoise earrings',
  },
  'lt-woodcraft': {
    src: '/homepage/category-woodcraft.webp',
    alt: 'Carved walnut serving tray',
  },
  'lt-felt-wool': {
    src: '/homepage/category-wool.webp',
    alt: 'Knitted wool scarf, hat, and yarn',
  },
  'lt-home-decor': {
    src: '/homepage/category-home-living.webp',
    alt: 'Hand-carved wooden table lamp',
  },
  others: {
    src: '/homepage/category-others.webp',
    alt: 'A cotton key fob, handmade notebook, and drawstring pouch',
  },
};

export function categoryImage(category: {
  slug: string;
  nameEn: string;
  imageId?: string | null;
  imageIsPlaceholder?: number;
}): { src: string; alt: string } | null {
  const fallback = Object.hasOwn(builtInCategoryImages, category.slug) ? builtInCategoryImages[category.slug] : null;
  if (fallback && (!category.imageId || category.imageIsPlaceholder)) return fallback;
  if (category.imageId)
    return {
      src: `/api/categories/image/${encodeURIComponent(category.imageId)}`,
      alt: `${category.nameEn} category`,
    };
  return fallback;
}
