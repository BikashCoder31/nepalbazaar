export const generalProductDescriptionExample =
  'Example: [Product name] made from [material]. Measures [size]. Includes [quantity and contents].';

const examples = [
  {
    categories: ['pottery', 'pottery and clay'],
    description: 'Hand-thrown clay mug with a blue glaze. Holds 250 ml. Includes one mug.',
  },
  {
    categories: ['dhaka and textiles', 'traditional textiles'],
    description: 'Handwoven cotton Dhaka scarf with a diamond pattern. Measures 150 × 30 cm. Includes one scarf.',
  },
  {
    categories: ['lokta paper'],
    description: 'A6 notebook bound by hand with 40 unlined Lokta paper pages. Includes one notebook.',
  },
  {
    categories: ['metalwork', 'singing bowls and metalwork'],
    description: 'Hand-hammered brass singing bowl, 12 cm across. Includes one bowl, a wooden striker, and a cushion.',
  },
  {
    categories: ['jewellery', 'jewelry', 'jewelry and accessories', 'jewellery and accessories'],
    description: 'Hand-assembled brass earrings with glass beads. Each earring is 3 cm long. Includes one pair.',
  },
  {
    categories: ['woodcraft', 'wood/bamboo craft'],
    description: 'Hand-carved wooden box with a sliding lid. Measures 12 × 8 × 5 cm. Includes one box.',
  },
  {
    categories: ['wool', 'felt and wool'],
    description: 'Hand-felted wool garland with 12 coloured stars. Measures 1 m long. Includes one garland.',
  },
  {
    categories: ['home decor', 'home décor'],
    description: 'Handwoven cotton wall hanging, 30 × 45 cm. Includes one hanging with a wooden dowel.',
  },
  {
    categories: ['gifts'],
    description: 'Gift set packed by hand in a kraft box. Includes one clay cup and a printed greeting card.',
  },
  {
    categories: ['personalized gifts', 'personalised gifts'],
    description: 'Hand-carved wooden key ring, 5 cm long. Includes one key ring with your chosen name.',
  },
  {
    categories: ['corporate gifting'],
    description: 'Stationery set packed by hand. Each box includes one Lokta notebook, a pencil, and a printed card.',
  },
  {
    categories: ['lifestyle'],
    description: 'Hand-sewn cotton pouch with a zip closure. Measures 18 × 12 cm. Includes one pouch.',
  },
  {
    categories: ['art and paintings'],
    description: 'Mountain scene painted by hand in watercolour. Measures 20 × 30 cm. Includes one unframed painting.',
  },
];

export function categoryProductDescriptionExample(categoryName: string | undefined): string | undefined {
  const name = categoryName?.trim().toLowerCase().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ');
  const match = name && examples.find(({ categories }) => categories.includes(name));
  return match ? `Example: ${match.description}` : undefined;
}
