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
-- An active Super Admin may handle their own shop. Keep evidence and all other checks.
DROP TRIGGER cod_receipt_allocation_cap;
--> statement-breakpoint
CREATE TRIGGER cod_receipt_allocation_cap BEFORE INSERT ON cod_company_receipt_allocations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM manual_receipt_uses u JOIN company_money_receipts r ON r.id=u.receipt_id WHERE u.id=NEW.receipt_use_id AND u.kind='cod' AND u.target_id=NEW.shipping_job_id AND u.receipt_id=NEW.receipt_id AND u.amount_minor=NEW.amount_paisa AND u.state='allocated' AND r.status='verified' AND r.currency='NPR') OR NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
   WHERE HEX(u.id)=HEX(NEW.approved_by) AND HEX(u.status)=HEX('active')
   AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin')
     AND EXISTS(SELECT 1 FROM staff_permission_profiles grants
       WHERE HEX(grants.user_id)=HEX(u.id) AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array'
       AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) grant_item WHERE grant_item.value='job.cash'))
     AND EXISTS(SELECT 1 FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id
       JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
       WHERE j.id=NEW.shipping_job_id AND o.payment_mode='cod' AND s.user_id<>u.id
         AND (o.customer_id IS NULL OR o.customer_id<>u.id)
         AND (p.rider_user_id IS NULL OR p.rider_user_id<>u.id)) AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict
       WHERE conflict.receipt_id=NEW.receipt_id AND conflict.user_id=u.id)
     AND NOT EXISTS(SELECT 1 FROM parcel_cash_records claimed
       WHERE claimed.id=NEW.cash_record_id AND claimed.rider_user_id=u.id)))) THEN RAISE(ABORT,'cod_actual_receipt_required') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM shipping_parcels p WHERE p.shipping_job_id=NEW.shipping_job_id AND NEW.amount_paisa+COALESCE((SELECT SUM(a.amount_paisa) FROM cod_company_receipt_allocations a WHERE a.shipping_job_id=p.shipping_job_id),0)+COALESCE((SELECT SUM(d.amount_paisa) FROM cod_approved_deductions d WHERE d.shipping_job_id=p.shipping_job_id),0)<=p.collected_paisa) THEN RAISE(ABORT,'cod_collection_allocation_exceeded') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM parcel_cash_records c WHERE c.id=NEW.cash_record_id AND (c.shipping_job_id<>NEW.shipping_job_id OR c.kind<>'remittance' OR c.status NOT IN('pending','posted') OR NEW.amount_paisa+COALESCE((SELECT SUM(a.amount_paisa) FROM cod_company_receipt_allocations a WHERE a.cash_record_id=c.id),0)>c.amount_paisa)) THEN RAISE(ABORT,'cod_claim_allocation_changed') END;
END;
--> statement-breakpoint
DROP TRIGGER cod_deduction_cap;
--> statement-breakpoint
CREATE TRIGGER cod_deduction_cap BEFORE INSERT ON cod_approved_deductions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM parcel_courier_costs c WHERE c.id=NEW.courier_cost_id AND c.shipping_job_id=NEW.shipping_job_id AND NEW.amount_paisa+COALESCE((SELECT SUM(d.amount_paisa) FROM cod_approved_deductions d WHERE d.courier_cost_id=c.id),0)<=c.amount_paisa) OR NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
   WHERE HEX(u.id)=HEX(NEW.approved_by) AND HEX(u.status)=HEX('active')
   AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin')
     AND EXISTS(SELECT 1 FROM staff_permission_profiles grants
       WHERE HEX(grants.user_id)=HEX(u.id) AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array'
       AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) grant_item WHERE grant_item.value='job.cash'))
     AND EXISTS(SELECT 1 FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id
       JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
       WHERE j.id=NEW.shipping_job_id AND o.payment_mode='cod' AND s.user_id<>u.id
         AND (o.customer_id IS NULL OR o.customer_id<>u.id)
         AND (p.rider_user_id IS NULL OR p.rider_user_id<>u.id))))) OR COALESCE(json_extract(NEW.party_allocation_json,'$.party'),'')<>'company' THEN RAISE(ABORT,'cod_authorized_company_cost_required') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM shipping_parcels p WHERE p.shipping_job_id=NEW.shipping_job_id AND NEW.amount_paisa+COALESCE((SELECT SUM(a.amount_paisa) FROM cod_company_receipt_allocations a WHERE a.shipping_job_id=p.shipping_job_id),0)+COALESCE((SELECT SUM(d.amount_paisa) FROM cod_approved_deductions d WHERE d.shipping_job_id=p.shipping_job_id),0)<=p.collected_paisa) THEN RAISE(ABORT,'cod_collection_allocation_exceeded') END;
END;
--> statement-breakpoint
DROP TRIGGER parcel_cash_records_single_sa_insert;
--> statement-breakpoint
CREATE TRIGGER parcel_cash_records_single_sa_insert BEFORE INSERT ON parcel_cash_records FOR EACH ROW WHEN (NEW.kind='remittance' AND NEW.status='posted' AND (NEW.approved_by IS NULL OR ((NEW.approved_by=NEW.created_by OR NEW.approved_by=NEW.rider_user_id) AND NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
   WHERE HEX(u.id)=HEX(NEW.approved_by) AND HEX(u.status)=HEX('active')
   AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin')
     AND EXISTS(SELECT 1 FROM staff_permission_profiles grants
       WHERE HEX(grants.user_id)=HEX(u.id) AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array'
       AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) grant_item WHERE grant_item.value='job.cash'))
     AND EXISTS(SELECT 1 FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id
       JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
       WHERE j.id=NEW.shipping_job_id AND o.payment_mode='cod' AND s.user_id<>u.id
         AND (o.customer_id IS NULL OR o.customer_id<>u.id)
         AND (p.rider_user_id IS NULL OR p.rider_user_id<>u.id))
     AND (NEW.rider_user_id IS NULL OR NEW.rider_user_id<>u.id)
     AND EXISTS(SELECT 1 FROM cod_company_receipt_allocations a
       WHERE a.cash_record_id=NEW.id AND a.shipping_job_id=NEW.shipping_job_id
         AND a.approved_by=u.id AND a.amount_paisa=NEW.amount_paisa
         AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict
           WHERE conflict.receipt_id=a.receipt_id AND conflict.user_id=u.id)))))))) BEGIN SELECT RAISE(ABORT,'parcel_cash_records_approval_requires_active_super_admin'); END;
