import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';

import { CatalogManager } from '@/components/admin/catalog-manager';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listManagedTaxonomy } from '@/lib/db/repositories/catalog-admin';
import { CategoryPolicyManager } from '@/components/admin/category-policy-manager';
import { getCategoryContractWorkspace } from '@/lib/products/category-contracts';

export default async function AdminCatalogPage({
  searchParams,
}: { searchParams?: Promise<{ category?: string; view?: string; reviewCase?: string }> } = {}) {
  const staff = await requireStaffPage('/admin/catalog', 'catalog.manage'),
    db = requireDatabase(env as unknown as { DB?: D1Database }),
    taxonomy = await listManagedTaxonomy(db),
    params = await searchParams,
    requested = params?.category;
  const reviewCase = typeof params?.reviewCase === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(params.reviewCase)
    ? params.reviewCase : null;
  const category = requested
      ? taxonomy.categories.find((row) => row.id === requested)
      : taxonomy.categories[0],
    policy =
      staff.role === 'super_admin' && category
        ? await getCategoryContractWorkspace(db, category.id).catch(() => null)
        : null;
  return (
    <div>
      <AdminPageTitle>
        <h1 className="font-heading text-4xl">Categories and gift occasions</h1>
      </AdminPageTitle>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
        Change the names, pictures and order buyers and sellers see. Hiding an
        entry keeps its existing product links.
      </p>
      <CatalogManager
        {...taxonomy}
        initialTab={params?.view === 'occasions' ? 'occasions' : 'categories'}
        canManageParents={staff.role === 'super_admin'}
      />
      {staff.role === 'super_admin' ? (
        <>
          {requested && !category ? (
            <p id="category-policy" className="mt-7">This category is no longer available. Check the product again.</p>
          ) : (
            <CategoryPolicyManager
              key={category?.id}
              categories={taxonomy.categories}
              initial={policy}
              requestedId={category?.id}
            />
          )}
          {reviewCase && (
            <a className="section-link mt-3 inline-flex min-h-11 items-center" href={'/admin/products/intakes/'+encodeURIComponent(reviewCase)}>
              Return to the submitted product
            </a>
          )}
        </>
      ) : null}
    </div>
  );
}
