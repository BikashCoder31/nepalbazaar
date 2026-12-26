import {companySlogan} from '@/lib/content/company-details';
import {documentSku,OrderOfferDetails} from './order-offer-details';
import { buildCode39Barcode, buildInvoiceQr } from '@/lib/documents/machine-codes';
/* oxlint-disable next/no-img-element -- Print documents use exact logo/private stamp URLs without an optimization proxy. */
import { amountInWords, documentDate, documentTime, documentMoney, formatBillNumber, type ReceiptGroup } from '@/lib/documents/billing';
import type { OrderDocumentSnapshot } from '@/lib/db/repositories/orders';
import type { NepalAddress } from '@/lib/shipping/provider';

const styles=`
.bill-paper{box-sizing:border-box;width:100%;max-width:210mm;margin:0 auto 24px;padding:28px;background:white;color:black;font:12px Arial,Helvetica,sans-serif;line-height:1.45}
.bill-header{display:grid;grid-template-columns:64px minmax(0,1fr) 190px;gap:14px;align-items:start;border-bottom:1px solid #aaa;padding-bottom:14px}
.bill-logo{width:64px;height:64px;object-fit:contain}.bill-company h2{font-size:17px;font-weight:700;margin:0 0 5px}.bill-company p{margin:3px 0;overflow-wrap:anywhere}
.bill-barcode{width:190px;max-width:100%;text-align:center}.bill-barcode svg{width:100%;height:48px}.bill-barcode p{font-size:10px;margin:3px 0 0}
.bill-title{font-size:19px;font-weight:700;margin:18px 0 15px}.bill-references{display:grid;grid-template-columns:1.2fr 1fr;gap:8px 22px;padding-bottom:6px}.bill-references p{margin:0;overflow-wrap:anywhere}
.bill-addresses{display:grid;grid-template-columns:1fr 1fr;border:1px solid #aaa;margin:8px 0 16px}.bill-addresses section{padding:12px;min-width:0}.bill-addresses section+section{border-left:1px solid #aaa}.bill-addresses h3{font-size:13px;font-weight:700;margin:0 0 8px}.bill-addresses p{margin:4px 0;overflow-wrap:anywhere}
.bill-sellers{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:15px}.bill-sellers p{margin:3px 0;overflow-wrap:anywhere}
.bill-scroll{overflow-x:auto;max-width:100%}.bill-table{width:100%;min-width:670px;table-layout:fixed;border-collapse:collapse;font-size:10px}.bill-table th,.bill-table td{border:1px solid #aaa;padding:7px 5px;vertical-align:top;overflow-wrap:anywhere}.bill-table th{text-align:left;font-weight:700}.bill-table .bill-number{text-align:right;font-variant-numeric:tabular-nums}.bill-table td p{margin:3px 0}.bill-table strong{font-size:11px}.bill-ref{font-size:9px}
.bill-price-note{font-size:10px;margin:8px 0}.bill-summary{display:grid;grid-template-columns:1fr 270px;gap:22px;margin-top:18px;break-inside:avoid}.bill-summary p{margin:4px 0}.bill-summary dl{margin:0}.bill-summary dl div{display:flex;justify-content:space-between;gap:18px;margin:6px 0}.bill-summary dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}.bill-total{border-top:1px solid #aaa;padding-top:9px;font-weight:700;font-size:14px}.bill-authorization{margin:24px 0 0 auto;width:200px;min-height:115px;text-align:right;break-inside:avoid}.bill-stamp{display:block;width:136px;height:auto;margin:0 auto 8px}.bill-authorization p{border-top:1px solid #aaa;padding-top:6px;font-size:11px}.bill-channel{display:flex;align-items:center;gap:12px;margin-top:25px;font-size:11px}.bill-channel img{width:45px;height:45px;object-fit:contain}
.bill-summary dt{min-width:0;overflow-wrap:anywhere}
@media(max-width:640px){.bill-paper{padding:16px;font-size:11px}.bill-header{grid-template-columns:44px minmax(0,1fr);gap:10px}.bill-logo{width:44px;height:44px}.bill-company h2{font-size:15px}.bill-barcode{grid-column:1/-1;justify-self:end;width:180px}.bill-references{grid-template-columns:1fr;gap:7px}.bill-summary{grid-template-columns:1fr;gap:12px}.bill-addresses section{padding:9px}.bill-title{font-size:18px}.bill-summary dl{max-width:300px;width:100%;margin-left:auto}}
@container(max-width:640px){.bill-paper{padding:16px;font-size:11px}.bill-header{grid-template-columns:44px minmax(0,1fr);gap:10px}.bill-logo{width:44px;height:44px}.bill-company h2{font-size:15px}.bill-barcode{grid-column:1/-1;justify-self:end;width:180px}.bill-references{grid-template-columns:1fr;gap:7px}.bill-summary{grid-template-columns:1fr;gap:12px}.bill-addresses section{padding:9px}.bill-title{font-size:18px}.bill-summary dl{max-width:300px;width:100%;margin-left:auto}}
.bill-field-label{display:none}
@media screen{
  .bill-scroll{container:bill-items / inline-size}
  @container bill-items (width < 670px){
    .bill-table{display:block;min-width:0;font-size:13px}
    .bill-table colgroup{display:none}
    .bill-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    .bill-table tbody{display:grid;gap:12px}
    .bill-table tr{display:block;min-width:0;border:1px solid #ccc;border-radius:8px;padding:0 12px}
    .bill-table td{display:block;border:0;padding:4px 0 10px}
    .bill-table strong{font-size:14px}
    .bill-table .bill-ref{font-size:12px}
    .bill-table .bill-field{display:grid;grid-template-columns:42% minmax(0,1fr);gap:8px;text-align:right;border-top:1px solid #ddd;padding:7px 0}
    .bill-field-label{display:block;color:#444;text-align:left}
    .bill-table .bill-field:first-child{display:flex;gap:4px;padding:10px 0 0;border:0;font-size:12px}
    .bill-table .bill-field:last-child{font-weight:700;padding:10px 0}
  }
}
@media print{@page{size:A4;margin:10mm}.bill-paper{max-width:none;padding:0;margin:0;background:white;break-after:page;font-size:9pt}.bill-paper:last-child{break-after:auto}.bill-scroll{overflow:visible}.bill-table{min-width:0;font-size:7.3pt}.bill-table strong{font-size:8pt}.bill-table th,.bill-table td{padding:5pt 3pt}.bill-table thead{display:table-header-group}.bill-table tr{break-inside:avoid}.bill-header{grid-template-columns:48pt minmax(0,1fr) 140pt}.bill-logo{width:48pt;height:48pt}.bill-barcode{width:140pt}.bill-company h2{font-size:12.5pt}.bill-title{font-size:12pt}.bill-summary{grid-template-columns:1fr 200pt}.bill-stamp{width:102pt}.bill-authorization{width:145pt}.bill-channel{font-size:8pt}.bill-screen-only{display:none!important}}
.shop-bill{display:flex;flex-direction:column;min-height:270mm;overflow-wrap:anywhere;color:#171c25;font-size:13px}
.shop-bill p,.shop-bill h1,.shop-bill h2{margin:0}
.shop-bill .invoice-top,.shop-bill .invoice-brand,.shop-bill footer,.shop-bill .invoice-serial{display:flex;align-items:center;justify-content:space-between;gap:12px}
.shop-bill .invoice-top{padding-bottom:16px;border-bottom:1.5px solid #161c24;align-items:flex-start;flex-wrap:wrap}
.shop-bill .invoice-brand{justify-content:start}
.shop-bill .invoice-brand img{width:58px;height:58px;object-fit:contain}
.shop-bill .invoice-wordmark{font:700 30px Georgia,serif}
.shop-bill .invoice-wordmark span{color:#aa1720}
.shop-bill small,.shop-bill .bill-ref{color:#424e61;font-size:11px}
.shop-bill .invoice-code{width:225px;max-width:100%}
.shop-bill .invoice-serial{font-size:13px;font-weight:700}
.shop-bill .invoice-serial strong{font-size:24px}
.shop-bill .invoice-code svg{display:block;width:100%;height:48px;margin-top:4px}
.shop-bill .invoice-parties,.shop-bill .bill-addresses{display:grid;grid-template-columns:1fr 1fr;border:0;margin:14px 0;gap:16px}
.shop-bill .invoice-parties>section+section{padding-left:16px;border-left:1px solid #bdc5cf}
.shop-bill .invoice-parties h2,.shop-bill .bill-addresses h3,.shop-bill .invoice-facts dt{font-size:11px;color:#495463;font-weight:700;margin:0 0 3px}
.shop-bill .invoice-parties strong{font-size:16px}
.shop-bill .bill-addresses section{padding:0;border:0}
.shop-bill .invoice-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;background:#f1f2f4;padding:11px;margin:0}
.shop-bill .invoice-facts dd{font-weight:700;margin:0}
.shop-bill .bill-table{font-size:12px;min-width:0}
.shop-bill .bill-table td,.shop-bill .bill-table th{border:0;border-bottom:1px solid #c4cbd4;padding:9px 6px}
.shop-bill .bill-table th{background:#161c24;color:#fff;font-size:11px}
.shop-bill .bill-table strong{font-size:13px}
.shop-bill .bill-summary{border-top:1px solid #161c24;padding-top:14px;margin:0 0 22px}
.shop-bill .invoice-summary{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px}
.shop-bill .invoice-amount{flex:1 1 140px}
.shop-bill .invoice-qr{margin:0;max-width:100%;text-align:center;font-size:11px}
.shop-bill .invoice-qr svg{display:block;max-width:100%;height:auto}
.shop-bill .bill-total{font-size:17px;border-top:2px solid #161c24}
.shop-bill .invoice-end{margin-top:auto;break-inside:avoid}
.shop-bill .invoice-terms{display:grid;grid-template-columns:2fr 1fr;gap:20px;border-top:1px solid #bdc5cf;padding-top:16px;font-size:12px}
.shop-bill .invoice-signature{border-top:1px solid #546073;text-align:center;align-self:end;margin-top:36px}
.shop-bill .invoice-thanks{text-align:center;font:bold 19px Georgia,serif;margin:18px auto}
.shop-bill footer{border-top:1.5px solid #161c24;padding-top:12px;font-size:12px}
.shop-bill footer img{width:40px;height:40px}
.shop-bill footer>div+div{text-align:right}
@media screen and (max-width:680px){
 .shop-bill{min-height:auto;font-size:12px}
 .shop-bill .invoice-facts{grid-template-columns:1fr 1fr}
 .shop-bill .invoice-parties,.shop-bill .bill-addresses,.shop-bill .invoice-terms{grid-template-columns:1fr}
 .shop-bill .invoice-parties>section+section{padding:0;border:0}
 .shop-bill footer{flex-wrap:wrap}
 .shop-bill .invoice-wordmark{font-size:24px}
 .shop-bill .bill-table td{border:0;padding:4px 0}
}
@media print{
 .shop-bill{print-color-adjust:exact;-webkit-print-color-adjust:exact;font-size:9pt;min-height:268mm;break-after:auto}
 .shop-bill .bill-table td,.shop-bill .bill-table th{padding:5pt}
 .shop-bill .invoice-top{padding-bottom:10px}
 .shop-bill .invoice-parties,.shop-bill .bill-addresses{margin:10px 0}
 .shop-bill .bill-summary{padding-top:8px;margin-bottom:10px}
 .shop-bill .invoice-thanks{margin:10px auto}
 .shop-bill .invoice-qr{width:36mm}
 .shop-bill .invoice-qr svg{width:100%}
 .shop-bill .invoice-end,.shop-bill .invoice-parties,.shop-bill .invoice-facts{break-inside:avoid}
}
`;


