import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { AnswerDetails } from '@/components/forms/answer-details';
import { requireCustomerPage } from '@/lib/auth/customer';
import { requireDatabase } from '@/lib/db/d1';
import { getSellerParticipationForUser } from '@/lib/db/repositories/seller-applications';
import { listFormAnswersForSubjectPage } from '@/lib/db/repositories/form-answers';
import { authorizeFormAnswerRead } from '@/lib/forms/access';

export const dynamic = 'force-dynamic';

function cursor(at?: string, id?: string) {
  const timestamp = at ? Number(at) : NaN;
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && id && id.length <= 191
    ? { createdAt: timestamp, id } : undefined;
}

export default async function MakerDraftAnswerHistoryPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ submissionAt?: string; submissionId?: string; inventoryAt?: string; inventoryId?: string }>;
}) {
  const { id } = await params;
  const customer = await requireCustomerPage(`/sell/application/products/${encodeURIComponent(id)}/answers`);
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const participation = await getSellerParticipationForUser(db, customer.userId);
  if (!participation) notFound();
  const owned = await db.prepare(`SELECT name_en AS nameEn FROM products
    WHERE id=? AND seller_id=? AND NOT EXISTS(SELECT 1 FROM product_deletions WHERE product_id=products.id) LIMIT 1`)
    .bind(id, participation.sellerId).first<{ nameEn: string }>();
  if (!owned) notFound();
  const query = await searchParams;
  const [submission, inventory] = await Promise.all([
    listFormAnswersForSubjectPage(db, { subjectType: 'product', subjectId: id,
      formId: 'seller.product-submission', after: cursor(query?.submissionAt, query?.submissionId) }),
    listFormAnswersForSubjectPage(db, { subjectType: 'product', subjectId: id,
      formId: 'seller.inventory', after: cursor(query?.inventoryAt, query?.inventoryId) }),
  ]);
  const allowed = await Promise.all([...submission.answers, ...inventory.answers]
    .map((answer) => authorizeFormAnswerRead(db, { id: customer.userId, role: 'customer' }, answer)));
  if (allowed.some((value) => !value)) notFound();
  const nextLink = (kind: 'submission' | 'inventory', next: { createdAt: number; id: string } | null) => {
    if (!next) return null;
    const link = new URLSearchParams();
    link.set(`${kind}At`, String(next.createdAt));
    link.set(`${kind}Id`, next.id);
    const other = kind === 'submission' ? 'inventory' : 'submission';
    const otherAt = kind === 'submission' ? query?.inventoryAt : query?.submissionAt;
    const otherId = kind === 'submission' ? query?.inventoryId : query?.submissionId;
    if (otherAt && otherId) { link.set(`${other}At`, otherAt); link.set(`${other}Id`, otherId); }
    return `/sell/application/products/${encodeURIComponent(id)}/answers?${link.toString()}`;
  };
  return <main className="shell space-y-8 py-10">
    <header><p className="eyebrow">Private maker draft</p>
      <h1 className="mt-2 font-heading text-4xl">Answer history for {owned.nameEn}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Saved answers retain their original labels and values, including archived fields.</p>
      <Link className="section-link mt-3 inline-block" href="/sell/application">Back to application progress</Link>
    </header>
    <section aria-label="Draft product submission answer history" className="space-y-4">
      <h2 className="font-heading text-2xl">Product submissions</h2>
      {submission.answers.map((answer) => <AnswerDetails key={answer.id} answer={answer} />)}
      {!submission.answers.length ? <p>No saved submissions yet.</p> : null}
      {submission.nextCursor ? <Link className="section-link" href={nextLink('submission', submission.nextCursor)!}>Next 50 submissions</Link> : null}
    </section>
    <section aria-label="Draft inventory answer history" className="space-y-4">
      <h2 className="font-heading text-2xl">Inventory updates</h2>
      {inventory.answers.map((answer) => <AnswerDetails key={answer.id} answer={answer} />)}
      {!inventory.answers.length ? <p>No saved inventory updates yet.</p> : null}
      {inventory.nextCursor ? <Link className="section-link" href={nextLink('inventory', inventory.nextCursor)!}>Next 50 updates</Link> : null}
    </section>
  </main>;
}

export const metadata = { title: 'Product answers' };
