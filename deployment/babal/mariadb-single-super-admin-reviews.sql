-- Apply after 0174. No data updates. Keep all other checks and indexes.
DELIMITER $$
CREATE OR REPLACE TRIGGER managed_supply_records_own_insert BEFORE INSERT ON managed_supply_records FOR EACH ROW BEGIN
 IF NEW.decided_by=NEW.created_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.decided_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='active_super_admin_required'; END IF;
END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_supply_records_own_update BEFORE UPDATE ON managed_supply_records FOR EACH ROW BEGIN
 IF (NOT (NEW.decided_by <=> OLD.decided_by) OR NOT (NEW.created_by <=> OLD.created_by)) AND NEW.decided_by=NEW.created_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.decided_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='active_super_admin_required'; END IF;
END$$
DELIMITER ;

-- Look up the original unnamed check by its exact expression, never its position.
SET @original_check = (SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='managed_supply_records'
 AND REPLACE(REPLACE(REPLACE(REPLACE(LOWER(CHECK_CLAUSE),'`',''),' ',''),'(',''),')','')='decided_byisnullordecided_by<>created_by');
SET @relax = IF(@original_check IS NULL, 'SELECT 1', CONCAT('ALTER TABLE managed_supply_records DROP CONSTRAINT `',REPLACE(@original_check,'`','``'),'`'));
PREPARE relax_rule FROM @relax;
EXECUTE relax_rule;
DEALLOCATE PREPARE relax_rule;

DELIMITER $$
CREATE OR REPLACE TRIGGER seller_route_transition_applications_own_insert BEFORE INSERT ON seller_route_transition_applications FOR EACH ROW BEGIN
 IF NEW.reviewed_by=NEW.requested_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.reviewed_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='active_super_admin_required'; END IF;
END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER seller_route_transition_applications_own_update BEFORE UPDATE ON seller_route_transition_applications FOR EACH ROW BEGIN
 IF (NOT (NEW.reviewed_by <=> OLD.reviewed_by) OR NOT (NEW.requested_by <=> OLD.requested_by)) AND NEW.reviewed_by=NEW.requested_by AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.reviewed_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='active_super_admin_required'; END IF;
END$$
DELIMITER ;

-- Look up the original unnamed check by its exact expression, never its position.
SET @original_check = (SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='seller_route_transition_applications'
 AND REPLACE(REPLACE(REPLACE(REPLACE(LOWER(CHECK_CLAUSE),'`',''),' ',''),'(',''),')','')='reviewed_byisnullorreviewed_by<>requested_by');
SET @relax = IF(@original_check IS NULL, 'SELECT 1', CONCAT('ALTER TABLE seller_route_transition_applications DROP CONSTRAINT `',REPLACE(@original_check,'`','``'),'`'));
PREPARE relax_rule FROM @relax;
EXECUTE relax_rule;
DEALLOCATE PREPARE relax_rule;

