import assert from 'node:assert/strict';
import test from 'node:test';
import {
  confirmProductIntakeProposal, getProductIntakeReview, getProductWorkspace, proposeProductIntakeChanges,
  saveProductWorkspace, submitProductIntake,
} from '../lib/products/intake-workspace';
import { confirmOfferStock } from '../lib/products/offer-inventory';
import { getProductPublicationReview, rebaseProductWorkspace, reviewProductPublication } from '../lib/products/publication';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { productPublicationFixture, setProductAdmin } from './helpers/product-publication-fixture';
import { readyRegisteredSeller } from './helpers/ready-registered-seller';

const owner = 'registered-owner';
const sourceNote = 'The seller requested these corrections on a call about the fictional cup.';
const answers = {
  countryOfOrigin: 'Nepal', materials: 'Clay', returnEligible: 'yes', exchangeEligible: 'yes', exchangeShopProduct: 'yes',
};

function command(requestId: string, revision: number, actorId = 'reviewer') {
  return { actorId, requestId, expectedRevision: String(revision), now: Date.now() };
}

async function publish(db: D1Database, caseId: string, requestId: string) {
  const candidate = await getProductPublicationReview(db, 'reviewer', caseId);
  return reviewProductPublication(db, command(requestId, candidate.revision), {
    caseId, versionId: candidate.candidate.versionId, expectedCaseRevision: String(candidate.caseRevision),
    action: 'approve_and_publish', reason: 'Check this cup, its cover and the seller’s submitted details.',
    checks: { sameItem: true, accurateCover: true, eligibilityEvidence: [] },
  });
}

