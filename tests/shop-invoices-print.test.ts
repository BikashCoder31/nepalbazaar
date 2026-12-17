import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PDFDocument} from 'pdf-lib';
import {ApprovedBillingDocument} from '../components/commerce/approved-billing-document';
import {billingPreviewSnapshot} from '../lib/staging/billing-preview';
import {buildReceiptGroups} from '../lib/documents/billing';

void test('shop invoices fit small phones, desktops and printed A4 pages with the original logo',async()=>{
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright') as typeof import('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const logo=await readFile('public/brand/hastabazaar-mark-192.png');
    const snap=billingPreviewSnapshot('mixed',Date.UTC(2026,11,17));
    snap.items=snap.items.map(i=>({...i,shopName:i.makerName||i.sellerName,shopAddress:'Example Road, Ward 3, Kathmandu, Nepal'}));
    snap.billing!.shopInvoices={delivery:snap.items.map(i=>({sellerId:i.sellerId!,amountPaisa:7500}))};
    for(const group of buildReceiptGroups(snap)){
      const number='HB-0'+group.shop!.position;
      const html=renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot:snap,kind:'commercial_invoice',documentNumber:number,group}));
      await page.setContent('<!doctype html><style>body{margin:0}*{box-sizing:border-box}</style>'+html.replaceAll('/brand/hastabazaar-mark-192.png','data:image/png;base64,'+Buffer.from(logo).toString('base64')));
      for(const width of [320,390,1280]){
        await page.setViewportSize({width,height:975});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page fits '+width);
        assert.ok(await page.locator('footer img').evaluate((img:HTMLImageElement)=>img.naturalWidth>0));
        assert.ok(await page.locator('.bill-scroll').evaluate((node:HTMLElement)=>node.scrollWidth<=node.clientWidth));
        assert.equal(await page.locator('[data-invoice-barcode]').getAttribute('data-invoice-barcode'),number);
        if(process.env.HB_INVOICE_PROOF)await page.screenshot({path:process.env.HB_INVOICE_PROOF+'/'+number+'-'+width+'.png',fullPage:true});
      }
      const pdf=await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true});
      assert.equal((await PDFDocument.load(pdf)).getPageCount(),1);
      if(process.env.HB_INVOICE_PROOF)await writeFile(process.env.HB_INVOICE_PROOF+'/'+number+'.pdf',pdf);
    }
  }finally{await browser.close();}
});
