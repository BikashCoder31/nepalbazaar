import type { bankReviewOptions } from '@/lib/sellers/bank-details';
import { SellerBankReview } from '@/components/admin/seller-bank-review';

type Props = {
  actorId: string;
  sellerId: string;
  revision: string;
  hasAccount: boolean;
  options: ReturnType<typeof bankReviewOptions>;
};

export function BankCheck({actorId, sellerId, revision, hasAccount, options}: Props) {
  if (!options.canDecide) return <output className="block p-4 text-sm">
    {options.needsPaper ? 'The seller needs to send a new bank paper before you can check this account.'
      : hasAccount ? 'There are no new bank details ready to check.'
        : 'Ask the seller to send their account details and bank paper from Seller Studio.'}
  </output>;
  return <div className="min-w-0 space-y-3 p-4 [overflow-wrap:anywhere]">
    <p>Choose Show to compare the new account with the bank paper and the shop owner’s ID.
      A new account cannot receive payments until it passes this check.</p>
    <SellerBankReview actorId={actorId} sellerId={sellerId} revision={revision}
      canDecide={options.canDecide} payoutFix={options.payoutFix}/>
  </div>;
}
