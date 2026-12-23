import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {createElement} from 'react';
import {renderToReadableStream, renderToStaticMarkup} from 'react-dom/server';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {productPublicationFixture} from './helpers/product-publication-fixture';
import {getProductPublicationReview, reviewProductPublication} from '../lib/products/publication';

declare global {var sellerPageDb:D1Database;var sellerPageUserId:string;var sellerPageElement:typeof createElement;}
globalThis.sellerPageElement=createElement;
registerHooks({resolve(specifier,context,next){
 if(specifier.endsWith('.css'))return{url:'data:text/javascript,export default {}',shortCircuit:true};
 if(specifier==='cloudflare:workers')return{url:'data:text/javascript,export const env={get DB(){return globalThis.sellerPageDb}}',shortCircuit:true};
 if(specifier==='@/app/auth')return{url:'data:text/javascript,export async function getAuthenticatedUser(){return{userId:globalThis.sellerPageUserId}};export async function requireAuthenticatedUser(){return{userId:globalThis.sellerPageUserId}};export function signInPath(path){return "/sign-in?returnTo="+encodeURIComponent(path)};export function signOutPath(path="/"){return "/sign-out?returnTo="+encodeURIComponent(path)}',shortCircuit:true};
 if(specifier==='next/link')return{url:'data:text/javascript,export default function Link({children,prefetch,scroll,...props}){return globalThis.sellerPageElement("a",props,children)}',shortCircuit:true};
 if(specifier==='next/image')return{url:'data:text/javascript,export default function Image({fill,priority,unoptimized,...props}){return globalThis.sellerPageElement("img",props)}',shortCircuit:true};
 if(specifier==='next/navigation')return{url:'data:text/javascript,export function redirect(url){throw new Error("Fixture redirect: "+url)};export function notFound(){throw new Error("Fixture not found")};export function useRouter(){return{refresh(){}}};export function usePathname(){return "/seller"};export function useSearchParams(){return new URLSearchParams()}',shortCircuit:true};
 return next(specifier,context);
}});

async function liveSellerPageFixture() {
 const f=await productPublicationFixture('',Date.now()-60_000,true);
 try {
  const review=await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);
  await reviewProductPublication(f.db,{
   actorId:'reviewer',requestId:'workspace-page-publish',expectedRevision:String(review.revision),now:Date.now(),
  },{
   caseId:f.sent.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),
   action:'approve_and_publish',reason:'Publish the reviewed fictional listing for the live Today branch.',
   checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]},
  });
  return f;
 } catch(error) {
  f.dispose();
  throw error;
 }
}

void test('live Seller Home, Requests and Finance mount one original payout identity and truthful native destination',async()=>{
 const f=await liveSellerPageFixture();try{globalThis.sellerPageDb=f.db;globalThis.sellerPageUserId='registered-owner';
  const home=await import('../app/seller/page'),requests=await import('../app/seller/requests/page'),finance=await import('../app/seller/finance/page');
  const homeHtml=renderToStaticMarkup(await home.default()),requestHtml=renderToStaticMarkup(await requests.default({searchParams:Promise.resolve({view:'all'})})),financeHtml=renderToStaticMarkup(await finance.default());
  for(const html of [homeHtml,requestHtml]){assert.match(html,/legacy-payout/);assert.match(html,/href="\/seller\/finance#payout-request-legacy-payout"/);assert.doesNotMatch(html,/private_reason|processingNote|evidence_reference/);}
  assert.match(homeHtml,/With Hastabazaar/);assert.match(homeHtml,/Do these next/);assert.match(requestHtml,/Waiting for Hastabazaar/);assert.match(requestHtml,/Current work/);assert.match(requestHtml,/All records/);assert.match(financeHtml,/id="payout-request-legacy-payout"/);
 }finally{f.dispose();}
});

