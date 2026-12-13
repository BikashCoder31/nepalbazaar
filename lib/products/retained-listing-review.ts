export const RETAINED_EARRINGS_PRODUCT_ID = 'e421daf9-3ce3-4425-8a2b-a91110711614';

/** Keep the exact listing and price verified by the owner until its first reviewed publication. */
export function retainedListingInReviewSql(product: string): string {
  if (!/^[a-z_]+$/.test(product)) throw new Error('Use a code-owned product alias.');
  const productId = `${product}.id`;
  return `(${productId}='${RETAINED_EARRINGS_PRODUCT_ID}'
    AND EXISTS(SELECT 1 FROM product_publication_links retained_link
      JOIN product_legacy_observations retained_observation
        ON retained_observation.product_id=retained_link.product_id
        AND retained_observation.draft_id=retained_link.draft_id
      WHERE retained_link.product_id=${productId} AND retained_link.base_version_id IS NULL)
    AND NOT EXISTS(SELECT 1 FROM product_publication_heads retained_head
      WHERE retained_head.product_id=${productId} AND retained_head.current_version_id IS NOT NULL)
    AND EXISTS(SELECT 1 FROM products retained_public_product
      WHERE retained_public_product.id=${productId}
        AND retained_public_product.slug='bhakti-shringar-handmade-tulsi-wood-shree-radha-stud-earrings-4f0aa1f3'
        AND retained_public_product.sku='HB-F006894048E64027B9D696854D97061C'
        AND retained_public_product.status='published' AND retained_public_product.price_paisa=51800))`;
}
