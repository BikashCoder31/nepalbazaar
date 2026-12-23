import { CategoryContractError } from './category-contracts';
import { readProductIntakeMedia } from './intake-media';
import { maximumProductImageBytes, isProductImageType } from './intake-media-limits';

type Cover = { draftId: string; versionId: string; ownerId: string; coverId: string };

// Resolve the first attached photo in saved order, skipping any video.
// Never accept bytes, object keys, links or a different attachment from the client.
export async function listingAiCover(db: D1Database, media: R2Bucket, cover: Cover) {
  const { draftId, versionId, ownerId, coverId } = cover;
  const snapshot = await db.prepare(`SELECT json_extract(v.snapshot_json,'$.mediaIds') AS attachments
    FROM product_intake_workspace_versions v JOIN product_intake_workspace_heads h
      ON h.draft_id=v.draft_id AND h.version_id=v.id
    WHERE v.draft_id=? AND v.id=?`).bind(draftId, versionId).first<{ attachments: string }>();
  const ids: unknown = snapshot && JSON.parse(snapshot.attachments);
  const { results } = await db.prepare(`SELECT id FROM product_intake_media
    WHERE draft_id=? AND owner_id=? AND state='ready' AND mime_type IN ('image/jpeg','image/png','image/webp')`)
    .bind(draftId, ownerId).all<{ id: string }>();
  const photos = new Set(results.map(row => row.id));
  if (!Array.isArray(ids) || ids.find(id => photos.has(id)) !== coverId) {
    throw new CategoryContractError('The cover changed. Save your draft and check the photo before sharing it.');
  }
  try {
    const file = await readProductIntakeMedia(db, media, ownerId, coverId, null);
    if (!isProductImageType(file.mimeType) || file.sizeBytes > maximumProductImageBytes) throw new Error();
    const bytes = await new Response(file.body).arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength !== file.sizeBytes) throw new Error();
    const { sharp } = await import('../reviews/image-processor');
    const image = sharp(Buffer.from(bytes), { limitInputPixels: 20_000_000, animated: false, failOn: 'warning' });
    const info = await image.metadata();
    if (file.mimeType !== 'image/' + info.format || (info.pages ?? 1) !== 1) throw new Error();
    // Sharp strips source EXIF, GPS, ICC and text metadata on re-encoding.
    const clean = await image.rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 }).toBuffer();
    if (clean.byteLength > 256 * 1024) throw new Error();
    return 'data:image/jpeg;base64,' + Buffer.from(clean).toString('base64');
  } catch {
    throw new CategoryContractError('We could not prepare this cover. Untick the photo box to use just your notes.', 422);
  }
}
