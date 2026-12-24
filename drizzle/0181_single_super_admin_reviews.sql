-- Local SQLite only. Run on an isolated copy with foreign keys disabled outside the transaction.
-- Copy every column verbatim. Reject any count, content or reference difference before acceptance.
CREATE TABLE managed_supply_records_0181 (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES seller_profiles(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity_proposed INTEGER NOT NULL CHECK(quantity_proposed>0),
  quantity_accepted INTEGER CHECK(quantity_accepted IS NULL OR quantity_accepted>=0),
  agreed_unit_paisa INTEGER NOT NULL CHECK(agreed_unit_paisa>0),
  accepted_total_paisa INTEGER CHECK(accepted_total_paisa IS NULL OR accepted_total_paisa>=0),
  status TEXT NOT NULL CHECK(status IN ('proposed','accepted','rejected','cancelled')),
  possession_status TEXT NOT NULL CHECK(possession_status IN ('not_received','received','returned')),
  quality_status TEXT NOT NULL CHECK(quality_status IN ('not_inspected','accepted','rejected')),
  ownership_record_status TEXT NOT NULL CHECK(ownership_record_status IN ('not_recorded','simulated_terms_recorded')),
  risk_record_status TEXT NOT NULL CHECK(risk_record_status IN ('not_recorded','simulated_terms_recorded')),
  evidence_reference TEXT,
  agreement_version TEXT NOT NULL,
  agreement_language TEXT NOT NULL CHECK(agreement_language IN ('en','ne')),
  payout_beneficiary_reference TEXT NOT NULL,
  simulation_label TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decided_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  decision_reason TEXT,
  proposal_request_id TEXT NOT NULL UNIQUE,
  decision_request_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  CHECK(status<>'accepted' OR (quantity_accepted>0 AND accepted_total_paisa=quantity_accepted*agreed_unit_paisa AND possession_status='received' AND quality_status='accepted'))
);
--> statement-breakpoint
INSERT INTO managed_supply_records_0181 (id, seller_id, product_id, quantity_proposed, quantity_accepted, agreed_unit_paisa, accepted_total_paisa, status, possession_status, quality_status, ownership_record_status, risk_record_status, evidence_reference, agreement_version, agreement_language, payout_beneficiary_reference, simulation_label, created_by, decided_by, decision_reason, proposal_request_id, decision_request_id, created_at, decided_at) SELECT id, seller_id, product_id, quantity_proposed, quantity_accepted, agreed_unit_paisa, accepted_total_paisa, status, possession_status, quality_status, ownership_record_status, risk_record_status, evidence_reference, agreement_version, agreement_language, payout_beneficiary_reference, simulation_label, created_by, decided_by, decision_reason, proposal_request_id, decision_request_id, created_at, decided_at FROM managed_supply_records;
--> statement-breakpoint
DROP TABLE managed_supply_records;
--> statement-breakpoint
ALTER TABLE managed_supply_records_0181 RENAME TO managed_supply_records;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_managed_supply_seller_status ON managed_supply_records(seller_id,status,created_at);
--> statement-breakpoint
CREATE TABLE seller_route_transition_applications_0181 (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES seller_profiles(id) ON DELETE RESTRICT,
  from_route TEXT NOT NULL CHECK(from_route='managed_maker'),
  to_route TEXT NOT NULL CHECK(to_route='registered_seller'),
  status TEXT NOT NULL CHECK(status IN ('submitted','under_review','changes_requested','rejected','scheduled','applied','cancelled')),
  legal_name TEXT NOT NULL,
  registration_authority TEXT NOT NULL,
  registration_number TEXT NOT NULL,
  tax_mode TEXT NOT NULL CHECK(tax_mode IN ('PAN','VAT','BOTH')),
  tax_registration_number TEXT NOT NULL,
  evidence_references_json TEXT NOT NULL,
  agreement_version TEXT NOT NULL,
  agreement_language TEXT NOT NULL CHECK(agreement_language IN ('en','ne')),
  agreement_accepted_at INTEGER NOT NULL,
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  review_reason TEXT,
  effective_at INTEGER,
  applied_at INTEGER,
  request_id TEXT NOT NULL UNIQUE,
  decision_request_id TEXT UNIQUE,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  registered_terms_snapshot_json TEXT CHECK(registered_terms_snapshot_json IS NULL OR json_valid(registered_terms_snapshot_json))
);
--> statement-breakpoint
INSERT INTO seller_route_transition_applications_0181 (id, seller_id, from_route, to_route, status, legal_name, registration_authority, registration_number, tax_mode, tax_registration_number, evidence_references_json, agreement_version, agreement_language, agreement_accepted_at, requested_by, reviewed_by, review_reason, effective_at, applied_at, request_id, decision_request_id, version, created_at, updated_at, registered_terms_snapshot_json) SELECT id, seller_id, from_route, to_route, status, legal_name, registration_authority, registration_number, tax_mode, tax_registration_number, evidence_references_json, agreement_version, agreement_language, agreement_accepted_at, requested_by, reviewed_by, review_reason, effective_at, applied_at, request_id, decision_request_id, version, created_at, updated_at, registered_terms_snapshot_json FROM seller_route_transition_applications;
--> statement-breakpoint
DROP TABLE seller_route_transition_applications;
--> statement-breakpoint
ALTER TABLE seller_route_transition_applications_0181 RENAME TO seller_route_transition_applications;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_seller_route_transition_open ON seller_route_transition_applications(seller_id) WHERE status IN ('submitted','under_review','changes_requested','scheduled');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_seller_route_transition_due ON seller_route_transition_applications(status,effective_at);
--> statement-breakpoint
CREATE TRIGGER managed_supply_records_own_insert BEFORE INSERT ON managed_supply_records WHEN NEW.decided_by=NEW.created_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.decided_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) BEGIN SELECT RAISE(ABORT,'active_super_admin_required'); END;
--> statement-breakpoint
CREATE TRIGGER managed_supply_records_own_update BEFORE UPDATE ON managed_supply_records WHEN (NEW.decided_by IS NOT OLD.decided_by OR NEW.created_by IS NOT OLD.created_by) AND NEW.decided_by=NEW.created_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.decided_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) BEGIN SELECT RAISE(ABORT,'active_super_admin_required'); END;
--> statement-breakpoint
CREATE TRIGGER seller_route_transition_applications_own_insert BEFORE INSERT ON seller_route_transition_applications WHEN NEW.reviewed_by=NEW.requested_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.reviewed_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) BEGIN SELECT RAISE(ABORT,'active_super_admin_required'); END;
--> statement-breakpoint
CREATE TRIGGER seller_route_transition_applications_own_update BEFORE UPDATE ON seller_route_transition_applications WHEN (NEW.reviewed_by IS NOT OLD.reviewed_by OR NEW.requested_by IS NOT OLD.requested_by) AND NEW.reviewed_by=NEW.requested_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.reviewed_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) BEGIN SELECT RAISE(ABORT,'active_super_admin_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_calculation_current_reviewer;
--> statement-breakpoint
CREATE TRIGGER recovery_calculation_current_reviewer BEFORE INSERT ON seller_recovery_calculation_answers
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_calculation_reviews request
 JOIN seller_recovery_cases c ON c.id=request.case_id
 JOIN seller_profiles seller ON seller.id=c.seller_id
 JOIN users actor ON HEX(actor.id)=HEX(NEW.actor_id)
 JOIN user_roles role ON HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin')
 WHERE request.id=NEW.review_id AND request.case_id=NEW.case_id AND c.revision=NEW.case_revision AND HEX(actor.status)=HEX('active'))
