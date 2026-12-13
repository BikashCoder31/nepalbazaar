import { recordedImports } from '../../lib/products/import-provenance';

// Register only in these isolated test processes, before the presentation module loads.
export const importRows = [
  { source: { asin: 'TEST000003' }, listing: { title: 'Handmade Red Earrings', description: 'Handmade red beads.' } },
  { source: { asin: 'TEST000004' }, rewrittenMarketingCopy: { storefrontTitle: 'Handcrafted Blue Earrings', description: 'Handcrafted blue beads.' } },
];
recordedImports.push(
  { asin: 'TEST000001', name: 'Handmade Test Hangings', aliases: [], country: '' },
  { asin: 'TEST000002', name: 'Handmade Test Rose Earrings', aliases: [], country: 'India' },
  { asin: 'TEST000003', name: 'Handmade Red Earrings', aliases: [], country: 'India' },
  { asin: 'TEST000004', name: 'Handcrafted Blue Earrings', aliases: [], country: '' },
  { asin: 'TEST000005', name: 'Test Handmade Bow Wallet', aliases: [], country: '' },
);
