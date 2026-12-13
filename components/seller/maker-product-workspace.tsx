import Link from 'next/link';
export function MakerProductWorkspace({ products, canWrite, nextUrl }: {
  products: readonly { id: string; nameEn: string; status: string }[]; canWrite: boolean; nextUrl: string | null;
}) {
  return <section className="space-y-4 rounded-2xl border bg-card p-5 sm:p-6" aria-label="Maker products">
    <h2 className="font-heading text-2xl">Product listings</h2>
    <p className="text-sm text-muted-foreground">{canWrite
      ? 'Save a private draft, send it for review and check here for any changes we ask for. Publishing is a separate step.'
      : 'You can check your products and their history here. Editing is currently unavailable.'}</p>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {canWrite ? <Link className="inline-flex min-h-11 items-center rounded-lg bg-[#14213D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263C61]" href="/sell/application/products/new">Prepare a product draft</Link> : null}
      <Link href="/seller/products/intakes" className="section-link inline-flex min-h-11 items-center">Saved drafts and help requests</Link>
    </div>
    {products.length ? <ul className="divide-y">{products.map(product => <li className="flex flex-wrap items-center gap-3 py-3" key={product.id}>
      <span className="min-w-0 wrap-anywhere">{product.nameEn} · {product.status.replaceAll('_', ' ')}</span>
      {canWrite && ['draft', 'needs_changes', 'rejected', 'approved', 'published'].includes(product.status)
        ? <Link className="section-link" href={`/sell/application/products/${encodeURIComponent(product.id)}/edit`}>
          {product.status === 'draft' ? 'Edit and submit' : 'Update product'}</Link> : null}
      {product.status === 'published' ? <Link className="section-link" href={`/seller/products/${encodeURIComponent(product.id)}/availability`}>Manage stock</Link> : null}
      <Link className="section-link" href={`/sell/application/products/${encodeURIComponent(product.id)}/answers`}>Answer history</Link>
    </li>)}</ul> : <p>No products yet.</p>}
    {nextUrl ? <Link className="section-link" href={nextUrl}>Older products</Link> : null}
  </section>;
}