BEGIN SELECT RAISE(ABORT,'recovery_calculation_current_reviewer_required'); END;
--> statement-breakpoint
DROP TRIGGER availability_event_source;
--> statement-breakpoint
CREATE TRIGGER availability_event_source BEFORE INSERT ON product_availability_events WHEN NEW.revision<>COALESCE((SELECT revision+1 FROM product_availability_states WHERE product_id=NEW.product_id),0)
 OR NEW.previous_event_id IS NOT (SELECT last_event_id FROM product_availability_states WHERE product_id=NEW.product_id)
 OR NEW.owner_paused<>CASE WHEN NEW.kind IN ('owner_pause','owner_stop') THEN 1 WHEN NEW.kind='owner_resume' THEN 0 ELSE COALESCE((SELECT owner_paused FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NEW.owner_withdrawn<>CASE WHEN NEW.kind='owner_stop' THEN 1 WHEN NEW.kind='owner_restore' THEN 0 ELSE COALESCE((SELECT owner_withdrawn FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NEW.staff_withdrawn<>CASE WHEN NEW.kind='staff_withdraw' THEN 1 WHEN NEW.kind='staff_restore' THEN 0 ELSE COALESCE((SELECT staff_withdrawn FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NOT EXISTS(SELECT 1 FROM users u JOIN products p ON p.id=NEW.product_id JOIN seller_profiles s ON s.id=p.seller_id WHERE u.id=NEW.actor_id AND u.status='active' AND ((NEW.kind LIKE 'owner_%' AND s.user_id=u.id AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('seller','customer'))) OR (NEW.kind IN ('staff_withdraw','staff_restore') AND HEX(u.id)=HEX(NEW.actor_id) AND HEX(u.status)=HEX('active')
  AND EXISTS(SELECT 1 FROM user_roles r WHERE HEX(r.user_id)=HEX(u.id)
    AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin') AND s.user_id<>u.id
      AND NOT EXISTS(SELECT 1 FROM product_publication_links l JOIN product_intake_drafts d ON d.id=l.draft_id
        WHERE l.product_id=p.id AND d.owner_id=u.id)
      AND EXISTS(SELECT 1 FROM staff_permission_profiles g WHERE HEX(g.user_id)=HEX(u.id)
        AND json_valid(g.permissions_json) AND json_type(g.permissions_json)='array' AND EXISTS(SELECT 1 FROM json_each(g.permissions_json) job WHERE job.value='job.products'))))))))
 OR (NEW.kind IN ('owner_resume','owner_restore','staff_restore') AND NOT EXISTS(SELECT 1 FROM product_publication_heads h JOIN products p ON p.id=h.product_id WHERE h.product_id=NEW.product_id AND h.current_version_id=NEW.public_version_id AND p.status='published'))
 OR (NEW.kind='owner_resume' AND (NEW.staff_withdrawn=1 OR NEW.owner_withdrawn=1)) BEGIN SELECT RAISE(ABORT,'availability_event_source'); END;
--> statement-breakpoint
DROP TRIGGER registered_actual_execution_packet;
--> statement-breakpoint
CREATE TRIGGER registered_actual_execution_packet BEFORE UPDATE ON payouts WHEN NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN users u ON u.id=NEW.processed_by JOIN user_roles r ON r.user_id=u.id WHERE p.registered_payout_id=NEW.id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND NOT EXISTS (SELECT 1 FROM payout_entries pe JOIN seller_ledger_entries e ON e.id=pe.ledger_entry_id
      JOIN order_items line ON line.id=e.order_item_id JOIN orders sale ON sale.id=line.order_id
      WHERE pe.payout_id=NEW.id AND pe.released_at IS NULL AND sale.customer_id=u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array' AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.payouts')))) AND (CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=u.id) BEGIN SELECT RAISE(ABORT,'payout_requires_actual_execution_packet'); END;
