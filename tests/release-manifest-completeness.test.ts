import assert from 'node:assert/strict';
import { copyReleaseManifestInputs } from './helpers/copy-release-manifest-inputs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

interface Manifest {
  release: string;
  migrations: { path: string; usage: string; sha256: string }[];
  ownerAppliedMigrations: {
    path: string; usage: string; sha256: string;
    d1: { path: string; sha256: string };
    requiresWriterPause: boolean;
    requiredChecks: Record<string, string>;
    requiredExactTriggerDefinitions: Record<string, string>;
    requiredTables: Record<string, string[]>;
    requiredTriggerShapes: Record<string, { timing: string; event: string; table: string }>;
    requiredUniqueIndexes?: Record<string, string[]>;
  }[];
  requiredTables: Record<string, string[]>;
  requiredTriggers: Record<string, string[]>;
}

// The prospective bundle has its own exact inventory assertions in
// order-refund-migration-registration.test.mjs. Keep this historical oracle
// independent of either generator so an orphaned SQL file still fails.
const orderRefundOptIn = new Set([
  'mariadb-order-item-pricing-snapshots.sql',
  'mariadb-seller-shipment-delivery-allocations.sql',
  'mariadb-priced-return-effects.sql',
  'mariadb-seller-dispatch-evidence.sql',
  'mariadb-refund-route-reservations.sql',
  'mariadb-priced-order-acceptance-lock.sql',
]);
// These alternatives replace one pricing check after the owner pauses writes.
// Track both files without adding either one to automatic maintenance.
const priceAdditionUpgrades = new Map([
  ['deployment/babal/price-additions/d1.sql', '3d4c4ef263ef1a9e9ccd17416f66184119819318688b6cfcfc2ac22b7c40f70d'],
  ['deployment/babal/price-additions/mariadb.sql', '6b42306a83090de9a0f433c0602633e47b3a10759e29b5d46dfad6c5b50fb807'],
]);
const ownerAppliedMigrations = [
  'mariadb-customer-cod-confirmation.sql',
  'mariadb-delivery-failure-reasons.sql',
  'mariadb-seller-staff-notes.sql',
  'mariadb-cancellation-cause.sql',
  'mariadb-packed-parcel-weight.sql',
  'mariadb-occasion-discovery.sql',
  'mariadb-occasion-images.sql',
  'mariadb-delivery-partners.sql',
  'mariadb-ncm-api.sql',
  'mariadb-fonepay-checkout.sql',
  'mariadb-single-super-admin-conflict-decisions.sql',
  'mariadb-manual-bank-transfer-cutoff.sql',
  'mariadb-managed-order-bank-deferral.sql',
  'mariadb-shop-invoices.sql',
  'mariadb-company-sale-permits.sql',
  'mariadb-company-sale-replacement.sql',
  'mariadb-single-super-admin-reviews.sql',
];