for (const [view, fixture, privateRead] of [
 ['Live Today',liveSellerPageFixture,'ORDER BY quantity, products.updated_at DESC LIMIT 4'],
 ['Getting started',completeVersionFixture,'WITH milestones AS ('],
] as const) {
 void test(view+' rejects an offboard during its private product read',async()=>{
  const f=await fixture();try{globalThis.sellerPageUserId='registered-owner';let changed=false;const db=Object.create(f.db)as D1Database;
   db.prepare=(sql:string)=>{if(!changed&&sql.includes(privateRead)){changed=true;f.sqlite.prepare("UPDATE users SET status='disabled' WHERE id='registered-owner'").run();}return f.db.prepare(sql);};globalThis.sellerPageDb=db;
   const home=await import('../app/seller/page');await assert.rejects(home.default(),/access|changed|owner|viewer/i);assert.equal(changed,true);
  }finally{f.dispose();}
 });
}

void test('Earnings terms show the saved payout weekday and the next eligible run', async () => {
 const f = await completeVersionFixture(Date.now());
 try {
  globalThis.sellerPageDb = f.db;
  globalThis.sellerPageUserId = 'registered-owner';
  const publish = f.sqlite.prepare(`INSERT INTO business_setting_versions
    (id, setting_key, version, value_json, status, revision, change_control, effective_from, reason, created_by, created_at, last_request_id)
    VALUES (?, ?, 1, ?, 'published', 1, 'controlled', 1, 'Disposable payout schedule', 'reviewer', 1, ?)`);
  publish.run('earnings-weekday', 'payout_processing_weekday', JSON.stringify('thursday'), 'earnings-weekday');
  publish.run('earnings-cutoff', 'payout_cutoff_local_time', JSON.stringify('16:00'), 'earnings-cutoff');

  const finance = await import('../app/seller/finance/page');
  const html = renderToStaticMarkup(await finance.default());
  const terms = html.match(/<section[^>]*aria-labelledby="earning-example"[^>]*>.*?<\/section>/)?.[0];
  assert.ok(terms);
  assert.match(terms, /Payouts are sent every Thursday\./);
  assert.match(terms, /The next run for eligible payouts is <strong>Thursday \d{1,2} [A-Z][a-z]{2,3} \d{4}<\/strong>/);

  const { readEarningsOverview } = await import('../app/seller/finance/overview-data');
  const [beforeCutoff, atCutoff] = await Promise.all([
   readEarningsOverview(f.db, 'registered', 'registered-owner', Date.parse('2026-11-19T15:59:00+05:45')),
   readEarningsOverview(f.db, 'registered', 'registered-owner', Date.parse('2026-11-19T16:00:00+05:45')),
  ]);
  assert.equal(beforeCutoff.payoutCalendar.runDay, 'Thursday 19 Nov 2026');
  assert.equal(atCutoff.payoutCalendar.runDay, 'Thursday 26 Nov 2026');
 } finally {
  f.dispose();
 }
});