--> statement-breakpoint
DROP TRIGGER managed_actual_execution_packet;
--> statement-breakpoint
CREATE TRIGGER managed_actual_execution_packet BEFORE UPDATE ON managed_payouts WHEN NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN users u ON u.id=CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END JOIN user_roles r ON r.user_id=u.id WHERE p.managed_payout_id=NEW.id AND p.seller_id=NEW.seller_id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array' AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.payouts'))))) BEGIN SELECT RAISE(ABORT,'managed_payout_requires_actual_execution_packet'); END;
--> statement-breakpoint
DROP TRIGGER fixed_actual_execution_packet;
--> statement-breakpoint
CREATE TRIGGER fixed_actual_execution_packet BEFORE UPDATE ON managed_supplier_payments WHEN NEW.status<>OLD.status AND NEW.status IN('paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN managed_supplier_obligations o ON o.id=NEW.obligation_id JOIN users u ON u.id=p.recorded_by JOIN user_roles r ON r.user_id=u.id WHERE p.supplier_payment_id=NEW.id AND p.seller_id=o.seller_id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(p.recorded_by)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array' AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.payouts'))))) BEGIN SELECT RAISE(ABORT,'fixed_supplier_requires_actual_execution_packet'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_allocation_original_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_allocation_original_parties BEFORE INSERT ON managed_payout_allocations WHEN EXISTS(SELECT 1 FROM managed_payouts p JOIN managed_entitlements e ON e.id=NEW.entitlement_id JOIN managed_commercial_snapshots allocation_party ON allocation_party.id=e.snapshot_id WHERE p.id=NEW.payout_id AND p.record_kind='live' AND (allocation_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=allocation_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=allocation_party.live_activation_decision_id WHERE party_owner.id=allocation_party.seller_id AND ((party_owner.user_id=NEW.actor_id OR party_decision.owner_id=NEW.actor_id
       OR allocation_party.live_customer_id=NEW.actor_id OR party_order.customer_id=NEW.actor_id)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.actor_id) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_allocation_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_prepare_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_prepare_parties BEFORE INSERT ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.prepared_by OR party_decision.owner_id=NEW.prepared_by
       OR payout_party.live_customer_id=NEW.prepared_by OR party_order.customer_id=NEW.prepared_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.prepared_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_approved_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_approved_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='approved' AND (NEW.state<>OLD.state OR NEW.approved_by IS NOT OLD.approved_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.approved_by OR party_decision.owner_id=NEW.approved_by
       OR payout_party.live_customer_id=NEW.approved_by OR party_order.customer_id=NEW.approved_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.approved_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_processing_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_processing_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='processing' AND (NEW.state<>OLD.state OR NEW.started_by IS NOT OLD.started_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.started_by OR party_decision.owner_id=NEW.started_by
       OR payout_party.live_customer_id=NEW.started_by OR party_order.customer_id=NEW.started_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.started_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_uncertain_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_uncertain_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='uncertain' AND (NEW.state<>OLD.state OR NEW.recorded_by IS NOT OLD.recorded_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_paid_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_paid_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='paid' AND (NEW.state<>OLD.state OR NEW.recorded_by IS NOT OLD.recorded_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_failed_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_failed_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='failed' AND (NEW.state<>OLD.state OR NEW.recorded_by IS NOT OLD.recorded_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_packet_void_parties;
--> statement-breakpoint
CREATE TRIGGER managed_live_packet_void_parties BEFORE UPDATE ON payout_transfer_packets WHEN NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='void' AND (NEW.state<>OLD.state OR NEW.recorded_by IS NOT OLD.recorded_by) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))))) BEGIN SELECT RAISE(ABORT,'managed_live_packet_party_requires_independent_actor'); END;
--> statement-breakpoint

