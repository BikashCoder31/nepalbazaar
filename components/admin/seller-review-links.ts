import { type NativeReviewTask } from '@/lib/admin/review-queue-view';
import { withAdminReturnTo } from '@/lib/admin/return-context';

export const sellerReviewHeadings: Readonly<Record<string, string>> = {
  seller_document: 'Seller documents',
  document_change: 'Replacement documents',
  protected_change: 'Bank and owner changes',
  public_profile_correction: 'Shop profile corrections',
  public_profile: 'Shop profiles',
  seller_application: 'Application tasks and assignments',
};

export function sellerReviewLink(task: Pick<NativeReviewTask, 'sourceId' | 'sourceType'>, back: string, superAdmin: boolean) {
  const id = encodeURIComponent(task.sourceId);
  const link = (destination: string, label: string) => ({href: withAdminReturnTo(destination, back), label});
  if (task.sourceType === 'public_profile_correction') return link('/admin/seller-profile-corrections/' + id, 'Review correction');
  if (!superAdmin) return null;
  switch (task.sourceType) {
    case 'seller_document': return link('/admin/seller-documents/' + id + '/review', 'Check document');
    case 'document_change': return link('/admin/seller-document-change-requests/' + id, 'Review replacement');
    case 'protected_change': return link('/admin/seller-protected-changes/' + id, 'Review change');
    default: return null;
  }
}
