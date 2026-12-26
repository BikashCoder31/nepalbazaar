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
    const sku='HB-AAAA1111BBBB2222CCCC3333DDDD4444-AB1234CD';
    const offer={sku,productId:'item-1',offerId:'offer-1',revision:'v1',productName:first.productName,
      sellerSku:null,mediaId:null,selection:[],currency:'NPR',sellingPaisa:first.unitPricePaisa,
      compareAtPaisa:null,baseUnit:'piece',unitsPerOffer:1,legacySelectionUnknown:false} as const;
    const other=sku.slice(0,-8)+'9000FEDC';
    snap.items=[{...first,sku,offerSnapshot:offer},{...second,sku:other,sellerSku:'BOOKMARK',
      offerSnapshot:{...offer,sku:other,sellerSku:'BOOKMARK',productName:second.productName,productId:'item-2',
        offerId:'offer-2',selection:[{name:'Colour',value:'Blue'}],unitsPerOffer:2}},...snap.items.slice(1)];
    const groups=buildReceiptGroups(snap);
    assert.equal(groups.length,2);
    for(const group of groups){
      const number='HB-0'+group.shop!.position;
      const expected=['Hastabazaar','Invoice: '+number,'Order: '+snap.orderNumber,
        'Date: '+documentDate(snap.issuedAt),'Shop: '+group.shop!.name,
        'Items: '+group.items.reduce((units,item)=>units+item.quantity,0),'Total: NPR '+documentMoney(group.totalPaisa)].join('\n');
      const earlier=renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot:snap,kind:'commercial_invoice',documentNumber:number,group,paymentLabel:'Partly refunded'}));
      assert.doesNotMatch(earlier,/The seller is responsible for any tax/);
      group.sellerAgreementNote='v1';
      const html=renderToStaticMarkup(createElement(ApprovedBillingDocument,{snapshot:snap,kind:'commercial_invoice',documentNumber:number,group,paymentLabel:'Partly refunded'}));
      await page.setContent('<!doctype html><style>body{margin:0}*{box-sizing:border-box}</style>'+html.replaceAll('/brand/hastabazaar-mark-192.png','data:image/png;base64,'+Buffer.from(logo).toString('base64')));
      for(const width of [320,390,820,1280,1440]){
        await page.setViewportSize({width,height:975});
        assert.equal(await page.locator('.invoice-facts dd').last().innerText(),'Partly refunded');
        const note=page.locator('footer + .invoice-seller-note');
        assert.equal(await note.count(),group.issuer.kind==='registered'?1:0);
        if(group.issuer.kind==='registered') assert.equal(await note.textContent(),'* The seller is responsible for any tax on the goods. Hastabazaar records its fees separately, as per the marketplace agreement.');
        const content=await page.locator('body').innerText();
        assert.doesNotMatch(content,/at issue|tax invoice|later payments or changes|1 piece per offer|HB-AAAA1111/i);
        if(group.items.some(item=>item.sku===sku)){
          assert.equal(content.split('AB1234CD').length,2);
          assert.match(content,/Platform SKU: AB1234CD/);
          assert.match(content,/Platform SKU: 9000FEDC/);
          assert.match(content,/Seller SKU: BOOKMARK/);
          assert.match(content,/Colour: Blue · 2 pieces per offer/);
        }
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
