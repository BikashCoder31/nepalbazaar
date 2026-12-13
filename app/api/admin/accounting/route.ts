import { env } from 'cloudflare:workers';
import { StaffAuthorizationError } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { requireAccountingApiReader } from '@/lib/accounting/access';
import {
  AccountingValidationError,
  parseAccountingQuery,
} from '@/lib/accounting/filters';
import { getAccountingWorkspace } from '@/lib/accounting/workspace';
import { accountingEnvironment, accountingSourceKnown } from '@/lib/accounting/environment';
import { ledgerTag, sellerLedgerCsv, sellerLedgerReview } from '@/lib/accounting/seller-ledger';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';
import { isTrustedMutationRequest } from '@/lib/http/request-security';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

export async function GET(request: Request): Promise<Response> {
  try {
    const download = request.headers.get('accept') === 'text/csv';
    const intended = request.headers.get(ACTOR_INTENT_HEADER);
    const origin = (env as { APP_ORIGIN?: string }).APP_ORIGIN;
    if (download && (!intended || !isTrustedMutationRequest(request, origin) ||
        (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin')))
      return json({ error: 'Refresh the accounts page and try again.' }, 403);
    const staff = await requireAccountingApiReader(download && intended ? intended : undefined);
    const now = Date.now();
    const query = parseAccountingQuery(new URL(request.url).searchParams, now);
    if (download && (query.section !== 'sellers' || !accountingSourceKnown(env)))
      return json({ error: 'Choose Independent sellers in a verified environment.' }, 400);
    const database = requireDatabase(env as unknown as { DB?: D1Database });
    const workspace = await getAccountingWorkspace(database, query, now, accountingEnvironment(env));
    if (!download) return json(workspace);
    const review = sellerLedgerReview(workspace);
    if (!review?.records || request.headers.get('if-match') !== await ledgerTag(review.scope))
      return json({ error: 'The ledger changed or needs review. Refresh the page and check it again.' }, 409);
    const csv = sellerLedgerCsv(workspace, review);
    const current = await requireAccountingApiReader(staff.id);
    if (current.id !== staff.id || current.authSubject !== staff.authSubject)
      return json({ error: 'Reopen your accounts page.' }, 403);
    return new Response(csv, { headers: {
      'Cache-Control': 'private, no-store', Vary: 'Cookie, Accept',
      'Content-Type': 'text/csv; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'attachment; filename="hastabazaar-seller-ledger-review.csv"',
    } });
  } catch (error) {
    if (error instanceof StaffAuthorizationError)
      return json({ error: error.message }, error.status);
    if (error instanceof AccountingValidationError)
      return json({ error: error.message }, 400);
    return json(
      {
        error:
          'Accounting is unavailable. Reload or review source readiness. No financial data was changed.',
      },
      503,
    );
  }
}
