import { getSellerReadiness } from '@/lib/sellers/readiness';
import {env} from 'cloudflare:workers';
import {notFound,redirect} from 'next/navigation';
import {requireStaffPage} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {protectedChangeWorkspace} from '@/lib/sellers/protected-change-workspace';
import {ProtectedChangeError} from '@/lib/sellers/protected-change-policy';
import {ProtectedChangeReviewWorkspace} from '@/components/admin/protected-change-review-workspace';
export const dynamic='force-dynamic';
export default async function StaffProtectedChangePage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{returnTo?:string}>}){
 const returnTo = (await searchParams)?.returnTo;
  const {id}=await params,staff=await requireStaffPage(`/admin/seller-protected-changes/${id}`,'seller.application.review');if(staff.role!=='super_admin')redirect('/staff-access-denied');
 const db=requireDatabase(env as unknown as {DB?:D1Database});
 const workspace=await protectedChangeWorkspace(db,id,staff.id,'staff').catch(error=>{if(error instanceof ProtectedChangeError&&error.status===404)notFound();throw error;});
 return <ProtectedChangeReviewWorkspace returnTo={returnTo} readiness={await getSellerReadiness(db,workspace.record.sellerId,new Date().getTime()).catch(()=>null)} workspace={workspace} actorId={staff.id}/>;
}

export const metadata = { title: 'Check private seller changes · Admin' };
