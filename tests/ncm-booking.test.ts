import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { mock } from 'node:test';
import { readDispatchParcels } from '../app/admin/orders/dispatch/read-dispatch';
import { bookReadyNcmParcels } from '../lib/delivery/automatic-ncm';
import { bookWithNcm, getNcmBookingDraft, ncmVendorReference, recoverNcmBooking } from '../lib/delivery/ncm-booking';
import { getNcmLabel, normalizeNcmLabel } from '../lib/delivery/ncm-booked-actions';
import { formatPaisaExact } from '../lib/marketplace/money-display';
import { applyConfirmedNcmProgress, completeNcmReview, recordNcmComment } from '../lib/delivery/ncm-progress';
import { cancellationPreview } from '../lib/cancellation/repository';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { prepareSellerParcels } from '../lib/operations/parcels';
import { readCourierCashWorkspace } from '../lib/payments/manual-payment-workspace';
import { createNcmClient, ncmApiConfiguration, ncmConnectionFingerprint } from '../lib/shipping/nepal-can-move';
import { listReviewTasks } from '../lib/workflows/review-tasks';
import { installFixtureTables } from './helpers/delivery-partner-fixture';
import { manualOrderFixture } from './helpers/manual-payment-fixture';
import { installNcmFixtureTables } from './helpers/ncm-fixture-tables';

void test('NCM labels read the documented fields, exact cash and both contact numbers without retaining unrelated data', () => {
  const parcel = {tracking:'747',orderNumber:'TEST-A',vendorReference:'FIXTURE-A',codDuePaisa:12_305};
  const provider = {
    orderid:747,cod_charge:'123.05',delivery_type:'Door2Door',
    from_branch:{name:'Test origin',code:'ORG',district:'District A'},to_branch:'Test destination',
    from:{name:'Fictional sender',phone:'Test line A',phone2:'Test line B',extra:'Omit'},
    receiver:{name:'Fictional receiver',phone:'Test line C',phone2:'Test line D',address:'Test road'},
    description:{vendor_orderid:'FIXTURE-A',description:'Clay pot',handling:'Fragile',delivery_instruction:'Use the side gate'},
    private_data:'Omit',
  };
  const label = normalizeNcmLabel(provider,parcel);
  assert.deepEqual(label,{
    tracking:'747',orderNumber:'TEST-A',vendorReference:'FIXTURE-A',codPaisa:12_305,deliveryType:'Door2Door',
    from:'Test origin · ORG · District A',to:'Test destination',sender:['Fictional sender','Test line A','Test line B'],
    receiver:['Fictional receiver','Test line C','Test line D','Test road'],description:'Clay pot',handling:'Fragile',instruction:'Use the side gate',
  });
  assert.equal(formatPaisaExact(label.codPaisa!),'NPR 123.05');
  for (const cod_charge of [0,'0.00']) {
    const prepaid = normalizeNcmLabel({...provider,cod_charge},{...parcel,codDuePaisa:0});
    assert.equal(formatPaisaExact(prepaid.codPaisa!),'NPR 0.00');
  }
  for (const cod_charge of ['123.06',0,'invalid','123.051'])
    assert.throws(()=>normalizeNcmLabel({...provider,cod_charge},parcel),/cash amount/);
  assert.throws(()=>normalizeNcmLabel({...provider,orderid:748},parcel),/does not match/);
  assert.throws(()=>normalizeNcmLabel(provider,{...parcel,vendorReference:'FIXTURE-B'}),/does not match/);
  const legacy = normalizeNcmLabel({orderid:747,description:{vendor_orderid:'FIXTURE-A',package:'Legacy item'},
    sender:'Legacy sender',handling:'Legacy note'},parcel);
  assert.equal(legacy.codPaisa,null);
  assert.equal(legacy.description,'Legacy item');
  assert.equal(legacy.handling,'Legacy note');
  assert.deepEqual(legacy.sender,['Legacy sender']);
});

void test('one parcel uses its short order number and split parcels have stable distinct NCM references', async () => {
  const one = {orderId:'one',sellerId:'seller-a',orderNumber:'HB-100',singleParcel:true};
  assert.equal(await ncmVendorReference(one), 'HB-100');
  const a = await ncmVendorReference({...one,singleParcel:false});
  const b = await ncmVendorReference({...one,sellerId:'seller-b',singleParcel:false});
  assert.match(a, /^HB[A-F0-9]{18}$/);
  assert.match(b, /^HB[A-F0-9]{18}$/);
  assert.notEqual(a,b);
  assert.equal(await ncmVendorReference({...one,singleParcel:false}), a);
});

