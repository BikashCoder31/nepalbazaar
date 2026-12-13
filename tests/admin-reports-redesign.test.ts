import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readBusinessReport, reportProductDecisions } from '../app/admin/analytics/business-report-data';
import { businessReportRange } from '../app/admin/analytics/business-report-range';
import { completeVersionFixture } from './helpers/complete-version-fixture';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { payoutRunCalendar } from '../lib/payments/payout-run-calendar';
import { payoutListAmount } from '../components/admin/payout-list-download';

const owner = { id: 'reviewer', role: 'super_admin' } as const;

void test('review CSV follows the checked payouts and excludes holds and bank details without approving a run', async () => {
  assert.equal(payoutListAmount(Number.MAX_SAFE_INTEGER), '90071992547409.91');
  assert.throws(() => payoutListAmount(1.5), RangeError);
  const calendar = payoutRunCalendar(Date.UTC(2026,11,31,12), 'friday', '10:00','Asia/Kathmandu');
  assert.match(calendar.runDay,/1 Jan 2027/);
  const first = { id:'one', seller:'=SUM(1,2)', reference:'REVIEW-1', orderCount:1, amountPaisa:13405,
    blocker:null, bankLabel:'FICTIONAL BANK', review:'private-check-key' };
  const rows = [first, {...first,id:'two',seller:'Second shop',reference:'REVIEW-2'},
    {...first,id:'blocked',seller:'Blocked shop',reference:'HOLD',blocker:'Waiting for checks'}];
  const bundle = await build({
    stdin: { resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {PayoutRunWorkspace} from './app/admin/payouts/run/run-workspace';
      const data=${JSON.stringify({rows,calendar,actorId:'reviewer',lastRun:null,holdDays:7})};
      createRoot(document.querySelector('main')).render(<>
        <div id="view"><PayoutRunWorkspace {...data} canApprove={false} canViewTransfers={false}/></div>
        <div id="approve"><PayoutRunWorkspace {...data} canApprove canViewTransfers canDownloadSelection/></div>
      </>);
    ` },
    platform:'browser',bundle:true,write:false,format:'iife',define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'run-list',setup(builder){
      stubFixtureLink(builder);
      builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'run-list'}));
      builder.onLoad({filter:/.*/,namespace:'run-list'},()=>({contents:'export function useRouter(){return {}}'}));
    }}],
  });
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(10000);
    const requests:string[]=[];
    await page.route('**/*',route=>{requests.push(route.request().method());return route.abort();});
    await page.setContent('<main></main>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const area=page.locator('#approve');
    await area.getByText('Download selected payments (2)').waitFor();
    assert.equal(await page.locator('#view').getByText(/Download selected payments/).count(),0);
    await area.getByRole('checkbox',{name:/Include REVIEW-2/}).uncheck();
    const download=page.waitForEvent('download');
    await area.getByRole('button',{name:'Download selected payments (1)'}).click();
    const file=await download;
    assert.equal(file.suggestedFilename(),'hastabazaar-payout-review.csv');
    let text='';
    for await (const part of await file.createReadStream()) text+=part.toString();
    assert.equal(text.split('\r\n').length,2);
    assert.ok(text.includes('"REVIEW-1","\'=SUM(1,2)","1","134.05"'));
    assert.match(text,/1 Jan 2027, 10 am/);
    assert.doesNotMatch(text,/REVIEW-2|HOLD|FICTIONAL BANK|private-check-key/);
    await area.getByRole('button',{name:'Select all'}).click();
    await area.getByRole('button',{name:'Clear all'}).click();
    assert.equal(await area.getByRole('button',{name:'Download selected payments (0)'}).isDisabled(),true);
    assert.ok(!requests.includes('POST'));
  } finally {await browser.close();}
});

void test('the approved-products report combines both histories, counts a product once and respects access and Nepal midnight', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(`
      CREATE TABLE audit_logs(subject_id,subject_type,action,created_at);
      CREATE TABLE product_publication_candidates(id,product_id);
      CREATE TABLE product_publication_decisions(version_id,action,created_at);
      INSERT INTO audit_logs VALUES ('A','product','product.approved',100),('A','product','product.published',101),
        ('B','product','product.approved',99),('C','seller','product.approved',101);
      INSERT INTO product_publication_candidates VALUES ('1','A'),('2','D'),('3','E');
      INSERT INTO product_publication_decisions VALUES ('1','publish_approved',110),('2','approve_only',110),
        ('3','reject',110),('3','approve_and_publish',111);`);
    const db = {prepare(sql: string) {return {bind(...params: number[]) {
      return {async first(){ return sqlite.prepare(sql).get(...params); }};
    }};}} as unknown as D1Database;
    assert.equal(await reportProductDecisions(db, 100, 110, owner), 2);
    assert.equal(await reportProductDecisions(db, 112, 130, owner), 0);
    assert.equal(await reportProductDecisions(db, 100, 110, { id: 'admin', role: 'admin', permissions: ['audit_log.view'] }), undefined);
    const today = businessReportRange('1', Date.parse('2026-12-11T18:15:00Z'));
    assert.equal(today.from, '2026-12-12');
    assert.equal(today.start, today.now);
    assert.equal(today.days, 1);
  } finally { sqlite.close(); }
});

void test('an actual daily report exports placed order value and can search or narrow staff records on a phone', { timeout: 180_000 }, async () => {
  const fixture = await completeVersionFixture();
  try {
    fixture.sqlite.prepare("UPDATE orders SET created_at=?,placed_at=? WHERE id='legacy-order'").run(fixture.now, fixture.now);
    const range = businessReportRange('1', fixture.now);
    const report = await readBusinessReport(fixture.db, range, owner);
    assert.equal(report.commerce?.orders, 1);
    assert.equal(report.commerce.grossPaisa, 13050);
    const bundle = await build({
      stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BusinessReportOverview } from './app/admin/analytics/business-report';
        import { ReportRecords } from './components/admin/report-records';
        const data = ${JSON.stringify({ report, range })};
        createRoot(document.querySelector('main')).render(<>
          <BusinessReportOverview {...data} canExport canViewCash canViewOrders canViewSellers />
          <ReportRecords label="Staff answers" searchLabel="Search this page" rows={[{ area:'Products',text:'Indigo approved' },{ area:'Orders',text:'Placed' }]}>
            <li>Indigo approved</li><li>Placed</li>
          </ReportRecords>
        </>);
      ` },
      bundle: true, write: false, platform: 'browser', format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{name:'fixture-links', setup:stubFixtureLink}],
    });
    const browser = await chromium.launch({ headless:true, executablePath:process.env.CHROME_PATH || undefined });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(15000);
      await page.setContent('<main></main>');
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      await page.getByText('Today’s orders').waitFor();
      assert.equal(await page.getByRole('link', { name: /Orders placed/ }).getAttribute('href'), '/admin/orders?view=today');
      const pending = page.waitForEvent('download');
      await page.getByRole('button', {name:'Export business report CSV'}).click();
      const file = await pending;
      assert.equal(file.suggestedFilename(), `hastabazaar-business-report-${range.from}-to-${range.to}.csv`);
      let csv = '';
      for await (const part of await file.createReadStream()) csv += part.toString();
      assert.match(csv, /"Gross order value","","13050","paisa"/);
      assert.match(csv, /"Products approved or published"/);
      const list = page.getByRole('list', {name:'Staff answers'});
      await page.getByRole('searchbox').fill('indiGO');
      assert.equal(await list.getByRole('listitem').count(), 1);
      await page.getByLabel('Show answers from').selectOption('Orders');
      await page.getByText(/No matches on this page/).waitFor();
      await page.getByRole('button',{name:'Clear search'}).click();
      assert.equal(await list.getByRole('listitem').count(), 2);
    } finally { await browser.close(); }
  } finally { fixture.dispose(); }
});
