/** A colour without its own photo uses the cover approved for the purchased version. */
export async function purchasedCover(db: D1Database, productId: string, versionId: string) {
  const row = await db.prepare(
    `SELECT d.public_json AS publication
     FROM product_publication_decisions d
     JOIN product_publication_candidates c ON c.id = d.version_id
     WHERE c.product_id = ? AND c.id = ?
       AND d.action IN ('approve_and_publish', 'publish_approved')
     ORDER BY d.created_at DESC, d.id DESC LIMIT 1`,
  ).bind(productId, versionId).first<{ publication: string | null }>();
  if (!row?.publication) return undefined;
  const cover: unknown = JSON.parse(row.publication)?.coverMediaId;
  return typeof cover === 'string' && cover ? cover : undefined;
}