void test('live Today shows the released order, payout status and remaining offer stock together', async () => {
 const { actionableOrderFixture } = await import('./helpers/order-response-fixture');
 const { sellerTaskTimestamp } = await import('../lib/seller/task-presentation');
 const f = await actionableOrderFixture({ secondOffer: true });
 try {
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
  globalThis.sellerPageDb = f.db;
  globalThis.sellerPageUserId = 'registered-owner';
  const { default: Today } = await import('../app/seller/page');
  const { default: SellerLayout } = await import('../app/seller/layout');
  const today = await Today();
  const html = renderToStaticMarkup(today);
  const fullPage = renderToStaticMarkup(await SellerLayout({ children: today }));
  assert.equal(fullPage.match(/id="selling-fee-terms"/g)?.length, 1);
  assert.equal(fullPage.match(/id="seller-agreement"/g)?.length, 1);
  assert.match(html, /Start preparing/);
  const { getSellerCenterAccess } = await import('../lib/db/repositories/seller-center-access');
  const { SellerOrderDetail } = await import('../app/seller/orders/order-detail');
  const seller = await getSellerCenterAccess(f.db, 'registered-owner');
  assert.ok(seller);
  const detail = renderToStaticMarkup(await SellerOrderDetail({ db: f.db, seller, id: f.orderId }));
  assert.match(detail, /Packing details/);
  assert.match(detail, /Pack securely/);
  assert.match(detail, /estimated arrival/);
  assert.ok(html.includes('Released for preparation ' + sellerTaskTimestamp(f.releasedAt)));
  assert.ok(html.includes('href="/seller/orders/' + f.orderId + '"'));
  assert.doesNotMatch(html, /Due .*Nepal time|accept within 24 hours/i);
  assert.match(html, /Payout requested/);
  assert.match(html, /Running low/);
  assert.match(html, /5 left/);
  assert.ok(html.includes('href="/seller/products/' + f.productId + '/availability"'));
  f.sqlite.exec(`UPDATE payout_requests SET status='rejected' WHERE id='legacy-payout';
    INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at)
    VALUES ('today-ready','registered','sale',135000,1,'Fictional cleared sale',1)`);
  const balance = renderToStaticMarkup(await Today());
  assert.match(balance, /1,350\.00/);
  assert.doesNotMatch(balance, /Payout requested/);
  assert.match(balance, /Check Earnings before requesting a payout/);
  assert.doesNotMatch(balance, /Available for payout/);

  const { sellerBankState, submitSellerBankDetails, reviewSellerBankDetails } = await import('../lib/sellers/bank-details');
  f.sqlite.prepare("UPDATE seller_profiles SET payout_account_reference=NULL WHERE id='registered'").run();
  const state = await sellerBankState(f.db, 'registered');
  await submitSellerBankDetails(f.db, {
    sellerId: 'registered', actorId: 'registered-owner', revision: state.revision, now: Date.now(),
    details: { payoutBeneficiary: 'Fictional Registered Company', bankName: 'Fictional Bank',
      bankBranch: 'Fictional branch', bankAccountNumber: 'TEST-TODAY-ACCOUNT' },
    document: { id: 'today-bank', kind: 'bank_verification', objectKey: 'private/seller-documents/registered/today-bank',
      originalName: 'company-bank.png', mimeType: 'image/png', sizeBytes: 20 }
  });
  const pending = await sellerBankState(f.db, 'registered');
  await reviewSellerBankDetails(f.db, {
    sellerId: 'registered', actorId: 'reviewer', revision: pending.revision, reference: 'FICTIONAL-TODAY-ACCOUNT',
    reason: 'Independent review of fictional bank evidence for this seller dashboard test.',
    ownershipBasis: 'same_legal_entity', identityEvidenceConfirmed: true, releaseBankHold: true,
    commandId: 'today-bank-review', now: Date.now()
  });
  const eligible = renderToStaticMarkup(await Today());
  assert.match(eligible, /Available for payout[\s\S]*1,350\.00/);
  assert.doesNotMatch(eligible, /TEST-TODAY-ACCOUNT|Check Earnings before requesting a payout|Payout requested/);
  assert.match(eligible, /Start preparing/);
  assert.match(eligible, /5 left/);
 } finally { f.dispose(); }
});

void test('approved shops still see their shipping order, both histories and the returns workspace', async () => {
 const { actionableOrderFixture } = await import('./helpers/order-response-fixture');
 const f = await actionableOrderFixture();
 try {
  globalThis.sellerPageDb = f.db;
  globalThis.sellerPageUserId = 'registered-owner';
  const { default: shipping } = await import('../app/seller/shipping/page');
  const { default: cases } = await import('../app/seller/cases/page');
  const pickups = renderToStaticMarkup(await shipping());
  assert.ok(pickups.includes('value="' + f.orderId + '"'));
  assert.match(pickups, /data-form-id="seller.shipping-request"/);
  for (const kind of ['shipping-action', 'shipping-request']) {
   assert.ok(pickups.includes('href="/seller/form-history?kind=' + kind + '"'));
  }
  const returns = renderToStaticMarkup(await cases({ searchParams: Promise.resolve({}) }));
  assert.match(returns, /aria-label="Return requests"/);
  assert.match(returns, /Complaints/);
  assert.doesNotMatch(returns + pickups, /Continue registration|Check shop progress/);
 } finally { f.dispose(); }
});

