import Link from 'next/link';
import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';

import { CatalogManager } from '@/components/admin/catalog-manager';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listManagedTaxonomy } from '@/lib/db/repositories/catalog-admin';
import { CategoryPolicyManager } from '@/components/admin/category-policy-manager';
import {
  basicCategoryChecksEnabled,
  getCategoryContractWorkspace,
} from '@/lib/products/category-contracts';

export default async function AdminCatalogPage({
  searchParams,
}: {
  searchParams?: Promise<{
    category?: string;
    view?: string;
    reviewCase?: string;
  }>;
} = {}) {
  const staff = await requireStaffPage('/admin/catalog', 'catalog.manage'),
    db = requireDatabase(env as unknown as { DB?: D1Database }),
    taxonomy = await listManagedTaxonomy(db),
    params = await searchParams,
    requested = params?.category;
  const reviewCase =
    typeof params?.reviewCase === 'string' &&
    /^[a-zA-Z0-9_-]{1,160}$/.test(params.reviewCase)
      ? params.reviewCase
      : null;
  const superAdmin = staff.role === 'super_admin';
  const canOrganise = superAdmin || staff.permissions?.includes('job.catalog') === true;
  if (canOrganise && requested) {
    const category = taxonomy.categories.find((row) => row.id === requested);
    const policy = category
      ? await getCategoryContractWorkspace(db, category.id).catch(() => null)
      : null;
    return (
      <div className="mx-auto max-w-3xl">
        <Link
          className="section-link inline-flex min-h-11 items-center"
          href="/admin/catalog"
        >
          Back to categories
        </Link>
        <AdminPageTitle>
          <h1 className="font-heading text-4xl">Category rules</h1>
        </AdminPageTitle>
        {category ? (
          <CategoryPolicyManager
            key={category.id}
            initial={policy}
            requestedId={category.id}
          />
        ) : (
          <p id="category-policy" className="mt-7">
            This category is no longer available. Check the product again.
          </p>
        )}
        {reviewCase && (
          <Link
            className="section-link mt-3 inline-flex min-h-11 items-center"
            href={'/admin/products/intakes/' + encodeURIComponent(reviewCase)}
          >
            Return to the submitted product
          </Link>
        )}
      </div>
    );
  }

  // Read all current versions in one query. A failed lookup must never look like a new category.
  const basicChecksEnabled = await basicCategoryChecksEnabled(db).catch(
    () => false,
  );
  const reviewedCategoryIds = canOrganise
    ? await db
        .prepare(`SELECT category_id AS id FROM category_template_states`)
        .all<{ id: string }>()
        .then(({ results }) => results.map((row) => row.id))
        .catch(() => undefined)
    : undefined;
  return (
    <div>
      <AdminPageTitle>
        <h1 className="font-heading text-4xl">Categories and gift occasions</h1>
      </AdminPageTitle>
      <CatalogManager
        {...taxonomy}
        reviewedCategoryIds={reviewedCategoryIds}
        basicChecksEnabled={basicChecksEnabled}
        initialTab={params?.view === 'occasions' ? 'occasions' : 'categories'}
        canManageParents={canOrganise}
        canSetDefaults={superAdmin}
      />
    </div>
  );
}

export const metadata = { title: 'Categories and gifts · Admin' };