void test('a seller-requested correction needs the owner’s consent, resubmission and a new publication decision', async () => {
  const f = await productPublicationFixture('', Date.now() - 60_000, true, undefined, [], {
    returnEligible: 'no', exchangeEligible: 'no',
  });
  const { db, sqlite, sent } = f;
  try {
    await readyRegisteredSeller(f, true);
    const published = await publish(db, sent.caseId, 'publish-original-cup');
    await confirmOfferStock(db, { ...f.ctx, requestId: 'cup-first-stock', now: Date.now() }, {
      offerId: 'cup', available: 4, reason: 'The fictional seller counted four cups.', independentStockConfirmed: true,
    });
    const storefront = () => getPublicOfferSet(db, published.productId);
    const original = await storefront();
    assert.ok(original?.orderable);
    assert.equal(original.details?.returnEligible, 'no');
    const history = () => ({
      snapshot: sqlite.prepare('SELECT snapshot_json FROM product_intake_workspace_versions WHERE id=?').get(sent.versionId),
      decision: sqlite.prepare('SELECT * FROM product_publication_decisions WHERE version_id=?').get(published.versionId),
      originalCase: sqlite.prepare('SELECT * FROM product_intake_cases WHERE id=?').get(sent.caseId),
    });
    const before = history();
    const source = await getProductIntakeReview(db, 'reviewer', sent.caseId);
    assert.equal(source.state, 'resolved');
    assert.equal(source.canCorrectForSeller, true);
    assert.equal((await getProductIntakeReview(db, 'delegate', sent.caseId)).canCorrectForSeller, false);
    const ctx = command('requested-cup-correction', source.revision);
    const change = {
      caseId: sent.caseId, versionId: source.versionId, sellerRequested: true as const, sourceNote, patch: { answers },
    };
    await assert.rejects(proposeProductIntakeChanges(db, { ...ctx, actorId: 'delegate' }, change), { status: 403 });
    await assert.rejects(proposeProductIntakeChanges(db, { ...ctx, expectedRevision: '-1' }, change));
    await assert.rejects(proposeProductIntakeChanges(db, ctx, { ...change, versionId: 'stale' }));
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_cases').get()?.n, 1);
    const result = await proposeProductIntakeChanges(db, ctx, change);
    assert.equal(result.caseId, sent.caseId);
    const caseId = result.correctionCaseId;
    assert.ok(caseId && caseId !== sent.caseId);
    assert.deepEqual(await proposeProductIntakeChanges(db, ctx, change), result);
    await assert.rejects(proposeProductIntakeChanges(db, ctx, { ...change, sourceNote: sourceNote + ' Different note.' }));
    await assert.rejects(proposeProductIntakeChanges(db, { ...ctx, requestId: 'duplicate-correction' }, change));
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_cases').get()?.n, 2);
    const pending = await getProductIntakeReview(db, 'reviewer', caseId);
    assert.equal(pending.state, 'waiting_seller');
    assert.equal(pending.canCorrectForSeller, false);
    assert.equal((await getProductIntakeReview(db, 'reviewer', sent.caseId)).canCorrectForSeller, false);
    assert.equal(pending.activeProposalId, result.proposalId);
    assert.equal(pending.proposals.length, 1);
    assert.equal(pending.proposals[0].sourceNote, sourceNote);
    assert.deepEqual(pending.proposals[0].patch.answers, answers);
    assert.equal(pending.proposals[0].actorId, 'reviewer');
    const notices = pending.events.filter(event => event.kind === 'changes_proposed');
    assert.equal(notices.length, 1);
    assert.equal(notices[0].detail.sellerRequested, true);
    assert.equal(notices[0].detail.sourceCaseId, sent.caseId);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM review_tasks WHERE source_type='product_intake_help' AND source_id=?").get(caseId)?.n, 1);
    const readDraft = () => getProductWorkspace(db, owner, source.draftId);
    const draft = await readDraft();
    assert.equal(draft.case?.caseId, caseId);
    assert.equal(draft.proposal?.id, result.proposalId);
    assert.equal(draft.versionId, f.attached.versionId);
    assert.equal(draft.answers.returnEligible, 'no');
    assert.deepEqual(await storefront(), original);
    assert.deepEqual(history(), before);

    // The seller saves an unrelated edit while the suggestion is pending.
    const edited = await saveProductWorkspace(db, command('seller-edits-cup', draft.revision, owner), {
      ...f.input, answers: { ...draft.answers, careInstructions: 'Wash this cup by hand.' },
      privateReview: { ...draft.privateReview, note: 'Private note added after the call.' },
    });
    const decision = { caseId, proposalId: result.proposalId, decision: 'accept' as const,
      expectedDraftRevision: String(edited.revision) };
    const accept = command('seller-accepts-cup', pending.revision, owner);
    await assert.rejects(confirmProductIntakeProposal(db, { ...accept, actorId: 'reviewer' }, decision));
    await assert.rejects(confirmProductIntakeProposal(db, accept, { ...decision, expectedDraftRevision: String(draft.revision) }));
    const accepted = await confirmProductIntakeProposal(db, accept, decision);
    assert.deepEqual(await confirmProductIntakeProposal(db, accept, decision), accepted);
    const saved = await readDraft();
    assert.equal(saved.versionId, accepted.workspace?.versionId);
    assert.equal(saved.privateReview.note, 'Private note added after the call.');
    assert.equal(saved.answers.careInstructions, 'Wash this cup by hand.');
    assert.deepEqual(saved.answers, { ...draft.answers, careInstructions: 'Wash this cup by hand.', ...answers });
    assert.equal(saved.submitted?.snapshot.answers.returnEligible, 'no');
    assert.deepEqual(await storefront(), original);
    assert.ok(saved.publication && saved.case && saved.versionId);
    if (saved.publication.needsRebase) {
      await rebaseProductWorkspace(db, command('compare-cup', saved.publication.revision, owner), {
        draftId: saved.id, publicVersionId: published.versionId, expectedDraftRevision: String(saved.revision), retainDraft: true,
      });
    }
    const resubmitted = await submitProductIntake(db, command('seller-sends-cup', saved.revision, owner), {
      draftId: saved.id, versionId: saved.versionId, intent: 'review', note: 'Please check my updated cup.',
      expectedCaseId: caseId, expectedCaseRevision: String(saved.case.revision), replaceVersionId: saved.case.versionId,
    });
    assert.equal(resubmitted.caseId, caseId);
    assert.equal(resubmitted.state, 'submitted');
    assert.deepEqual(await storefront(), original);
    const updated = await publish(db, caseId, 'publish-corrected-cup');
    assert.equal(updated.productId, published.productId);
    assert.notEqual(updated.versionId, published.versionId);
    const current = await storefront();
    assert.equal(current?.publicVersionId, updated.versionId);
    assert.deepEqual(current?.details, { ...original.details, careInstructions: 'Wash this cup by hand.', ...answers });
    assert.equal(current.offers[0].available, 4);
    assert.equal(current.offers[0].pricePaisa, original.offers[0].pricePaisa);
    assert.ok(!JSON.stringify(current).includes('Private note added after the call.'));
    const closed = await getProductIntakeReview(db, 'reviewer', caseId);
    assert.equal(closed.state, 'resolved');
    assert.equal(closed.proposals[0].state, 'accepted');
    assert.equal(closed.proposals[0].acceptedVersionId, saved.versionId);
    assert.equal(closed.events.filter(event => event.kind === 'proposal_accepted').length, 1);
    assert.deepEqual(history(), before);
    await assert.rejects(proposeProductIntakeChanges(db, { ...ctx, requestId: 'obsolete-published-cup' }, change));
  } finally { f.dispose(); }
});