function installPackedOrder(f: Awaited<ReturnType<typeof manualOrderFixture>>) {
  installFixtureTables(f.sqlite);
  installNcmFixtureTables(f.sqlite);
  f.sqlite.exec(`ALTER TABLE products ADD COLUMN packed_weight_grams INTEGER;
    ALTER TABLE shipping_jobs ADD COLUMN delivery_failure_reason TEXT;
    CREATE TABLE seller_parcel_weights (order_id TEXT,seller_id TEXT,weight_grams INTEGER,
    item_count INTEGER,recorded_by TEXT,recorded_at INTEGER,request_id TEXT,PRIMARY KEY(order_id,seller_id));
    INSERT INTO delivery_partners(id,name,status,booking_mode,collects_cod,created_at,updated_at)
    VALUES('ncm','Nepal Can Move','in_use','api',1,1,1)`);
  const item = f.sqlite.prepare('SELECT seller_id,COUNT(*) AS itemCount FROM order_items WHERE order_id=? GROUP BY seller_id LIMIT 1')
    .get(f.orderId)!;
  const sellerId = String(item.seller_id);
  f.sqlite.prepare("UPDATE orders SET status='ready_for_pickup',shipping_address_json=? WHERE id=?")
    .run(JSON.stringify({recipientName:'Test Receiver',phone:'9800000000',district:'Lalitpur',municipality:'Godawari',locality:'Test Road',
      landmark:'Fictional gate',deliveryNotes:'Leave with the test receiver'}),f.orderId);
  f.sqlite.prepare("UPDATE order_items SET fulfillment_status='ready_for_pickup' WHERE order_id=?").run(f.orderId);
  f.sqlite.prepare('INSERT INTO seller_parcel_weights VALUES(?,?,?,?,?,?,?)').run(f.orderId,sellerId,550,Number(item.itemCount),'reviewer',1,'fixture-weight');
  f.sqlite.prepare(`INSERT INTO seller_operational_addresses
    (id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
    VALUES('test-pickup',?,'pickup','Bagmati','Kathmandu','Kathmandu','Fixture pickup',1,1)
    ON CONFLICT(seller_id,purpose) DO UPDATE SET updated_at=1`).run(sellerId);
  const pickup = f.sqlite.prepare("SELECT id FROM seller_operational_addresses WHERE seller_id=? AND purpose='pickup'").get(sellerId)!;
  f.sqlite.prepare("INSERT INTO ncm_pickup_branches VALUES(?,'ncm',1,'KATHMANDU',1)").run(pickup.id!);
  f.sqlite.prepare("UPDATE seller_profiles SET support_phone='+9779812345600' WHERE id=?").run(sellerId);
  return sellerId;
}

async function connectCourier(f: Awaited<ReturnType<typeof manualOrderFixture>>, runtime: unknown) {
  const fingerprint = await ncmConnectionFingerprint(ncmApiConfiguration(runtime)!);
  f.sqlite.prepare(`INSERT INTO ncm_partner_settings(partner_id,connection_fingerprint,assigned_branches_json,branches_json,connected_at,package_name,updated_at)
    VALUES('ncm',?,? ,?,1,'Fixture art',1)`).run(fingerprint,JSON.stringify(['KATHMANDU']),
    JSON.stringify([{name:'GODAWARI',district:'Lalitpur',areas:['Godawari']}]));
}

