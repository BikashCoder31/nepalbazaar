import assert from 'node:assert/strict';
import test from 'node:test';
import {getProductAvailability} from '../lib/products/availability';
import {confirmOfferStock} from '../lib/products/offer-inventory';
import {confirmStartingStock} from '../lib/products/starting-stock';
import {publishedLiveMakerFixture} from './helpers/live-maker-offer-fixture';

void test('starting stock rejects another actor, changed versions, missing consent and invalid rows before writing', async () => {
  const f = await publishedLiveMakerFixture(true, {variants:true, confirmStock:false});
  try {
    const view = await getProductAvailability(f.db, f.ownerId, f.productId);
    assert.ok(view.startingCounts && view.publicVersionId);
    const counts = view.startingCounts.map(({offerId,available})=>({offerId,available}));
    const input = {productId:f.productId,publicVersionId:view.publicVersionId,counts,independentStockConfirmed:true};
    const owner = f.ownerCtx('owner-first-stock');
    const staff = await getProductAvailability(f.db, 'reviewer', f.productId);
    assert.equal(staff.startingCounts, undefined);
    await assert.rejects(confirmStartingStock(f.db, f.ctx('reviewer-first-stock'), input), {status:403});
    await assert.rejects(confirmStartingStock(f.db, owner, {...input,publicVersionId:'another-version'}), {status:409});
    await assert.rejects(confirmStartingStock(f.db, owner, {...input,independentStockConfirmed:false}), {status:400});
    for (const bad of [counts.slice(1),counts.toReversed(),[...counts.slice(1),counts[1]],
      ...[-1,1.5,1_000_000_001,'2'].map(available=>[...counts.slice(0,-1),{...counts.at(-1),available}])]) {
      await assert.rejects(confirmStartingStock(f.db, owner, {...input,counts:bad}));
    }
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock WHERE offer_id LIKE 'cup%'").get()?.n, 0);
    // A count saved in another window must survive an older open form.
    await confirmOfferStock(f.db, f.ownerCtx('newer-individual-count'), {
      ...counts[0],available:2,independentStockConfirmed:true,reason:'Counted the green cups again.',
    });
    await assert.rejects(confirmStartingStock(f.db, owner, input), {status:409});
    assert.equal((await getProductAvailability(f.db, f.ownerId, f.productId)).startingCounts, undefined);
    assert.deepEqual(f.sqlite.prepare("SELECT available FROM offer_stock WHERE offer_id LIKE 'cup%'").all().map(row=>row.available), [2]);
  } finally { f.dispose(); }
});

void test('a failed stock row rolls back all counts, their events and receipt before a safe retry',async()=>{
  const f = await publishedLiveMakerFixture(true, {variants:true, confirmStock:false});
  try {
    const view = await getProductAvailability(f.db, f.ownerId, f.productId);
    assert.ok(view.startingCounts && view.publicVersionId);
    const counts = view.startingCounts.map(({offerId,available})=>({offerId,available}));
    const input = {productId:f.productId,publicVersionId:view.publicVersionId,counts,independentStockConfirmed:true};
    const ctx = f.ownerCtx('retry-stock-after-interruption');
    f.sqlite.exec(`CREATE TEMP TRIGGER interrupt_third_count BEFORE INSERT ON offer_stock
      WHEN NEW.offer_id='cup-white' BEGIN SELECT RAISE(ABORT,'simulated interruption'); END`);
    await assert.rejects(confirmStartingStock(f.db,ctx,input));
    for(const table of ['offer_stock','offer_stock_events']){
      assert.equal(f.sqlite.prepare(`SELECT COUNT(*) n FROM ${table} WHERE offer_id LIKE 'cup%'`).get()?.n,0);
    }
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM audit_logs WHERE request_id=?').get(ctx.requestId)?.n,0);
    f.sqlite.exec('DROP TRIGGER temp.interrupt_third_count');
    assert.equal((await confirmStartingStock(f.db,ctx,input)).confirmed,5);
    await assert.rejects(confirmStartingStock(f.db,ctx,{...input,counts:counts.map(row=>({...row,available:4}))}));
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock_events WHERE offer_id LIKE 'cup%'").get()?.n,5);
  } finally { f.dispose(); }
});
