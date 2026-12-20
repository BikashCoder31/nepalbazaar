import {reviewDueAt, reviewOverdue} from '@/lib/admin/review-queue-view';
import { detailText } from '@/lib/products/category-fields';
import type { IntakeSnapshot } from '@/lib/products/intake-workspace';
import type { ProductPublication } from '@/lib/products/publication-contract';
import type { listReviewTasks } from '@/lib/workflows/review-tasks';
import { pendingCategoryReviewSql } from '@/lib/products/review-queue';
import { describeRetainedHelp, intakeIssueLabel } from './retained-help';

export type ReviewTask = Awaited<ReturnType<typeof listReviewTasks>>[number];

export interface CatalogQueueRow {
  id: string;
  title: string;
  observedAt:number;
  sellerName: string;
  photoId?: string;
  at: number;
  late?:boolean;startedAt?:number;dueAt?:number|null;
  issueSummary?: string;
  waitingForSeller?: boolean;
}

interface IntakeRow {
  id: string;
  state: string;
  snapshot: string;
  received: string | null;
  receivedAt: number | null;
  firstRequestedAt: number;
  firstCompleteAt: number | null;
}

interface PublishingRow {
  id: string;
  approvedAt: number;
  approvedFacts: string;
  previousVersionId: string | null;
}

export const helpQueuePath = '/admin/products/intakes';
export const publishingQueuePath = '/admin/products/publications';

export async function listHelpRequests(
  db: D1Database,
  tasks: ReviewTask[],
): Promise<CatalogQueueRow[]> {
  const current = new Map(
    tasks
      .filter(
        (task) =>
          task.sourceStatus !== 'resolved' &&
          task.sourceStatus !== 'ready_for_decision',
      )
      .map((task) => [task.sourceId, task]),
  );
  const ids = [...current.keys()];
  const rows: CatalogQueueRow[] = [];
  for (let start = 0; start < ids.length; start += 90) {
    const page = ids.slice(start, start + 90);
    const result = await db
      .prepare(`
      SELECT c.id, c.state, c.first_complete_at AS firstCompleteAt, v.snapshot_json AS snapshot, e.detail_json AS received,
             e.created_at AS receivedAt, c.first_requested_at AS firstRequestedAt
      FROM product_intake_cases c
      JOIN product_intake_drafts d ON d.id = c.draft_id
      JOIN product_intake_workspace_versions v ON v.id = c.version_id AND v.draft_id = c.draft_id
      LEFT JOIN product_intake_events e ON e.id = (
        SELECT latest.id FROM product_intake_events latest
        WHERE latest.case_id = c.id AND latest.version_id = c.version_id AND latest.actor_id = d.owner_id AND latest.kind = 'received'
        ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
      )
      WHERE c.id IN (${page.map(() => '?').join(',')})
        AND NOT (${pendingCategoryReviewSql('c', 'd')})
    `)
      .bind(...page)
      .all<IntakeRow>();
    for (const row of result.results) {
      const task = current.get(row.id);
      if (!task || task.sourceStatus !== row.state) continue;
      const help = describeRetainedHelp(
        row.received ? JSON.parse(row.received) : undefined,
      );
      if (!help.requested && (row.firstCompleteAt !== null || task.sourceType !== 'product_intake_help'))
        continue;
      const snapshot = JSON.parse(row.snapshot) as IntakeSnapshot;
      const labels = help.issues.map(issue =>
        issue.field === 'categoryId' && issue.code === 'policy' && snapshot.categoryId
          ? 'Category setup'
          : intakeIssueLabel(issue),
      );
      rows.push({
        id: row.id, observedAt:Date.now(),
        title: task.recordTitle ?? 'Incomplete product information',
        sellerName: task.sellerName ?? 'Seller',
        photoId: snapshot.mediaIds[0],
        startedAt:row.firstRequestedAt,late:reviewOverdue(task,Date.now()), dueAt:reviewDueAt(task),
        at: row.receivedAt ?? row.firstRequestedAt,
        issueSummary: labels.length
          ? labels.slice(0, 2).join(' · ') + (labels.length > 2 ? ' and ' + (labels.length - 2) + ' more' : '')
          : 'Read the seller’s message',
        waitingForSeller: task.nextActor === 'Seller',
      });
    }
  }
  return rows.sort(
    (a, b) =>
      b.at - a.at || a.id.localeCompare(b.id),
  );
}

export async function listApprovedPublications(
  db: D1Database,
  tasks: ReviewTask[],
) {
  const pending = new Map(
    tasks
      .filter(
        (task) =>
          task.sourceType === 'product_intake_review' &&
          task.sourceStatus === 'ready_for_decision',
      )
      .map((task) => [task.sourceId, task]),
  );
  const ids = [...pending.keys()];
  const rows: Array<
    CatalogQueueRow & { pricePaisa: number; hasPreviousVersion: boolean }
  > = [];
  for (let start = 0; start < ids.length; start += 90) {
    const page = ids.slice(start, start + 90);
    const result = await db
      .prepare(`
      SELECT c.id, approval.created_at AS approvedAt, approval.public_json AS approvedFacts,
             candidate.base_version_id AS previousVersionId
      FROM product_intake_cases c
      JOIN product_publication_candidates candidate ON candidate.case_id = c.id AND candidate.workspace_version_id = c.version_id
      JOIN product_publication_heads h ON h.product_id = candidate.product_id AND h.pending_version_id = candidate.id
      JOIN product_publication_decisions approval ON approval.id = h.approved_decision_id
        AND approval.version_id = candidate.id AND approval.action = 'approve_only'
      WHERE c.state = 'ready_for_decision' AND c.id IN (${page.map(() => '?').join(',')})
    `)
      .bind(...page)
      .all<PublishingRow>();
    for (const row of result.results) {
      const task = pending.get(row.id);
      if (!task) continue;
      const approved = JSON.parse(row.approvedFacts) as ProductPublication;
      rows.push({
        id: row.id, observedAt:Date.now(),
        title:
          detailText(approved.details, 'nameEn') ||
          task.recordTitle ||
          'Product',
        sellerName: task.sellerName ?? 'Seller',
        photoId: approved.coverMediaId,
        at: row.approvedAt,
        pricePaisa: approved.pricePaisa,
        hasPreviousVersion: row.previousVersionId !== null,
      });
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
