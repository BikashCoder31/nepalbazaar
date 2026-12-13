export type TaxonomyKind = 'category' | 'occasion';

export const taxonomyImageStorage = {
  category: { table: 'categories', media: 'category_media', assignments: 'category_image_assignments', parent: 'category_id' },
  occasion: { table: 'occasions', media: 'occasion_media', assignments: 'occasion_image_assignments', parent: 'occasion_id' },
} as const;

/** Recognise the text-only images written by seed-local-catalog. */
export function taxonomyPlaceholderSql(kind: TaxonomyKind, mediaId: string) {
  return `CASE WHEN EXISTS (SELECT 1 FROM ${taxonomyImageStorage[kind].media} seed_media
    WHERE seed_media.id=${mediaId} AND seed_media.created_by='local-test-super-admin'
    AND seed_media.request_id LIKE 'lt-%-media' AND seed_media.original_name LIKE 'lt-%.png') THEN 1 ELSE 0 END`;
}

export async function hasOccasionImageStorage(db: D1Database) {
  const { media, assignments } = taxonomyImageStorage.occasion;
  const catalog = (db as D1Database & { dialect?: string }).dialect === 'mariadb'
    ? 'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE=\'BASE TABLE\' AND TABLE_NAME IN (?,?)'
    : "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?)";
  const { results } = await db.prepare(catalog).bind(media, assignments).all<{ name: string }>();
  return results.some(row => row.name === media) && results.some(row => row.name === assignments);
}