void test('gift order contacts stay with staff and dispatch through seller preparation and pickup', async () => {
  const { actionableOrderFixture } = await import('./helpers/order-response-fixture');
  const { installOrderAutomationTables } = await import('./helpers/automatic-order-fixture');
  const { getOperationsOrderDetail, getSellerOrderDetail, transitionSellerFulfillment } =
    await import('../lib/db/repositories/fulfillment');
  const { readCourierBookingDetails } = await import('../app/admin/orders/dispatch/read-courier-details');
  const { readSellerOrderQueue, isSellerOrderTurn } = await import('../app/seller/orders/order-queue');
  const { default: Detail } = await import('../app/seller/orders/[id]/page');
  const { default: Orders } = await import('../app/seller/orders/page');
  const f = await actionableOrderFixture({ secondOffer: true });
  try {
    globalThis.sellerPageDb = f.db;
    globalThis.sellerPageUserId = 'registered-owner';
    installOrderAutomationTables(f.sqlite);
    const { db, orderId } = f;
    const sellerId = String(f.rows[0].sellerId);
    const buyerPhone = '9810073601', recipientPhone = '9810073602', shopPhone = '9810073603';
    const buyerEmail = 'private-payer@local.hastabazaar.test', recipientEmail = 'private-gift@local.hastabazaar.test';
    const address = {
      recipientName: 'Private Gift Receiver', phone: recipientPhone, province: 'Bagmati', district: 'Lalitpur',
      municipality: 'Private Municipality', ward: '77', locality: 'Private Side Street', landmark: 'Private Yellow Gate',
      postalCode: '98765', deliveryNotes: 'Private Door Instructions', latitude: 27.612345, longitude: 85.312345,
    };
    f.sqlite.prepare(`UPDATE orders SET customer_phone=?, customer_email=?, delivery_for='other',
      recipient_email=?, shipping_address_json=? WHERE id=?`)
      .run(buyerPhone, buyerEmail, recipientEmail, JSON.stringify(address), orderId);
    f.sqlite.prepare('UPDATE seller_profiles SET support_phone=? WHERE id=?').run(shopPhone, sellerId);
    f.sqlite.prepare(`INSERT INTO order_status_events(id,order_id,to_status,note,created_at)
      VALUES ('contact-history',?,'confirmed','Private confirmation note',?)`).run(orderId, f.releasedAt);
    f.sqlite.prepare(`INSERT INTO shipment_events(id,shipment_id,provider_event_id,status,location,note,occurred_at,received_at)
      SELECT 'shipment-history',id,'fixture-event',status,'Private Depot','Private courier note',?,?
      FROM shipments WHERE order_id=?`).run(f.releasedAt, f.releasedAt, orderId);

    const staff = await getOperationsOrderDetail(db, orderId);
    assert.ok(staff);
    assert.equal(staff.customerPhone, buyerPhone);
    assert.equal(staff.customerEmail, buyerEmail);
    assert.deepEqual(staff.address, address);
    assert.ok(staff.history.some(event => event.note === 'Private confirmation note'));
    assert.ok(staff.shipmentHistory.some(event => event.note === 'Private courier note'));
    assert.equal(await getSellerOrderDetail(db, orderId, 'another-shop'), null);
    assert.deepEqual(await readSellerOrderQueue(db, 'another-shop'), []);

    const privateValues = [buyerPhone, recipientPhone, buyerEmail, recipientEmail, address.recipientName,
      address.municipality, address.locality, address.landmark, address.deliveryNotes, address.latitude, address.longitude,
      'Private confirmation note', 'Private Depot', 'Private courier note'];
    const ordersPage = async (status: string, q: string) => {
      const stream = await renderToReadableStream(await Orders({ searchParams: Promise.resolve({ status, q }) }));
      await stream.allReady;
      return new Response(stream).text();
    };
    const checkSeller = async (stage: 'confirmed' | 'packing' | 'ready_for_pickup') => {
      const detail = await getSellerOrderDetail(db, orderId, sellerId);
      const row = (await readSellerOrderQueue(db, sellerId)).find(order => order.id === orderId);
      assert.ok(detail && row);
      for (const data of [detail, row]) {
        for (const key of ['customerPhone', 'customerEmail', 'recipientEmail', 'address', 'addressJson', 'history', 'shipmentHistory']) {
          assert.equal(Object.hasOwn(data, key), false, key);
        }
        assert.equal(data.district, address.district);
        assert.equal(data.items.length, 2);
      }
      assert.equal(isSellerOrderTurn(row, stage), stage !== 'ready_for_pickup');
      assert.ok(detail.items.every(item => item.fulfillmentStatus === stage));
      const list = await ordersPage(stage, stage === 'confirmed' ? row.orderNumber : row.items[0].name);
      assert.ok(list.includes('order=' + orderId + '&amp;q='));
      assert.match(list, /id="order-details"/);
      const page = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: orderId }) }));
      for (const html of [list, page]) {
        assert.ok(html.includes(staff.orderNumber));
        assert.ok(html.includes(address.district));
        assert.doesNotMatch(html, /Customer phone|href="(?:tel|mailto):/i);
      }
      for (const output of [JSON.stringify(detail), JSON.stringify(row), list, page]) {
        for (const value of privateValues) assert.ok(!output.includes(String(value)), 'Seller saw ' + value);
      }
      return page;
    };

    assert.match(await checkSeller('confirmed'), /Start preparing/);
    const search = await ordersPage('confirmed', address.recipientName);
    assert.match(search, /No matching orders/);
    assert.ok(!search.includes(staff.orderNumber));
    const prepare = { orderId, sellerId, actorId: 'registered-owner', itemIds: f.rows.map(row => String(row.id)),
      note: 'Prepare the two selected items.', now: f.releasedAt };
    await transitionSellerFulfillment(db, { ...prepare, action: 'start_packing', requestId: 'gift-pack' });
    assert.match(await checkSeller('packing'), /Mark ready for pickup/);
    await transitionSellerFulfillment(db, { ...prepare, action: 'ready_for_pickup', packedParcelWeightGrams: 750, requestId: 'gift-ready' });
    assert.match(await checkSeller('ready_for_pickup'), /Keep the parcel ready/);
    const [parcel] = await readCourierBookingDetails(db, [{ orderId, sellerId, version: null, jobId: null }]);
    assert.equal(parcel.receiver, address.recipientName);
    assert.equal(parcel.phone, recipientPhone);
    assert.equal(parcel.sellerPhone, shopPhone);
    assert.ok(parcel.address.includes(address.landmark));
    assert.equal(parcel.packedWeightGrams, 750);
    assert.ok(!JSON.stringify(parcel).includes(buyerPhone));
  } finally { f.dispose(); }
});