DELIMITER $$
CREATE OR REPLACE TRIGGER recovery_calculation_current_reviewer BEFORE INSERT ON seller_recovery_calculation_answers FOR EACH ROW BEGIN
 IF NOT EXISTS(SELECT 1 FROM seller_recovery_calculation_reviews request
 JOIN seller_recovery_cases c ON c.id=request.case_id
 JOIN seller_profiles seller ON seller.id=c.seller_id
 JOIN users actor ON HEX(actor.id)=HEX(NEW.actor_id)
 JOIN user_roles role ON HEX(role.user_id)=HEX(actor.id) AND HEX(role.role)=HEX('super_admin')
 WHERE request.id=NEW.review_id AND request.case_id=NEW.case_id AND c.revision=NEW.case_revision AND HEX(actor.status)=HEX('active')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='recovery_calculation_current_reviewer_required'; END IF;
END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER availability_event_source BEFORE INSERT ON product_availability_events FOR EACH ROW BEGIN
IF NEW.revision<>COALESCE((SELECT revision+1 FROM product_availability_states WHERE product_id=NEW.product_id),0)
 OR NOT(NEW.previous_event_id <=> (SELECT last_event_id FROM product_availability_states WHERE product_id=NEW.product_id))
 OR NEW.owner_paused<>CASE WHEN NEW.kind IN ('owner_pause','owner_stop') THEN 1 WHEN NEW.kind='owner_resume' THEN 0 ELSE COALESCE((SELECT owner_paused FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NEW.owner_withdrawn<>CASE WHEN NEW.kind='owner_stop' THEN 1 WHEN NEW.kind='owner_restore' THEN 0 ELSE COALESCE((SELECT owner_withdrawn FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NEW.staff_withdrawn<>CASE WHEN NEW.kind='staff_withdraw' THEN 1 WHEN NEW.kind='staff_restore' THEN 0 ELSE COALESCE((SELECT staff_withdrawn FROM product_availability_states WHERE product_id=NEW.product_id),0) END
 OR NOT EXISTS(SELECT 1 FROM users u JOIN products p ON p.id=NEW.product_id JOIN seller_profiles s ON s.id=p.seller_id WHERE u.id=NEW.actor_id AND u.status='active' AND ((NEW.kind LIKE 'owner_%' AND s.user_id=u.id AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('seller','customer'))) OR (NEW.kind IN ('staff_withdraw','staff_restore') AND HEX(u.id)=HEX(NEW.actor_id) AND HEX(u.status)=HEX('active')
  AND EXISTS(SELECT 1 FROM user_roles r WHERE HEX(r.user_id)=HEX(u.id)
    AND (HEX(r.role)=HEX('super_admin') OR (HEX(r.role)=HEX('admin') AND s.user_id<>u.id
      AND NOT EXISTS(SELECT 1 FROM product_publication_links l JOIN product_intake_drafts d ON d.id=l.draft_id
        WHERE l.product_id=p.id AND d.owner_id=u.id)
      AND EXISTS(SELECT 1 FROM staff_permission_profiles g WHERE HEX(g.user_id)=HEX(u.id)
        AND json_valid(g.permissions_json) AND JSON_TYPE(g.permissions_json)='ARRAY' AND JSON_CONTAINS(g.permissions_json,JSON_QUOTE('job.products'))=1)))))))
 OR (NEW.kind IN ('owner_resume','owner_restore','staff_restore') AND NOT EXISTS(SELECT 1 FROM product_publication_heads h JOIN products p ON p.id=h.product_id WHERE h.product_id=NEW.product_id AND h.current_version_id=NEW.public_version_id AND p.status='published'))
 OR (NEW.kind='owner_resume' AND (NEW.staff_withdrawn=1 OR NEW.owner_withdrawn=1)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='availability_event_source'; END IF;
END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER registered_actual_execution_packet BEFORE UPDATE ON payouts FOR EACH ROW BEGIN IF (NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN users u ON u.id=NEW.processed_by JOIN user_roles r ON r.user_id=u.id WHERE p.registered_payout_id=NEW.id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND NOT EXISTS (SELECT 1 FROM payout_entries pe JOIN seller_ledger_entries e ON e.id=pe.ledger_entry_id
      JOIN order_items line ON line.id=e.order_item_id JOIN orders sale ON sale.id=line.order_id
      WHERE pe.payout_id=NEW.id AND pe.released_at IS NULL AND sale.customer_id=u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND JSON_TYPE(grants.permissions_json)='ARRAY' AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.payouts'))=1))) AND (CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=u.id)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='payout_requires_actual_execution_packet'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_actual_execution_packet BEFORE UPDATE ON managed_payouts FOR EACH ROW BEGIN IF (NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN users u ON u.id=CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END JOIN user_roles r ON r.user_id=u.id WHERE p.managed_payout_id=NEW.id AND p.seller_id=NEW.seller_id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND JSON_TYPE(grants.permissions_json)='ARRAY' AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.payouts'))=1))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_payout_requires_actual_execution_packet'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER fixed_actual_execution_packet BEFORE UPDATE ON managed_supplier_payments FOR EACH ROW BEGIN IF (NEW.status<>OLD.status AND NEW.status IN('paid','failed') AND NOT EXISTS(SELECT 1 FROM payout_transfer_packets p JOIN managed_supplier_obligations o ON o.id=NEW.obligation_id JOIN users u ON u.id=p.recorded_by JOIN user_roles r ON r.user_id=u.id WHERE p.supplier_payment_id=NEW.id AND p.seller_id=o.seller_id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa AND u.status='active' AND (r.role='super_admin' OR (
    HEX(r.role)=HEX('admin') AND HEX(r.user_id)=HEX(u.id) AND HEX(u.status)=HEX('active')
    AND HEX(p.recorded_by)=HEX(u.id)
    AND EXISTS (SELECT 1 FROM seller_profiles shop WHERE shop.id=p.seller_id AND shop.user_id<>u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND JSON_TYPE(grants.permissions_json)='ARRAY' AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.payouts'))=1))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixed_supplier_requires_actual_execution_packet'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_allocation_original_parties BEFORE INSERT ON managed_payout_allocations FOR EACH ROW BEGIN IF (EXISTS(SELECT 1 FROM managed_payouts p JOIN managed_entitlements e ON e.id=NEW.entitlement_id JOIN managed_commercial_snapshots allocation_party ON allocation_party.id=e.snapshot_id WHERE p.id=NEW.payout_id AND p.record_kind='live' AND (allocation_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=allocation_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=allocation_party.live_activation_decision_id WHERE party_owner.id=allocation_party.seller_id AND ((party_owner.user_id=NEW.actor_id OR party_decision.owner_id=NEW.actor_id
       OR allocation_party.live_customer_id=NEW.actor_id OR party_order.customer_id=NEW.actor_id)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.actor_id) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_allocation_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_prepare_parties BEFORE INSERT ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.prepared_by OR party_decision.owner_id=NEW.prepared_by
       OR payout_party.live_customer_id=NEW.prepared_by OR party_order.customer_id=NEW.prepared_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.prepared_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_approved_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='approved' AND (NEW.state<>OLD.state OR NOT (NEW.approved_by <=> OLD.approved_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.approved_by OR party_decision.owner_id=NEW.approved_by
       OR payout_party.live_customer_id=NEW.approved_by OR party_order.customer_id=NEW.approved_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.approved_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_processing_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='processing' AND (NEW.state<>OLD.state OR NOT (NEW.started_by <=> OLD.started_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.started_by OR party_decision.owner_id=NEW.started_by
       OR payout_party.live_customer_id=NEW.started_by OR party_order.customer_id=NEW.started_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.started_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_uncertain_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='uncertain' AND (NEW.state<>OLD.state OR NOT (NEW.recorded_by <=> OLD.recorded_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_paid_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='paid' AND (NEW.state<>OLD.state OR NOT (NEW.recorded_by <=> OLD.recorded_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_failed_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='failed' AND (NEW.state<>OLD.state OR NOT (NEW.recorded_by <=> OLD.recorded_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_packet_void_parties BEFORE UPDATE ON payout_transfer_packets FOR EACH ROW BEGIN IF (NEW.payout_model='managed' AND EXISTS(SELECT 1 FROM managed_payouts original_packet WHERE original_packet.id=NEW.managed_payout_id AND original_packet.record_kind='live') AND NEW.state='void' AND (NEW.state<>OLD.state OR NOT (NEW.recorded_by <=> OLD.recorded_by)) AND EXISTS(SELECT 1 FROM managed_payout_allocations party_allocation JOIN managed_entitlements party_earning ON party_earning.id=party_allocation.entitlement_id JOIN managed_commercial_snapshots payout_party ON payout_party.id=party_earning.snapshot_id WHERE party_allocation.payout_id=NEW.managed_payout_id AND (payout_party.record_kind='live' AND EXISTS(SELECT 1 FROM seller_profiles party_owner JOIN order_items party_item ON party_item.id=payout_party.order_item_id JOIN orders party_order ON party_order.id=party_item.order_id JOIN managed_live_activation_decisions party_decision ON party_decision.id=payout_party.live_activation_decision_id WHERE party_owner.id=payout_party.seller_id AND ((party_owner.user_id=NEW.recorded_by OR party_decision.owner_id=NEW.recorded_by
       OR payout_party.live_customer_id=NEW.recorded_by OR party_order.customer_id=NEW.recorded_by)
    AND NOT EXISTS(SELECT 1 FROM users sa JOIN user_roles sr ON sr.user_id=sa.id
      WHERE HEX(sa.id)=HEX(NEW.recorded_by) AND HEX(sa.status)=HEX('active') AND HEX(sr.role)=HEX('super_admin'))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_packet_party_requires_independent_actor'; END IF; END$$
DELIMITER ;

-- A delegated refund still requires the original payment, actor, exact amount and proof.
DELIMITER $$
CREATE OR REPLACE TRIGGER refund_execution_packet_required BEFORE UPDATE ON refunds FOR EACH ROW BEGIN IF (NEW.status<>OLD.status AND NEW.status IN('processing','paid','failed') AND (NOT EXISTS(SELECT 1 FROM outgoing_payment_packets p JOIN refund_obligations o ON o.id=p.obligation_id JOIN users u ON u.id=NEW.processed_by JOIN user_roles role ON role.user_id=u.id
  WHERE o.source_kind='return_refund' AND o.source_id=NEW.id AND p.state=NEW.status AND p.amount_paisa=NEW.amount_paisa-NEW.wallet_credit_paisa-NEW.referral_discount_paisa-NEW.promo_discount_paisa
  AND u.status='active' AND (role.role='super_admin' OR (
    HEX(role.role)=HEX('admin') AND HEX(u.id)=HEX(NEW.processed_by)
    AND o.customer_id<>u.id
    AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
      WHERE line.order_id=o.order_id AND shop.user_id=u.id)
    AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
      AND json_valid(grants.permissions_json) AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.refunds'))=1))) AND (CASE WHEN NEW.status='processing' THEN p.started_by ELSE p.recorded_by END)=u.id
  AND (NEW.status<>'paid' OR p.amount_paisa=0 OR p.bank_at IS NOT NULL AND p.transaction_identity_hash IS NOT NULL AND length(p.evidence_reference)>=8)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='refund_requires_actual_execution_packet'; END IF; END$$
DELIMITER ;

DELIMITER $$
-- The same reviewer can approve a large refund only with the Refunds job and no personal interest, or as an active Super Admin.
CREATE OR REPLACE TRIGGER refunds_single_sa_insert BEFORE INSERT ON refunds FOR EACH ROW BEGIN IF NEW.high_value_approved_by=NEW.approved_by AND NOT EXISTS(
      SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE HEX(u.id)=HEX(NEW.high_value_approved_by) AND HEX(u.status)=HEX('active') AND (
        HEX(r.role)=HEX('super_admin') OR (
          HEX(r.role)=HEX('admin') AND HEX(NEW.approved_by)=HEX(u.id)
          AND EXISTS (SELECT 1 FROM orders source_order WHERE source_order.id=NEW.order_id AND source_order.customer_id<>u.id)
          AND NOT EXISTS (SELECT 1 FROM return_requests rr WHERE rr.id=NEW.return_request_id AND rr.requested_by=u.id)
          AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
            WHERE line.order_id=NEW.order_id AND shop.user_id=u.id)
          AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
            AND json_valid(grants.permissions_json) AND JSON_TYPE(grants.permissions_json)='ARRAY' AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.refunds'))=1))))
 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='refunds_approval_requires_active_super_admin'; END IF; END$$
DELIMITER ;

DELIMITER $$
CREATE OR REPLACE TRIGGER refunds_single_sa_update BEFORE UPDATE ON refunds FOR EACH ROW BEGIN IF (NOT(NEW.high_value_approved_by<=>OLD.high_value_approved_by) OR NOT(NEW.approved_by<=>OLD.approved_by) OR (NEW.status='approved' AND OLD.status<>'approved')) AND NEW.high_value_approved_by=NEW.approved_by AND NOT EXISTS(
      SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE HEX(u.id)=HEX(NEW.high_value_approved_by) AND HEX(u.status)=HEX('active') AND (
        HEX(r.role)=HEX('super_admin') OR (
          HEX(r.role)=HEX('admin') AND HEX(NEW.approved_by)=HEX(u.id)
          AND EXISTS (SELECT 1 FROM orders source_order WHERE source_order.id=NEW.order_id AND source_order.customer_id<>u.id)
          AND NOT EXISTS (SELECT 1 FROM return_requests rr WHERE rr.id=NEW.return_request_id AND rr.requested_by=u.id)
          AND NOT EXISTS (SELECT 1 FROM order_items line JOIN seller_profiles shop ON shop.id=line.seller_id
            WHERE line.order_id=NEW.order_id AND shop.user_id=u.id)
          AND EXISTS (SELECT 1 FROM staff_permission_profiles grants WHERE HEX(grants.user_id)=HEX(u.id)
            AND json_valid(grants.permissions_json) AND JSON_TYPE(grants.permissions_json)='ARRAY' AND JSON_CONTAINS(grants.permissions_json,JSON_QUOTE('job.refunds'))=1))))
 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='refunds_approval_requires_active_super_admin'; END IF; END$$
DELIMITER ;