--> statement-breakpoint
DROP TRIGGER parcel_cash_records_single_sa_update;
--> statement-breakpoint
CREATE TRIGGER parcel_cash_records_single_sa_update BEFORE UPDATE ON parcel_cash_records FOR EACH ROW WHEN (NEW.kind='remittance' AND NEW.status='posted' AND (NEW.approved_by IS NULL OR ((NEW.approved_by=NEW.created_by OR NEW.approved_by=NEW.rider_user_id) AND NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
   WHERE HEX(u.id)=HEX(NEW.approved_by) AND HEX(u.status)=HEX('active')
   AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin')
     AND EXISTS(SELECT 1 FROM staff_permission_profiles grants
       WHERE HEX(grants.user_id)=HEX(u.id) AND json_valid(grants.permissions_json) AND json_type(grants.permissions_json)='array'
       AND EXISTS (SELECT 1 FROM json_each(grants.permissions_json) grant_item WHERE grant_item.value='job.cash'))
     AND EXISTS(SELECT 1 FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id
       JOIN orders o ON o.id=j.order_id JOIN seller_profiles s ON s.id=j.seller_id
       WHERE j.id=NEW.shipping_job_id AND o.payment_mode='cod' AND s.user_id<>u.id
         AND (o.customer_id IS NULL OR o.customer_id<>u.id)
         AND (p.rider_user_id IS NULL OR p.rider_user_id<>u.id))
     AND (NEW.rider_user_id IS NULL OR NEW.rider_user_id<>u.id)
     AND EXISTS(SELECT 1 FROM cod_company_receipt_allocations a
       WHERE a.cash_record_id=NEW.id AND a.shipping_job_id=NEW.shipping_job_id
         AND a.approved_by=u.id AND a.amount_paisa=NEW.amount_paisa
         AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict
           WHERE conflict.receipt_id=a.receipt_id AND conflict.user_id=u.id)))))))) BEGIN SELECT RAISE(ABORT,'parcel_cash_records_approval_requires_active_super_admin'); END;