function BillField({ label, children, numeric }: { label: string; children: React.ReactNode; numeric?: boolean }) {
  return <td className={numeric ? 'bill-field bill-number' : 'bill-field'}>
    <span className="bill-field-label" aria-hidden="true">{label}</span>
    <span>{children}</span>
  </td>;
}

// Format a copy for display only. A customer may already have typed the ward in the locality.
function receiptAddress(line: string) {
  return line.replace(/(^|,\s*)Ward\s+(?=\d+\s*(?:,|$))/gi, '$1');
}

function Address({ address, compact }: { address?: NepalAddress; compact: boolean }) {
  if (!address) return null;
  const ward = address.ward?.trim();
  const locality = compact ? receiptAddress(address.locality).replace(/,(?=\d)/g, ', ') : address.locality;
  const hasWard = compact && locality.split(',').some(part => part.trim().split(/\s+/)[0] === ward);
  return <><p>{locality}{ward && !hasWard ? `, ${compact ? '' : 'Ward '}${ward}` : ''}</p>
    <p>{address.municipality}, {address.district}</p><p>{address.province}, Nepal</p></>;
}
export function ApprovedBillingDocument({snapshot,kind,documentNumber,group,stampSource,notice,paymentLabel}:{
  snapshot:OrderDocumentSnapshot;kind:'order_statement'|'payment_receipt'|'commercial_invoice';documentNumber:string;group?:ReceiptGroup;stampSource?:string;notice?:string;paymentLabel?:string;
}) {
  const billing=snapshot.billing;if(!billing)return null;
  const receipt=kind!=='order_statement';
  const issuer=receipt&&group?group.issuer:billing.company;
  const items=receipt&&group?group.items:snapshot.items;
  const company=issuer.kind==='company';
  const invoice=kind==='commercial_invoice'&&group?.shop;
  const barcode=invoice?buildCode39Barcode(documentNumber):!receipt?buildCode39Barcode(snapshot.orderNumber):null;
  const gross=items.reduce((sum,item)=>sum+(item.listPricePaisa??item.unitPricePaisa)*item.quantity,0);
  const goods=items.reduce((sum,item)=>sum+item.lineTotalPaisa,0);
  const priceReduction=gross-goods;
  const total=receipt&&group?group.totalPaisa:snapshot.grandTotalPaisa;
  const qr=invoice?buildInvoiceQr({
    invoice:documentNumber, order:snapshot.orderNumber, date:documentDate(snapshot.issuedAt),
    shop:invoice.name, items:items.reduce((units,item)=>units+item.quantity,0), total:documentMoney(total),
  }):null;
  const promotions=receipt&&group?group.promotionPaisa:(snapshot.promoDiscountPaisa??0)+(snapshot.referralDiscountPaisa??0);
  const wallet=receipt&&group?group.walletPaisa:snapshot.walletCreditPaisa??0;
  const delivery=receipt&&group?group.deliveryPaisa:snapshot.deliveryChargePaisa;
  const fee=receipt&&group?group.serviceFeePaisa:snapshot.buyerPlatformFeePaisa;
  const customerFee=receipt&&group?group.customerServiceFee:snapshot.customerServiceFee;
  const number=receipt?(group?.billNumber??(group?.billSequence?formatBillNumber(group.billSequence):'Pending review')):snapshot.orderNumber;
  const sellers=[...new Map(items.filter(item=>item.issuer?.kind==='registered').map(item=>[item.issuer!.reference,item.issuer!])).values()];
  return <article className={invoice?'bill-paper shop-bill':'bill-paper'} data-approved-billing={billing.version} data-document-reference={documentNumber}>
    <style>{styles}</style>
    {invoice&&barcode?<><header className="invoice-top">
      {company?<div className="invoice-brand"><img data-media-mode="contain" className="object-contain" src="/brand/hastabazaar-mark-192.png" alt="" width={58} height={58}/>
        <div><p className="invoice-wordmark">Hasta<span>bazaar</span></p><small>{companySlogan}</small></div></div>
       :<div><p className="invoice-wordmark">{invoice.name}</p><small>Ordered through Hastabazaar</small></div>}
      <div className="invoice-code"><h1 className="invoice-serial">Invoice Number <strong>{documentNumber}</strong></h1>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The barcode is an accessible inline vector image. */}
        <svg data-invoice-barcode={documentNumber} role="img" aria-label={'Barcode '+documentNumber} viewBox={'0 0 '+barcode.width+' 62'} preserveAspectRatio="none" shapeRendering="crispEdges">
          <rect width={barcode.width} height={62} fill="white"/>{barcode.bars.map(bar=><rect key={bar.x} x={bar.x} y={2} width={bar.width} height={58} fill="black"/>)}</svg>
      </div>
    </header>
    {notice?<small>{notice}</small>:null}
    <div className="invoice-parties">
      <section><h2>Issued by</h2><strong>{issuer.legalName}</strong><p>{issuer.address}</p>
        {company?<b>PAN No. {issuer.pan}</b>:<p>Registered seller</p>}</section>
      <section><h2>Sold by</h2><strong>{invoice.name}</strong><p>{invoice.address}</p>
        {company?<p>Managed maker</p>:<b>{issuer.taxMode==='VAT'?'VAT No.':issuer.taxMode==='BOTH'?'PAN / VAT No.':'PAN No.'} {issuer.pan}</b>}</section>
    </div>
    <dl className="invoice-facts">
      <div><dt>ORDER NO.</dt><dd>{snapshot.orderNumber}</dd></div>
      <div><dt>INVOICE DATE</dt><dd>{documentDate(snapshot.issuedAt)}</dd></div>
      <div><dt>PAYMENT METHOD</dt><dd>{snapshot.paymentMethod}</dd></div>
      <div><dt style={{textTransform:'uppercase'}}>Order payment status</dt>
        <dd>{paymentLabel ?? (snapshot.paymentStatus==='paid'?'Paid at issue':'Unpaid at issue')}</dd></div>
    </dl></>:<>
    <header className="bill-header">
      {company?<img data-media-mode="contain" className="bill-logo object-contain" src="/brand/hastabazaar-logo-lockup-640.png" alt="Hastabazaar" width={64} height={64}/>:<span/>}
      <div className="bill-company"><h2>{issuer.legalName}</h2><p>{kind === 'commercial_invoice' ? issuer.address : receiptAddress(issuer.address)}</p><p>PAN: {issuer.pan}</p>
        {company?<p>billing@hastabazaar.com | www.hastabazaar.com</p>:issuer.storeName?<p>Store: {issuer.storeName}</p>:null}</div>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An inline vector barcode needs its accessible image role. */}
      {barcode?<div className="bill-barcode" data-order-barcode><svg viewBox={`0 0 ${barcode.width} 62`} aria-label={`Barcode ${snapshot.orderNumber}`} role="img" shapeRendering="crispEdges">
        <rect width={barcode.width} height={62} fill="white"/>{barcode.bars.map(bar=><rect key={bar.x} x={bar.x} y={2} width={bar.width} height={58} fill="black"/>)}</svg><p>{snapshot.orderNumber}</p></div>:<span/>}
    </header>
    <h1 className="bill-title">{kind==='commercial_invoice'?'Invoice Number':receipt?'RECEIPT':billing.shopInvoices?'ORDER SUMMARY':'ORDER INVOICE'}</h1>
    {notice?<output className="block"><strong>{notice}</strong></output>:null}
    {group?.scope==='order_charges'?<p>Delivery and platform service charges for this order.</p>:null}
    <div className="bill-references">
      <p>{receipt ? 'Bill no.:' : 'Order confirmation no.:'} {number}</p>
      {receipt ? <>
        <p>Date: {documentDate(snapshot.issuedAt)}</p>
        <p>Order no.: {snapshot.orderNumber}</p><p>Related Order Invoice: {snapshot.orderNumber}</p>
      </> : <p>Order placed (NPT): {documentDate(snapshot.issuedAt)}, {documentTime(snapshot.issuedAt)}</p>}
      <p>Payment mode: {snapshot.paymentMethod}</p>
      {kind === 'payment_receipt' ? <p>Status: {snapshot.paymentStatus === 'paid' ? 'Paid' : 'Unpaid'}</p>
        : paymentLabel ? <p>Order payment status: {paymentLabel}</p>
        : kind === 'commercial_invoice' ? <p>{snapshot.paymentStatus === 'paid' ? 'Paid when this invoice was issued' : 'Unpaid when this invoice was issued'}</p>
        : null}
    </div>
    </>}
    <div className="bill-addresses"><section><h3>BILL TO</h3><p><strong>{billing.customer.name||billing.customer.email}</strong></p><Address address={billing.billingAddress} compact={kind !== 'commercial_invoice'}/><p>Customer phone: {billing.customer.phone}</p></section>
      <section><h3>DELIVER TO</h3><p><strong>{billing.deliveryAddress.recipientName}</strong></p><Address address={billing.deliveryAddress} compact={kind !== 'commercial_invoice'}/>{billing.deliveryAddress.landmark?<p>Landmark: {billing.deliveryAddress.landmark}</p>:null}<p>Customer phone (delivery): {billing.deliveryAddress.phone}</p></section></div>
    {!receipt&&sellers.length?<div className="bill-sellers">{sellers.map(seller=><section key={seller.reference}><strong>Legal seller: {seller.legalName}</strong><p>Business PAN: {seller.pan}</p><p>{receiptAddress(seller.address)}</p></section>)}</div>:null}
    <div className="bill-scroll"><table className="bill-table"><colgroup>{(receipt?['5%','53%','7%','7%','14%','14%']:['5%','27%','11%','11%','10%','5%','10%','10%','11%']).map((width,index)=><col key={index} style={{width}}/>)}</colgroup>
      <thead><tr>{(receipt?['S.N.',invoice?'Item and details':'Description / supplier','Qty','Unit','Rate (NPR)','Amount (NPR)']:['S.N.','Product / shop','Platform SKU','Seller SKU','Selected option','Qty','List price (NPR)','Unit price* (NPR)','Amount (NPR)']).map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{items.map((item,index)=><tr key={item.orderItemId??`${item.sku}-${index}`}>
        <BillField label="Item">{index+1}</BillField>
        <td><strong>{item.productName}</strong><OrderOfferDetails forDocument offer={item.offerSnapshot}/>{invoice?(!item.offerSnapshot&&item.variant?<p>{item.variant}</p>:null):<><p>{billing.shopInvoices?'Sold by '+(item.shopName||item.sellerName):item.makerName?'Supplied by '+item.makerName:'Sold by '+item.sellerName}</p>
        <p className="bill-ref">{item.makerName?'Supplier ref:':'Seller ref:'} {item.sellerId||'—'}</p></>}
        {receipt?<><p className="bill-ref">Platform SKU: {documentSku(item.sku)}</p><p className="bill-ref">Seller SKU: {item.sellerSku||'—'}</p></>:null}</td>
        {receipt ? <>
          <BillField label="Quantity">{item.quantity}</BillField>
          <BillField label="Unit">{item.offerSnapshot ? 'offer' : 'pc'}</BillField>
          <BillField label="Price each (NPR)" numeric>{documentMoney(item.listPricePaisa??item.unitPricePaisa)}</BillField>
        </> : <>
          <BillField label="Platform SKU">{documentSku(item.sku)}</BillField>
          <BillField label="Seller SKU">{item.sellerSku||'—'}</BillField>
          <BillField label="Selected option">{item.variant||'—'}</BillField>
          <BillField label="Quantity">{item.quantity} {item.offerSnapshot ? 'offer' : 'pc'}</BillField>
          <BillField label="List price (NPR)" numeric>{documentMoney(item.listPricePaisa??item.unitPricePaisa)}</BillField>
          <BillField label="Price each* (NPR)" numeric>{documentMoney(item.unitPricePaisa)}</BillField>
        </>}
        <BillField label="Amount (NPR)" numeric>{documentMoney(receipt?(item.listPricePaisa??item.unitPricePaisa)*item.quantity:item.lineTotalPaisa)}</BillField>
      </tr>)}</tbody></table></div>
    {!receipt?<p className="bill-price-note">*Unit price is after item discounts. Amount = quantity x unit price.</p>:null}
    <div className="bill-summary">
      {qr?<div className="invoice-summary">
        <figure className="invoice-qr">
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The QR is an accessible inline vector image. */}
          <svg data-invoice-qr={documentNumber} role="img" aria-label={'Invoice details for '+documentNumber}
            viewBox={'0 0 '+qr.size+' '+qr.size} width={qr.size*3} height={qr.size*3} shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="white"/><path d={qr.path} fill="black"/>
          </svg>
          <figcaption>Scan for invoice details</figcaption>
        </figure>
        <div className="invoice-amount"><strong>AMOUNT IN WORDS</strong><p>{amountInWords(total)}</p></div>
      </div>:<div><strong>In words:</strong><p>{amountInWords(total)}</p></div>}
      <dl>
      <div><dt>{invoice?'Items':receipt?'Subtotal':'Items at list prices'}</dt><dd>{documentMoney(gross)}</dd></div>
      {priceReduction>0?<div><dt>Item discounts</dt><dd>−{documentMoney(priceReduction)}</dd></div>:null}
      {promotions>0?<div><dt>Promo / referral savings</dt><dd>−{documentMoney(promotions)}</dd></div>:null}
      {wallet>0?<div><dt>Shopping credit</dt><dd>−{documentMoney(wallet)}</dd></div>:null}
      {!receipt||delivery>0?<div><dt>{invoice?'Delivery from this shop':'Delivery / shipping'}</dt><dd>{documentMoney(delivery)}</dd></div>:null}
      {customerFee?.source === 'customer_v2' && customerFee.standardPaisa > 0 ? <>
        <div><dt>Standard customer service fee at placement</dt><dd>{documentMoney(customerFee.standardPaisa)}</dd></div>
        {customerFee.waivedPaisa>0?<div><dt>Full customer fee waiver · {customerFee.campaign?.name}</dt><dd>−{documentMoney(customerFee.waivedPaisa)}</dd></div>:null}
        {customerFee.netPaisa!==fee?<div><dt>Original net customer service fee</dt><dd>{documentMoney(customerFee.netPaisa)}</dd></div>:null}
        <div><dt>{customerFee.netPaisa===fee?'Net customer service fee':'Customer service fee after cancellations'}</dt><dd>{documentMoney(fee)}</dd></div>
      </> : fee > 0 ? <div><dt>Recorded customer service fee</dt><dd>{documentMoney(fee)}</dd></div> : null}
      <div className="bill-total"><dt>{receipt?'TOTAL (NPR)':'ORDER TOTAL (NPR)'}</dt><dd>{documentMoney(total)}</dd></div></dl></div>
    {invoice?<div className="invoice-end">
      <div className="invoice-terms"><div><strong>Delivery for this shop</strong>
        {invoice.count>1?<p>Your order includes {invoice.count} shops. Each shop sends its own parcel.</p>:null}
        <p>This invoice covers this shop’s items and its delivery charge.</p></div>
        <small className="invoice-signature">Authorized signature or stamp</small></div>
      <p className="invoice-thanks">Thank you for shopping with us!</p>
      <footer><div className="invoice-brand"><img data-media-mode="contain" className="object-contain" src="/brand/hastabazaar-mark-192.png" alt="Hastabazaar" width={40} height={40}/>
        <div><strong>{company?'Hastabazaar':'Ordered through Hastabazaar'}</strong><br/><small>billing@hastabazaar.com / www.hastabazaar.com</small></div></div>
        {invoice.count>1?<div><strong>Invoice {invoice.position} of {invoice.count} for this order</strong></div>:null}
      </footer>
      {issuer.kind==='registered' && group?.sellerAgreementNote==='v1' ?
        <p className="invoice-seller-note" style={{margin:'8px 0 0',fontSize:'12px',lineHeight:1.4,color:'#414650'}}>* The seller is responsible for any tax on the goods. Hastabazaar records its fees separately, as per the marketplace agreement.</p>:null}
      </div>:null}
    {receipt&&!invoice&&!company?<div className="bill-channel"><img data-media-mode="contain" className="object-contain" src="/brand/hastabazaar-logo-lockup-640.png" alt="Hastabazaar" width={45} height={45}/><p><strong>Ordered through Hastabazaar</strong><br/>billing@hastabazaar.com | www.hastabazaar.com</p></div>:null}
    {receipt&&!invoice?<div className="bill-authorization">{company&&stampSource?<img data-media-mode="contain" data-company-stamp className="bill-stamp object-contain" src={stampSource} alt="Hasta Bazaar Private Limited company stamp" width={136} height={118}/>:null}<p>Authorized signature / stamp</p></div>:null}
  </article>;
}
