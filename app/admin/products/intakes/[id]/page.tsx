import { AdminPageTitle } from '@/components/admin/page-help';
import {env} from 'cloudflare:workers';
import {requireStaffPage} from '@/lib/auth/staff';
import {requireDatabase} from '@/lib/db/d1';
import {listActiveCategories} from '@/lib/db/repositories/products';
import {getProductIntakeReview} from '@/lib/products/intake-assistance';
import {ProductIntakeReview} from '@/components/admin/product-intake-review';
import {ReviewBackLink} from '@/components/admin/review-back-link';
import {can} from '@/lib/marketplace/permissions';
export const dynamic='force-dynamic';
export default async function ProductIntakeReviewPage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<{returnTo?:string}>}){
 const {id}=await params,query=await searchParams,actor=await requireStaffPage('/admin/products/intakes/'+encodeURIComponent(id)),db=requireDatabase(env as unknown as {DB?:D1Database});
 const categories=await listActiveCategories(db),work=await getProductIntakeReview(db,actor.id,id);
 const review=work.categoryReviewPending||work.firstCompleteAt!==null;
 return <div className="space-y-6">
  <ReviewBackLink actorId={actor.id} returnTo={query?.returnTo} fallback={review && work.canReviewProducts ? '/admin/products' : '/admin/products/intakes'}/>
  <header><AdminPageTitle><h1 className="font-heading text-3xl">{review ? 'Product review' : 'Product help request'}</h1></AdminPageTitle></header>
  <ProductIntakeReview key={`${actor.id}:${work.id}`} initial={work} category={work.categoryModel} categories={categories} canSetCategoryRules={actor.role==='super_admin'&&can(actor,'catalog.manage')}/>
 </div>;
}

export const metadata = { title: 'Product help request · Admin' };
