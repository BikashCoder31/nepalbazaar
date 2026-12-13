import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ApprovedBillingDocument} from '../components/commerce/approved-billing-document';
import {billingPreviewSnapshot} from '../lib/staging/billing-preview';
import {mayApplyCompanyStamp} from '../lib/documents/company-stamp';
// Exercise the image slot with an inert test pixel. No company seal belongs in a test.
const stamp = { mimeType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };
import {buildReceiptGroups} from '../lib/documents/billing';

// The normal Chrome control connector has no PDF export/viewport API. This
// disposable Chrome instance checks print pagination and narrow screens.
// Every resource is fulfilled locally; no website/account/database is accessed.
void test('approved billing fits mobile width and exports printable single and mixed seller documents',async()=>{
  const modulePath=process.env.PLAYWRIGHT_MODULE??'playwright';
  const {chromium}=await import(modulePath) as typeof import('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const evidence=process.env.HASTABAZAAR_BILLING_EVIDENCE_ROOT??await mkdtemp(join(tmpdir(),'hb-billing-print-'));
  const logo=await readFile('public/brand/hastabazaar-logo-lockup-640.png');
  try{
    const page=await browser.newPage();
    await page.route('**/*',route=>route.fulfill({status:200,contentType:'image/png',body:logo}));
    for(const kind of ['company','registered','mixed'] as const){
     for(const waived of [false,true]){
      const snapshot=billingPreviewSnapshot(kind,Date.parse('2026-10-21T10:00:00Z'));
      const prefix=kind+(waived?'-waived':'');
      if(waived){
        snapshot.customerServiceFee={orderId:'fictional-print-order',source:'customer_v2',standardPaisa:1000,waivedPaisa:1000,netPaisa:0,campaign:{id:'launch',revision:2,name:'CustomerLaunch'.repeat(7)},policyVersionId:null};
        snapshot.buyerPlatformFeePaisa=0;snapshot.grandTotalPaisa-=1000;
        snapshot.billing!.receiptGroups=buildReceiptGroups(snapshot);
      }
      for(const documentKind of ['invoice','receipts'] as const){
        const html=documentKind==='invoice'?renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot,kind:'order_statement',documentNumber:'fixture'})):
          snapshot.billing!.receiptGroups!.map(group=>renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot,group,kind:'payment_receipt',documentNumber:'fixture',
            stampSource:mayApplyCompanyStamp(group)?`data:${stamp.mimeType};base64,${stamp.base64}`:undefined}))).join('');
        await page.setContent('<base href="https://billing.fixture.test"><body style="margin:0">'+html+'</body>');
        await page.locator('img').evaluateAll(images=>Promise.all(images.map(image=>(image as HTMLImageElement).decode())));
        for (const width of [320, 390]) {
          await page.setViewportSize({width, height:844});
          const label = prefix+'-'+documentKind+' at '+width;
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),label);
          // A separate delivery receipt can have no product rows.
          assert.ok(await page.getByRole('columnheader', { name: 'Qty' }).count() > 0, label);
          const visible = await page.locator('.bill-scroll').evaluateAll(tables => {
            if (!tables.some(table => table.querySelector('tbody tr'))) return false;
            return tables.every(table => {
              if (table.scrollWidth > table.clientWidth) return false;
              return Array.from(table.querySelectorAll('tbody tr')).every(row => {
                const cells = Array.from(row.querySelectorAll('td'));
                const labels = Array.from(row.querySelectorAll<HTMLElement>('.bill-field-label'));
                return ['Quantity', 'Price each', 'Amount'].every(name => labels.some(field => {
                  const value = field.nextElementSibling;
                  return field.innerText.startsWith(name) && field.offsetWidth > 0 &&
                    value instanceof HTMLElement && value.offsetWidth > 0 && /[0-9]/.test(value.innerText);
                })) && cells.every(cell => cell.offsetHeight && cell.scrollWidth <= cell.clientWidth &&
                  cell.getBoundingClientRect().right <= window.innerWidth);
              });
            });
          });
          assert.ok(visible, label+' should show item details and prices without sideways scrolling');
        }
        await page.screenshot({path:join(evidence,prefix+'-'+documentKind+'-mobile.png'),fullPage:true});
        await page.setViewportSize({width:1280,height:960});
        assert.ok(await page.locator('.bill-table').first().evaluate(table=>getComputedStyle(table).display==='table'));
        await page.pdf({path:join(evidence,prefix+'-'+documentKind+'.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true});
      }
     }
    }
    const snapshot=billingPreviewSnapshot('mixed',1),line=snapshot.items[0]!;
    snapshot.items=Array.from({length:36},(_,index)=>({...line,orderItemId:'long-'+index,productName:'Long handmade product description with a different shop and colour '+index,
      sku:'HB-'+String(index).padStart(32,'0'),sellerSku:'SELLER-STOCK-CODE-'+String(index).repeat(15)}));
    snapshot.itemSubtotalPaisa=snapshot.items.reduce((sum,item)=>sum+item.lineTotalPaisa,0);
    snapshot.grandTotalPaisa=snapshot.itemSubtotalPaisa+snapshot.deliveryChargePaisa+snapshot.buyerPlatformFeePaisa;
    const html=renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot,kind:'order_statement',documentNumber:'long-print'}));
    await page.setContent('<base href="https://billing.fixture.test"><body style="margin:0">'+html+'</body>');
    await page.pdf({path:join(evidence,'long-invoice.pdf'),format:'A4',preferCSSPageSize:true});
    await writeFile(join(evidence,'print-verification.json'),JSON.stringify({isolated:true,cases:13,mobileWidths:[320,390],resourcePolicy:'all requests intercepted'},null,2));
  }finally{await browser.close();}
});