async function fakeBooking(kind: 'auto_timeout'|'auto_ambiguous'|'ok'|'timeout'|'rejected'|'mode_off'|'mismatched'|'returned', changeFee = false) {
  const f = await manualOrderFixture({method:'cod'});
  const sellerId = installPackedOrder(f);
  let requests = 0;
  let fee = '110.25', rateChecks = 0;
  const tickets: Array<{ticket_type:string;branch:string;message:string}> = [];
  let savedBeforeRequest: unknown = null;
  let posted: Record<string, unknown> | null = null;
  const server = createServer((req,res) => {
    res.setHeader('Content-Type','application/json');
    if (req.url === '/api/v2/vendor/assigned-branches') { res.end(JSON.stringify(['KATHMANDU'])); return; }
    if (req.url === '/api/v2/vendor/ticket/create/new') {
      let body = '';
      req.setEncoding('utf8').on('data', chunk => {body += chunk;}).on('end', () => {
        tickets.push(JSON.parse(body));
        res.statusCode = 201;
        res.end(JSON.stringify({ticket:123}));
      });
      return;
    }
    if (req.url?.startsWith('/api/v1/shipping-rate?')) {
      rateChecks++;
      res.end(JSON.stringify({charge:fee}));
      return;
    }
    if (req.url === '/api/v1/order?id=747') {
      const codPaisa = f.order.grandTotalPaisa + (kind === 'mismatched' ? 100 : 0);
      res.end(JSON.stringify({cod_charge:codPaisa/100,delivery_charge:'110.25',last_delivery_status:'Delivered'}));
      return;
    }
    if (req.url === '/api/v2/vendor/order/label/747') {
      if (kind === 'ok') {
        res.end(JSON.stringify({orderid:747,cod_charge:posted?.cod_charge,from:{name:'Test shop'},receiver:{name:'Test Receiver'},
          description:{vendor_orderid:posted?.vref_id,description:'Fixture art',handling:'Fragile',delivery_instruction:'Test gate'}}));
        return;
      }
      res.end(JSON.stringify({orderid:747,from_branch:'KATHMANDU',to_branch:'GODAWARI',receiver:{name:'Test Receiver'},
        description:{vendor_orderid:posted?.vref_id,package:'Fixture art'}}));
      return;
    }
    if (req.url !== '/api/v1/order/create') { res.statusCode = 404; res.end('{}'); return; }
    let data = '';
    req.setEncoding('utf8').on('data', chunk => { data += chunk; }).on('end', () => {
      requests += 1;
      posted = JSON.parse(data) as Record<string,unknown>;
      savedBeforeRequest = f.sqlite.prepare('SELECT state FROM ncm_bookings').get()?.state;
      if (kind === 'rejected') { res.statusCode = 400; res.end(JSON.stringify({Error:{phone:'Review the phone.'}})); }
      else if (kind !== 'ok' && kind !== 'returned') req.socket.destroy();
      else res.end(JSON.stringify({Message:'Order Successfully Created',orderid:747}));
    });
  });
  try {
    await new Promise<void>((resolve,reject) => server.listen(0,'127.0.0.1',resolve).once('error',reject));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const runtime = {NCM_API_BASE_URL:`http://127.0.0.1:${address.port}`,NCM_API_TOKEN:'fixture-token',HASTABAZAAR_RUNTIME_ENV:'test'};
    await connectCourier(f,runtime);
    if (kind === 'auto_timeout' || kind === 'auto_ambiguous') {
      const config = {...runtime,NCM_AUTO_BOOK_STAFF_ID:'reviewer'};
      const run = () => bookReadyNcmParcels(f.db,config);
      // Existing packed parcels have no opt-in event. Connecting NCM must leave them alone.
      assert.deepEqual(await run(),{booked:0,review:0});
      if (kind==='auto_ambiguous') {
        f.sqlite.prepare("UPDATE ncm_partner_settings SET branches_json=? WHERE partner_id='ncm'")
          .run(JSON.stringify(['FIRST','SECOND'].map(name=>({name,district:'Lalitpur',areas:['Godawari']}))));
      }
      f.sqlite.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
        VALUES('test-ready-event','reviewer','order.seller.ready_for_pickup','order',?,'Packed and weighed',?,'fixture-weight',1)`)
        .run(f.orderId,JSON.stringify({sellerId,packedParcelWeightGrams:550,automaticPickup:1}));
      let start = true;
      const clock = mock.method(performance, 'now', () => {
        if (!start) return 18_000;
        start = false;
        return 0;
      });
      try {
        assert.deepEqual(await run(), {booked:0,review:0,deferred:true});
        assert.equal(requests,0);
      } finally {
        clock.mock.restore();
      }
      assert.deepEqual(await run(),{booked:0,review:1});
      assert.deepEqual(await run(),{booked:0,review:0});
      if (kind === 'auto_timeout') {
        assert.equal(requests,1);
        assert.equal(savedBeforeRequest,'booking');
        assert.equal(f.sqlite.prepare('SELECT state FROM ncm_bookings').get()?.state,'needs_review');
      } else {
        assert.equal(requests,0);
        assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='ncm.manual_review'").get()?.n,1);
      }
      return;
    }
    const [before] = await readDispatchParcels(f.db,{orderId:f.orderId,sellerId});
    assert.equal(before.lane,'ready');
    const selection = {orderId:f.orderId,sellerId,jobId:before.jobId,version:before.version};
    const draft = await getNcmBookingDraft(f.db,runtime,selection,'ncm');
    assert.equal(draft.chargePaisa,11_025);
    assert.equal(draft.codPaisa,f.order.grandTotalPaisa);
    assert.equal(draft.destinationBranch,'GODAWARI');
    assert.ok(draft.reviewKey);
    const requestId = 'fake-book-'+kind;
    const validated = await validateSellerFormSubmission(f.db,'staff.parcel-control',1,[],requestId);
    const form = {requestId,versionId:validated.versionId,answers:validated.answers};
    const input = {selection,partnerId:'ncm',destinationBranch:'GODAWARI',reviewKey:draft.reviewKey,requestId,form};
    const book = () => bookWithNcm(f.db,runtime,'reviewer',input);
    if (changeFee) {
      fee = '110.26';
      await assert.rejects(book, {status:409, message:/fee changed/i});
      fee = 'unavailable';
      await assert.rejects(book, {status:409, message:/confirm the delivery fee/i});
      assert.equal(requests + tickets.length, 0);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM ncm_bookings').get()?.n, 0);
      assert.equal(f.sqlite.prepare("SELECT COALESCE(SUM(used),0) n FROM ncm_api_daily_usage WHERE bucket='create'").get()?.n, 0);
      fee = '110.26';
      const fresh = await getNcmBookingDraft(f.db,runtime,selection,'ncm');
      assert.equal(fresh.chargePaisa, 11_026);
      assert.equal(fresh.codPaisa, draft.codPaisa);
      assert.ok(fresh.reviewKey);
      assert.notEqual(fresh.reviewKey, draft.reviewKey);
      input.reviewKey = fresh.reviewKey;
    }
    if (kind === 'ok' && before.version === null) {
      // An earlier parcel in a batch can initialize the still-ready jobs.
      await prepareSellerParcels(f.db,{orderId:f.orderId,actorId:'reviewer',requestId:'initialized-sibling',now:Date.now()});
    }
    if (kind === 'ok' || kind === 'returned') {
      assert.equal(await book(),'747');
      assert.equal(await book(),'747');
      if (changeFee) assert.equal(rateChecks, 5, 'replay must not recheck the fee after a booking');
      const [after] = await readDispatchParcels(f.db,{orderId:f.orderId,sellerId});
      assert.equal(after.lane,'booked');
      assert.equal(after.trackingNumber,'747');
      const preview = await cancellationPreview(f.db,{orderNumber:f.order.orderNumber,actorId:'reviewer'},[sellerId]);
      assert.ok(preview.reviewRequired && preview.executionBlocked && preview.ncmBlocked);
      const jobId = after.jobId!;
      const label = await getNcmLabel(f.db,runtime,jobId);
      assert.equal(label.description,'Fixture art');
      assert.equal(label.codPaisa,kind==='ok'?f.order.grandTotalPaisa:null);
      if (kind === 'ok') {
        const replaceCache = f.sqlite.prepare('UPDATE ncm_bookings SET label_json=? WHERE job_id=?');
        replaceCache.run(JSON.stringify({...label,codPaisa:undefined,instruction:undefined}),jobId);
        assert.deepEqual(await getNcmLabel(f.db,runtime,jobId),label);
        replaceCache.run(JSON.stringify({...label,vendorReference:'OTHER-PARCEL'}),jobId);
        assert.deepEqual(await getNcmLabel(f.db,runtime,jobId),label);
        replaceCache.run(JSON.stringify({...label,codPaisa:label.codPaisa!+1}),jobId);
        await assert.rejects(getNcmLabel(f.db,runtime,jobId),/cash amount/);
        replaceCache.run(JSON.stringify(label),jobId);
      }
      const booking = {jobId,actorId:'reviewer',partnerId:'ncm',ncmOrderId:'747'};
      const client = createNcmClient(ncmApiConfiguration(runtime)!);
      const update = (status: string, event?:string,payload:Record<string,unknown> = {}) => applyConfirmedNcmProgress(f.db,{
        booking,status,client,now:Date.now(),...(event ? {webhookEvent:{id:'a-fixture-event',event,payload}} : {}),
      });
      await update('future status','delivery_completed',{cod_charge:1,delivery_charge:1});
      assert.equal(f.sqlite.prepare('SELECT status FROM shipping_jobs WHERE id=?').get(jobId)?.status,after.state);
      await update('Pickup Complete');
      if (kind === 'returned') {
        await update('Send to Vendor');
        assert.equal(f.sqlite.prepare('SELECT status FROM shipping_jobs WHERE id=?').get(jobId)?.status,'returning');
        await update('rtv_delivery','rtv_delivery',{orders:[{order_id:747,delivery_charge:'150.75'}]});
        const returned = f.sqlite.prepare(`SELECT j.status,n.return_charge_paisa AS fee,p.collected_paisa AS collected,
          p.remitted_paisa AS remitted FROM shipping_jobs j JOIN ncm_bookings n ON n.job_id=j.id
          JOIN shipping_parcels p ON p.shipping_job_id=j.id WHERE j.id=?`).get(jobId);
        assert.deepEqual({...returned},{status:'returned',fee:15_075,collected:0,remitted:0});
      } else {
        await update('Dispatched');
        await update('Sent for Delivery');
        await update('Returned to Warehouse','returned_to_warehouse',{returnReason:'Customer could not be reached'});
        const failed = f.sqlite.prepare('SELECT status,delivery_failure_reason AS reason FROM shipping_jobs WHERE id=?').get(jobId);
        assert.deepEqual({...failed},{status:'delivery_failed',reason:'not_reached'});
        await update('Sent for Delivery');
        await update('Delivered','delivery_completed',{cod_charge:1,delivery_charge:1});
        await update('Delivered');
        assert.equal(f.sqlite.prepare('SELECT status FROM shipping_jobs WHERE id=?').get(jobId)?.status,'delivered');
        assert.deepEqual({...f.sqlite.prepare('SELECT cod_reported_paisa AS cod,delivery_charge_paisa AS fee FROM ncm_bookings').get()},
          {cod:f.order.grandTotalPaisa,fee:11_025});
        assert.equal(f.sqlite.prepare('SELECT remitted_paisa AS value FROM shipping_parcels WHERE shipping_job_id=?').get(jobId)?.value,0);
        const cash = await readCourierCashWorkspace(f.db,'reviewer');
        assert.ok(cash.parcels.some(parcel => parcel.id === jobId && parcel.courierName === 'Nepal Can Move' && parcel.remainingPaisa === f.order.grandTotalPaisa));
        const comment = (id:string,kind:string) => recordNcmComment(f.db,{
          booking,eventId:'comment-fixture-'+id,payload:{comment_id:id,comment_type:kind,comment:'Fixture carrier comment'},now:Date.now(),
        });
        await comment('1','Info');
        await comment('2','Action');
        await comment('2','Action');
        await update('Refund Initiated','refund_initiated',{refund_order:{order_id:748}});
        await update('Refund Initiated');
        await update('Exchange Initiated','exchange_initiated',{exchange_order:{order_id:749}});
        assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM ncm_courier_notes').get()?.n,2);
        assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM review_tasks WHERE source_type='ncm_action'").get()?.n,3);
        const ncmTasks = await listReviewTasks(f.db,'reviewer',undefined,{sourceTypes:['ncm_action']});
        assert.ok(ncmTasks.every(task=>task.status === 'awaiting_review' && task.orderId === f.orderId));
        await completeNcmReview(f.db,'reviewer',ncmTasks[0].sourceId,'review-ncm-test');
        assert.equal((await listReviewTasks(f.db,'reviewer',undefined,{sourceTypes:['ncm_action']}))
          .filter(task=>task.status === 'completed').length,1);
      }
    } else if (kind !== 'rejected') {
      await assert.rejects(book,{state:'needs_review'});
      await assert.rejects(book,{state:'needs_review'});
      await assert.rejects(() => bookWithNcm(f.db,runtime,'reviewer',{...input,requestId:'a-new-request'}),{state:'needs_review'});
      const [current] = await readDispatchParcels(f.db,{orderId:f.orderId,sellerId});
      assert.equal(current.trackingNumber,null);
      const operationId = 'staff-recovered';
      const target = {selection:{...selection,jobId:current.jobId,version:current.version},partnerId:'ncm',requestId:operationId};
      const found = () => recoverNcmBooking(f.db,runtime,'reviewer',{...target,trackingNumber:'747',form:{...form,requestId:operationId}});
      if (kind === 'mode_off') {
        f.sqlite.prepare("UPDATE delivery_partners SET booking_mode='manual' WHERE id='ncm'").run();
        assert.equal(await recoverNcmBooking(f.db,runtime,'reviewer',target),null);
        assert.equal(f.sqlite.prepare('SELECT state FROM ncm_bookings').get()?.state,'rejected');
      } else if (kind === 'mismatched') {
        await assert.rejects(found,/different cash amount/);
        assert.equal(f.sqlite.prepare('SELECT ncm_order_id AS tracking FROM ncm_bookings').get()?.tracking,'747');
        await assert.rejects(() => recoverNcmBooking(f.db,runtime,'reviewer',target),/saved NCM order number/);
      } else {
        assert.equal(await found(),'747');
      }
    } else {
      await assert.rejects(book,{state:'rejected',fields:{phone:'Review the phone.'}});
      const [after] = await readDispatchParcels(f.db,{orderId:f.orderId,sellerId});
      assert.equal(after.lane,'ready');
      assert.equal(after.trackingNumber,null);
    }
    assert.equal(requests,1);
    assert.equal(savedBeforeRequest,'booking');
    assert.equal(tickets.length, ['ok','returned','timeout'].includes(kind) ? 1 : 0);
    if (tickets.length) {
      assert.equal(tickets[0].ticket_type,'Pickup');
      assert.equal(tickets[0].branch,'KATHMANDU');
      assert.match(tickets[0].message,/NCM order 747/);
      assert.match(tickets[0].message,/9812345600/);
      assert.doesNotMatch(tickets[0].message,/9800000000|Test Road|Test Receiver/);
    }
    assert.deepEqual(posted,{
      name:'Test Receiver',phone:'9800000000',address:'Test Road, Fictional gate, Godawari, Lalitpur',
      fbranch:'KATHMANDU',branch:'GODAWARI',cod_charge:String(f.order.grandTotalPaisa/100),vref_id:draft.vendorReference,
      package:'Fixture art',instruction:'Fictional gate · Leave with the test receiver',delivery_type:'Door2Door',weight:0.55,
    });
  } finally {
    if (server.listening) await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve()));
    f.dispose();
  }
}

void test('automatic booking keeps an uncertain result for review without a second courier request', () => fakeBooking('auto_timeout'));
void test('automatic booking sends an ambiguous address to Dispatch without calling the courier', () => fakeBooking('auto_ambiguous'));

for (const kind of ['ok','timeout','rejected','mode_off','mismatched','returned'] as const) {
  void test('Dispatch preserves its manual safeguards when NCM returns ' + kind, () => fakeBooking(kind));
}

void test('Dispatch blocks a changed or unavailable NCM fee until staff review it without changing customer cash',
  () => fakeBooking('ok', true));

void test('Dispatch prices the packed parcel and stops stale weights without changing customer cash', async t => {
  const f = await manualOrderFixture({method:'cod'});
  t.after(() => f.dispose());
  const sellerId = installPackedOrder(f);
  const runtime = {NCM_API_BASE_URL:'http://127.0.0.1:3120',NCM_API_TOKEN:'fixture-token',HASTABAZAAR_RUNTIME_ENV:'test'};
  await connectCourier(f,runtime);
  await prepareSellerParcels(f.db,{orderId:f.orderId,actorId:'reviewer',requestId:'weight-ready',now:Date.now()});
  const [parcel] = await readDispatchParcels(f.db,{orderId:f.orderId,sellerId});
  const selection = {orderId:f.orderId,sellerId,jobId:parcel.jobId,version:parcel.version};
  const config = {...runtime, HB_NCM_WEIGHT_TARIFF:JSON.stringify({includedGrams:1500,extraBpsPerKg:5000,maxGrams:15000})};
  const cash = () => f.sqlite.prepare(`SELECT grand_total_paisa,current_total_paisa,delivery_charge_paisa,current_delivery_paisa,
    delivery_rate_snapshot_json FROM orders WHERE id=?`).get(f.orderId);
  const accepted = cash();
  const weigh = (grams: number) => f.sqlite.prepare('UPDATE seller_parcel_weights SET weight_grams=? WHERE order_id=? AND seller_id=?')
    .run(grams,f.orderId,sellerId);
  const service = f.sqlite.prepare("UPDATE ncm_partner_settings SET delivery_type=? WHERE partner_id='ncm'");
  let type = 'Pickup/Collect';
  let changeDuringRate = false;
  let requests = 0;
  t.mock.method(globalThis,'fetch',async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin,runtime.NCM_API_BASE_URL);
    assert.equal(init?.method,'GET');
    assert.equal(url.pathname,'/api/v1/shipping-rate');
    assert.deepEqual([...url.searchParams],[['creation','KATHMANDU'],['destination','GODAWARI'],['type',type]]);
    requests++;
    if (changeDuringRate) weigh(2700);
    return Response.json({charge:'170.00'});
  });
  const review = () => getNcmBookingDraft(f.db,config,selection,'ncm');
  weigh(2500);
  for (const [serviceName,rateType] of [['Branch2Door','Send'],['Door2Branch','D2B'],['Branch2Branch','B2B']]) {
    type = rateType;
    service.run(serviceName);
    assert.equal((await review()).chargePaisa,17_000);
  }
  type = 'Pickup/Collect';
  service.run('Door2Door');
  const legacy = await getNcmBookingDraft(f.db,runtime,selection,'ncm');
  assert.equal(legacy.chargePaisa,17_000);
  const draft = await review();
  assert.equal(draft.chargePaisa,25_500);
  assert.equal(draft.weightGrams,2500);
  assert.equal(draft.codPaisa,f.order.grandTotalPaisa);
  assert.notEqual(draft.reviewKey,legacy.reviewKey);
  assert.ok(draft.reviewKey);
  const requestId = 'weight-reviewed';
  const validated = await validateSellerFormSubmission(f.db,'staff.parcel-control',1,[],requestId);
  const form = {requestId,versionId:validated.versionId,answers:validated.answers};
  const book = () => bookWithNcm(f.db,config,'reviewer',{
    selection,partnerId:'ncm',destinationBranch:'GODAWARI',reviewKey:draft.reviewKey!,requestId,form,
  });
  weigh(1501);
  assert.equal((await review()).chargePaisa,17_008);
  await assert.rejects(book,{status:409,message:/fee changed/i});
  weigh(15001);
  await assert.rejects(review,{status:409,message:/packed weight.*NCM.*Hastabazaar/});
  await assert.rejects(book,{status:409,message:/packed weight.*NCM.*Hastabazaar/});
  weigh(2500);
  await assert.rejects(getNcmBookingDraft(f.db,{...config,HB_NCM_WEIGHT_TARIFF:'bad'},selection,'ncm'),
    {status:409,message:/delivery price settings/});
  // Stop even a valid attempt at the first insert, before any booking or pickup.
  let reachedInsert = 0;
  f.sqlite.function('record_attempt',() => ++reachedInsert);
  f.sqlite.exec(`CREATE TRIGGER stop_fixture BEFORE INSERT ON ncm_bookings BEGIN
    SELECT record_attempt(); SELECT RAISE(ABORT,'Stop at the booking boundary'); END`);
  changeDuringRate = true;
  await assert.rejects(book,{status:409,message:/parcel changed/i});
  assert.equal(reachedInsert,0);
  changeDuringRate = false;
  weigh(2500);
  await assert.rejects(book,{status:409,message:/parcel changed/i});
  assert.equal(reachedInsert,1, 'a current weight and item count must pass the guard');
  assert.equal(requests,11);
  assert.deepEqual(cash(),accepted);
  assert.equal(f.sqlite.prepare('SELECT cod_due_paisa AS due FROM shipping_parcels WHERE shipping_job_id=?').get(parcel.jobId!)?.due,draft.codPaisa);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM ncm_bookings').get()?.n,0);
  assert.equal(f.sqlite.prepare("SELECT COALESCE(SUM(used),0) n FROM ncm_api_daily_usage WHERE bucket='create'").get()?.n,0);
});
