import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { CategoryContractError } from './category-contracts';
import { detailText } from './category-fields';
import { olderDraftSql } from './draft-visibility';
import { offerGuard, productReadGuardConflict } from './offer-support';

// Never put away a listing, a correction, a review or a request for help.
const privateDraft = `d.product_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM product_publication_links link WHERE link.draft_id=d.id)
  AND NOT EXISTS(SELECT 1 FROM product_intake_cases work WHERE work.draft_id=d.id)
  AND NOT EXISTS(SELECT 1 FROM product_legacy_observations legacy WHERE legacy.draft_id=d.id)`;
const owner = `d.owner_id=? AND d.seller_id=? AND EXISTS(
  SELECT 1 FROM seller_profiles shop JOIN users u ON u.id=shop.user_id
  WHERE shop.id=d.seller_id AND shop.user_id=d.owner_id AND u.status='active'
    AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('customer','seller')))`;
const uploading = `EXISTS(SELECT 1 FROM product_intake_media m WHERE m.draft_id=d.id AND m.state='uploading')`;
const currentVersion = `FROM product_intake_drafts d
  JOIN product_intake_versions v ON v.draft_id=d.id AND v.revision=d.revision
  JOIN product_intake_workspace_heads h ON h.draft_id=d.id
  JOIN product_intake_workspace_versions w ON w.id=h.version_id AND w.draft_id=d.id
    AND w.kind='private' AND w.revision=d.revision`;

export interface PrivateDraftRow {
  id: string;
  revision: number;
  title: string;
  details: string;
  updatedAt: number;
  uploading: boolean;
}

export async function listPrivateDrafts(db:D1Database, actorId:string, sellerId:string, older:boolean) {
  const rows = await db.prepare(`SELECT d.id,d.revision,d.answers_json AS answers,d.updated_at AS updatedAt,
    json_extract(w.snapshot_json,'$.mediaIds') AS attachments,
    CASE WHEN ${uploading} THEN 1 ELSE 0 END AS uploading
    ${currentVersion} WHERE ${owner} AND ${privateDraft} AND ${older ? '' : 'NOT '}${olderDraftSql()}
    ORDER BY d.updated_at DESC,d.id DESC`).bind(actorId,sellerId)
    .all<{id:string; revision:number; answers:string; attachments:string|null; updatedAt:number; uploading:number}>();
  return rows.results.map(({answers,attachments,uploading,...row}):PrivateDraftRow => {
    const facts = JSON.parse(answers);
    const files = attachments ? JSON.parse(attachments).length : 0;
    const details = [detailText(facts,'colour'), detailText(facts,'size'), detailText(facts,'sellerSku'),
      files ? files + (files===1 ? ' file attached' : ' files attached') : 'No files attached'].filter(Boolean).join(' · ');
    return { ...row, uploading:Boolean(uploading), title:detailText(facts,'nameEn') || 'Untitled draft', details };
  });
}

export type DraftAction = 'put_aside' | 'restore';
type Outcome = { id:string; revision:number; older:boolean };
const changed = () => new CategoryContractError('This draft changed or is no longer private. Refresh the list before trying again.');

export async function movePrivateDraft(db:D1Database, ctx:CommandContext, sellerId:string, draftId:string, action:DraftAction) {
  if (!['put_aside','restore'].includes(action) || ctx.expectedRevision === null)
    throw new CategoryContractError('Choose a saved draft and check its latest version.',400);
  const identity = { action:'product.draft.' + action, subjectType:'product_intake', subjectId:draftId };
  const request = {sellerId,draftId,action};
  const args = [ctx.actorId,sellerId,draftId];
  const condition = `${owner} AND ${privateDraft} AND d.id=?`;
  const current = await db.prepare(`SELECT d.revision,d.category_id AS categoryId,d.answers_json AS answers,
    v.category_contract_version_id AS contractId,w.snapshot_json AS snapshot,w.id AS versionId,
    CASE WHEN ${uploading} THEN 1 ELSE 0 END AS uploading
    ${currentVersion} WHERE ${condition}`).bind(...args)
    .first<{revision:number; categoryId:string|null; answers:string; contractId:string|null; snapshot:string; versionId:string; uploading:number}>();
  if (!current) throw changed();
  const receipt = await commandReceipt(db,ctx,identity,request);
  if (receipt.replayed) return receipt.result as Outcome;
  const snapshot = JSON.parse(current.snapshot);
  const older = action === 'put_aside';
  if (String(current.revision)!==ctx.expectedRevision || (snapshot.draftShelf==='older')===older) throw changed();
  if (current.uploading) throw new CategoryContractError('Finish the photo or video upload first. Then refresh this list.');
  if (older) snapshot.draftShelf='older';
  else delete snapshot.draftShelf;
  const versionId = crypto.randomUUID();
  const result = {id:draftId, revision:current.revision+1, older};

  // Save the same answers and attachments as a new revision. A tab with an
  // earlier revision cannot write, even after the draft has been restored.
  try {
    await db.batch([
      ...offerGuard(db,`EXISTS(SELECT 1 ${currentVersion} WHERE ${condition}
        AND d.revision=? AND w.id=? AND NOT ${uploading})`, [...args,current.revision,current.versionId]),
      db.prepare('UPDATE product_intake_drafts SET revision=?,updated_at=? WHERE id=? AND revision=?')
        .bind(result.revision,ctx.now,draftId,current.revision),
      db.prepare(`INSERT INTO product_intake_versions
        (id,draft_id,revision,category_id,answers_json,category_contract_version_id,created_at,request_id)
        VALUES(?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),draftId,result.revision,current.categoryId,current.answers,current.contractId,ctx.now,ctx.requestId),
      db.prepare(`INSERT INTO product_intake_workspace_versions
        (id,draft_id,revision,snapshot_json,created_by,created_at) VALUES(?,?,?,?,?,?)`)
        .bind(versionId,draftId,result.revision,JSON.stringify(snapshot),ctx.actorId,ctx.now),
      db.prepare('UPDATE product_intake_workspace_heads SET version_id=? WHERE draft_id=? AND version_id=?')
        .bind(versionId,draftId,current.versionId),
      receipt.insert(result),
    ]);
  } catch (error) {
    const retry = await commandReceipt(db,ctx,identity,request);
    if (retry.replayed) return retry.result as Outcome;
    if (productReadGuardConflict(error)) throw changed();
    throw error;
  }
  return result;
}