// Omitting a maintained companion must fail even if the checked-in manifest
// and the generator omit the same file. Expectations come from the SQL inventory.
void test('historical release generation covers its maintained non-reset SQL inventory', async (t) => {
  const sqlRoot = fileURLToPath(
    new URL('../deployment/babal/', import.meta.url),
  );
  const sqlNames = (await readdir(sqlRoot, { recursive: true }))
    .map((name) => name.split(sep).join('/'))
    .filter((name) => name.endsWith('.sql') && name !== 'check-production-schema.sql')
    .sort();
  const root = await mkdtemp(join(tmpdir(), 'hb-manifest-completeness-'));
  const release = 'fixture-manifest-completeness';
  const manifestPath = join(root, 'deployment/babal/release-manifest.json');
  const generate = () =>
    promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(
          new URL('../scripts/generate-release-manifest.mjs', import.meta.url),
        ),
      ],
      { cwd: root, env: { ...process.env, HASTABAZAAR_RELEASE_ID: release } },
    );
  try {
    await copyReleaseManifestInputs(root);
    for (const name of sqlNames) {
      const destination = join(root, 'deployment/babal', name);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(join(sqlRoot, name), destination);
    }
    await generate();
    const first = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(first) as Manifest;
    const names = manifest.migrations.map(({ path }) => path);
    const expectedPaths = sqlNames
      .filter((name) => name !== 'mariadb-reset-empty-import.sql' && !orderRefundOptIn.has(name) && !ownerAppliedMigrations.includes(name))
      .map((name) => 'deployment/babal/' + name);

    await t.test('the two optional price checks match the reviewed SQL and stay separate from automatic updates', async () => {
      for (const [path, digest] of priceAdditionUpgrades) {
        assert.ok(!names.includes(path), path);
        assert.equal(createHash('sha256').update(await readFile(join(root, path))).digest('hex'), digest, path);
      }
    });

    await t.test(
      'each companion is included exactly once with its actual hash and usage',
      async () => {
        assert.deepEqual(
          [...names, ...priceAdditionUpgrades.keys()].sort(),
          expectedPaths,
          'Every historical non-reset SQL file must be discoverable for release preparation',
        );
        assert.equal(
          new Set(names).size,
          names.length,
          'Duplicate migrations are unsafe',
        );
        assert.equal(names[0], 'deployment/babal/mariadb-schema.sql');
        assert.equal(
          names.includes('deployment/babal/mariadb-reset-empty-import.sql'),
          false,
        );
        for (const migration of manifest.migrations) {
          assert.equal(
            migration.usage,
            // Defaults activate only a fresh database, never a populated upgrade.
            ['deployment/babal/mariadb-schema.sql', 'deployment/babal/mariadb-fresh-bootstrap-defaults.sql'].includes(migration.path)
              ? 'empty-database-only'
              : 'additive-maintenance',
            migration.path,
          );
          const sql = await readFile(join(root, migration.path));
          assert.equal(
            migration.sha256,
            createHash('sha256').update(sql).digest('hex'),
            migration.path,
          );
        }
      },
    );

    await t.test('owner-applied SQL is retained without adding it to automated release maintenance', async () => {
      for (const name of ownerAppliedMigrations) {
        assert.ok(sqlNames.includes(name), `${name} must be available for the owner`);
        assert.ok(!names.includes('deployment/babal/' + name), `${name} requires owner application`);
      }
      const entries = manifest.ownerAppliedMigrations;
      assert.deepEqual(entries.map(entry => entry.path), ownerAppliedMigrations.map(name => 'deployment/babal/' + name));
      const tracked = JSON.parse(await readFile(new URL('../deployment/babal/release-manifest.json', import.meta.url), 'utf8'));
      assert.deepEqual(tracked.ownerAppliedMigrations, entries);
      const required = [
        { first_cod_reviews: ['hold_source'], users: ['cod_confirmation_required'] },
        { shipping_jobs: ['delivery_failure_reason'] },
        { seller_staff_notes: ['id', 'seller_id', 'author_user_id', 'body', 'created_at', 'pinned'] },
        { order_cancellation_events: ['cause'], order_cancellation_reviews: ['cause'] },
        { products: ['packed_weight_grams'], seller_parcel_weights: ['order_id', 'seller_id', 'weight_grams', 'item_count', 'recorded_by', 'request_id', 'recorded_at'] },
        { occasion_discovery: ['occasion_id', 'group_name', 'group_sort_order', 'season_starts_at', 'season_ends_at'] },
        { occasion_media: ['id', 'occasion_id', 'object_key', 'original_name', 'mime_type', 'size_bytes', 'width', 'height', 'content_hash', 'created_by', 'request_id', 'created_at'],
          occasion_image_assignments: ['occasion_id', 'media_id', 'updated_by', 'updated_at'] },
        { delivery_partners: ['id', 'name', 'status', 'booking_mode', 'collects_cod', 'tracking_pattern', 'default_slot', 'revision', 'created_at', 'updated_at'],
          shipping_parcels: ['delivery_partner_id'] },
        {
          ncm_partner_settings: ['partner_id', 'connection_fingerprint', 'assigned_branches_json', 'branches_json', 'branches_checked_at', 'refresh_started_at', 'connected_at', 'delivery_type', 'package_name', 'revision', 'updated_at', 'last_check_at', 'check_started_at'],
          ncm_pickup_branches: ['pickup_address_id', 'partner_id', 'address_updated_at', 'branch', 'updated_at'],
          ncm_bookings: ['job_id', 'partner_id', 'actor_id', 'vendor_reference', 'ncm_order_id', 'state', 'request_id', 'started_at', 'updated_at', 'response_json', 'label_json', 'cod_reported_paisa', 'delivery_charge_paisa', 'return_charge_paisa', 'last_status'],
          ncm_api_daily_usage: ['usage_day', 'bucket', 'used'],
          ncm_webhook_events: ['id', 'kind', 'event', 'payload_json', 'received_at', 'processed_at', 'attempts', 'next_attempt_at', 'claimed_at'],
          ncm_courier_notes: ['ncm_order_id', 'comment_id', 'job_id', 'kind', 'comment', 'created_at'],
        },
        { fonepay_checkout_intents: ['order_id', 'payment_id', 'terminal_id', 'reference_label', 'qr_requested_at', 'qr_blocked_at', 'qr_payload', 'qr_display_name', 'trace_id', 'captured_at'] },
        {},
        {
          manual_payment_replacements: ['original_order_id', 'replacement_order_id', 'receipt_id', 'claim_id', 'actor_id', 'created_at'],
          manual_payment_windows: ['strict_cutoff_at'],
        },
        {},
        { shop_invoice_counter: ['id', 'last_number'] },
        {
          company_sale_permits: ['id', 'seller_id', 'owner_id', 'product_id', 'offer_id', 'offer_version_id', 'public_version_id',
            'buyer_id', 'financial_scope_id', 'approved_by', 'approved_at', 'expires_at', 'evidence_reference', 'evidence_digest', 'request_id'],
          company_sale_revocations: ['permit_id', 'revoked_by', 'revoked_at', 'reason'],
          company_sale_lines: ['permit_id', 'order_id', 'order_item_id', 'created_at'],
        },
        {
          company_sale_replacements: ['permit_id', 'original_order_id', 'approved_by', 'approved_at', 'evidence_reference', 'evidence_digest', 'request_id'],
          company_sale_lines: ['attempt'],
        },
        {},
      ];
      for (const [index, entry] of entries.entries()) {
        assert.equal(entry.usage, 'owner-applied');
        assert.equal(entry.requiresWriterPause, [0, 9, 10, 11, 12, 13, 14, 15, 16].includes(index));
        const slug = ownerAppliedMigrations[index].slice('mariadb-'.length).replaceAll('-', '_');
        assert.equal(entry.d1.path, 'drizzle/0' + (index >= 12 ? 165 + index : 164 + index) + '_' + slug);
        for (const { path, sha256 } of [entry, entry.d1]) {
          const bytes = await readFile(join(root, path));
          assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'), path);
        }
        assert.equal(Object.keys(entry.requiredChecks).length, [2, 1, 0, 2, 1, 1, 4, 6, 15, 2, 0, 2, 0, 2, 4, 3, 0][index]);
        assert.deepEqual(Object.keys(entry.requiredExactTriggerDefinitions), Object.keys(entry.requiredTriggerShapes));
        if (entry.path === 'deployment/babal/mariadb-single-super-admin-reviews.sql') {
          // The final three triggers share one DELIMITER block. MariaDB records
          // each action separately, without the terminator or any later action.
          const sql = await readFile(join(root, entry.path), 'utf8');
          const triggers = sql.split(/^CREATE OR REPLACE TRIGGER /m).slice(1);
          assert.equal(triggers.length, 43);
          assert.equal(Object.keys(entry.requiredExactTriggerDefinitions).length, triggers.length);
          for (const trigger of triggers) {
            const name = trigger.split(' ')[0];
            const start = trigger.indexOf('BEGIN');
            const end = trigger.indexOf('END$$');
            assert.ok(start > 0 && end > start, name);
            if (name === 'refund_execution_packet_required')
              assert.ok(trigger.slice(0, start).endsWith('FOR EACH ROW FOLLOWS refunds_single_sa_update '));
            if (name === 'refunds_single_sa_update')
              assert.ok(trigger.slice(0, start).endsWith('FOR EACH ROW PRECEDES refund_execution_packet_required '));
            const expected = trigger.slice(start, end + 3);
            assert.equal(entry.requiredExactTriggerDefinitions[name], expected, name);
          }
        }
        if (index === 0) {
          assert.deepEqual(entry.requiredChecks, {
            'first_cod_reviews.chk_first_cod_hold_source': "HEX(hold_source) IN (HEX('first_order'), HEX('customer_flag'))",
            'first_cod_reviews.chk_first_cod_hold_total': "total_paisa BETWEEN 0 AND 9007199254740991 AND (hold_source='customer_flag' OR total_paisa>=500000)",
          });
          const sql = await readFile(join(root, entry.path), 'utf8');
          const body = sql.slice(sql.indexOf('FOR EACH ROW ') + 'FOR EACH ROW '.length, sql.indexOf('END$$') + 3);
          assert.equal(entry.requiredExactTriggerDefinitions.first_cod_review_immutable, body);
        }
        if (entry.path === 'deployment/babal/mariadb-ncm-api.sql') {
          assert.deepEqual(entry.requiredUniqueIndexes, {
            'ncm_partner_settings.PRIMARY': ['partner_id'],
            'ncm_pickup_branches.PRIMARY': ['pickup_address_id'],
            'ncm_bookings.PRIMARY': ['job_id'],
            'ncm_bookings.idx_ncm_booking_reference': ['vendor_reference'],
            'ncm_bookings.idx_ncm_booking_order': ['ncm_order_id'],
            'ncm_bookings.idx_ncm_booking_request': ['request_id'],
            'ncm_api_daily_usage.PRIMARY': ['usage_day', 'bucket'],
            'ncm_webhook_events.PRIMARY': ['id'],
            'ncm_courier_notes.PRIMARY': ['ncm_order_id', 'comment_id'],
          });
          assert.equal(entry.requiredChecks['ncm_bookings.ncm_booking_state'], "state IN ('booking','needs_review','rejected','booked')");
          assert.equal(entry.requiredChecks['ncm_api_daily_usage.ncm_usage_bucket'], "bucket IN ('create','view')");
          assert.equal(entry.requiredChecks['ncm_api_daily_usage.ncm_usage_nonnegative'], 'used>=0');
          assert.equal(entry.requiredChecks['ncm_webhook_events.ncm_webhook_kind'], "kind IN ('delivery','comments')");
          assert.equal(entry.requiredChecks['ncm_courier_notes.ncm_note_kind'], "kind IN ('Info','Action')");
        }
        assert.deepEqual(entry.requiredTables, required[index]);
        if (index === 10) {
          assert.deepEqual(entry.requiredTriggerShapes, {
            parcel_cash_records_single_sa_insert: { timing: 'BEFORE', event: 'INSERT', table: 'parcel_cash_records' },
            parcel_cash_records_single_sa_update: { timing: 'BEFORE', event: 'UPDATE', table: 'parcel_cash_records' },
            managed_live_payout_independent_actor: { timing: 'BEFORE', event: 'INSERT', table: 'managed_payouts' },
            managed_live_allocation_retained_interest: { timing: 'BEFORE', event: 'INSERT', table: 'managed_payout_allocations' },
            managed_live_allocation_original_parties: { timing: 'BEFORE', event: 'INSERT', table: 'managed_payout_allocations' },
            managed_live_packet_prepare_parties: { timing: 'BEFORE', event: 'INSERT', table: 'payout_transfer_packets' },
            ...Object.fromEntries(['approved', 'processing', 'uncertain', 'paid', 'failed', 'void'].map(state => [
              'managed_live_packet_' + state + '_parties', { timing: 'BEFORE', event: 'UPDATE', table: 'payout_transfer_packets' },
            ])),
          });
          continue;
        }
        if (index === 16) {
          assert.equal(Object.keys(entry.requiredTriggerShapes).length, 43);
          assert.ok(entry.requiredTriggerShapes.availability_event_source);
          for(const [kind,table] of [['registered','payouts'],['managed','managed_payouts'],['fixed','managed_supplier_payments']]){
            const key=kind+'_actual_execution_packet';
            assert.deepEqual(entry.requiredTriggerShapes[key],{timing:'BEFORE',event:'UPDATE',table});
            const rule=entry.requiredExactTriggerDefinitions[key];
            for(const check of ['job.payouts','shop.user_id<>u.id','p.amount_paisa=NEW.amount_paisa','p.state=NEW.status','p.recorded_by']){
              assert.ok(rule.includes(check),check);
            }
          }
          assert.ok(entry.requiredExactTriggerDefinitions.registered_actual_execution_packet.includes('sale.customer_id=u.id'));
          for (const name of ['payouts_single_sa_update', 'managed_payouts_single_sa_insert', 'managed_live_payout_independent_actor']) {
            const sql = entry.requiredExactTriggerDefinitions[name];
            for (const clause of ['job.payouts', 's.user_id<>u.id', "HEX(u.status)=HEX('active')"]) assert.ok(sql.includes(clause), name);
          }
          const approval = entry.requiredExactTriggerDefinitions.payouts_single_sa_update;
          for (const clause of ["p.state='approved'", 'p.amount_paisa=NEW.amount_paisa', 'sale.customer_id=u.id'])
            assert.ok(approval.includes(clause), clause);
          for(const event of ['INSERT','UPDATE']){
            const name='refunds_single_sa_'+event.toLowerCase();
            assert.deepEqual(entry.requiredTriggerShapes[name],{timing:'BEFORE',event,table:'refunds'});
            const sql=entry.requiredExactTriggerDefinitions[name];
            assert.doesNotMatch(sql,/CREATE OR REPLACE TRIGGER|DELIMITER|\$\$/i);
            for(const required of ['job.refunds','source_order.customer_id<>u.id','rr.requested_by=u.id','shop.user_id=u.id'])
              assert.ok(sql.includes(required),required);
          }
          assert.deepEqual(entry.requiredTriggerShapes.refund_execution_packet_required, { timing:'BEFORE', event:'UPDATE', table:'refunds' });
          const paymentRule=entry.requiredExactTriggerDefinitions.refund_execution_packet_required;
          assert.match(paymentRule,/job\.refunds/);
          assert.match(paymentRule,/transaction_identity_hash IS NOT NULL/);
          assert.match(paymentRule,/o\.customer_id<>u\.id/);
          assert.equal(entry.requiredTriggerShapes.managed_supply_records_own_insert.event, 'INSERT');
          assert.equal(entry.requiredTriggerShapes.seller_route_transition_applications_own_update.event, 'UPDATE');
          for(const sql of Object.values(entry.requiredExactTriggerDefinitions))assert.match(String(sql),/super_admin/);
          continue;
        }
        if (index === 15) {
          assert.deepEqual(entry.requiredUniqueIndexes, {
            'company_sale_lines.PRIMARY': ['permit_id', 'attempt'],
            'company_sale_replacements.PRIMARY': ['permit_id'],
            'company_sale_replacements.company_replacement_order': ['original_order_id'],
            'company_sale_replacements.company_replacement_request': ['request_id'],
          });
          assert.equal(entry.requiredChecks['company_sale_lines.company_sale_attempt'], 'attempt IN (1,2)');
          assert.deepEqual(entry.requiredTriggerShapes, {
            company_sale_replacement_source: { timing: 'BEFORE', event: 'INSERT', table: 'company_sale_replacements' },
            company_sale_replacement_update: { timing: 'BEFORE', event: 'UPDATE', table: 'company_sale_replacements' },
            company_sale_replacement_delete: { timing: 'BEFORE', event: 'DELETE', table: 'company_sale_replacements' },
            company_sale_line_source: { timing: 'BEFORE', event: 'INSERT', table: 'company_sale_lines' },
          });
          continue;
        }
        if (index === 14) {
          assert.deepEqual(entry.requiredUniqueIndexes, {
            'company_sale_permits.PRIMARY': ['id'],
            'company_sale_permits.company_sale_product': ['product_id'],
            'company_sale_permits.company_sale_request': ['request_id'],
            'company_sale_revocations.PRIMARY': ['permit_id'],
            'company_sale_lines.PRIMARY': ['permit_id'],
            'company_sale_lines.company_sale_order': ['order_id'],
            'company_sale_lines.company_sale_item': ['order_item_id'],
          });
          assert.equal(Object.keys(entry.requiredTriggerShapes).length, 21);
          for (const name of ['company_sale_permit_source', 'company_sale_line_source', 'company_sale_exact_item',
            'order_items_require_available_inventory', 'managed_live_invoice_original_source', 'order_item_pricing_snapshot_insert']) {
            assert.equal(entry.requiredTriggerShapes[name].event, 'INSERT');
          }
          continue;
        }
        if (index === 13) {
          assert.deepEqual(entry.requiredTriggerShapes, {
            managed_live_financial_scope_actor: { timing: 'BEFORE', event: 'INSERT', table: 'managed_live_financial_scopes' },
            shop_invoice_next: { timing: 'BEFORE', event: 'UPDATE', table: 'shop_invoice_counter' },
            shop_invoice_retain: { timing: 'BEFORE', event: 'DELETE', table: 'shop_invoice_counter' },
            managed_live_invoice_original_source: { timing: 'BEFORE', event: 'INSERT', table: 'managed_invoice_groups' },
          });
          continue;
        }
        if (index === 12) {
          assert.deepEqual(entry.requiredTriggerShapes, {
            managed_live_clearance_original: { timing: 'BEFORE', event: 'INSERT', table: 'managed_live_clearances' },
            managed_live_activation_participation: { timing: 'BEFORE', event: 'INSERT', table: 'managed_live_activation_decisions' },
            order_items_require_available_inventory: { timing: 'BEFORE', event: 'INSERT', table: 'order_items' },
          });
          continue;
        }
        if (index === 11) {
          assert.deepEqual(entry.requiredTriggerShapes, {
            manual_window_strict_cutoff_immutable: { timing: 'BEFORE', event: 'UPDATE', table: 'manual_payment_windows' },
            manual_allocation_buyer_deadline: { timing: 'BEFORE', event: 'INSERT', table: 'manual_payment_allocations' },
            manual_payment_replacement_immutable: { timing: 'BEFORE', event: 'UPDATE', table: 'manual_payment_replacements' },
            manual_payment_replacement_retained: { timing: 'BEFORE', event: 'DELETE', table: 'manual_payment_replacements' },
          });
          continue;
        }
        assert.deepEqual(entry.requiredTriggerShapes, index === 0 ? {
          first_cod_review_immutable: { timing: 'BEFORE', event: 'UPDATE', table: 'first_cod_reviews' },
        } : {});
      }
    });

    await t.test('prerequisites precede their companions', () => {
      for (const [before, after] of [
        ['mariadb-form-catalog.sql', 'mariadb-feedback-delivery-jobs.sql'],
        ['mariadb-form-catalog.sql', 'mariadb-promo-codes.sql'],
        ['mariadb-form-catalog.sql', 'mariadb-loyalty-points.sql'],
        [
          'mariadb-first-cod-review.sql',
          'mariadb-first-cod-evidence-guards.sql',
        ],
      ]) {
        const beforeIndex = names.indexOf('deployment/babal/' + before);
        const afterIndex = names.indexOf('deployment/babal/' + after);
        assert.ok(
          beforeIndex >= 0 && afterIndex >= 0 && beforeIndex < afterIndex,
          `${before} must precede ${after}`,
        );
      }
    });

    await t.test(
      'form, privacy, contact, and COD readiness objects are discoverable',
      () => {
        const columns: Record<string, string[]> = {
          marketplace_fee_waiver_control: ['id', 'revision'],
          marketplace_fee_waiver_campaigns: ['id', 'revision', 'created_at', 'updated_at'],
          marketplace_fee_waiver_revisions: ['campaign_id', 'revision', 'state', 'name', 'description', 'starts_at', 'ends_at', 'created_by', 'request_id', 'created_at'],
          marketplace_fee_waiver_requests: ['request_id', 'actor_id', 'auth_subject', 'command_json', 'response_json', 'created_at'],
          order_item_marketplace_fees: ['order_item_id', 'standard_bps', 'base_paisa', 'standard_paisa', 'waived_paisa', 'net_paisa', 'campaign_id', 'campaign_revision', 'created_at'],
          loyalty_config: ['scheduled_revision', 'scheduled_for', 'scheduled_unpause'],
          loyalty_revisions: ['weekly_points_json', 'grace_enabled'],
          loyalty_daily_claims: ['cycle_day', 'cycle_number', 'grace_used', 'grace_applied', 'cycle_reset_reason'],
          managed_maker_application_details: ['agreement_language', 'agreement_form_version_id'],
          seller_participation_profiles: ['accepted_managed_detail_id'],
          managed_commercial_snapshots: ['accepted_managed_detail_id', 'maker_name_snapshot', 'company_store_name_snapshot', 'company_legal_name_snapshot'],
          seller_route_transition_applications: ['registered_terms_snapshot_json'],
          managed_payout_allocations: ['payout_id', 'entitlement_id', 'amount_paisa', 'disposition', 'created_at', 'terminal_at', 'request_id', 'actor_id', 'reserved_entitlement_key'],
          form_config_versions: [
            'id',
            'form_id',
            'config_json',
            'status',
            'published_by',
          ],
          form_answer_sets: [
            'id',
            'config_version_id',
            'subject_id',
            'actor_id',
            'answers_json',
          ],
          data_rights_legal_holds: [
            'user_id',
            'reason',
            'placed_at',
            'released_at',
          ],
          address_answer_owner_tombstones: [
            'address_id',
            'user_id',
            'deletion_request_id',
            'deleted_at',
          ],
          feedback_delivery_jobs: [
            'request_id',
            'config_version_id',
            'feedback_json',
            'status',
            'lease_token',
          ],
          account_email_verifications: ['user_id', 'email', 'verified_at'],
          account_phone_verifications: ['user_id', 'phone', 'verified_at'],
          account_contact_challenges: [
            'token_hash',
            'user_id',
            'channel',
            'code_hash',
            'consumed_at',
          ],
          local_contact_captures: [
            'token_hash',
            'user_id',
            'channel',
            'simulation_label',
          ],
          first_cod_reviews: [
            'order_id',
            'customer_id',
            'total_paisa',
            'status',
            'confirmed_by',
            'reason',
            'request_id',
          ],
        };
        for (const [table, requiredColumns] of Object.entries(columns)) {
          assert.ok(
            table in manifest.requiredTables,
            `${table} must be discoverable`,
          );
          for (const column of requiredColumns) {
            assert.ok(
              manifest.requiredTables[table].includes(column),
              `${table}.${column}`,
            );
          }
        }
        for (const trigger of [
          'loyalty_schedule_insert_guard', 'loyalty_schedule_update_guard', 'loyalty_schedule_claim_guard',
          'managed_allocation_preserve_identity', 'managed_allocation_no_delete',
          'managed_payout_preserve_identity', 'managed_payout_no_delete', 'managed_payout_preserve_terminal',
          'managed_legacy_payout_link_no_update', 'managed_legacy_payout_link_no_delete',
          'trg_form_config_versions_published_update',
          'trg_form_config_versions_published_delete',
          'account_phone_change_revoke',
          'account_email_change_revoke',
          'first_cod_review_immutable',
          'first_cod_review_confirm_active',
          'first_cod_audit_no_update',
          'first_cod_audit_no_delete',
          'first_cod_orders_insert',
          'first_cod_items_insert',
          'first_cod_jobs_insert',
          'first_cod_parcels_insert',
          'first_cod_delivery_insert',
          'first_cod_shipments_insert',
          'first_cod_orders_update',
          'first_cod_items_update',
          'first_cod_jobs_update',
          'first_cod_parcels_update',
          'first_cod_delivery_update',
          'first_cod_shipments_update',
          'first_cod_evidence_complete_insert',
          'first_cod_evidence_complete_update',
          'first_cod_review_no_delete',
        ]) {
          assert.ok(
            trigger in manifest.requiredTriggers,
            `${trigger} must be discoverable`,
          );
        }
        assert.equal('IF' in manifest.requiredTriggers, false);
      },
    );

    await t.test(
      'fixed release input yields byte-identical repeated output',
      async () => {
        assert.equal(manifest.release, release);
        await generate();
        assert.equal(await readFile(manifestPath, 'utf8'), first);
      },
    );
  } finally {
    const fixtureRelative = relative(resolve(tmpdir()), resolve(root));
    assert.ok(
      fixtureRelative &&
        !fixtureRelative.startsWith('..') &&
        !fixtureRelative.includes(':'),
    );
    await rm(root, { recursive: true, force: true });
  }
});
