import type { FormDefinition } from '../forms/types';

const id = 'system.manual-payment-replacement';

export const MANUAL_PAYMENT_REPLACEMENT_FORM: FormDefinition = Object.freeze({
  id,
  adapterId: id,
  route: '/api/admin/payments',
  mode: 'system',
  audience: 'super_admin',
  baseFields: Object.freeze([
    'action', 'requestId', 'expectedRevision', 'orderId', 'receiptId',
    'expectedReceiptRevision', 'buyerConfirmed', 'reason',
  ].map(key => ({
    key,
    label: key,
    type: 'existing',
    capability: 'protected' as const,
    explanation: 'The payment command enforces Super Admin authority, buyer confirmation, available stock, and the exact unused credit.',
  }))),
  capabilities: Object.freeze({
    customFieldTypes: Object.freeze([]),
    answerBehavior: 'none',
    explanation: 'The payment command retains the original order, replacement, and verified receipt in the payment records. The form accepts only the fields required by that command.',
  }),
});