--> statement-breakpoint
DROP TRIGGER managed_clearance_upload_source;
--> statement-breakpoint
CREATE TRIGGER managed_clearance_upload_source BEFORE INSERT ON managed_clearance_evidence_intents
WHEN NOT (EXISTS(SELECT 1 FROM seller_profiles seller JOIN users owner ON owner.id=seller.user_id JOIN users actor ON actor.id=NEW.uploaded_by JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
   WHERE seller.id=NEW.seller_id AND owner.status='active' AND EXISTS(SELECT 1 FROM user_roles owner_access WHERE owner_access.user_id=owner.id AND owner_access.role='customer') AND actor.status='active'
  AND HEX(actor.id)=HEX(NEW.uploaded_by) AND HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active'))) OR NEW.object_key<>'private/managed-clearance-evidence/'||NEW.id
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER managed_clearance_retained_file_source;
--> statement-breakpoint
CREATE TRIGGER managed_clearance_retained_file_source BEFORE INSERT ON managed_clearance_evidence_files
WHEN NOT EXISTS(SELECT 1 FROM managed_clearance_evidence_intents intent WHERE intent.id=NEW.id AND EXISTS(SELECT 1 FROM seller_profiles seller JOIN users owner ON owner.id=seller.user_id JOIN users actor ON actor.id=intent.uploaded_by JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
   WHERE seller.id=intent.seller_id AND owner.status='active' AND EXISTS(SELECT 1 FROM user_roles owner_access WHERE owner_access.user_id=owner.id AND owner_access.role='customer') AND actor.status='active'
  AND HEX(actor.id)=HEX(intent.uploaded_by) AND HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active')))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_clearance_actor;
--> statement-breakpoint
CREATE TRIGGER managed_live_clearance_actor BEFORE INSERT ON managed_live_clearances
WHEN NOT (EXISTS(SELECT 1 FROM seller_profiles seller JOIN users owner ON owner.id=seller.user_id JOIN users actor ON actor.id=NEW.reviewed_by JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
   WHERE seller.id=NEW.seller_id AND owner.status='active' AND EXISTS(SELECT 1 FROM user_roles owner_access WHERE owner_access.user_id=owner.id AND owner_access.role='customer') AND actor.status='active'
  AND HEX(actor.id)=HEX(NEW.reviewed_by) AND HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active')))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_clearance_revocation;
--> statement-breakpoint
CREATE TRIGGER managed_live_clearance_revocation BEFORE UPDATE ON managed_live_clearances
WHEN NEW.id IS NOT OLD.id OR NEW.seller_id IS NOT OLD.seller_id OR NEW.owner_id IS NOT OLD.owner_id OR NEW.model IS NOT OLD.model OR NEW.material_scope_digest IS NOT OLD.material_scope_digest OR NEW.company_scope_digest IS NOT OLD.company_scope_digest OR NEW.financial_scope_id IS NOT OLD.financial_scope_id OR NEW.issuer_model IS NOT OLD.issuer_model OR NEW.issuer_scope_digest IS NOT OLD.issuer_scope_digest OR NEW.scope_json IS NOT OLD.scope_json OR NEW.evidence_ids_json IS NOT OLD.evidence_ids_json OR NEW.issuer IS NOT OLD.issuer OR NEW.external_reference IS NOT OLD.external_reference OR NEW.issued_at IS NOT OLD.issued_at OR NEW.effective_from IS NOT OLD.effective_from OR NEW.valid_until IS NOT OLD.valid_until OR NEW.reviewed_by IS NOT OLD.reviewed_by OR NEW.reviewed_at IS NOT OLD.reviewed_at OR NEW.request_id IS NOT OLD.request_id OR NEW.reason IS NOT OLD.reason OR OLD.state<>'active' OR NEW.state<>'revoked' OR NEW.revision<>OLD.revision+1 OR NEW.revoked_at IS NULL OR length(NEW.revocation_reason)<8 OR NOT (EXISTS(SELECT 1 FROM seller_profiles seller JOIN users owner ON owner.id=seller.user_id JOIN users actor ON actor.id=NEW.revoked_by JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
   WHERE seller.id=NEW.seller_id  AND actor.status='active'
  AND HEX(actor.id)=HEX(NEW.revoked_by) AND HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active')))
BEGIN SELECT RAISE(ABORT,'managed_live_clearance_history_retained'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_activation_actor;
--> statement-breakpoint
CREATE TRIGGER managed_live_activation_actor BEFORE INSERT ON managed_live_activation_decisions
WHEN NOT (EXISTS(SELECT 1 FROM seller_profiles seller JOIN users owner ON owner.id=seller.user_id JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
   WHERE seller.id=NEW.seller_id AND owner.status='active' AND EXISTS(SELECT 1 FROM user_roles owner_access WHERE owner_access.user_id=owner.id AND owner_access.role='customer') AND actor.status='active'
  AND HEX(actor.id)=HEX(NEW.actor_id) AND HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active')))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
--> statement-breakpoint
-- Match the payer to this shop or original order before allowing a personal credit.
DROP TRIGGER recovery_repayment_attribution_source;
--> statement-breakpoint
CREATE TRIGGER recovery_repayment_attribution_source BEFORE INSERT ON seller_recovery_repayment_attributions
WHEN length(trim(NEW.evidence_reference))<8 OR length(NEW.evidence_reference)>1500 OR length(trim(NEW.reason))<10 OR length(NEW.reason)>1500 OR length(trim(NEW.public_message))<10 OR length(NEW.public_message)>1500 OR NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id
 JOIN company_money_receipts r ON r.id=NEW.receipt_id JOIN company_receipt_controls control ON control.receipt_id=r.id
 JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND role.role='super_admin'
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.approved_by IS NOT NULL AND c.blocker IS NULL
 AND c.approved_cap_paisa<=c.confirmed_paisa AND c.state IN('open','part_recovered','repayment_plan','disputed') AND seller.user_id=NEW.owner_user_id AND json_extract(c.original_source_json,'$.ownerId')=NEW.owner_user_id
 AND r.kind='bank_credit' AND r.status='verified' AND r.currency='NPR' AND NOT EXISTS(SELECT 1 FROM customer_refund_reversals returned_customer WHERE returned_customer.receipt_id=r.id) AND r.payer_user_id=NEW.payer_user_id AND control.revision=NEW.receipt_revision
 AND actor.status='active'
 AND HEX(actor.id)=HEX(NEW.actor_id) AND HEX(role.user_id)=HEX(actor.id)
 AND HEX(role.role)=HEX('super_admin') AND HEX(actor.status)=HEX('active')
 AND ((HEX(actor.id)=HEX(r.payer_user_id) AND
        (HEX(actor.id)=HEX(seller.user_id) OR HEX(actor.id)=HEX(json_extract(c.original_source_json,'$.customerId'))))
   OR (actor.id<>NEW.payer_user_id AND NOT EXISTS(
         SELECT 1 FROM company_receipt_conflicts conflict WHERE conflict.receipt_id=r.id AND conflict.user_id=actor.id)))
 AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals reversal WHERE reversal.receipt_id=r.id AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews review WHERE review.reversal_id=reversal.id AND review.receipt_id=r.id AND review.amount_paisa=reversal.amount_minor AND review.state='completed'))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a WHERE a.receipt_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM manual_receipt_uses u WHERE u.receipt_id=r.id AND u.state<>'released')
 AND NEW.amount_paisa<=r.amount_minor-COALESCE((SELECT SUM(reversal.amount_minor) FROM company_receipt_reversals reversal WHERE reversal.receipt_id=r.id),0) AND NEW.amount_paisa<=c.approved_cap_paisa-c.absorbed_paisa-c.disputed_paisa-c.historical_recovered_paisa+c.restored_paisa-COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0))
BEGIN SELECT RAISE(ABORT,'recovery_repayment_attribution_current_source_required'); END;
--> statement-breakpoint
-- Current Super Admin, original case and financial proofs are all required.
DROP TRIGGER recovery_retirement_original_proof;
--> statement-breakpoint
CREATE TRIGGER recovery_retirement_original_proof BEFORE INSERT ON seller_recovery_payout_retirements
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id
 JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.seller_id=NEW.seller_id AND c.payout_model=NEW.payout_model AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND (NEW.payout_model='registered' AND EXISTS(SELECT 1 FROM (SELECT p.id,p.status,p.amount_paisa AS amountPaisa,p.destination_reference AS destination,p.updated_at AS updatedAt
  FROM payouts p  JOIN seller_recovery_cases c ON c.seller_id=p.seller_id AND c.payout_model='registered'
  WHERE c.id=NEW.case_id AND EXISTS(SELECT 1 FROM payout_entries pe JOIN seller_ledger_entries e ON e.id=pe.ledger_entry_id
  JOIN return_requests request ON request.order_item_id=e.order_item_id JOIN refunds refund ON refund.return_request_id=request.id
  WHERE pe.payout_id=p.id AND e.seller_id=c.seller_id AND refund.id=c.refund_id) AND p.status IN('prepared','scheduled','approved','failed','rejected')
  AND p.paid_at IS NULL AND p.provider_reference IS NULL
  AND (p.processed_at IS NULL OR p.status='failed')
  AND (p.status<>'failed' OR EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.registered_payout_id=p.id AND t.state='failed'))
  AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.registered_payout_id=p.id AND (
  EXISTS(SELECT 1 FROM company_outgoing_bank_identities bank WHERE bank.packet_kind='payout' AND bank.packet_id=t.id)
  OR NOT (t.state IN('prepared','approved','void') AND t.started_at IS NULL OR t.state='failed' AND
   EXISTS(SELECT 1 FROM audit_logs event WHERE event.action='payout.transfer.event' AND event.subject_type='payout_transfer' AND event.subject_id=t.id
    AND event.reason='outcome' AND json_extract(event.next_json,'$.input.outcome')='failed'
    AND json_extract(event.next_json,'$.input.failureBasis')=t.failure_basis
    AND (t.failure_basis IN('not_sent','no_debit') AND json_extract(event.next_json,'$.input.noDebitConfirmed')=1
     OR t.failure_basis='debit_returned' AND json_extract(event.next_json,'$.input.returnedDebitConfirmed')=1 AND json_extract(event.next_json,'$.input.returnedAmountPaisa')=t.amount_paisa)))))
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_payout_retirements retired WHERE retired.payout_model='registered' AND retired.payout_id=p.id)) original
 WHERE original.id=NEW.payout_id AND original.status=NEW.original_status AND original.amountPaisa=NEW.original_amount_paisa AND original.destination=NEW.original_destination AND original.updatedAt=NEW.original_updated_at) OR NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM (SELECT p.id,p.status,p.amount_paisa AS amountPaisa,p.destination_reference AS destination,p.updated_at AS updatedAt
  FROM managed_payouts p  JOIN seller_recovery_cases c ON c.seller_id=p.seller_id AND c.payout_model='managed'
  WHERE c.id=NEW.case_id AND EXISTS(SELECT 1 FROM managed_entitlements e JOIN managed_commercial_snapshots snapshot ON snapshot.id=e.snapshot_id
  JOIN return_requests request ON request.order_item_id=snapshot.order_item_id JOIN refunds refund ON refund.return_request_id=request.id
  WHERE e.seller_id=c.seller_id AND refund.id=c.refund_id AND (EXISTS(SELECT 1 FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.entitlement_id=e.id)
   OR EXISTS(SELECT 1 FROM managed_payout_entries pe JOIN managed_settlement_entries x ON x.id=pe.settlement_entry_id WHERE pe.payout_id=p.id AND x.entitlement_id=e.id))) AND p.status IN('prepared','scheduled','approved','failed','rejected')
  AND p.paid_at IS NULL AND p.provider_reference IS NULL

  AND (p.status<>'failed' OR EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.managed_payout_id=p.id AND t.state='failed'))
  AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.managed_payout_id=p.id AND (
  EXISTS(SELECT 1 FROM company_outgoing_bank_identities bank WHERE bank.packet_kind='payout' AND bank.packet_id=t.id)
  OR NOT (t.state IN('prepared','approved','void') AND t.started_at IS NULL OR t.state='failed' AND
   EXISTS(SELECT 1 FROM audit_logs event WHERE event.action='payout.transfer.event' AND event.subject_type='payout_transfer' AND event.subject_id=t.id
    AND event.reason='outcome' AND json_extract(event.next_json,'$.input.outcome')='failed'
    AND json_extract(event.next_json,'$.input.failureBasis')=t.failure_basis
    AND (t.failure_basis IN('not_sent','no_debit') AND json_extract(event.next_json,'$.input.noDebitConfirmed')=1
     OR t.failure_basis='debit_returned' AND json_extract(event.next_json,'$.input.returnedDebitConfirmed')=1 AND json_extract(event.next_json,'$.input.returnedAmountPaisa')=t.amount_paisa)))))
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_payout_retirements retired WHERE retired.payout_model='managed' AND retired.payout_id=p.id)) original
 WHERE original.id=NEW.payout_id AND original.status=NEW.original_status AND original.amountPaisa=NEW.original_amount_paisa AND original.destination=NEW.original_destination AND original.updatedAt=NEW.original_updated_at) OR NEW.payout_model='fixed' AND EXISTS(SELECT 1 FROM (SELECT p.id,p.status,p.amount_paisa AS amountPaisa,p.destination_reference AS destination,p.updated_at AS updatedAt
  FROM managed_supplier_payments p JOIN managed_supplier_obligations obligation ON obligation.id=p.obligation_id JOIN seller_recovery_cases c ON c.seller_id=obligation.seller_id AND c.payout_model='fixed'
  WHERE c.id=NEW.case_id AND EXISTS(SELECT 1 FROM managed_supplier_adjustments a WHERE a.id=c.supplier_adjustment_id AND a.obligation_id=p.obligation_id) AND p.status IN('prepared','scheduled','approved','failed','cancelled')
  AND p.paid_at IS NULL

  AND (p.status<>'failed' OR EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.supplier_payment_id=p.id AND t.state='failed'))
  AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets t WHERE t.supplier_payment_id=p.id AND (
  EXISTS(SELECT 1 FROM company_outgoing_bank_identities bank WHERE bank.packet_kind='payout' AND bank.packet_id=t.id)
  OR NOT (t.state IN('prepared','approved','void') AND t.started_at IS NULL OR t.state='failed' AND
   EXISTS(SELECT 1 FROM audit_logs event WHERE event.action='payout.transfer.event' AND event.subject_type='payout_transfer' AND event.subject_id=t.id
    AND event.reason='outcome' AND json_extract(event.next_json,'$.input.outcome')='failed'
    AND json_extract(event.next_json,'$.input.failureBasis')=t.failure_basis
    AND (t.failure_basis IN('not_sent','no_debit') AND json_extract(event.next_json,'$.input.noDebitConfirmed')=1
     OR t.failure_basis='debit_returned' AND json_extract(event.next_json,'$.input.returnedDebitConfirmed')=1 AND json_extract(event.next_json,'$.input.returnedAmountPaisa')=t.amount_paisa)))))
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_payout_retirements retired WHERE retired.payout_model='fixed' AND retired.payout_id=p.id)) original
 WHERE original.id=NEW.payout_id AND original.status=NEW.original_status AND original.amountPaisa=NEW.original_amount_paisa AND original.destination=NEW.original_destination AND original.updatedAt=NEW.original_updated_at)))
