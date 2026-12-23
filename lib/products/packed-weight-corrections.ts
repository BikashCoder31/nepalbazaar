import { isPackedWeightGrams } from '../shipping/packed-weight';
import { packedWeightSchemaAvailable } from '../shipping/packed-weight-storage';
import type { IntakeSnapshot } from './intake-workspace';
import type { OfferDraft } from './offer-contracts';
import type { ProductPublication } from './publication-contract';

type WeightSnapshot = Pick<IntakeSnapshot,'packedWeightGrams'|'offers'>;

/** The comparison panel shows today's measurements while the accepted decision stays frozen. */
export async function showCurrentPackedWeights(
  db: D1Database, productId: string, publicVersionId: string, current: ProductPublication,
) {
  if (!await packedWeightSchemaAvailable(db)) return;
  const {results} = await db.prepare(`SELECT p.packed_weight_grams AS sharedGrams,c.offer_id AS id,c.offer_json AS offer
    FROM products p JOIN product_publication_heads h ON h.product_id=p.id
    JOIN product_publication_candidates candidate ON candidate.id=h.current_version_id AND candidate.product_id=p.id
    JOIN product_offer_current c ON c.product_id=p.id AND c.version_id=candidate.offer_version_id
    WHERE p.id=? AND h.current_version_id=?`).bind(productId,publicVersionId)
    .all<{sharedGrams:number|null;id:string;offer:string}>();
  if (!results.length) return;
  current.packedWeightGrams = results[0].sharedGrams;
  const byId = new Map(current.offers.map(row => [row.id,row]));
  for (const row of results) {
    const choice = byId.get(row.id);
    const grams = (JSON.parse(row.offer) as OfferDraft).packedWeightGrams;
    if (choice && isPackedWeightGrams(grams)) choice.packedWeightGrams = grams;
  }
}

// A correction changes the live measurement, never a frozen submission. Audit
// rows identify which fields changed. The values come from the current records.
export async function applyPackedWeightCorrections(
  db: D1Database,
  draftId: string,
  savedAt: number,
  snapshot: WeightSnapshot,
  previous?: WeightSnapshot,
) {
  const maria = (db as D1Database & {dialect?:string}).dialect === 'mariadb';
  const id = "json_extract(a.next_json,'$.offerId')";
  const { results } = await db.prepare(`SELECT DISTINCT l.product_id AS productId,
      ${maria ? 'JSON_UNQUOTE(' + id + ')' : id} AS offerId
    FROM product_publication_links l JOIN audit_logs a
      ON a.subject_type='product' AND a.subject_id=l.product_id
    WHERE l.draft_id=? AND a.action='product.packed_weight.corrected' AND a.created_at>=?`)
    .bind(draftId, savedAt).all<{ productId: string; offerId: string | null }>();
  if (!results.length) return;
  const productId = results[0].productId;
  const ids = new Set(results.map(row => row.offerId));
  if (ids.has(null) && (!previous || previous.packedWeightGrams === snapshot.packedWeightGrams)) {
    const product = await db.prepare('SELECT packed_weight_grams AS grams FROM products WHERE id=?')
      .bind(productId).first<{ grams: number | null }>();
    snapshot.packedWeightGrams = isPackedWeightGrams(product?.grams) ? product.grams : null;
  }
  ids.delete(null);
  if (!ids.size) return;
  const current = await db.prepare(`SELECT c.offer_id AS id,c.offer_json AS offer FROM product_offer_current c
    JOIN product_offer_heads h ON h.product_id=c.product_id AND h.current_version_id=c.version_id
    WHERE c.product_id=?`).bind(productId).all<{ id: string; offer: string }>();
  const weights = new Map(current.results.filter(row => ids.has(row.id))
    .map(row => [row.id,(JSON.parse(row.offer) as OfferDraft).packedWeightGrams]));
  const prior = new Map(previous?.offers.offers.map(row => [row.id,row.packedWeightGrams]));
  for (const row of snapshot.offers.offers) {
    if (!weights.has(row.id)) continue;
    // Explicit null is a seller's request to use the shared measurement.
    // Older editors omit this field entirely on rows they never changed.
    if (previous && row.packedWeightGrams !== prior.get(row.id)) continue;
    row.packedWeightGrams = weights.get(row.id) ?? null;
  }
}
