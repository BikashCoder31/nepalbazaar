import { env } from 'cloudflare:workers';
import { notFound } from 'next/navigation';
import { AdminPageTitle } from '@/components/admin/page-help';
import { ProductPackedWeight } from '@/components/admin/product-packed-weight';
import { ProductAvailabilityPanel } from '@/components/products/product-availability-panel';
import { ProductScopeBoundary } from '@/components/products/product-scope-boundary';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { ncmWeightTariff } from '@/lib/delivery/ncm-weight-price';
import { readAdminPackedWeight } from '@/lib/products/admin-packed-weight';
import { getProductAvailability } from '@/lib/products/availability';
import { packedWeightMaxGrams } from '@/lib/shipping/packed-weight';

export const dynamic = 'force-dynamic';

export default async function ProductAvailabilityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireStaffPage('/admin/products/' + encodeURIComponent(id) + '/availability', 'product.review');
  if (actor.role !== 'super_admin' && !actor.permissions?.includes('job.products')) notFound();
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const initial = await getProductAvailability(db, actor.id, id, undefined, true);
  if (initial.owner) notFound();
  const weight = actor.role === 'super_admin' ? await readAdminPackedWeight(db, actor.id, id) : null;
  let maxGrams: number | null = null;
  if (weight) {
    try {
      maxGrams = ncmWeightTariff(env)?.maxGrams ?? packedWeightMaxGrams;
    } catch {
      // A broken delivery setting must not allow a guessed limit or block stock checks.
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8">
      <AdminPageTitle><h1 className="text-3xl font-semibold">Product availability</h1></AdminPageTitle>
      <ProductScopeBoundary workspace="staff" actorId={actor.id} key={JSON.stringify([actor.id, id])}>
        {actor.role !== 'super_admin' ? null : !weight ? (
          <p role="alert" className="rounded-xl border p-4">
            You can change the weight once the product is published and all changes have been reviewed.
            If it is already published and no review is pending, ask the site team to check weight tracking.
          </p>
        ) : maxGrams === null ? (
          <p role="alert" className="rounded-xl border p-4">
            Weight changes are unavailable. Ask the site team to check the delivery weight limit, then reload this page.
          </p>
        ) : (
          <ProductPackedWeight productId={id} actorId={actor.id} initial={weight} maxGrams={maxGrams}
            key={JSON.stringify([weight.updatedAt, weight.grams, maxGrams])} />
        )}
        <ProductAvailabilityPanel productId={id} scope="admin" initial={initial} />
      </ProductScopeBoundary>
    </main>
  );
}

export const metadata = { title: 'Stock and availability · Admin' };