BEGIN SELECT RAISE(ABORT,'recovery_retirement_original_unsent_proof_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_partial_current;
--> statement-breakpoint
CREATE TRIGGER recovery_partial_current BEFORE INSERT ON seller_recovery_partial_sources
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id
 JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.seller_id=NEW.seller_id AND c.refund_id=NEW.refund_id AND c.payout_model IN('registered','managed')
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND c.confirmed_paisa=0 AND c.approved_cap_paisa=0 AND c.historical_recovered_paisa=0 AND c.absorbed_paisa=0 AND c.restored_paisa=0
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_unpaid_sources x WHERE x.case_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations x WHERE x.case_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_historical_attributions x WHERE x.case_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_liability_corrections x WHERE x.case_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_source_reviews x WHERE x.case_id=c.id))
BEGIN SELECT RAISE(ABORT,'recovery_partial_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_company_deduction_source;
--> statement-breakpoint
CREATE TRIGGER recovery_company_deduction_source BEFORE INSERT ON seller_recovery_company_deductions
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN refunds r ON r.id=c.refund_id JOIN seller_profiles seller ON seller.id=c.seller_id JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.seller_id=NEW.seller_id AND c.refund_id=NEW.refund_id AND c.confirmed_paisa=0 AND c.approved_cap_paisa=0 AND c.historical_recovered_paisa=0 AND c.absorbed_paisa=0 AND c.restored_paisa=0 AND r.status='paid'
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND EXISTS(SELECT 1 FROM refund_cost_allocations cost WHERE cost.refund_id=r.id) AND NOT EXISTS(SELECT 1 FROM refund_cost_allocations cost WHERE cost.refund_id=r.id AND cost.party='seller' AND cost.seller_id=c.seller_id AND cost.amount_paisa>0)
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a WHERE a.case_id=c.id) AND NOT EXISTS(SELECT 1 FROM seller_recovery_historical_attributions h WHERE h.case_id=c.id) AND NOT EXISTS(SELECT 1 FROM seller_recovery_source_reviews review WHERE review.case_id=c.id)
 AND (c.payout_model='registered' AND NEW.kind='registered_refund_group' AND EXISTS(SELECT 1 FROM (SELECT * FROM (
  SELECT 'registered_refund_group' AS kind,p.id AS payoutId,NEW.refund_id AS scopeId,
   -SUM(x.amount_paisa)-COALESCE((SELECT SUM(credit.amount_paisa)
    FROM payout_entries included JOIN seller_ledger_entries credit ON credit.id=included.ledger_entry_id
    WHERE included.payout_id=p.id AND included.released_at IS NULL AND credit.seller_id=p.seller_id
     AND (credit.type='recovery_source_compensation' AND credit.refund_id=NEW.refund_id OR EXISTS(SELECT 1 FROM seller_recovery_cases c WHERE c.refund_id=NEW.refund_id AND (
      EXISTS(SELECT 1 FROM seller_recovery_allocations a WHERE a.case_id=c.id AND a.registered_credit_id=credit.id)
      OR EXISTS(SELECT 1 FROM seller_recovery_reductions a WHERE a.case_id=c.id AND a.registered_credit_id=credit.id)
      OR EXISTS(SELECT 1 FROM seller_recovery_liability_corrections a WHERE a.case_id=c.id AND a.registered_credit_id=credit.id))))),0) AS capacityPaisa,
   ((SELECT COUNT(*) FROM payout_transfer_packets t
  JOIN company_outgoing_bank_identities bank ON bank.packet_kind='payout' AND bank.packet_id=t.id
   AND bank.identity_hash=t.transaction_identity_hash AND bank.amount_paisa=t.amount_paisa
   AND bank.account_version_id=t.account_version_id
  WHERE t.registered_payout_id=p.id AND t.payout_model='registered' AND t.seller_id=p.seller_id
   AND t.state='paid' AND t.amount_paisa=p.amount_paisa)=1
    AND (SELECT SUM(entry.amount_paisa) FROM payout_entries included JOIN seller_ledger_entries entry ON entry.id=included.ledger_entry_id
      WHERE included.payout_id=p.id AND included.released_at IS NULL AND entry.type<>'payout')=p.amount_paisa
    AND (SELECT COUNT(*) FROM payout_entries included JOIN seller_ledger_entries entry ON entry.id=included.ledger_entry_id
      WHERE included.payout_id=p.id AND included.released_at IS NULL AND entry.type='payout')=1
    AND EXISTS(SELECT 1 FROM payout_entries included JOIN seller_ledger_entries entry ON entry.id=included.ledger_entry_id
      WHERE included.payout_id=p.id AND included.released_at IS NULL AND entry.type='payout' AND entry.payout_id=p.id AND entry.amount_paisa=-p.amount_paisa)
    AND NOT EXISTS(SELECT 1 FROM payout_entries included JOIN seller_ledger_entries entry ON entry.id=included.ledger_entry_id
      WHERE included.payout_id=p.id AND included.released_at IS NULL AND entry.seller_id<>p.seller_id)) AS nativeProof
  FROM seller_ledger_entries x JOIN payout_entries pe ON pe.ledger_entry_id=x.id JOIN payouts p ON p.id=pe.payout_id
  WHERE x.refund_id=NEW.refund_id AND x.seller_id=NEW.seller_id AND p.seller_id=NEW.seller_id
   AND x.type IN('refund','commission_reversal') AND pe.released_at IS NULL AND p.status='paid'
  GROUP BY p.id,p.seller_id,p.amount_paisa
 ) historical_candidates WHERE capacityPaisa>0) native_source WHERE native_source.kind=NEW.kind AND native_source.payoutId=NEW.payout_id AND native_source.scopeId=NEW.scope_id AND native_source.capacityPaisa=NEW.native_deduction_paisa AND native_source.nativeProof=1) OR c.payout_model='managed' AND NEW.kind IN('managed_allocation','managed_legacy_group') AND EXISTS(SELECT 1 FROM (SELECT * FROM (
  SELECT 'managed_allocation' AS kind,p.id AS payoutId,a.entitlement_id AS scopeId,-a.amount_paisa AS capacityPaisa,((SELECT COUNT(*) FROM payout_transfer_packets t
  JOIN company_outgoing_bank_identities bank ON bank.packet_kind='payout' AND bank.packet_id=t.id
   AND bank.identity_hash=t.transaction_identity_hash AND bank.amount_paisa=t.amount_paisa
   AND bank.account_version_id=t.account_version_id
  WHERE t.managed_payout_id=p.id AND t.payout_model='managed' AND t.seller_id=p.seller_id
   AND t.state='paid' AND t.amount_paisa=p.amount_paisa)=1
  AND COALESCE((SELECT SUM(a.amount_paisa) FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.disposition='paid'),0)
   +COALESCE((SELECT SUM(entry.amount_paisa) FROM managed_payout_entries included JOIN managed_settlement_entries entry ON entry.id=included.settlement_entry_id
    WHERE included.payout_id=p.id AND NOT EXISTS(SELECT 1 FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.entitlement_id=entry.entitlement_id AND a.disposition='paid')),0)=p.amount_paisa
  AND NOT EXISTS(SELECT 1 FROM managed_payout_allocations a JOIN managed_entitlements e ON e.id=a.entitlement_id
    WHERE a.payout_id=p.id AND a.disposition='paid' AND e.seller_id<>p.seller_id)
  AND NOT EXISTS(SELECT 1 FROM managed_payout_entries included JOIN managed_settlement_entries entry ON entry.id=included.settlement_entry_id
    JOIN managed_entitlements e ON e.id=entry.entitlement_id WHERE included.payout_id=p.id AND e.seller_id<>p.seller_id)) AS nativeProof
  FROM managed_payout_allocations a JOIN managed_payouts p ON p.id=a.payout_id
  WHERE a.amount_paisa<0 AND a.disposition='paid' AND p.status='paid' AND p.seller_id=NEW.seller_id
   AND EXISTS(SELECT 1 FROM managed_settlement_entries x WHERE x.entitlement_id=a.entitlement_id AND x.refund_id=NEW.refund_id AND x.amount_paisa<0 AND x.created_at<=p.created_at)
  UNION ALL
  SELECT 'managed_legacy_group' AS kind,p.id AS payoutId,NEW.refund_id AS scopeId,-SUM(x.amount_paisa) AS capacityPaisa,((SELECT COUNT(*) FROM payout_transfer_packets t
  JOIN company_outgoing_bank_identities bank ON bank.packet_kind='payout' AND bank.packet_id=t.id
   AND bank.identity_hash=t.transaction_identity_hash AND bank.amount_paisa=t.amount_paisa
   AND bank.account_version_id=t.account_version_id
  WHERE t.managed_payout_id=p.id AND t.payout_model='managed' AND t.seller_id=p.seller_id
   AND t.state='paid' AND t.amount_paisa=p.amount_paisa)=1
  AND COALESCE((SELECT SUM(a.amount_paisa) FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.disposition='paid'),0)
   +COALESCE((SELECT SUM(entry.amount_paisa) FROM managed_payout_entries included JOIN managed_settlement_entries entry ON entry.id=included.settlement_entry_id
    WHERE included.payout_id=p.id AND NOT EXISTS(SELECT 1 FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.entitlement_id=entry.entitlement_id AND a.disposition='paid')),0)=p.amount_paisa
  AND NOT EXISTS(SELECT 1 FROM managed_payout_allocations a JOIN managed_entitlements e ON e.id=a.entitlement_id
    WHERE a.payout_id=p.id AND a.disposition='paid' AND e.seller_id<>p.seller_id)
  AND NOT EXISTS(SELECT 1 FROM managed_payout_entries included JOIN managed_settlement_entries entry ON entry.id=included.settlement_entry_id
    JOIN managed_entitlements e ON e.id=entry.entitlement_id WHERE included.payout_id=p.id AND e.seller_id<>p.seller_id)) AS nativeProof
  FROM managed_payout_entries pe JOIN managed_settlement_entries x ON x.id=pe.settlement_entry_id JOIN managed_payouts p ON p.id=pe.payout_id
  WHERE x.refund_id=NEW.refund_id AND p.seller_id=NEW.seller_id AND p.status='paid'
   AND NOT EXISTS(SELECT 1 FROM managed_payout_allocations a WHERE a.payout_id=p.id AND a.entitlement_id=x.entitlement_id AND a.disposition='paid')
  GROUP BY p.id,p.seller_id,p.amount_paisa
 ) historical_candidates WHERE capacityPaisa>0) native_source WHERE native_source.kind=NEW.kind AND native_source.payoutId=NEW.payout_id AND native_source.scopeId=NEW.scope_id AND native_source.capacityPaisa=NEW.native_deduction_paisa AND native_source.nativeProof=1))
 AND NEW.amount_paisa<=CASE WHEN c.payout_model='registered' THEN COALESCE((SELECT -SUM(x.amount_paisa) FROM seller_ledger_entries x WHERE x.seller_id=c.seller_id AND x.refund_id=c.refund_id AND x.type='refund'),0) ELSE COALESCE((SELECT -SUM(x.amount_paisa) FROM managed_settlement_entries x JOIN managed_entitlements e ON e.id=x.entitlement_id WHERE e.seller_id=c.seller_id AND x.refund_id=c.refund_id AND (x.type='refund_adjustment' OR x.type='dispute_adjustment' AND x.reason_code='refund_responsibility')),0) END-COALESCE((SELECT SUM(h.amount_paisa) FROM seller_recovery_company_deductions h WHERE h.case_id=c.id),0)
 AND NEW.amount_paisa<=COALESCE(json_extract(NEW.source_json,'$.historicalCandidatePaisa'),0)-COALESCE((SELECT SUM(h.amount_paisa) FROM seller_recovery_company_deductions h WHERE h.case_id=c.id),0))
