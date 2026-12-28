import assert from 'node:assert/strict';
import { addOfferCartLine } from '../../lib/cart/offer-cart';
import { createCodOrder } from '../../lib/db/repositories/orders';
import { saveProductWorkspace, submitProductIntake } from '../../lib/products/intake-workspace';
import { confirmOfferStock } from '../../lib/products/offer-inventory';
import { getProductPublicationReview, rebaseProductWorkspace, reviewProductPublication } from '../../lib/products/publication';
import { getPublicOfferSet } from '../../lib/products/public-offers';
import { readyCheckoutSeller, seedVerifiedCheckoutContact } from './checkout-contact';
import { publicationSnapshot } from './product-publication-fixture';
import { publishedOfferFixture } from './public-offer-fixture';

// Only the isolated SQLite fixture is accepted. The normal publication and checkout paths
// produce the offer versions, prices, reservations and immutable promises under test.
export async function shopProductExchangeFixture({
  allowExchange = true, otherShop = false, returnable = false, variant,
}: {
  allowExchange?: boolean; otherShop?: boolean; returnable?: boolean; variant?: 'both' | 'shop' | 'sizes';
} = {}) {
  const f = await publishedOfferFixture();
  const { sqlite, db } = f;
  try {
    assert.ok(sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
    async function publishRing(id: string, name: string, exchange: boolean, foreign = false) {
      const actorId = foreign ? 'foreign' : 'registered-owner';
      const sellerId = foreign ? 'second' : 'registered';
      const context = (action: string, revision: number | null = null) => ({
        actorId, requestId: id + '-' + action, now: Date.now(),
        expectedRevision: revision === null ? null : String(revision),
      });
      const source = publicationSnapshot();
      const photo = id + '-photo';
      const withSizes = id === 'flower-ring' && variant !== undefined;
      Object.assign(source.answers, {
        nameEn: name, descriptionEn: 'One handmade crochet key ring.', unitContents: 'One key ring',
        price: '800', inventoryQuantity: withSizes ? '6' : '3', preparationDays: '2',
        returnEligible: id === 'flower-ring' && returnable ? 'yes' : 'no', exchangeEligible: exchange ? 'yes' : 'no',
        ...(exchange && variant !== 'sizes' ? { exchangeShopProduct: 'yes' } : {}),
        ...(exchange && withSizes && variant !== 'shop' ? { exchangeSizes: 'all' } : {}),
      });
      const ring = source.offers.offers[0];
      Object.assign(ring, {
        id, sku: id.toUpperCase(), stockFamilyKey: id, mediaId: photo, browseOnly: false, stockIntent: '3',
      });
      if (withSizes) {
        source.offers.axes = [{ id: 'size', label: 'Size', values: [
          { id: 'ring-medium', label: 'Medium' }, { id: 'ring-large', label: 'Large' },
        ] }];
        ring.selection = { size: 'ring-medium' };
        source.offers.offers.push({ ...ring, id: 'flower-large', sku: 'FLOWER-LARGE', stockFamilyKey: 'flower-large',
          mediaId: 'flower-large-photo', selection: { size: 'ring-large' } });
      }
      const input = { ...source, formContext: null, draftId: null, sellerId, mediaIds: [] };
      const draft = await saveProductWorkspace(db, context('draft'), input);
      const mediaIds = source.offers.offers.map(row => row.mediaId!);
      for (const mediaId of mediaIds) sqlite.prepare(`INSERT INTO product_intake_media
        (id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at)
        VALUES(?,?,?,?,?,'image/png',100,'sample.png',?,'ready',1,1)`)
        .run(mediaId, draft.id, actorId, mediaId, 'private/' + mediaId + '.png', 'fixture-digest-' + mediaId);
      const attached = await saveProductWorkspace(db, context('cover', draft.revision), {
        ...input, draftId: draft.id, mediaIds,
      });
      const sent = await submitProductIntake(db, context('submit', attached.revision), {
        draftId: draft.id, versionId: attached.versionId, intent: 'review', note: '',
      });
      async function approve(caseId: string, action: string) {
        const review = await getProductPublicationReview(db, 'reviewer', caseId);
        return reviewProductPublication(db, { ...context(action, review.revision), actorId: 'reviewer' }, {
          caseId, versionId: review.candidate.versionId, expectedCaseRevision: String(review.caseRevision),
          action: 'approve_and_publish', reason: 'Check this fictional key ring and its exchange terms.',
          checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
        });
      }
      const published = await approve(sent.caseId, 'publish');
      for (const row of source.offers.offers) await confirmOfferStock(db, context('stock-' + row.id), {
        offerId: row.id, available: 3, reason: 'Count three independent key rings for this listing.', independentStockConfirmed: true,
      });
      const set = await getPublicOfferSet(db, published.productId);
      assert.ok(set?.orderable);
      async function changePromise() {
        const answers = { ...source.answers, exchangeEligible: exchange ? 'no' : 'yes' };
        if (exchange) {
          delete answers.exchangeShopProduct;
          delete answers.exchangeSizes;
        }
        else answers.exchangeShopProduct = 'yes';
        const next = await saveProductWorkspace(db, context('change', attached.revision), {
          ...input, draftId: draft.id, mediaIds, answers,
        });
        await rebaseProductWorkspace(db, context('compare', published.revision), {
          draftId: draft.id, publicVersionId: published.versionId, expectedDraftRevision: String(next.revision), retainDraft: true,
        });
        const changed = await submitProductIntake(db, context('resubmit', next.revision), {
          draftId: draft.id, versionId: next.versionId, intent: 'review', note: 'Change future exchanges.',
          replaceVersionId: sent.versionId, expectedCaseId: sent.caseId, expectedCaseRevision: String(published.caseRevision),
        });
        await approve(changed.caseId, 'republish');
        return getPublicOfferSet(db, published.productId);
      }
      return { ...set, changePromise };
    }

    const original = await publishRing('flower-ring', 'Flower key ring', allowExchange);
    const { productId, versionId, publicVersionId } = original;
    const now = Date.now();
    await seedVerifiedCheckoutContact(db, 'customer', '9811111111', now);
    await addOfferCartLine(db, 'ring-cart', {
      productId, versionId, publicVersionId, offerId: 'flower-ring', pricePaisa: 80_000, quantity: 1, requestId: 'flower-ring-cart-add',
    }, now);
    const order = await createCodOrder(db, 'ring-cart', 'ring-receipt', {
      customerAuthSubject: 'customer', customerEmail: 'customer@local.hastabazaar.test', customerPhone: '9811111111',
      locale: 'en-NP', termsAccepted: true, idempotencyKey: crypto.randomUUID(),
      address: { recipientName: 'Fictional Buyer', phone: '9811111111', province: 'Bagmati',
        district: 'Kathmandu', municipality: 'Kathmandu', locality: 'Fictional locality' },
    }, now, 'customer');
    const orderId = String(sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(order.orderNumber)!.id);
    const itemId = String(sqlite.prepare('SELECT id FROM order_items WHERE order_id=?').get(orderId)!.id);
    // The seller adds an eligible alternative after the original purchase.
    const target = await publishRing('bear-ring', 'Bear key ring', false);
    if (otherShop) {
      sqlite.exec(`INSERT INTO seller_profiles(id,user_id,legal_name,trading_name,registration_authority,registration_number,
        tax_mode,tax_registration_number,representative_name,support_phone,support_email,province,district,municipality,
        locality,status,created_at,updated_at)
        SELECT 'second','foreign','Second Fictional Seller','Other Shop','Fixture','FIX-SECOND','PAN','FIX-SECOND-PAN',
        'Fictional Owner',support_phone,'foreign@local.hastabazaar.test',province,district,municipality,locality,
        'approved',created_at,updated_at FROM seller_profiles WHERE id='registered';
        INSERT INTO user_roles(user_id,role,assigned_at) VALUES('foreign','seller',1)`);
      await readyCheckoutSeller({ database: db, sqlite }, 'second', 'foreign', 'reviewer', Date.now());
    }
    const foreign = otherShop ? await publishRing('other-ring', 'Other key ring', false, true) : null;
    return { db, sqlite, dispose: f.dispose, setBeforeBatch: f.setBeforeBatch.bind(f), original, target, foreign,
      productId, cupId: f.productId, order, orderId, itemId };
  } catch (error) {
    f.dispose();
    throw error;
  }
}
