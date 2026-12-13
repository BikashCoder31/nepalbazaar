import type { ProductDetailKey } from './category-fields';

type EntryExamples = {
  name: string;
  photos: readonly [string, string, string];
  photoGuide?: string;
  occasion: string;
  price: string;
  packPrice: string;
  priorPrice: string;
  colour: string;
  weight: string;
  details: Partial<Record<ProductDetailKey, string>>;
};

const general: EntryExamples = {
  name: 'Handmade gift box', photos: ['The whole item', 'A close-up of the finish', 'The item beside a ruler'], occasion: 'Birthday for a gift set',
  price: '350', packPrice: '650', priorPrice: '450', colour: 'Blue', weight: '0.45',
  details: {
    unitContents: '1 cup and 1 saucer', materials: 'Cotton, wood', countryOfOrigin: 'Nepal',
    size: '20 × 15 × 5 cm', careInstructions: 'Wipe with a dry cloth', preparationDays: '2',
    packageSize: '25 × 20 × 10 cm', dimensions: '20 × 15 × 5 cm', sizeGuide: 'Size M · chest 96 cm',
    originStory: 'Made by hand in our family workshop', colour: 'Natural brown',
    producer: 'Your workshop name', brand: 'Your brand name or Unbranded', model: 'Studio Series 01',
    specifications: '250 ml capacity', variations: 'Blue or cream finish', compatibility: 'Fits a 10 cm base',
    power: '5 V USB', safetyInformation: 'Keep away from direct heat', warrantyProvider: 'Your shop name',
    warrantyDuration: '6 months', warrantyTerms: 'Contact Hastabazaar support with your order number',
    returnConditions: 'Keep the item and its packaging in their original condition',
    manufacturedAt: '2026-12-01', expiresAt: '2027-12-01',
  },
};

