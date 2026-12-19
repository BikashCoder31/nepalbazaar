import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PDFDocument} from 'pdf-lib';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {ApprovedBillingDocument} from '../components/commerce/approved-billing-document';
import {billingPreviewSnapshot} from '../lib/staging/billing-preview';
import {buildReceiptGroups,documentDate,documentMoney} from '../lib/documents/billing';

void test('shop invoices fit phones and A4, and each QR shows only that shop’s invoice details',async()=>{
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright') as typeof import('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    const logo=await readFile('public/brand/hastabazaar-mark-192.png');
    const snap=billingPreviewSnapshot('mixed',Date.UTC(2026,11,17));
    snap.items=snap.items.map(i=>({...i,shopName:i.makerName||'Bamboo Home Café',shopAddress:'Example Road, Ward 3, Kathmandu, Nepal'}));
    snap.billing!.shopInvoices={delivery:snap.items.map(i=>({sellerId:i.sellerId!,amountPaisa:7500}))};
    // The first invoice must fit two separate product lines on the same page.
    const first={...snap.items[0],quantity:1,lineTotalPaisa:snap.items[0].unitPricePaisa};
    const second={...first,orderItemId:'line-2',productId:'item-2',productName:'Painted bookmark',
      quantity:2,unitPricePaisa:first.unitPricePaisa/2,listPricePaisa:first.listPricePaisa!/2};
    snap.items=[first,second,...snap.items.slice(1)];
    const groups=buildReceiptGroups(snap);
    assert.equal(groups.length,2);
    for(const group of groups){
      const number='HB-0'+group.shop!.position;
      const expected=['Hastabazaar','Invoice: '+number,'Order: '+snap.orderNumber,
        'Date: '+documentDate(snap.issuedAt),'Shop: '+group.shop!.name,
        'Items: '+group.items.reduce((units,item)=>units+item.quantity,0),'Total: NPR '+documentMoney(group.totalPaisa)].join('\n');
      const html=renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot:snap,kind:'commercial_invoice',documentNumber:number,group,paymentLabel:'Partly refunded'}));
      await page.setContent('<!doctype html><style>body{margin:0}*{box-sizing:border-box}</style>'+html.replaceAll('/brand/hastabazaar-mark-192.png','data:image/png;base64,'+Buffer.from(logo).toString('base64')));
      for(const width of [320,390,1280]){
        await page.setViewportSize({width,height:975});
        assert.equal(await page.locator('.invoice-facts dd').last().innerText(),'Partly refunded');
        assert.doesNotMatch(await page.locator('body').innerText(),/at issue|tax invoice|later payments or changes/i);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page fits '+width);
        assert.ok(await page.locator('footer img').evaluate((img:HTMLImageElement)=>img.naturalWidth>0));
        assert.ok(await page.locator('.bill-scroll').evaluate((node:HTMLElement)=>node.scrollWidth<=node.clientWidth));
        assert.equal(await page.locator('[data-invoice-barcode]').getAttribute('data-invoice-barcode'),number);
        const qr=PNG.sync.read(await page.locator('[data-invoice-qr]').screenshot());
        const scan=jsQR(new Uint8ClampedArray(qr.data),qr.width,qr.height);
        assert.equal(scan?.data,expected,number+' scan at '+width+'px');
        if(process.env.HB_INVOICE_PROOF)await page.screenshot({path:process.env.HB_INVOICE_PROOF+'/'+number+'-'+width+'.png',fullPage:true});
      }
      const pdf=await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true});
      assert.equal((await PDFDocument.load(pdf)).getPageCount(),1);
      if(process.env.HB_INVOICE_PROOF)await writeFile(process.env.HB_INVOICE_PROOF+'/'+number+'.pdf',pdf);
    }
  }finally{await browser.close();}
});
