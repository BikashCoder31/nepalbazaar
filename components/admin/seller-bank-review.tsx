 'use client';
import {Textarea} from '@/components/ui/textarea';
import {Input} from '@/components/ui/input';
import {ProtectedReviewForm} from './protected-review-form';
export function SellerBankReview({actorId,sellerId,revision,changeRequestId,canDecide=true,payoutFix=false}:{actorId:string;sellerId:string;revision:string;changeRequestId?:string;canDecide?:boolean;payoutFix?:boolean}){
 return <ProtectedReviewForm actorId={actorId} action="bank-details" sourceId={sellerId} revision={revision} canDecide={canDecide} title="Check the bank account" submitLabel={payoutFix?'Confirm the corrected account':'Confirm the account'} makePayload={data=>({revision,reference:data.get('reference'),reason:data.get('reason'),ownershipBasis:data.get('ownershipBasis'),identityEvidenceConfirmed:data.get('identityEvidenceConfirmed')==='yes',releaseBankHold:data.get('holdDisposition')==='release',...(changeRequestId?{changeRequestId}:{})})} description={<p className="text-sm">This saves your bank check. Other payment holds and checks stay in place.</p>}>
<label className="block text-sm">Who owns this account?<select name="ownershipBasis" className="mt-1 block w-full min-h-11 rounded border bg-background p-2" required defaultValue=""><option value="" disabled>Choose the account owner</option><option value="same_person">The individual seller</option><option value="same_legal_entity">The registered business</option></select></label>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="identityEvidenceConfirmed" value="yes" required/>I checked the ID and bank paper. They prove the seller or their business owns this account. A matching name alone is not enough.</label>
    <label htmlFor="bank-review-reference" className="block text-sm">Bank check reference<Input id="bank-review-reference" name="reference" required minLength={4} maxLength={200} className="min-h-11" /></label>
    <label htmlFor="bank-review-reason" className="block text-sm">How did you check it?<Textarea rows={3} id="bank-review-reason" name="reason" required minLength={8} maxLength={1000} className="min-h-20" /></label>
    <label className="block text-sm">What happens to this bank hold?<select name="holdDisposition" className="mt-1 block w-full min-h-11 rounded border bg-background p-2" required defaultValue=""><option value="" disabled>Choose what to do</option><option value="release">Lift this hold on payments</option><option value="keep">Keep payments on hold</option></select></label>
    
 </ProtectedReviewForm>;
}