void test('historical seller orders only return a recognized delivery district', async () => {
  const { actionableOrderFixture } = await import('./helpers/order-response-fixture');
  const { getSellerOrderDetail } = await import('../lib/db/repositories/fulfillment');
  const { readSellerOrderQueue } = await import('../app/seller/orders/order-queue');
  const f = await actionableOrderFixture();
  try {
    const sellerId = String(f.rows[0].sellerId);
    const save = f.sqlite.prepare('UPDATE orders SET shipping_address_json=? WHERE id=?');
    for (const [json, expected] of [
      ['{"district":"Kavre","locality":"Secret Street"}', 'Kavrepalanchok'],
      ['{"district":"Lalitpur 9810073602"}', null],
      ['{"district":{"phone":"9810073602"}}', null],
      ['{"phone":"9810073602"}', null],
      ['{"district":"9810073602"', null],
    ] as const) {
      save.run(json, f.orderId);
      const detail = await getSellerOrderDetail(f.db, f.orderId, sellerId);
      const row = (await readSellerOrderQueue(f.db, sellerId)).find(order => order.id === f.orderId);
      assert.ok(detail && row);
      for (const data of [detail, row]) {
        assert.equal(data.district, expected);
        assert.doesNotMatch(JSON.stringify(data), /9810073602|Secret Street/);
      }
    }
  } finally { f.dispose(); }
});