void test('an unfinished product keeps one case and supports a seller declining the correction', async () => {
  const f = await productPublicationFixture('', Date.now() - 60_000, true, undefined, [], { descriptionEn: '' });
  const { db, sqlite, sent } = f;
  try {
    const review = await getProductIntakeReview(db, 'reviewer', sent.caseId);
    assert.equal(review.state, 'details_needed');
    const input = { caseId: sent.caseId, versionId: sent.versionId, sellerRequested: true as const, sourceNote,
      patch: { answers: { descriptionEn: 'One new cup made from red clay.' } } };
    const ctx = command('request-incomplete-cup', review.revision);
    await assert.rejects(proposeProductIntakeChanges(db, { ...ctx, actorId: 'delegate' }, input), { status: 403 });
    for (const patch of [
      { inventoryQuantity: '400' }, { nameEn: '   ' }, { exchangeEligible: 'yes', exchangeSizes: 'all' },
    ]) {
      await assert.rejects(proposeProductIntakeChanges(db, ctx, { ...input, patch: { answers: patch } }), { status: 400 });
    }
    await assert.rejects(proposeProductIntakeChanges(db, ctx, { ...input, sourceNote: 'Phone' }), { status: 400 });
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_proposals').get()?.n, 0);
    const proposed = await proposeProductIntakeChanges(db, ctx, input);
    assert.equal(proposed.caseId, sent.caseId);
    assert.equal(proposed.correctionCaseId ?? proposed.caseId, sent.caseId);
    assert.deepEqual(await proposeProductIntakeChanges(db, ctx, input), proposed);
    const declined = await confirmProductIntakeProposal(db, command('seller-declines-cup', proposed.revision, owner), {
      caseId: sent.caseId, proposalId: proposed.proposalId, decision: 'decline', expectedDraftRevision: String(f.attached.revision),
    });
    assert.equal(declined.workspace, null);
    const after = await getProductIntakeReview(db, 'reviewer', sent.caseId);
    assert.equal(after.proposals[0].state, 'declined');
    assert.equal(after.activeProposalId, null);
    assert.equal((await getProductWorkspace(db, owner, f.attached.id)).versionId, f.attached.versionId);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_cases').get()?.n, 1);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM products').get()?.n, 0);
  } finally { f.dispose(); }
});

void test('requested offer and cover edits preserve other seller work and cannot change stock or add private photos', async () => {
  const f = await productPublicationFixture('', Date.now() - 60_000, true, undefined, ['second-photo']);
  const { db, sent } = f;
  try {
    const ctx = command('request-offer-changes', sent.revision);
    const input = { caseId: sent.caseId, versionId: sent.versionId, sellerRequested: true as const, sourceNote };
    for (const patch of [
      { coverId: 'unshared-photo' }, { offerEdits: [{ id: 'another-product', price: '725' }] },
      { offerEdits: [{ id: 'cup', stockIntent: '800' }] }, { offerEdits: [{ id: 'cup', price: '0' }] },
      { offers: f.input.offers }, { mediaIds: ['second-photo'] },
      { answers: { nameEn: f.input.answers.nameEn, countryOfOrigin: 'Nepal' } },
      { offerEdits: [{ id: 'cup', price: '725', sku: 'CUP' }] },
      { answers: { manufacturedAt: '2026-02-31' } },
    ]) {
      await assert.rejects(proposeProductIntakeChanges(db, ctx, { ...input, patch }), { status: 400 });
    }
    const patch = { coverId: 'second-photo', offerEdits: [{ id: 'cup', price: '725', sku: 'CUP-NEW' }] };
    const proposed = await proposeProductIntakeChanges(db, ctx, { ...input, patch });
    assert.equal(proposed.correctionCaseId ?? proposed.caseId, sent.caseId);
    const original = await getProductWorkspace(db, owner, f.attached.id);
    assert.deepEqual(original.proposal?.patch, patch);
    const offers = structuredClone(original.offers);
    offers.offers[0].stockIntent = '12';
    const changed = await saveProductWorkspace(db, command('new-cup-count', original.revision, owner), { ...f.input, offers });
    await confirmProductIntakeProposal(db, command('seller-accepts-offer', proposed.revision, owner), {
      caseId: sent.caseId, proposalId: proposed.proposalId, decision: 'accept', expectedDraftRevision: String(changed.revision),
    });
    const accepted = await getProductWorkspace(db, owner, f.attached.id);
    assert.deepEqual(accepted.mediaIds, ['second-photo', 'photo']);
    assert.deepEqual(accepted.offers.offers[0], { ...offers.offers[0], price: '725', sku: 'CUP-NEW' });
    assert.deepEqual(accepted.submitted, original.submitted);
  } finally { f.dispose(); }
});

void test('losing Super Admin access before saving leaves no requested product correction', async () => {
  const f = await productPublicationFixture('', Date.now() - 60_000, true);
  try {
    const { sent, db, sqlite } = f;
    f.setBeforeBatch(() => setProductAdmin(sqlite, 'reviewer'));
    await assert.rejects(proposeProductIntakeChanges(db, command('lose-super-admin', sent.revision), {
      caseId: sent.caseId, versionId: sent.versionId, sellerRequested: true, sourceNote, patch: { answers },
    }));
    assert.equal(sqlite.prepare("SELECT role FROM user_roles WHERE user_id='reviewer'").get()?.role, 'admin');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM product_intake_proposals').get()?.n, 0);
    assert.equal(sqlite.prepare('SELECT revision FROM product_intake_cases WHERE id=?').get(sent.caseId)?.revision, sent.revision);
  } finally { f.dispose(); }
});
