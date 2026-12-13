'use client';

import { useEffect, useRef, useState } from 'react';
import { ledgerTag } from '@/lib/accounting/seller-ledger';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';

export function SellerLedgerDownload({ actorId, filters, scope, count }: {
  actorId: string; filters: string; scope: string; count: number;
}) {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => active.current?.abort(), []);

  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/admin/accounting?' + filters, {
        credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'text/csv', [ACTOR_INTENT_HEADER]: actorId, 'If-Match': await ledgerTag(scope) },
      });
      if (response.status === 403 || response.status === 401) {
        setError('Your access changed. Reopen Accounts and invoices to sign in or check access.');
        return;
      }
      if (response.status === 409) {
        setError('The entries have changed or need review. Refresh this page and check the ledger again.');
        return;
      }
      if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'text/csv')
        throw new Error('Download unavailable');
      const file = await response.blob();
      if (controller.signal.aborted) return;
      if (!file.size) throw new Error('No file');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'hastabazaar-seller-ledger-review.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      if (!controller.signal.aborted) setError('Could not download the ledger. Check your connection and try again.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <div className="space-y-2 rounded-xl border bg-card p-4">
    <p className="text-sm">For review only. Includes {count} independent seller ledger {count === 1 ? 'entry' : 'entries'} on this page.
      Excludes estimates, payout instructions and bank details.</p>
    <button type="button" className="admin-button min-h-11" disabled={pending} onClick={download}>
      {pending ? 'Checking entries…' : 'Download seller ledger (CSV)'}
    </button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