void test('seller order tabs follow individual item stages and retain the bookmarked detail', async () => {
 const { actionableOrderFixture } = await import('./helpers/order-response-fixture');
 const fixture = await actionableOrderFixture({ secondOffer: true });
 try {
  globalThis.sellerPageDb = fixture.db;
  globalThis.sellerPageUserId = 'registered-owner';
  const confirmed = String(fixture.rows[0].id), packing = String(fixture.rows[1].id);
  fixture.sqlite.prepare("UPDATE order_items SET fulfillment_status='packing' WHERE id=?").run(packing);
  const { readSellerOrderQueue, isSellerOrderTurn } = await import('../app/seller/orders/order-queue');
  const rows = await readSellerOrderQueue(fixture.db, String(fixture.rows[0].sellerId));
  const order = rows.find(row => row.id === fixture.orderId);
  assert.ok(order);
  assert.equal(order.sellerStatus, 'mixed');
  assert.ok(order.items.some(item => item.id === confirmed && item.status === 'confirmed'));
  assert.ok(order.items.some(item => item.id === packing && item.status === 'packing'));
  assert.equal(isSellerOrderTurn(order, 'confirmed'), true);
  assert.equal(isSellerOrderTurn(order, 'packing'), true);
  const Detail = (await import('../app/seller/orders/[id]/page')).default;
  const html = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: fixture.orderId }) }));
  assert.match(html, /Your turn: mark ready for pickup/);
  assert.match(html, /Mark ready for pickup/);
  assert.match(html, /Running late\?/);
  assert.match(html, /You receive/);
  assert.doesNotMatch(html, /accept within 24 hours/i);
 } finally {
  fixture.dispose();
 }
});