BEGIN SELECT RAISE(ABORT,'recovery_company_original_deduction_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_unpaid_correction_source;
--> statement-breakpoint
CREATE TRIGGER recovery_unpaid_correction_source BEFORE INSERT ON seller_recovery_unpaid_corrections
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles s ON s.id=c.seller_id
 JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.blocker IS NULL AND c.confirmed_paisa=0 AND c.exposure_paisa=0
 AND c.approved_cap_paisa=0 AND c.absorbed_paisa=0 AND c.historical_recovered_paisa=0 AND c.disputed_paisa=0 AND (c.restored_paisa=COALESCE((SELECT SUM(x.amount_paisa) FROM seller_recovery_carrier_unpaid_reviews x WHERE x.case_id=c.id),0) AND c.liability_reduced_paisa=0 OR (EXISTS(SELECT 1 FROM seller_recovery_partial_sources partial WHERE partial.case_id=c.id AND c.liability_reduced_paisa=partial.native_charge_paisa-partial.amount_paisa
   AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)) OR (c.payout_model='fixed'
  AND c.liability_reduced_paisa=(SELECT amount_paisa FROM managed_supplier_adjustments WHERE id=c.supplier_adjustment_id)-NEW.original_charge_paisa
  AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0))))
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND (NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a WHERE a.case_id=c.id AND NOT EXISTS(SELECT 1 FROM seller_recovery_carrier_unpaid_reviews review WHERE review.allocation_id=a.id AND review.case_id=a.case_id AND review.amount_paisa=a.amount_paisa AND a.method='carrier')) OR (EXISTS(SELECT 1 FROM seller_recovery_partial_sources partial WHERE partial.case_id=c.id AND c.liability_reduced_paisa=partial.native_charge_paisa-partial.amount_paisa
   AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)) OR (c.payout_model='fixed'
  AND c.liability_reduced_paisa=(SELECT amount_paisa FROM managed_supplier_adjustments WHERE id=c.supplier_adjustment_id)-NEW.original_charge_paisa
  AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0))))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_historical_attributions h WHERE h.case_id=c.id)
 AND (NOT EXISTS(SELECT 1 FROM seller_recovery_liability_corrections x WHERE x.case_id=c.id) OR (EXISTS(SELECT 1 FROM seller_recovery_partial_sources partial WHERE partial.case_id=c.id AND c.liability_reduced_paisa=partial.native_charge_paisa-partial.amount_paisa
   AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)) OR (c.payout_model='fixed'
  AND c.liability_reduced_paisa=(SELECT amount_paisa FROM managed_supplier_adjustments WHERE id=c.supplier_adjustment_id)-NEW.original_charge_paisa
  AND c.restored_paisa=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0))))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a JOIN company_money_receipts receipt ON receipt.id=a.receipt_id WHERE a.case_id=c.id
    AND (NOT (receipt.status IN('verified','reversed') AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=receipt.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed'))))) AND NEW.previous_restored_paisa=COALESCE((SELECT SUM(x.amount_paisa) FROM seller_recovery_unpaid_corrections x WHERE x.case_id=c.id),0))
BEGIN SELECT RAISE(ABORT,'recovery_unpaid_correction_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_carrier_current_source;
--> statement-breakpoint
CREATE TRIGGER recovery_carrier_current_source BEFORE INSERT ON seller_recovery_carrier_reviews
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 JOIN company_money_receipts receipt ON receipt.id=NEW.receipt_id JOIN company_receipt_controls control ON control.receipt_id=receipt.id
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.blocker IS NULL AND c.confirmed_paisa>0 AND c.exposure_paisa=c.confirmed_paisa
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND receipt.kind='bank_credit' AND receipt.status='verified' AND receipt.currency='NPR' AND control.revision=NEW.receipt_revision
 AND receipt.payer_user_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict WHERE conflict.receipt_id=receipt.id AND conflict.user_id=actor.id)
 AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=receipt.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed'))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a JOIN company_money_receipts r ON r.id=a.receipt_id WHERE a.case_id=c.id AND (NOT (r.status IN('verified','reversed') AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=r.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed')))))
 AND NEW.amount_paisa<=c.confirmed_paisa-c.absorbed_paisa-COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))-COALESCE((SELECT SUM(restored.amount_paisa) FROM seller_recovery_all_restorations restored WHERE restored.allocation_id=a.id),0)) FROM seller_recovery_allocations a WHERE a.case_id=c.id AND a.method='carrier'),0)
 AND NEW.restored_paisa=MAX(0,c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa+NEW.amount_paisa-c.confirmed_paisa+c.absorbed_paisa)
 AND NEW.resolved_disputed_paisa<=c.disputed_paisa
 AND c.disputed_paisa-NEW.resolved_disputed_paisa<=c.confirmed_paisa-c.absorbed_paisa-(c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa+NEW.amount_paisa-NEW.restored_paisa))