const guides: { aliases: string[]; example: Partial<EntryExamples> }[] = [
  { aliases: ['pottery', 'pottery and clay'], example: {
    name: 'Hand-thrown blue clay mug', photos: ['The whole mug and handle', 'The glaze and rim', 'The mug held for scale'],
    photoGuide: '/guides/clay-mug-photo-examples.webp',
    occasion: 'Housewarming for a mug set',
    price: '450', packPrice: '850', priorPrice: '550', colour: 'Glaze blue', weight: '0.45',
    details: { unitContents: '1 glazed clay mug', materials: 'Stoneware clay, blue glaze', size: '9 cm tall, holds 250 ml',
      careInstructions: 'Hand-wash with soap', packageSize: '14 × 12 × 12 cm', dimensions: '9 cm tall × 8 cm across',
      specifications: '250 ml capacity', colour: 'Glaze blue', originStory: 'Wheel-thrown and glazed by hand in our workshop' },
  } },
  { aliases: ['dhaka and textiles', 'traditional textiles'], example: {
    name: 'Handwoven Dhaka scarf', photos: ['The full scarf laid flat', 'The woven pattern', 'The scarf worn for scale'], occasion: 'Birthday for a scarf',
    price: '850', packPrice: '1600', priorPrice: '1050', colour: 'Indigo', weight: '0.25',
    details: { unitContents: '1 handwoven scarf', materials: 'Cotton Dhaka fabric', size: '150 × 30 cm',
      careInstructions: 'Hand-wash separately in cool water', packageSize: '24 × 17 × 4 cm', sizeGuide: '150 cm long, 30 cm wide' },
  } },
  { aliases: ['lokta paper'], example: {
    name: 'A6 hand-bound Lokta notebook', photos: ['The closed notebook', 'The binding and paper texture', 'The notebook open beside a ruler'],
    price: '300', packPrice: '560', priorPrice: '390', colour: 'Natural ivory', weight: '0.2',
    details: { unitContents: '1 notebook with 40 unlined pages', materials: 'Lokta paper, cotton thread',
      size: 'A6 · 10.5 × 14.8 cm', careInstructions: 'Store in a dry place', packageSize: '17 × 13 × 3 cm' },
  } },
  { aliases: ['metalwork', 'singing bowls and metalwork'], example: {
    name: 'Hand-hammered brass singing bowl', photos: ['The bowl and everything included', 'The hammered finish', 'The bowl beside a ruler'],
    price: '2200', packPrice: '4200', priorPrice: '2600', colour: 'Antique brass', weight: '0.85',
    details: { unitContents: '1 bowl, 1 striker and 1 cushion', materials: 'Brass, wood, cotton', size: '12 cm across',
      careInstructions: 'Wipe with a soft cloth', packageSize: '18 × 18 × 14 cm' },
  } },
  { aliases: ['jewellery', 'jewelry', 'jewelry and accessories', 'jewellery and accessories'], example: {
    name: 'Brass and glass bead earrings', photos: ['Both earrings together', 'The clasp and beadwork', 'One earring worn for scale'], occasion: 'Anniversary for a pair of earrings',
    price: '650', packPrice: '1200', priorPrice: '750', colour: 'Amber', weight: '0.08',
    details: { unitContents: '1 pair of earrings', materials: 'Brass, glass beads', size: '3 cm long each',
      careInstructions: 'Keep dry and store in a pouch', packageSize: '8 × 8 × 4 cm' },
  } },
  { aliases: ['woodcraft', 'wood bamboo craft'], example: {
    name: 'Hand-carved wooden keepsake box', photos: ['The whole box', 'The wood grain and joinery', 'The box open beside a ruler'],
    price: '750', packPrice: '1400', priorPrice: '900', colour: 'Natural wood', weight: '0.4',
    details: { unitContents: '1 wooden box with 1 sliding lid', materials: 'Wood, beeswax finish', size: '12 × 8 × 5 cm',
      careInstructions: 'Dust with a soft dry cloth', packageSize: '17 × 13 × 9 cm' },
  } },
  { aliases: ['wool', 'felt and wool'], example: {
    name: 'Hand-felted wool star garland', photos: ['The entire garland', 'The felt and stitching', 'The garland hanging for scale'],
    price: '520', packPrice: '950', priorPrice: '650', colour: 'Rust', weight: '0.18',
    details: { unitContents: '1 garland with 12 stars', materials: 'Wool felt, cotton cord', size: '1 m long',
      careInstructions: 'Spot-clean with a damp cloth', packageSize: '20 × 17 × 4 cm' },
  } },
  { aliases: ['home decor', 'home décor'], example: {
    name: 'Handwoven cotton wall hanging', photos: ['The piece hung on a wall', 'The weave and fringe', 'The hanging in a room for scale'], occasion: 'Housewarming for a wall hanging',
    price: '770', packPrice: '1450', priorPrice: '900', colour: 'Natural cotton', weight: '0.32',
    details: { unitContents: '1 wall hanging and 1 wooden dowel', materials: 'Cotton, wood', size: '30 × 45 cm',
      careInstructions: 'Gently dust with a dry cloth', packageSize: '34 × 12 × 8 cm' },
  } },
  { aliases: ['gifts', 'personalized gifts', 'personalised gifts', 'corporate gifting'], example: {
    name: 'Handmade stationery gift set', photos: ['The complete gift box', 'Each item in the box', 'The packaging open for scale'],
    price: '620', packPrice: '1180', priorPrice: '750', colour: 'Kraft brown', weight: '0.35',
    details: { unitContents: '1 Lokta notebook, 1 pencil and 1 card', materials: 'Lokta paper, wood, kraft card',
      size: '18 × 13 × 4 cm gift box', careInstructions: 'Store somewhere dry', packageSize: '22 × 17 × 8 cm' },
  } },
];

export function productEntryExamples(categoryName?: string): EntryExamples {
  const key = (categoryName ?? '').trim().toLowerCase().replace(/&/g, ' and ').replace(/\//g, ' ').replace(/\s+/g, ' ');
  const example = guides.find(guide => guide.aliases.includes(key))?.example;
  return example ? { ...general, ...example, details: { ...general.details, ...example.details } } : general;
}

export function productDetailExample(guide: EntryExamples, key: ProductDetailKey) {
  const value = guide.details[key];
  return value ? `e.g. ${value}` : undefined;
}
