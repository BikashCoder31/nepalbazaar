import { uploadClaimReceipt } from './payment-claim-receipt';
import assert from 'node:assert/strict';
import { getCustomerManualPayment, recordBankReceipt, submitPaymentClaim } from '../../lib/payments/manual-receipts';
import { manualOrderFixture } from './manual-payment-fixture';

export async function expiredManualOrderFixture() {
  const f = await manualOrderFixture();
  const now = f.now + 3_600_000;
  f.sqlite.function('strftime', {varargs:true}, (...args) =>
    args[0] === '%s' ? String(Math.floor(now/1000)) : (now%60000/1000).toFixed(3).padStart(6,'0'));
  const payment = await getCustomerManualPayment(f.db,'customer',f.orderId);
  assert.equal(payment?.state,'expired');
  const bankReference = crypto.randomUUID();
  await submitPaymentClaim(f.db,{actorId:'customer',now,requestId:'original-late-claim',expectedRevision:null},{
    orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,paymentDate:new Date(now).toISOString().slice(0,10),
    bankReference,note:'Please review my completed transfer and place the replacement for me.',evidenceIds:[await uploadClaimReceipt(f)],
  });
  async function verifiedReceipt(amount = f.order.grandTotalPaisa, payerUserId:string|null='customer') {
    return recordBankReceipt(f.db,{actorId:'reviewer',now,requestId:'verify-replacement-money',expectedRevision:null},{
      accountVersionId:f.accountVersionId,transactionIdentity:bankReference,bankAt:now,amountMinor:amount,
      currency:'NPR',payerReference:'Fictional independently verified order buyer',payerUserId,
      evidenceReference:'FICTIONAL-COMPLETED-BANK-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],
      reason:'Verified the completed credit and buyer account against the company bank statement.',
    });
  }
  const context = {actorId:'reviewer',now,requestId:'place-bank-replacement',expectedRevision:
    String(f.sqlite.prepare('SELECT revision FROM manual_payment_windows WHERE order_id=?').get(f.orderId)!.revision)};
  return {...f,context,verifiedReceipt,input:(receiptId:string)=>({
    orderId:f.orderId,receiptId,expectedReceiptRevision:0,buyerConfirmed:true as const,reason:'Buyer requested the replacement and confirmed the new total and terms in the support case.',
  })};
}
