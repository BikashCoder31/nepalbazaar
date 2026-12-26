import { getSellerReadiness } from '@/lib/sellers/readiness';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { env } from 'cloudflare:workers';
import { notFound, redirect } from 'next/navigation';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { sellerDocumentWorkspace } from '@/lib/sellers/document-workspace';
import { DocumentReviewWorkspace } from '@/components/admin/document-review-workspace';
import Link from 'next/link';
export const dynamic='force-dynamic';
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{returnTo?:string}>}) {
  const returnTo = (await searchParams)?.returnTo;
  const {id}=await params,staff=await requireStaffPage(`/admin/seller-document-change-requests/${id}`,'seller.application.review');
  if(staff.role!=='super_admin') redirect('/staff-access-denied');
  const db=requireDatabase(env as unknown as {DB?:D1Database});
  const source=await db.prepare('SELECT seller_id AS sellerId FROM seller_document_change_requests WHERE id=?').bind(id).first<{sellerId:string}>();
  if(!source) notFound();
  const protectedCase=await db.prepare('SELECT id,kind FROM seller_protected_change_cases WHERE source_request_id=?').bind(id).first<{id:string;kind:string}>();
  const target = protectedCase ? '/admin/seller-protected-changes/' + encodeURIComponent(protectedCase.id) : null;
  const changeHref = target && returnTo ? withAdminReturnTo(target,returnTo) : target;
  if(changeHref && protectedCase?.kind==='bank')redirect(changeHref);
  return <div className="space-y-5">{changeHref?<Link className="section-link" href={changeHref}>Check restrictions and payment holds →</Link>:<p>Check the original approval and any restrictions before you decide on this older request.</p>}
    <DocumentReviewWorkspace returnTo={returnTo} readiness={await getSellerReadiness(db,source.sellerId,new Date().getTime()).catch(()=>null)} workspace={await sellerDocumentWorkspace(db,source.sellerId,staff.id,'staff')} sellerId={source.sellerId} requestId={id} viewerId={staff.id}/></div>;
}

export const metadata = { title: 'Document change request · Admin' };
