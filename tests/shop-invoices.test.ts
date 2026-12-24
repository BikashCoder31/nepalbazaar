import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildReceiptGroups, shopDeliveryAmounts, withReceiptGroups } from '../lib/documents/billing';
import { billingPreviewSnapshot } from '../lib/staging/billing-preview';
import { LiveManagedInvoiceDocumentView } from '../components/commerce/live-managed-invoice-document';
import { getLiveManagedInvoiceDocument } from '../lib/db/repositories/live-managed-documents';
import { getOrderReceipt } from '../lib/db/repositories/orders';
import { withLiveInvoiceReferences } from '../lib/db/repositories/billing-documents';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';
import { invoiceQrText } from '../lib/documents/machine-codes';

void test('the shop name cannot add lines to the invoice QR or reverse the total', () => {
  const text = invoiceQrText({
    invoice:'HB-101',order:'SAMPLE-001',date:'18 December 2026',
    shop:'Tea\r\nHouse\u2028Store\u202e',items:3,total:'1,250.50',
  });
  assert.deepEqual(text.split('\n'), [
    'Hastabazaar','Invoice: HB-101','Order: SAMPLE-001','Date: 18 December 2026',
    'Shop: Tea House Store','Items: 3','Total: NPR 1,250.50',
  ]);
});

void test('two makers sharing the issuer and one registered seller print three invoices, once per shop', () => {
  const snapshot = billingPreviewSnapshot('mixed');
  const [first, second] = snapshot.items;
  const maker = { ...first, sellerId:'a', shopName:'Shop A',shopAddress:'Maker Lane', billingPromotionPaisa:100, billingWalletPaisa:50 };
  snapshot.items = [maker, {...maker,orderItemId:'next'}, {...maker,orderItemId:'third',sellerId:'b',shopName:'Shop B'},
    {...second,sellerId:'c',shopName:'Shop C',shopAddress:'Paper Road',billingPromotionPaisa:0,billingWalletPaisa:0}];
  snapshot.billing!.shopInvoices={delivery:[{sellerId:'a',amountPaisa:15000},{sellerId:'b',amountPaisa:18000},{sellerId:'c',amountPaisa:16000}]};
  snapshot.deliveryChargePaisa=49000;
  snapshot.buyerPlatformFeePaisa=1000;
  snapshot.promoDiscountPaisa=300;
  snapshot.referralDiscountPaisa=0;
  snapshot.walletCreditPaisa=150;
  snapshot.itemSubtotalPaisa=snapshot.items.reduce((sum,i)=>sum+i.lineTotalPaisa,0);
  snapshot.grandTotalPaisa=snapshot.itemSubtotalPaisa+50000-450;
  const groups=buildReceiptGroups(snapshot);
  assert.deepEqual(groups.map(g=>[g.shop?.name,g.items.length,g.shop?.position,g.shop?.count,g.deliveryPaisa,g.serviceFeePaisa,g.promotionPaisa,g.walletPaisa]),
    [['Shop A',2,1,3,15000,1000,200,100],['Shop B',1,2,3,18000,0,100,50],['Shop C',1,3,3,16000,0,0,0]]);
  assert.equal(groups.reduce((sum,g)=>sum+g.totalPaisa,0),snapshot.grandTotalPaisa);
  assert.equal(groups[0].issuer.reference,groups[1].issuer.reference);
  assert.notEqual(groups[0].key,groups[1].key);
  snapshot.billing!.shopInvoices.delivery=[{sellerId:'a',amountPaisa:49000}];
  assert.throws(()=>buildReceiptGroups(snapshot));
  assert.deepEqual(shopDeliveryAmounts(['a','b','c'],151).map(f=>f.amountPaisa),[151,76,75]);
});

