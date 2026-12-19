// Read alongside the original document. Never write these values into its snapshot.
export interface OrderPaymentState {
  currentPaymentStatus: string;
  currentOrderStatus: string;
  currentPaymentMode: string;
}

// The payment covers the whole order, even when shops have separate invoices.
export function orderPaymentLabel(order: OrderPaymentState): string {
  const { currentPaymentStatus: payment, currentOrderStatus: status, currentPaymentMode: mode } = order;
  if (payment === 'refunded') return 'Refunded';
  if (payment === 'part_refunded') return 'Partly refunded';
  if (payment === 'paid') return 'Paid';
  if (payment === 'cancelled' || status === 'cancelled') return 'No payment due';
  if (payment === 'failed') return 'Payment failed';
  if (payment === 'authorised') return 'Awaiting confirmation';
  if (payment !== 'pending' && payment !== 'unpaid') return 'Check your order';
  if (mode !== 'cod') return 'Pending';
  return status === 'delivered' ? 'Awaiting confirmation' : 'Due on delivery';
}