BEGIN SELECT RAISE(ABORT,'recovery_carrier_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_payout_return_current;
--> statement-breakpoint
CREATE TRIGGER recovery_payout_return_current BEFORE INSERT ON seller_recovery_payout_return_reviews
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 JOIN company_money_receipts receipt ON receipt.id=NEW.receipt_id JOIN company_receipt_controls control ON control.receipt_id=receipt.id
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.blocker IS NULL AND c.confirmed_paisa>=0 AND c.payout_model=NEW.payout_model AND c.exposure_paisa=c.confirmed_paisa
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND receipt.kind='bank_credit' AND receipt.status='verified' AND receipt.currency='NPR' AND control.revision=NEW.receipt_revision
 AND (receipt.payer_user_id IS NULL OR receipt.payer_user_id=seller.user_id)
 AND ((HEX(receipt.payer_user_id)=HEX(actor.id) AND HEX(seller.user_id)=HEX(actor.id)) OR NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict WHERE conflict.receipt_id=receipt.id AND conflict.user_id=actor.id))
 AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=receipt.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed'))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a JOIN company_money_receipts r ON r.id=a.receipt_id WHERE a.case_id=c.id AND (NOT (r.status IN('verified','reversed') AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=r.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed')))))
 AND c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa>=COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))-COALESCE((SELECT SUM(restored.amount_paisa) FROM seller_recovery_all_restorations restored WHERE restored.allocation_id=a.id),0)) FROM seller_recovery_allocations a WHERE a.case_id=c.id AND a.method='carrier'),0) AND c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa<=c.confirmed_paisa-c.absorbed_paisa
 AND NEW.principal_excess_paisa=MAX(0,NEW.restored_paisa-(c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa)+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))-COALESCE((SELECT SUM(restored.amount_paisa) FROM seller_recovery_all_restorations restored WHERE restored.allocation_id=a.id),0)) FROM seller_recovery_allocations a WHERE a.case_id=c.id AND a.method='carrier'),0))
 AND NEW.restored_paisa=MAX(0,c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa+NEW.amount_paisa-c.confirmed_paisa+c.absorbed_paisa)
 AND NEW.resolved_disputed_paisa<=c.disputed_paisa
 AND c.disputed_paisa-NEW.resolved_disputed_paisa<=c.confirmed_paisa-c.absorbed_paisa-(c.historical_recovered_paisa+COALESCE((SELECT SUM((a.amount_paisa-COALESCE((SELECT reversed.amount_paisa FROM seller_recovery_reversed_allocations reversed WHERE reversed.allocation_id=a.id),0))) FROM seller_recovery_allocations a WHERE a.case_id=c.id),0)-c.restored_paisa+NEW.amount_paisa-NEW.restored_paisa))