-- A delegated refund still requires the original payment, actor, exact amount and proof.
DROP TRIGGER refund_execution_packet_required;
--> statement-breakpoint
CREATE TRIGGER refund_execution_packet_required BEFORE UPDATE ON refunds WHEN NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM outgoing_payment_packets p JOIN refund_obligations o ON o.id=p.obligation_id JOIN users u ON u.id=NEW.processed_by JOIN user_roles role ON role.user_id=u.id
  WHERE o.source_kind='return_refund' AND o.source_id=NEW.id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa-NEW.wallet_credit_paisa-NEW.referral_discount_paisa-NEW.promo_discount_paisa
  AND u.status='active' AND (role.role='super_admin' OR (
    HEX(role.role)=HEX('admin') AND HEX(u.id)=HEX(NEW.processed_by)
    AND o.customer_id<>u.id
    AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
      WHERE line.order_id=o.order_id AND shop.user_id=u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.refunds')))) AND (CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=u.id
  AND (NEW.status<>'paid' OR p.amount_paisa=0 OR p.bank_at IS NOT NULL AND p.transaction_identity_hash IS NOT NULL AND length(p.evidence_reference)>=8))
 THEN RAISE(ABORT,'refund_requires_actual_execution_packet') END;
END;

--> statement-breakpoint
-- The same reviewer can approve a large refund only with the Refunds job and no personal interest, or as an active Super Admin.
DROP TRIGGER refunds_single_sa_insert;
--> statement-breakpoint
CREATE TRIGGER refunds_single_sa_insert BEFORE INSERT ON refunds FOR EACH ROW WHEN NEW.high_value_approved_by=NEW.approved_by AND NOT EXISTS(
      SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE HEX(u.id)=HEX(NEW.high_value_approved_by) AND HEX(u.status)=HEX('active') AND (
        HEX(r.role)=HEX('super_admin') OR (
          HEX(r.role)=HEX('admin') AND HEX(NEW.approved_by)=HEX(u.id)
          AND EXISTS (SELECT 1 FROM orders source_order WHERE source_order.id=NEW.order_id AND source_order.customer_id<>u.id)
          AND NOT EXISTS (SELECT 1 FROM return_requests rr WHERE rr.id=NEW.return_request_id AND rr.requested_by=u.id)
          AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
            WHERE line.order_id=NEW.order_id AND shop.user_id=u.id)
          AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
            AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array' AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.refunds')))))
 BEGIN SELECT RAISE(ABORT,'refunds_approval_requires_active_super_admin'); END;
--> statement-breakpoint
DROP TRIGGER refunds_single_sa_update;
--> statement-breakpoint
CREATE TRIGGER refunds_single_sa_update BEFORE UPDATE ON refunds FOR EACH ROW WHEN (NEW.high_value_approved_by IS NOT OLD.high_value_approved_by OR NEW.approved_by IS NOT OLD.approved_by OR (NEW.status='approved' AND OLD.status<>'approved')) AND NEW.high_value_approved_by=NEW.approved_by AND NOT EXISTS(
      SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE HEX(u.id)=HEX(NEW.high_value_approved_by) AND HEX(u.status)=HEX('active') AND (
        HEX(r.role)=HEX('super_admin') OR (
          HEX(r.role)=HEX('admin') AND HEX(NEW.approved_by)=HEX(u.id)
          AND EXISTS (SELECT 1 FROM orders source_order WHERE source_order.id=NEW.order_id AND source_order.customer_id<>u.id)
          AND NOT EXISTS (SELECT 1 FROM return_requests rr WHERE rr.id=NEW.return_request_id AND rr.requested_by=u.id)
          AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
            WHERE line.order_id=NEW.order_id AND shop.user_id=u.id)
          AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
            AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array' AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) job WHERE job.value='job.refunds')))))
 BEGIN SELECT RAISE(ABORT,'refunds_approval_requires_active_super_admin'); END;
--> statement-breakpoint
PRAGMA foreign_key_check;
