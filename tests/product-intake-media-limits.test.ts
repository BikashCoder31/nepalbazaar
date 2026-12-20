import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
  maximumProductSubmissionBytes, productFileIssue, productFileSize, productMediaLimitIssue, productUploadMessage,
} from '../lib/products/intake-media-limits';
import { validateProductImageContent } from '../lib/products/submission';
import { validateProductVideo } from '../lib/media/product-video';
import { getProductWorkspace, saveProductWorkspace } from '../lib/products/intake-workspace';
import { completeVersionFixture } from './helpers/complete-version-fixture';

const mb = 1024 * 1024;
const photos = Array.from({ length: 8 }, () => ({ mimeType: 'image/jpeg', sizeBytes: 5 * mb }));
const video = { mimeType: 'video/mp4', sizeBytes: 7 * mb };

void test('the file picker explains empty files, unsupported formats and exact photo and video limits', () => {
  assert.equal(productFileSize(1300), '2 KB');
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(productFileIssue({ type, size: 5 * mb }, 'photo'), null);
    assert.match(productFileIssue({ type, size: 5 * mb + 1 }, 'photo') ?? '', /5.1 MB.*5 MB/);
  }
  assert.equal(productFileIssue({ type: 'video/mp4', size: 20 * mb }, 'video'), null);
  assert.match(productFileIssue({ type: 'video/mp4', size: 20 * mb + 1 }, 'video') ?? '', /20.1 MB.*20 MB/);
  assert.match(productFileIssue({ type: 'image/heic', size: 123 }, 'photo') ?? '', /JPG, PNG or WebP/);
  assert.match(productFileIssue({ type: 'video/quicktime', size: 123 }, 'video') ?? '', /MP4/);
  for (const kind of ['photo', 'video'] as const)
    assert.match(productFileIssue({ type: '', size: 0 }, kind) ?? '', /empty/);
});

void test('content failures give specific steps while uncertain upload instructions are preserved', async () => {
  const photo = new File(['wrong'], 'photo.jpg', { type: 'image/jpeg' });
  const clip = new File(['wrong'], 'clip.mp4', { type: 'video/mp4' });
  assert.match(productUploadMessage(await validateProductImageContent(photo) ?? ''), /Save a new copy as JPG/);
  assert.match(productUploadMessage(await validateProductVideo(clip) ?? ''), /Save a new MP4/);
  assert.match(productUploadMessage('Product video must be 60 seconds or shorter.'), /Trim.*60 seconds/);
  const retry = 'The file upload is not confirmed. Retain and retry the same file and request.';
  assert.equal(productUploadMessage(retry), retry);
});

void test('eight photos fit and a second video has a distinct explanation from the combined size limit', () => {
  assert.equal(maximumProductSubmissionBytes, 47 * mb);
  assert.equal(productMediaLimitIssue(photos), null);
  assert.equal(productMediaLimitIssue([...photos, video]), null);
  const over = productMediaLimitIssue([...photos, { ...video, sizeBytes: video.sizeBytes + 1 }]);
  assert.equal(over?.code, 'product_media_total');
  assert.match(over.message, /47\.1 MB, more than 47 MB.*Photos.*1 KB/);
  const excess = productMediaLimitIssue([...photos, { ...video, sizeBytes: 10 * mb }]);
  assert.match(excess?.message ?? '', /50 MB, more than 47 MB.*3 MB/);
  for (const files of [[video, video], [...photos, video, video]]) {
    const duplicate = productMediaLimitIssue(files);
    assert.equal(duplicate?.code, 'product_video_count');
    assert.match(duplicate.message, /2 videos.*Photos/);
  }
});

declare global {
  var mediaLimitsDb: D1Database;
}

registerHooks({
  resolve(specifier, context, next) {
    let source: string | undefined;
    if (specifier === 'cloudflare:workers') {
      source = 'export const env={get DB(){return globalThis.mediaLimitsDb}}';
    } else if (specifier === '@/lib/auth/seller-center') {
      source = `export class SellerCenterAuthorizationError extends Error {}
        export async function requireSellerCenterApi(){return {userId:'registered-owner',sellerId:'registered'}}`;
    }
    return source
      ? { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
      : next(specifier, context);
  },
});

void test('draft media rejections are definitive, keep the prior version and allow a corrected save', async (t) => {
  const f = await completeVersionFixture();
  t.after(() => f.dispose());
  globalThis.mediaLimitsDb = f.db;
  const { POST } = await import('../app/api/seller/product-intakes/workspace/route');
  const actorId = 'registered-owner';
  const draft = await saveProductWorkspace(f.db, {
    actorId, requestId: 'media-limit-draft', expectedRevision: null, now: f.now,
  }, {
    sellerId: 'registered', draftId: null, categoryId: null, answers: {}, privateReview: {},
    offers: { axes: [], offers: [] }, mediaIds: [],
  });
  // Synthetic upload metadata keeps this boundary test independent of large binary files.
  const insert = f.sqlite.prepare(`INSERT INTO product_intake_media
    (id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at)
    VALUES(?,?,?,?,?,?,?,?,?,'ready',?,?)`);
  const ids = [...photos, video, { ...video, sizeBytes: video.sizeBytes + 1 }].map((file, index) => {
    const id = 'file-' + index;
    insert.run(id, draft.id, actorId, 'upload-' + id, 'private/' + id, file.mimeType, file.sizeBytes, id,
      'fictional-' + id, f.now, f.now);
    return id;
  });
  const save = (requestId: string, mediaIds: readonly string[], name = 'Fictional cup') =>
    POST(new Request('http://localhost:3018/api/seller/product-intakes/workspace', {
      method: 'POST', headers: { origin: 'http://localhost:3018', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save', requestId, draftId: draft.id, expectedRevision: String(draft.revision),
        answers: { nameEn: name }, categoryId: null, offers: { axes: [], offers: [] }, privateReview: {}, mediaIds,
      }),
    }));
  const photoIds = ids.slice(0, 8);
  for (const [code, attachments] of [
    ['product_video_count', ids.slice(8)],
    ['product_media_total', [...photoIds, ids[9]]],
  ] as const) {
    const response = await save('rejected-' + code, attachments);
    assert.equal(response.status, 413);
    const body = await response.json() as { code: string; phase: string; error: string };
    assert.equal(body.code, code);
    assert.equal(body.phase, 'rejected_before_write');
    assert.match(body.error, /Photos/);
  }
  const unrelated = await save('large-body', [], 'x'.repeat(256 * 1024));
  assert.equal(unrelated.status, 413);
  assert.deepEqual(await unrelated.json(), { error: 'The request is too large.' });
  assert.equal((await save('missing-upload', ['other-id'])).status, 403);
  const before = await getProductWorkspace(f.db, actorId, draft.id);
  assert.equal(before.versionId, draft.versionId);
  assert.deepEqual(before.mediaIds, []);
  assert.equal(before.uploads.length, 10);
  const corrected = [...photoIds, ids[8]];
  const response = await save('corrected-limit', corrected);
  assert.equal(response.status, 200);
  assert.deepEqual(await (await save('corrected-limit', corrected)).json(), await response.json());
  const after = await getProductWorkspace(f.db, actorId, draft.id);
  assert.equal(after.revision, draft.revision + 1);
  assert.equal(after.answers.nameEn, 'Fictional cup');
  assert.deepEqual(after.mediaIds, corrected);
  assert.equal(after.uploads.length, 10);
});