BEGIN SELECT RAISE(ABORT,'recovery_payout_return_current_source_required'); END;
--> statement-breakpoint
DROP TRIGGER recovery_carrier_unpaid_source;
--> statement-breakpoint
CREATE TRIGGER recovery_carrier_unpaid_source BEFORE INSERT ON seller_recovery_carrier_unpaid_reviews
WHEN NOT EXISTS(SELECT 1 FROM seller_recovery_cases c JOIN seller_profiles seller ON seller.id=c.seller_id JOIN users actor ON actor.id=NEW.actor_id JOIN user_roles role ON role.user_id=actor.id AND HEX(role.role)=HEX('super_admin') AND HEX(role.user_id)=HEX(actor.id)
 JOIN company_money_receipts receipt ON receipt.id=NEW.receipt_id JOIN company_receipt_controls control ON control.receipt_id=receipt.id
 WHERE c.id=NEW.case_id AND c.revision=NEW.case_revision AND c.blocker IS NULL  AND c.exposure_paisa=c.confirmed_paisa
 AND HEX(actor.status)=HEX('active') AND HEX(actor.id)=HEX(NEW.actor_id)
 AND receipt.kind='bank_credit' AND receipt.status='verified' AND receipt.currency='NPR' AND control.revision=NEW.receipt_revision
 AND receipt.payer_user_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM company_receipt_conflicts conflict WHERE conflict.receipt_id=receipt.id AND conflict.user_id=actor.id)
 AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=receipt.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed'))
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a JOIN company_money_receipts r ON r.id=a.receipt_id WHERE a.case_id=c.id AND (NOT (r.status IN('verified','reversed') AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals bank_reversal WHERE bank_reversal.receipt_id=r.id
  AND NOT EXISTS(SELECT 1 FROM seller_recovery_receipt_reversal_reviews disposition WHERE disposition.reversal_id=bank_reversal.id AND disposition.receipt_id=bank_reversal.receipt_id AND disposition.amount_paisa=bank_reversal.amount_minor AND disposition.state='completed')))))
 )
BEGIN SELECT RAISE(ABORT,'recovery_carrier_unpaid_current_source_required'); END;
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
-- Allow the assigned Pay sellers job only on a different shop. Registered approvals
-- must match the approved transfer. Managed allocations retain the original party checks.
DROP TRIGGER payouts_single_sa_update;
--> statement-breakpoint
CREATE TRIGGER payouts_single_sa_update BEFORE UPDATE ON payouts FOR EACH ROW WHEN (NEW.approved_by IS NOT OLD.approved_by OR NEW.prepared_by IS NOT OLD.prepared_by OR (NEW.status='approved' AND OLD.status<>'approved'))
  AND NEW.approved_by=NEW.prepared_by AND NOT EXISTS (
    SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
    WHERE HEX(u.id)=HEX(NEW.approved_by) AND HEX(u.status)=HEX('active') AND HEX(r.user_id)=HEX(u.id)
      AND (HEX(r.role)=HEX('super_admin') OR (
        HEX(r.role)=HEX('admin')
        AND EXISTS (SELECT 1 FROM staff_permission_profiles g WHERE HEX(g.user_id)=HEX(u.id)
          AND json_valid(g.permissions_json) AND json_type(g.permissions_json)='array' AND EXISTS(SELECT 1 FROM json_each(g.permissions_json) j WHERE j.value='job.payouts'))
        AND EXISTS (SELECT 1 FROM seller_profiles s WHERE s.id=NEW.seller_id AND s.user_id<>u.id)
        AND OLD.status='prepared' AND NEW.status='approved'
        AND HEX(NEW.id)=HEX(OLD.id) AND HEX(NEW.seller_id)=HEX(OLD.seller_id)
        AND NEW.amount_paisa=OLD.amount_paisa AND HEX(NEW.prepared_by)=HEX(OLD.prepared_by)
        AND HEX(NEW.approved_by)=HEX(NEW.prepared_by)
        AND EXISTS (SELECT 1 FROM payout_transfer_packets p
          WHERE p.payout_model='registered' AND p.registered_payout_id=NEW.id
            AND p.seller_id=NEW.seller_id AND p.amount_paisa=NEW.amount_paisa
            AND p.state='approved' AND HEX(p.approved_by)=HEX(u.id))
        AND NOT EXISTS (SELECT 1 FROM payout_entries pe JOIN seller_ledger_entries e ON e.id=pe.ledger_entry_id
          JOIN order_items line ON line.id=e.order_item_id JOIN orders sale ON sale.id=line.order_id
          WHERE pe.payout_id=NEW.id AND pe.released_at IS NULL AND sale.customer_id=u.id)
      ))
  )
BEGIN SELECT RAISE(ABORT,'payouts_approval_requires_active_super_admin'); END;
--> statement-breakpoint
DROP TRIGGER managed_payouts_single_sa_insert;
--> statement-breakpoint
CREATE TRIGGER managed_payouts_single_sa_insert BEFORE INSERT ON managed_payouts FOR EACH ROW WHEN NEW.approved_by=NEW.prepared_by AND NOT EXISTS (
    SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
    WHERE HEX(u.id)=HEX(NEW.prepared_by) AND HEX(u.status)=HEX('active') AND HEX(r.user_id)=HEX(u.id)
      AND (HEX(r.role)=HEX('super_admin') OR (
        HEX(r.role)=HEX('admin')
        AND EXISTS (SELECT 1 FROM staff_permission_profiles g WHERE HEX(g.user_id)=HEX(u.id)
          AND json_valid(g.permissions_json) AND json_type(g.permissions_json)='array' AND EXISTS(SELECT 1 FROM json_each(g.permissions_json) j WHERE j.value='job.payouts'))
        AND EXISTS (SELECT 1 FROM seller_profiles s WHERE s.id=NEW.seller_id AND s.user_id<>u.id)
        AND NEW.record_kind='live' AND NEW.status='approved'
        AND HEX(NEW.approved_by)=HEX(NEW.prepared_by)
      ))
  )
