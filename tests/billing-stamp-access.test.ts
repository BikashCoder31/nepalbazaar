import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import {build} from 'esbuild';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
import {securityDatabase} from './helpers/security-database';
import {getOrderDocument} from '../lib/db/repositories/orders';
import {hashOpaqueToken,RECEIPT_COOKIE,receiptCookie} from '../lib/cart/session';
import {billingPreviewSnapshot} from '../lib/staging/billing-preview';

void test('actual stamp GET protects stored issued company receipts for customer and guest capability owners',async()=>{
  const f=securityDatabase();
  try{
    f.sqlite.exec(`CREATE TABLE orders(id TEXT PRIMARY KEY,order_number TEXT,receipt_token_hash TEXT,customer_id TEXT,payment_status TEXT,status TEXT,payment_mode TEXT);
      CREATE TABLE order_documents(id TEXT PRIMARY KEY,order_id TEXT,kind TEXT,document_number TEXT,status TEXT,issued_at INTEGER,snapshot_json TEXT);`);
    const token='fixture-receipt-capability';
    f.sqlite.prepare("INSERT INTO orders VALUES (?,?,?,?,'paid','confirmed','prepaid')").run('order','SAMPLE-ORDER-001',await hashOpaqueToken(token),null);
    const snapshot=billingPreviewSnapshot('mixed',1);
    const original=JSON.stringify(snapshot);
    f.sqlite.prepare("INSERT INTO order_documents VALUES ('doc','order','payment_receipt','RCPT','issued',1,?)").run(original);
    // Exercise the private binding with a solid colour. Never bundle a company seal.
    const sharp=sharpImport as SharpConstructor;
    const png=Buffer.from(await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).png().toBuffer());
    const state={stamp:undefined as string|undefined,customer:null as {userId:string}|null,db:f.db,load:getOrderDocument};
    const result=await build({entryPoints:['app/api/orders/[orderNumber]/documents/[id]/stamp/route.ts'],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'stamp-fixture',setup(b){
      b.onResolve({filter:/^(cloudflare:workers|@\/lib\/auth\/customer|@\/lib\/db\/repositories\/orders)$/},a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='cloudflare:workers'?'exports.env={DB:__state.db,get COMPANY_STAMP_PNG(){return __state.stamp;}};':a.path.endsWith('/customer')?'exports.getCustomerUser=async()=>__state.customer;':'exports.getOrderDocument=(...args)=>__state.load(...args);',loader:'js'}));
    }}]});
    const compiled={exports:{} as {GET(request:Request,context:{params:Promise<{orderNumber:string;id:string}>}):Promise<Response>}};
    runInNewContext(result.outputFiles[0].text,{module:compiled,exports:compiled.exports,require:createRequire(import.meta.url),__state:state,process,Request,Response,URL,Uint8Array,atob,crypto,TextEncoder});
    const key=snapshot.billing!.receiptGroups!.find(g=>g.issuer.kind==='company')!.key;
    const path='/orders/SAMPLE-ORDER-001/documents/doc/stamp';
    assert.match(receiptCookie(new Request('http://localhost:3018'+path),token),/Path=\/orders;/);
    const call=(cookie?:string,receipt=key,orderNumber='SAMPLE-ORDER-001',id='doc')=>compiled.exports.GET(new Request('http://localhost:3018'+path+'?receipt='+encodeURIComponent(receipt),{headers:cookie?{cookie:`${RECEIPT_COOKIE}=${cookie}`}:{}}),{params:Promise.resolve({orderNumber,id})});
    const missing=await call(token);
    assert.equal(missing.status,404);
    assert.equal((await missing.arrayBuffer()).byteLength,0);
    state.stamp=png.toString('base64');
    for(const [cookie,receipt,order,id] of [[undefined,key,'SAMPLE-ORDER-001','doc'],['wrong',key,'SAMPLE-ORDER-001','doc'],[token,'wrong','SAMPLE-ORDER-001','doc'],[token,key,'other','doc'],[token,key,'SAMPLE-ORDER-001','other'],[token,'fixture-shop-b','SAMPLE-ORDER-001','doc']] as const){
      const response=await call(cookie,receipt,order,id);assert.equal(response.status,404);assert.equal((await response.arrayBuffer()).byteLength,0);
    }
    const allowed=await call(token);assert.equal(allowed.status,200);assert.match(allowed.headers.get('cache-control')??'',/private, no-store/);
    assert.equal(allowed.headers.get('x-content-type-options'),'nosniff');assert.equal(allowed.headers.get('content-type'),'image/png');
    assert.deepEqual(Buffer.from(await allowed.arrayBuffer()),png);
    f.sqlite.exec("UPDATE orders SET customer_id='buyer' WHERE id='order'");
    assert.equal((await call(token)).status,404, 'an old receipt cannot reveal a signed-out account stamp');
    state.customer={userId:'other'};
    assert.equal((await call(token)).status,404);
    state.customer={userId:'buyer'};assert.equal((await call()).status,200);
    state.customer={userId:'other'};assert.equal((await call()).status,404);state.customer=null;
    f.sqlite.exec("UPDATE orders SET customer_id=NULL WHERE id='order'");
    for(const edit of [(s:typeof snapshot)=>{s.paymentStatus='pending';},(s:typeof snapshot)=>{s.billing!.receiptIssuance='pending_clearance';},(s:typeof snapshot)=>{delete s.billing;},
      (s:typeof snapshot)=>{delete s.billing!.receiptGroups!.find(g=>g.key===key)!.billSequence;},(s:typeof snapshot)=>{s.billing!.receiptGroups!.find(g=>g.key===key)!.issuer.pan='111111111';}]){
      const altered=JSON.parse(original) as typeof snapshot;edit(altered);
      f.sqlite.prepare('UPDATE order_documents SET snapshot_json=?').run(JSON.stringify(altered));assert.equal((await call(token)).status,404);
    }
    f.sqlite.prepare("UPDATE order_documents SET snapshot_json=?,status='void'").run(original);assert.equal((await call(token)).status,404);
  }finally{f.dispose();}
});
