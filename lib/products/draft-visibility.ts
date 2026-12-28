// Only the current, private workspace version can put a draft aside. Older
// versions stay in the history, including after the owner restores the draft.
export function olderDraftSql(draft = 'd') {
  return `EXISTS(SELECT 1 FROM product_intake_workspace_heads shelf_head
    JOIN product_intake_workspace_versions shelf_version ON shelf_version.id=shelf_head.version_id
    WHERE shelf_head.draft_id=${draft}.id AND shelf_version.draft_id=${draft}.id
    AND shelf_version.kind='private' AND json_extract(shelf_version.snapshot_json,'$.draftShelf')='older')`;
}

export const restoreDraftMessage = 'This draft was put aside. Restore it in Older drafts before making changes.';
