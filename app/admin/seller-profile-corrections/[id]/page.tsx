import { withAdminReturnTo } from '@/lib/admin/return-context';
import {env} from 'cloudflare:workers';
import {notFound,redirect} from 'next/navigation';
import {requireStaffPage} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
export default async function ProfileCorrectionPage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{returnTo?:string}>}){
 const returnTo = (await searchParams)?.returnTo;
  const {id}=await params;await requireStaffPage(`/admin/seller-profile-corrections/${id}`,'seller.application.review');
 const row=await requireDatabase(env as unknown as {DB?:D1Database}).prepare('SELECT seller_id AS sellerId FROM seller_public_profile_corrections WHERE id=?').bind(id).first<{sellerId:string}>();
 if(!row)notFound();
 const shop = '/admin/sellers/' + encodeURIComponent(row.sellerId);
 const target = shop + '?correction=' + encodeURIComponent(id) + '#shop-correction-' + encodeURIComponent(id);
 redirect(returnTo ? withAdminReturnTo(target, returnTo) : shop + '#public-profile');
}

export const metadata = { title: 'Shop profile correction · Admin' };