void test('two-shop checkout numbers both shops once, freezes PAN, address and price, and restricts reprints',async t=>{
  const f=await ncmRateFixture(t);
  const checkout=await import('../app/api/checkout/route');
  f.sqlite.exec("UPDATE seller_profiles SET tax_mode='PAN',tax_registration_number=CASE WHEN id='registered' THEN '123456789' ELSE '987654321' END WHERE id IN ('registered','secondary')");
  const submit=()=>checkout.POST(f.request(f.body));
  const placed=await submit();
  assert.equal(placed.status,201,await placed.clone().text());
  const result=await placed.json() as {orderNumber:string;grandTotalPaisa:number};
  assert.deepEqual(await (await submit()).json(),result);
  const orderId=String(f.sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(result.orderNumber)!.id);
  const rows=f.sqlite.prepare('SELECT id,invoice_number,barcode_payload FROM managed_invoice_groups WHERE order_id=? ORDER BY invoice_number').all(orderId);
  assert.deepEqual(rows.map(r=>[r.invoice_number,r.barcode_payload]),[['HB-01','HB-01'],['HB-02','HB-02']]);
  assert.equal(f.sqlite.prepare('SELECT last_number n FROM shop_invoice_counter').get()?.n,2);
  assert.throws(()=>f.sqlite.exec('UPDATE shop_invoice_counter SET last_number=0'));
  assert.throws(()=>f.sqlite.exec('DELETE FROM shop_invoice_counter'));
  f.sqlite.exec('BEGIN; UPDATE shop_invoice_counter SET last_number=last_number+1; ROLLBACK;');
  assert.equal(f.sqlite.prepare('SELECT last_number n FROM shop_invoice_counter').get()?.n,2);
  const order=await getOrderReceipt(f.db,result.orderNumber,null,'customer');
  assert.deepEqual(order!.documents.filter(d=>d.kind==='commercial_invoice').map(d=>d.documentNumber).sort(),['HB-01','HB-02']);
  const original=JSON.parse(String(f.sqlite.prepare("SELECT snapshot_json s FROM order_documents WHERE kind='order_statement' AND order_id=?").get(orderId)?.s));
  const linked=await withLiveInvoiceReferences(f.db,orderId,withReceiptGroups(original));
  assert.deepEqual(linked.billing!.receiptGroups!.map(g=>g.billNumber),['HB-01','HB-02']);
  f.sqlite.exec("UPDATE seller_profiles SET trading_name='Changed',locality='New location',tax_registration_number='222222222' WHERE id='secondary'");
  let total=0;
  for(const [index,row] of rows.entries()){
    const input={orderNumber:result.orderNumber,invoiceId:String(row.id),receiptTokenHash:null,customerId:'customer'};
    const document=await getLiveManagedInvoiceDocument(f.db,input);
    assert.ok(document);
    assert.equal(await getLiveManagedInvoiceDocument(f.db,{...input,customerId:'foreign'}),null);
    assert.equal(document.group.deliveryPaisa,[17000,21000][index]);
    total+=document.group.totalPaisa;
    const html=renderToStaticMarkup(createElement(LiveManagedInvoiceDocumentView,{document}));
    assert.equal(document.group.sellerAgreementNote,'v1');
    assert.equal(html.split('* The seller is responsible for any tax on the goods.').length,2);
    assert.ok(html.includes('Invoice '+(index+1)+' of 2 for this order'));
    assert.ok(html.includes('PAN No. '+['123456789','987654321'][index]));
    assert.ok(html.includes('data-invoice-barcode="'+String(row.invoice_number)+'"'));
    assert.ok(html.includes('data-invoice-qr="'+String(row.invoice_number)+'"'));
    assert.doesNotMatch(html,/Changed|New location|222222222|pickupFingerprint|SIMULATED/);
    assert.ok(!html.includes(['987654321','123456789'][index]));
  }
  assert.equal(total,result.grandTotalPaisa);
});

void test('a registered VAT shop keeps its own number on a mixed order without claiming a tax invoice',async t=>{
  const f=await ncmRateFixture(t);
  f.sqlite.exec("UPDATE seller_profiles SET tax_mode=CASE WHEN id='registered' THEN 'VAT' ELSE 'PAN' END,tax_registration_number=CASE WHEN id='registered' THEN '123456789' ELSE '987654321' END WHERE id IN ('registered','secondary')");
  const checkout=await import('../app/api/checkout/route');
  const placed=await checkout.POST(f.request(f.body));
  assert.equal(placed.status,201,await placed.clone().text());
  const {orderNumber}=await placed.json() as {orderNumber:string};
  const docs=await getOrderReceipt(f.db,orderNumber,null,'customer');
  const invoices=docs!.documents.filter(d=>d.kind==='commercial_invoice');
  assert.deepEqual(invoices.map(d=>d.documentNumber),['HB-01','HB-02']);
  const document=await getLiveManagedInvoiceDocument(f.db,{orderNumber,invoiceId:invoices[0].id,receiptTokenHash:null,customerId:'customer'});
  assert.ok(document);
  assert.equal(document.snapshot.taxDocument,false);
  const html=renderToStaticMarkup(createElement(LiveManagedInvoiceDocumentView,{document}));
  assert.match(html,/VAT No. 123456789/);
  assert.doesNotMatch(html,/PAN No. 123456789|987654321/);
  assert.doesNotMatch(html,/tax invoice|later payments or changes/i);
});

void test('failure on the second invoice rolls back the entire order and both numbers',async t=>{
  const f=await ncmRateFixture(t);
  const orderIds=()=>f.sqlite.prepare('SELECT id FROM orders ORDER BY id').all();
  const before=orderIds();
  let secondAttempted=false;
  f.sqlite.function('record_attempt',()=>{secondAttempted=true;return 1;});
  f.sqlite.exec(`UPDATE seller_profiles SET tax_mode='PAN',tax_registration_number=CASE WHEN id='registered' THEN '123456789' ELSE '987654321' END WHERE id IN ('registered','secondary');
    CREATE TRIGGER fail_second_invoice BEFORE INSERT ON managed_invoice_groups WHEN NEW.invoice_number='HB-02'
    BEGIN SELECT record_attempt(); SELECT RAISE(ABORT,'fixture second invoice failed'); END;`);
  const checkout=await import('../app/api/checkout/route');
  const result=await checkout.POST(f.request(f.body)).catch((error:unknown)=>{assert.match(String(error),/fixture second invoice failed/);return null;});
  if(result)assert.ok(result.status>=400);
  assert.equal(f.sqlite.prepare('SELECT last_number n FROM shop_invoice_counter').get()?.n,0);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM managed_invoice_groups WHERE record_kind='live'").get()?.n,0);
  assert.equal(secondAttempted,true);
  assert.deepEqual(orderIds(),before);
});