void test('managed order list and detail use the saved share, fee and hold for the seller who owns the order', async () => {
  const { deliveredLiveFinancialFixture } = await import('./helpers/live-financial-lifecycle-fixture');
  const { getSellerCenterAccess } = await import('../lib/db/repositories/seller-center-access');
  const { readOrderShares } = await import('../lib/seller/order-shares');
  const { readSellerOrderQueue } = await import('../app/seller/orders/order-queue');
  const { SellerOrderDetail } = await import('../app/seller/orders/order-detail');
  const { SellerOrderList } = await import('../components/seller/seller-order-list');
  const { sellerMoney } = await import('../lib/seller/presentation');
  const f = await deliveredLiveFinancialFixture(7, true);
  try {
    const subject = f.sqlite.prepare('SELECT u.auth_subject subject FROM users u JOIN seller_profiles s ON s.user_id=u.id WHERE s.id=?').get(f.sellerId);
    const seller = await getSellerCenterAccess(f.db, String(subject?.subject));
    assert.ok(seller);
    const expected = f.sqlite.prepare('SELECT maker_entitlement_paisa share, platform_retained_paisa fee, platform_retention_bps rate FROM managed_commercial_snapshots WHERE order_item_id=?').get(f.orderItemId);
    assert.ok(expected && Number(expected.fee) > 0);
    assert.equal((await readOrderShares(f.db, 'another-shop', [f.orderItemId])).size, 0);
    const order = (await readSellerOrderQueue(f.db, f.sellerId)).find(row => row.id === f.orderId);
    assert.ok(order);
    assert.equal(order.items[0].expectedPaisa, expected.share);
    const list = renderToStaticMarkup(createElement(SellerOrderList, { orders: [order], stage: 'delivered', search: '' }));
    const detail = renderToStaticMarkup(await SellerOrderDetail({ db: f.db, seller, id: f.orderId, stage: 'delivered' }));
    for (const screen of [list, detail]) {
      assert.match(screen, /Your share/);
      assert.ok(screen.includes(sellerMoney(Number(expected.share))));
    }
    assert.ok(detail.includes(sellerMoney(Number(expected.fee))));
    assert.ok(detail.includes('Selling fee (' + Number(expected.rate) / 100 + '%)'));
    assert.match(detail, /On hold until .*Nepal time/);
    assert.match(detail, /Order progress .*Nepal time/);
    assert.match(detail, /Cash collected/);
    assert.match(detail, /Items and delivery/);
    assert.match(detail, /Delivery charge/);
    assert.match(detail, /Preparation started/);
    assert.doesNotMatch(detail, /Start preparing|Pack securely|Packing details|estimated arrival|Shipment pending|0% recorded commission/i);
  } finally { f.dispose(); }
});

void test('a returned managed order shows the posted refund once on the list and detail, without changing the original agreement', async () => {
  const { deliveredLiveFinancialFixture, refundActualLiveOrder } = await import('./helpers/live-financial-lifecycle-fixture');
  const { getSellerCenterAccess } = await import('../lib/db/repositories/seller-center-access');
  const { readSellerOrderQueue } = await import('../app/seller/orders/order-queue');
  const { SellerOrderDetail } = await import('../app/seller/orders/order-detail');
  const { SellerOrderList } = await import('../components/seller/seller-order-list');
  const { sellerMoney } = await import('../lib/seller/presentation');
  const f = await deliveredLiveFinancialFixture(7, true);
  try {
    const subject = f.sqlite.prepare('SELECT u.auth_subject subject FROM users u JOIN seller_profiles s ON s.user_id=u.id WHERE s.id=?').get(f.sellerId);
    const seller = await getSellerCenterAccess(f.db, String(subject?.subject));
    assert.ok(seller);
    const load = async () => (await readSellerOrderQueue(f.db, f.sellerId)).find(row => row.id === f.orderId)!;
    const before = (await load()).items[0].expectedPaisa;
    assert.ok(before && before > 0);
    const result = await refundActualLiveOrder(f);
    const posted = f.sqlite.prepare("SELECT SUM(amount_paisa) AS delta,COUNT(*) AS n FROM managed_settlement_entries WHERE refund_id=? AND type='refund_adjustment'").get(result.refundId);
    assert.equal(posted?.n, 1);
    assert.equal(posted.delta, -before);
    const order = await load();
    assert.equal(order.items[0].expectedPaisa, 0);
    const list = renderToStaticMarkup(createElement(SellerOrderList, { orders: [order], stage: 'delivered', search: '' }));
    const detail = renderToStaticMarkup(await SellerOrderDetail({ db: f.db, seller, id: f.orderId, stage: 'delivered' }));
    for (const html of [list, detail]) {
      assert.ok(html.includes(sellerMoney(0)));
      assert.match(html, /[Aa]fter refund/);
    }
    assert.ok(detail.includes(sellerMoney(before)));
    assert.doesNotMatch(detail, /On hold until/);
    assert.equal(f.sqlite.prepare('SELECT maker_entitlement_paisa AS original FROM managed_commercial_snapshots WHERE order_item_id=?').get(f.orderItemId)?.original, before);
  } finally { f.dispose(); }
});