BEGIN SELECT RAISE(ABORT,'managed_payouts_approval_requires_active_super_admin'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_payout_independent_actor;
--> statement-breakpoint
CREATE TRIGGER managed_live_payout_independent_actor BEFORE INSERT ON managed_payouts FOR EACH ROW WHEN NEW.record_kind='live' AND NOT (
  EXISTS (SELECT 1 FROM seller_profiles s WHERE s.id=NEW.seller_id)
  AND (NEW.approved_by IS NULL OR HEX(NEW.approved_by)=HEX(NEW.prepared_by))
  AND EXISTS (
    SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
    WHERE HEX(u.id)=HEX(NEW.prepared_by) AND HEX(u.status)=HEX('active') AND HEX(r.user_id)=HEX(u.id)
      AND (HEX(r.role)=HEX('super_admin') OR (
        HEX(r.role)=HEX('admin')
        AND EXISTS (SELECT 1 FROM staff_permission_profiles g WHERE HEX(g.user_id)=HEX(u.id)
          AND json_valid(g.permissions_json) AND json_type(g.permissions_json)='array' AND EXISTS(SELECT 1 FROM json_each(g.permissions_json) j WHERE j.value='job.payouts'))
        AND EXISTS (SELECT 1 FROM seller_profiles s WHERE s.id=NEW.seller_id AND s.user_id<>u.id)
        AND NEW.record_kind='live' AND NEW.status='approved'
        AND HEX(NEW.approved_by)=HEX(NEW.prepared_by)
      ))
  ))
BEGIN SELECT RAISE(ABORT,'managed_live_payout_independent_actor_required'); END;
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
--> statement-breakpoint
-- A maker may rely on their own verified documents only when they are the active Super Admin acting now.
DROP TRIGGER managed_live_clearance_original;

--> statement-breakpoint

CREATE TRIGGER managed_live_clearance_original BEFORE INSERT ON managed_live_clearances
WHEN NOT EXISTS(SELECT 1 FROM seller_profiles s JOIN seller_participation_profiles p ON p.seller_id=s.id JOIN seller_protected_revisions revision ON revision.seller_id=s.id LEFT JOIN seller_beneficiary_versions beneficiary ON beneficiary.seller_id=s.id AND s.payout_account_reference='BENEFICIARY:'||beneficiary.id LEFT JOIN seller_documents document ON document.id=beneficiary.document_id AND document.seller_id=s.id WHERE s.id=NEW.seller_id AND s.user_id=NEW.owner_id AND p.participation_route='managed_maker' AND p.application_stage IN('approved_for_activation','active') AND revision.identity_revision=json_extract(NEW.scope_json,'$.sources.identityRevision') AND revision.bank_revision=json_extract(NEW.scope_json,'$.sources.bankRevision') AND (
    (beneficiary.id=json_extract(NEW.scope_json,'$.sources.beneficiaryVersionId') AND beneficiary.identity_revision=revision.identity_revision AND (beneficiary.verified_by<>s.user_id OR (
        HEX(beneficiary.verified_by)=HEX(s.user_id) AND HEX(NEW.reviewed_by)=HEX(s.user_id)
        AND EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
          WHERE HEX(sa.id)=HEX(s.user_id) AND HEX(sr.user_id)=HEX(sa.id)
            AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))) AND document.status='verified' AND (document.valid_until IS NULL OR document.valid_until>NEW.reviewed_at))
    OR (json_extract(NEW.scope_json,'$.sources.payeeSource')='seller_identity'
       AND json_type(NEW.scope_json,'$.sources.bankReference')='null'
       AND json_type(NEW.scope_json,'$.sources.beneficiaryVersionId')='null'
       AND trim(s.legal_name)<>''
       AND HEX(json_extract(NEW.scope_json,'$.material.beneficiaryIdentity.holder'))=HEX(s.legal_name)
       AND json_extract(NEW.scope_json,'$.material.beneficiaryIdentity.ownershipBasis')=CASE WHEN s.applicant_type='company' THEN 'same_legal_entity' ELSE 'same_person' END
       AND EXISTS (SELECT 1 FROM seller_documents proof WHERE proof.seller_id=s.id AND proof.kind='representative_identity'
           AND proof.status='verified' AND (proof.reviewed_by<>s.user_id OR (
        HEX(proof.reviewed_by)=HEX(s.user_id) AND HEX(NEW.reviewed_by)=HEX(s.user_id)
        AND EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
          WHERE HEX(sa.id)=HEX(s.user_id) AND HEX(sr.user_id)=HEX(sa.id)
            AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))) AND proof.reviewed_at<=NEW.reviewed_at
           AND (proof.valid_until IS NULL OR proof.valid_until>NEW.reviewed_at)
           AND NOT EXISTS (SELECT 1 FROM seller_documents newer WHERE newer.seller_id=s.id AND newer.kind=proof.kind
             AND newer.status='verified' AND (newer.uploaded_at>proof.uploaded_at OR (newer.uploaded_at=proof.uploaded_at AND newer.id>proof.id)))))
  ) AND json_extract(NEW.scope_json,'$.material.sellerId')=s.id AND json_extract(NEW.scope_json,'$.material.ownerId')=s.user_id)
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;

--> statement-breakpoint
DROP TRIGGER managed_live_activation_document_representative_identity;
--> statement-breakpoint

CREATE TRIGGER managed_live_activation_document_representative_identity BEFORE INSERT ON managed_live_activation_decisions
WHEN json_extract(NEW.source_json,'$.agreementVersion')='managed-supplier-maker-2026-10-20-v2' AND NOT EXISTS(SELECT 1 FROM seller_documents proof WHERE proof.seller_id=NEW.seller_id AND proof.kind='representative_identity' AND proof.status='verified' AND proof.reviewed_by IS NOT NULL AND (proof.reviewed_by<>NEW.owner_id OR (
     HEX(proof.reviewed_by)=HEX(NEW.owner_id) AND HEX(NEW.actor_id)=HEX(NEW.owner_id)
     AND EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
          WHERE HEX(sa.id)=HEX(NEW.owner_id) AND HEX(sr.user_id)=HEX(sa.id)
            AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))) AND proof.reviewed_at IS NOT NULL AND (proof.valid_until IS NULL OR proof.valid_until>NEW.created_at) AND NOT EXISTS(SELECT 1 FROM seller_documents newer WHERE newer.seller_id=proof.seller_id AND newer.kind=proof.kind AND newer.status='verified' AND (newer.uploaded_at>proof.uploaded_at OR newer.uploaded_at=proof.uploaded_at AND newer.id>proof.id)))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;

--> statement-breakpoint
DROP TRIGGER managed_live_activation_document_pan_certificate;
--> statement-breakpoint

CREATE TRIGGER managed_live_activation_document_pan_certificate BEFORE INSERT ON managed_live_activation_decisions
WHEN json_extract(NEW.source_json,'$.agreementVersion')='managed-supplier-maker-2026-10-20-v2' AND NOT EXISTS(SELECT 1 FROM seller_documents proof WHERE proof.seller_id=NEW.seller_id AND proof.kind='pan_certificate' AND proof.status='verified' AND proof.reviewed_by IS NOT NULL AND (proof.reviewed_by<>NEW.owner_id OR (
     HEX(proof.reviewed_by)=HEX(NEW.owner_id) AND HEX(NEW.actor_id)=HEX(NEW.owner_id)
     AND EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
          WHERE HEX(sa.id)=HEX(NEW.owner_id) AND HEX(sr.user_id)=HEX(sa.id)
            AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')))) AND proof.reviewed_at IS NOT NULL AND (proof.valid_until IS NULL OR proof.valid_until>NEW.created_at) AND NOT EXISTS(SELECT 1 FROM seller_documents newer WHERE newer.seller_id=proof.seller_id AND newer.kind=proof.kind AND newer.status='verified' AND (newer.uploaded_at>proof.uploaded_at OR newer.uploaded_at=proof.uploaded_at AND newer.id>proof.id)))
BEGIN SELECT RAISE(ABORT,'managed_live_current_source_required'); END;
