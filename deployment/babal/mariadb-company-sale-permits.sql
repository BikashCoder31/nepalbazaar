-- First-party pilot for one verified buyer, one approved offer and one prepaid delivery.
-- Install after pricing, 0177 and 0178 with writers paused. Existing agreements,
-- orders, balances, invoice records and credentials are never changed.
-- The immutable line is claimed between the order and its item in the checkout batch.
-- It cannot authorize a second item, survive a rollback, or be reused on cancellation.
-- Optional upgrade after the six pricing migrations. Pause writers first.
-- Refuse to replace a missing or unrecognized guard.
DELIMITER $$
BEGIN NOT ATOMIC
  IF NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA=DATABASE() AND BINARY TRIGGER_NAME='order_item_pricing_snapshot_insert'
    AND SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,EVENT_MANIPULATION,ACTION_TIMING,ACTION_ORDER,
      REPLACE(ACTION_STATEMENT,CONCAT(CHAR(13),CHAR(10)),CHAR(10))),256)
    IN ('f66207ad8ebb1e558a902969ea70a41db91245f01cb6ecb3179a10bca43b62d0','358c55cdf17a4e0e190e2a61f6bb516fda185e4e90d4fd689a481e6c988dd8da')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='unknown_pricing_insert_guard';
  END IF;
END$$
DELIMITER ;
CREATE TABLE company_sale_permits (
  id VARCHAR(191) NOT NULL,
  seller_id VARCHAR(191) NOT NULL REFERENCES seller_profiles(id),
  owner_id VARCHAR(191) NOT NULL REFERENCES users(id),
  product_id VARCHAR(191) NOT NULL REFERENCES products(id),
  offer_id VARCHAR(191) NOT NULL REFERENCES product_offer_identities(id),
  offer_version_id VARCHAR(191) NOT NULL REFERENCES product_offer_versions(id),
  public_version_id VARCHAR(191) NOT NULL,
  buyer_id VARCHAR(191) NOT NULL REFERENCES users(id),
  financial_scope_id VARCHAR(191) NOT NULL REFERENCES managed_live_financial_scopes(id),
  approved_by VARCHAR(191) NOT NULL REFERENCES users(id),
  approved_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  evidence_reference VARCHAR(191) NOT NULL,
  evidence_digest VARCHAR(191) NOT NULL,
  request_id VARCHAR(191) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY company_sale_product(product_id),
  UNIQUE KEY company_sale_request(request_id),
  CONSTRAINT company_sale_window CHECK(approved_at>0 AND expires_at>approved_at AND expires_at<=approved_at+86400000),
  CONSTRAINT company_sale_parties CHECK(approved_by<>owner_id AND approved_by<>buyer_id AND buyer_id<>owner_id),
  CONSTRAINT company_sale_reference CHECK(octet_length(trim(evidence_reference))>=10 AND octet_length(evidence_digest)=64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE company_sale_revocations (
  permit_id VARCHAR(191) NOT NULL REFERENCES company_sale_permits(id),
  revoked_by VARCHAR(191) NOT NULL REFERENCES users(id),
  revoked_at BIGINT NOT NULL,
  reason VARCHAR(191) NOT NULL,
  PRIMARY KEY (permit_id),
  CONSTRAINT company_sale_revoke_reason CHECK(octet_length(trim(reason))>=10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE company_sale_lines (
  permit_id VARCHAR(191) NOT NULL REFERENCES company_sale_permits(id),
  order_id VARCHAR(191) NOT NULL REFERENCES orders(id),
  order_item_id VARCHAR(191) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (permit_id),
  UNIQUE KEY company_sale_order(order_id),
  UNIQUE KEY company_sale_item(order_item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
DELIMITER $$
CREATE TRIGGER company_sale_permit_source BEFORE INSERT ON company_sale_permits FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_permits a
    WHERE a.id=NEW.id OR a.product_id=NEW.product_id OR a.request_id=NEW.request_id)
  OR NOT EXISTS (
    SELECT 1 FROM users admin
    JOIN user_roles authority ON authority.user_id=admin.id AND authority.role='super_admin'
    JOIN users buyer ON buyer.id=NEW.buyer_id AND buyer.status='active'
    JOIN user_roles customer ON customer.user_id=buyer.id AND customer.role='customer'
    JOIN account_email_verifications email ON email.user_id=buyer.id AND email.email=LOWER(buyer.email)
    JOIN seller_profiles s ON s.id=NEW.seller_id AND s.user_id=NEW.owner_id
    JOIN users owner_account ON owner_account.id=s.user_id AND owner_account.status='active'
    JOIN seller_participation_profiles sp ON sp.seller_id=s.id
    JOIN products p ON p.id=NEW.product_id AND p.seller_id=s.id
    JOIN product_offer_current offer ON offer.product_id=p.id AND offer.offer_id=NEW.offer_id AND offer.version_id=NEW.offer_version_id
    JOIN product_publication_heads publication ON publication.product_id=p.id AND publication.current_version_id=NEW.public_version_id
    JOIN managed_live_financial_scopes scope ON scope.id=NEW.financial_scope_id
    JOIN managed_live_invoice_series series ON series.financial_scope_id=scope.id
    WHERE admin.id=NEW.approved_by AND admin.status='active' AND email.verified_at IS NOT NULL
      AND s.status IN ('under_review','approved') AND sp.participation_route='managed_maker'
      AND sp.application_stage='approved_for_activation' AND p.status='published' AND p.return_eligible=1
      AND scope.series_prefix='HB' AND scope.series_version='HB-V1' AND scope.opening_number=1
      AND scope.reviewed_at<=NEW.approved_at
      AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM seller_restrictions restriction WHERE restriction.seller_id=s.id
        AND (restriction.mode='disabled' OR (restriction.mode='suspended' AND restriction.suspended_until>NEW.approved_at)))
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_evidence_required';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_permit_update BEFORE UPDATE ON company_sale_permits FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_permit_delete BEFORE DELETE ON company_sale_permits FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_revoke_source BEFORE INSERT ON company_sale_revocations FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_revocations r WHERE r.permit_id=NEW.permit_id)
  OR NOT EXISTS (
    SELECT 1 FROM company_sale_permits a
    JOIN users u ON u.id=NEW.revoked_by AND u.status='active'
    JOIN user_roles authority ON authority.user_id=u.id AND authority.role='super_admin'
    WHERE a.id=NEW.permit_id AND NEW.revoked_at>=a.approved_at
      AND NOT EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.permit_id=a.id) FOR UPDATE
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_evidence_required';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_revoke_update BEFORE UPDATE ON company_sale_revocations FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_revoke_delete BEFORE DELETE ON company_sale_revocations FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_line_source BEFORE INSERT ON company_sale_lines FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_lines l
    WHERE l.order_item_id=NEW.order_item_id OR l.permit_id=NEW.permit_id OR l.order_id=NEW.order_id)
  OR NOT EXISTS (
    SELECT 1 FROM company_sale_permits a JOIN orders o ON o.id=NEW.order_id AND o.customer_id=a.buyer_id
    WHERE a.id=NEW.permit_id AND a.approved_at<=NEW.created_at AND NEW.created_at<a.expires_at
      AND NOT EXISTS (SELECT 1 FROM company_sale_revocations r WHERE r.permit_id=a.id)
      AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id OR i.id=NEW.order_item_id)
      AND o.created_at=NEW.created_at AND o.delivery_for='self' AND o.status='pending_payment'
      AND o.payment_mode='prepaid' AND o.payment_status='pending' AND o.currency='NPR'
      AND o.item_subtotal_paisa=10000 AND o.delivery_charge_paisa=12000 AND o.grand_total_paisa=22000
      AND o.buyer_platform_fee_paisa=0 AND o.seller_discount_paisa=0 AND o.tax_total_paisa=0
      AND o.wallet_credit_paisa=0 AND o.referral_discount_paisa=0 AND o.promo_discount_paisa=0
      AND JSON_VALUE(o.delivery_rate_snapshot_json,'$.ncm.deliveryType')='Door2Door'
      AND JSON_LENGTH(JSON_EXTRACT(o.delivery_rate_snapshot_json,'$.ncm.shipments'))=1
      AND JSON_VALUE(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].sellerId')=a.seller_id
      AND JSON_VALUE(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].amountPaisa')=12000
      AND JSON_VALUE(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].originBranch')='BIRGUNJ'
      AND JSON_VALUE(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].destinationBranch')='BIRGUNJ'
      AND EXISTS (
    SELECT 1 FROM users admin
    JOIN user_roles authority ON authority.user_id=admin.id AND authority.role='super_admin'
    JOIN users buyer ON buyer.id=a.buyer_id AND buyer.status='active'
    JOIN user_roles customer ON customer.user_id=buyer.id AND customer.role='customer'
    JOIN account_email_verifications email ON email.user_id=buyer.id AND email.email=LOWER(buyer.email)
    JOIN seller_profiles s ON s.id=a.seller_id AND s.user_id=a.owner_id
    JOIN users owner_account ON owner_account.id=s.user_id AND owner_account.status='active'
    JOIN seller_participation_profiles sp ON sp.seller_id=s.id
    JOIN products p ON p.id=a.product_id AND p.seller_id=s.id
    JOIN product_offer_current offer ON offer.product_id=p.id AND offer.offer_id=a.offer_id AND offer.version_id=a.offer_version_id
    JOIN product_publication_heads publication ON publication.product_id=p.id AND publication.current_version_id=a.public_version_id
    JOIN managed_live_financial_scopes scope ON scope.id=a.financial_scope_id
    JOIN managed_live_invoice_series series ON series.financial_scope_id=scope.id
    WHERE admin.id=a.approved_by AND admin.status='active' AND email.verified_at IS NOT NULL
      AND s.status IN ('under_review','approved') AND sp.participation_route='managed_maker'
      AND sp.application_stage='approved_for_activation' AND p.status='published' AND p.return_eligible=1
      AND scope.series_prefix='HB' AND scope.series_version='HB-V1' AND scope.opening_number=1
      AND scope.reviewed_at<=a.approved_at
      AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM seller_restrictions restriction WHERE restriction.seller_id=s.id
        AND (restriction.mode='disabled' OR (restriction.mode='suspended' AND restriction.suspended_until>NEW.created_at)))
  )
    FOR UPDATE
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_evidence_required';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_line_update BEFORE UPDATE ON company_sale_lines FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_line_delete BEFORE DELETE ON company_sale_lines FOR EACH ROW
BEGIN
  IF 1=1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_exact_item BEFORE INSERT ON order_items FOR EACH ROW
BEGIN
  IF (NEW.commission_rule_version='company-owned-v1' OR EXISTS (
    SELECT 1 FROM company_sale_lines l WHERE l.order_id=NEW.order_id OR l.order_item_id=NEW.id))
  AND NOT EXISTS (SELECT 1 FROM company_sale_lines l JOIN company_sale_permits a ON a.id=l.permit_id
          JOIN offer_stock_reservations r ON r.id=NEW.offer_reservation_id AND r.offer_id=a.offer_id
          WHERE l.order_item_id=NEW.id AND l.order_id=NEW.order_id AND l.created_at=NEW.created_at
            AND a.product_id=NEW.product_id AND a.seller_id=NEW.seller_id AND r.version_id=a.offer_version_id
            AND r.customer_id=a.buyer_id AND r.state='reserved' AND r.quantity=1
            AND JSON_VALUE(r.snapshot_json,'$.publicVersionId')=a.public_version_id
            AND NEW.commission_rule_version='company-owned-v1' AND NEW.seller_agreement_version='company-owned-v1'
            AND NEW.commission_bps=0 AND NEW.commission_paisa=0 AND NEW.quantity=1
            AND NEW.unit_price_paisa=6000 AND NEW.line_total_paisa=6000 AND NEW.commission_base_paisa=6000
            AND NEW.return_eligible_snapshot=1 AND NEW.seller_discount_paisa=0
            AND NEW.platform_discount_paisa=0 AND NEW.tax_paisa=0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_evidence_required';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_item_locked BEFORE UPDATE ON order_items FOR EACH ROW
BEGIN
  IF (NEW.commission_rule_version='company-owned-v1' OR OLD.commission_rule_version='company-owned-v1')
  AND NOT (NEW.commission_rule_version <=> OLD.commission_rule_version AND NEW.seller_agreement_version <=> OLD.seller_agreement_version
    AND NEW.order_id <=> OLD.order_id AND NEW.id <=> OLD.id AND NEW.seller_id <=> OLD.seller_id AND NEW.product_id <=> OLD.product_id
    AND NEW.commission_paisa=0 AND NEW.commission_bps=0 AND NEW.quantity=1 AND NEW.unit_price_paisa=6000
    AND NEW.line_total_paisa=6000 AND NEW.commission_base_paisa=6000) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_item_retain BEFORE DELETE ON order_items FOR EACH ROW
BEGIN
  IF OLD.commission_rule_version='company-owned-v1' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_record_retained';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_fonepay_only BEFORE INSERT ON payments FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_id=NEW.order_id)
    AND NOT (NEW.provider='fonepay' AND NEW.method='bank' AND NEW.amount_paisa=22000 AND NEW.currency='NPR') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_fonepay_required';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_no_maker BEFORE INSERT ON managed_commercial_snapshots FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_no_maker';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_no_ledger_insert BEFORE INSERT ON seller_ledger_entries FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id
    OR l.order_id=(SELECT f.order_id FROM refunds f WHERE f.id=NEW.refund_id)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_no_seller_ledger';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_no_seller_cost_insert BEFORE INSERT ON refund_cost_allocations FOR EACH ROW
BEGIN
  IF NEW.party='seller' AND EXISTS (SELECT 1 FROM company_sale_lines l
    JOIN refunds f ON f.order_id=l.order_id WHERE f.id=NEW.refund_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_no_seller_cost';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_no_ledger_update BEFORE UPDATE ON seller_ledger_entries FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id
    OR l.order_id=(SELECT f.order_id FROM refunds f WHERE f.id=NEW.refund_id)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_no_seller_ledger';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE TRIGGER company_sale_no_seller_cost_update BEFORE UPDATE ON refund_cost_allocations FOR EACH ROW
BEGIN
  IF NEW.party='seller' AND EXISTS (SELECT 1 FROM company_sale_lines l
    JOIN refunds f ON f.order_id=l.order_id WHERE f.id=NEW.refund_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='company_sale_no_seller_cost';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE OR REPLACE TRIGGER order_items_require_available_inventory BEFORE INSERT ON order_items FOR EACH ROW
BEGIN
  DECLARE product_seller VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL;
  DECLARE legacy_stock BIGINT DEFAULT NULL;
  DECLARE mapped_inventory TINYINT DEFAULT 0;

  SELECT p.seller_id, p.inventory_quantity INTO product_seller, legacy_stock
    FROM products p
    WHERE p.id=NEW.product_id AND p.status='published'
    FOR UPDATE;
  IF product_seller IS NULL OR NOT EXISTS (
    SELECT 1
    FROM seller_profiles s
    JOIN users u ON u.id=s.user_id
    LEFT JOIN seller_participation_profiles participation ON participation.seller_id=s.id
    WHERE s.id=product_seller
      AND u.status='active'
      AND (
        (s.status='approved' AND (participation.participation_route IS NULL OR participation.participation_route='registered_seller'))
        OR (participation.participation_route='managed_maker'
          AND participation.application_stage='approved_for_activation'
          AND s.status IN ('under_review','approved') AND NEW.seller_id=s.id
          AND NEW.commission_rule_version='company-owned-v1'
          AND EXISTS(SELECT 1 FROM company_sale_lines l JOIN company_sale_permits a ON a.id=l.permit_id
            WHERE l.order_id=NEW.order_id AND l.order_item_id=NEW.id AND a.seller_id=s.id
              AND a.owner_id=s.user_id AND a.product_id=NEW.product_id))
        OR (
          participation.participation_route='managed_maker'
          AND participation.application_stage='active'
          AND participation.commercial_model IS NOT NULL
          AND participation.legal_seller_reference IS NOT NULL
          AND participation.invoice_issuer_reference IS NOT NULL
          AND (participation.payout_beneficiary_reference IS NOT NULL OR (
          participation.commercial_model='managed_sale_linked_percentage_v1' AND EXISTS (
            SELECT 1 FROM managed_live_activation_decisions a
            JOIN managed_live_clearances c ON c.id=a.clearance_id AND c.seller_id=a.seller_id AND c.owner_id=a.owner_id
            WHERE a.seller_id=s.id AND a.owner_id=s.user_id AND a.model=participation.commercial_model
              AND c.state='active' AND c.material_scope_digest=a.material_scope_digest
              AND NOT EXISTS(SELECT 1 FROM managed_live_activation_decisions newer WHERE newer.seller_id=s.id AND newer.revision>a.revision)
          )))
          AND participation.managed_agreement_version IS NOT NULL
          AND participation.managed_agreement_accepted_at IS NOT NULL
        )
      )
    FOR UPDATE
  ) OR EXISTS (
    SELECT 1 FROM product_deletions d WHERE d.product_id=NEW.product_id FOR UPDATE
  ) OR EXISTS (
    SELECT 1 FROM seller_restrictions restriction
    WHERE restriction.seller_id=product_seller AND (
      restriction.mode='disabled'
      OR (restriction.mode='suspended' AND restriction.suspended_until>UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)
    )
    FOR UPDATE
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='product_unavailable';
  END IF;

  SELECT h.inventory_mapped INTO mapped_inventory
    FROM product_offer_heads h WHERE h.product_id=NEW.product_id FOR UPDATE;
  IF mapped_inventory=1 THEN
    IF NOT EXISTS (
      SELECT 1
      FROM offer_stock_reservations r
      JOIN product_offer_identities i ON i.id=r.offer_id
      JOIN orders o ON o.id=NEW.order_id
      WHERE r.id=NEW.offer_reservation_id AND i.product_id=NEW.product_id
        AND r.state='reserved' AND r.quantity=NEW.quantity AND r.customer_id <=> o.customer_id
        AND JSON_UNQUOTE(JSON_EXTRACT(r.snapshot_json,'$.sellingPaisa'))=NEW.unit_price_paisa
        AND BINARY JSON_UNQUOTE(JSON_EXTRACT(r.snapshot_json,'$.sku'))=BINARY NEW.sku_snapshot
      FOR UPDATE
    ) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='exact_offer_reservation_required';
    END IF;
  ELSEIF NEW.offer_reservation_id IS NOT NULL OR NOT COALESCE(legacy_stock>=NEW.quantity,0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='product_unavailable';
  END IF;
END$$
DELIMITER ;
DELIMITER $$
CREATE OR REPLACE TRIGGER managed_live_invoice_original_source BEFORE INSERT ON managed_invoice_groups FOR EACH ROW BEGIN IF (NEW.record_kind='live' AND NOT (
 EXISTS(SELECT 1 FROM managed_commercial_snapshots s JOIN order_items i ON i.id=s.order_item_id
   JOIN managed_live_financial_scopes f ON f.id=s.live_financial_scope_id
   WHERE i.order_id=NEW.order_id AND s.record_kind='live'
   AND ((JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.shop')) IS NULL AND s.invoice_issuer_reference=NEW.issuer_reference)
    OR (NEW.issuer_reference=CONCAT('shop:',i.seller_id) AND i.seller_id=s.seller_id
     AND i.seller_id=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.shop.id'))
     AND s.invoice_issuer_reference=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.reference'))
     AND JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.kind'))='company'))
   AND f.id=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.financialScopeId'))
   AND f.issuer_model=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuerModel'))
   AND f.issuer_scope_digest=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuerScopeDigest')))
 OR EXISTS(SELECT 1 FROM company_sale_lines l
   JOIN company_sale_permits a ON a.id=l.permit_id
   JOIN order_items i ON i.id=l.order_item_id AND i.order_id=l.order_id AND i.seller_id=a.seller_id
   JOIN managed_live_financial_scopes f ON f.id=a.financial_scope_id
   WHERE i.order_id=NEW.order_id AND NEW.issuer_reference=CONCAT('shop:',i.seller_id)
   AND i.commission_rule_version='company-owned-v1' AND i.product_id=a.product_id
   AND i.seller_id=JSON_VALUE(NEW.snapshot_json,'$.shop.id')
   AND JSON_VALUE(NEW.snapshot_json,'$.issuer.kind')='company'
   AND f.company_entity_reference=JSON_VALUE(NEW.snapshot_json,'$.issuer.reference')
   AND f.id=JSON_VALUE(NEW.snapshot_json,'$.financialScopeId')
   AND f.issuer_model=JSON_VALUE(NEW.snapshot_json,'$.issuerModel')
   AND f.issuer_scope_digest=JSON_VALUE(NEW.snapshot_json,'$.issuerScopeDigest')
   AND JSON_VALUE(NEW.snapshot_json,'$.issuer.pan')=JSON_VALUE(f.issuer_snapshot_json,'$.taxRegistrationNumber')
   AND JSON_VALUE(NEW.snapshot_json,'$.issuer.legalName')=JSON_VALUE(f.issuer_snapshot_json,'$.legalName')
   AND JSON_VALUE(NEW.snapshot_json,'$.goodsPaisa')=10000 AND JSON_VALUE(NEW.snapshot_json,'$.deliveryPaisa')=12000
   AND JSON_VALUE(NEW.snapshot_json,'$.totalPaisa')=22000 AND JSON_UNQUOTE(JSON_EXTRACT(NEW.snapshot_json,'$.taxDocument'))='false'
   AND JSON_VALUE(NEW.snapshot_json,'$.items[0].orderItemId')=i.id
   AND NOT EXISTS (SELECT 1 FROM managed_commercial_snapshots ms WHERE ms.order_item_id=i.id))
 OR EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles p ON p.id=i.seller_id
   WHERE i.order_id=NEW.order_id AND NEW.issuer_reference=CONCAT('shop:',i.seller_id)
   AND i.seller_id=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.shop.id'))
   AND JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.kind'))='registered'
   AND JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.reference'))=CONCAT('registered:',i.seller_id)
   AND JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuerModel'))='registered_shop_v1'
   AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.financialScopeId')) IS NULL
   AND p.status='approved' AND p.tax_mode IN ('PAN','VAT','BOTH') AND p.tax_mode=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.taxMode'))
   AND JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.taxDocument'))='false'
   AND length(p.tax_registration_number)=9 AND p.tax_registration_number=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.pan'))
   AND p.legal_name=JSON_UNQUOTE(json_extract(NEW.snapshot_json,'$.issuer.legalName'))
   AND NOT EXISTS(SELECT 1 FROM seller_participation_profiles sp WHERE sp.seller_id=p.id AND sp.participation_route='managed_maker')
   AND NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots ms WHERE ms.order_item_id=i.id))
)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_invoice_original_source_required'; END IF; END$$
DELIMITER ;
DELIMITER $$
CREATE OR REPLACE TRIGGER order_item_pricing_snapshot_insert BEFORE INSERT ON order_item_pricing_snapshots FOR EACH ROW PRECEDES priced_order_acceptance_snapshot_insert
BEGIN
  DECLARE addition, customer_unit, customer_subtotal, customer_total, credit_applied, cash_payable DECIMAL(25,0);
  IF EXISTS(SELECT 1 FROM order_item_pricing_snapshots WHERE order_item_id=NEW.order_item_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_immutable';
  END IF;
  IF NOT JSON_VALID(NEW.snapshot_json) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_mismatch';
  END IF;
  SET addition=JSON_VALUE(NEW.snapshot_json,'$.additionPaisa'),
      customer_unit=JSON_VALUE(NEW.snapshot_json,'$.customerUnitPaisa'),
      customer_subtotal=JSON_VALUE(NEW.snapshot_json,'$.customerSubtotalPaisa'),
      customer_total=JSON_VALUE(NEW.snapshot_json,'$.customerTotalPaisa'),
      credit_applied=JSON_VALUE(NEW.snapshot_json,'$.creditAppliedPaisa'),
      cash_payable=JSON_VALUE(NEW.snapshot_json,'$.cashPayablePaisa');
  IF NOT EXISTS(
    SELECT 1
    FROM order_items AS item
    JOIN orders AS purchase ON purchase.id=item.order_id
    JOIN order_item_offer_snapshots AS offer ON offer.order_item_id=item.id
      AND offer.reservation_id=item.offer_reservation_id AND offer.legacy_mapping=0
    LEFT JOIN managed_commercial_snapshots AS managed ON managed.order_item_id=item.id
    LEFT JOIN business_setting_versions AS policy ON policy.setting_key='price_addition_policy'
      AND policy.status='published' AND policy.version=(
        SELECT MAX(latest.version) FROM business_setting_versions latest
        WHERE latest.setting_key='price_addition_policy' AND latest.status='published')
    WHERE ((policy.id IS NULL AND JSON_VALUE(NEW.snapshot_json,'$.policyVersion') IS NULL) OR (
        policy.version>0 AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.policyVersion'))='INTEGER' AND JSON_VALUE(NEW.snapshot_json,'$.policyVersion')=policy.version
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.enabled'))='BOOLEAN' AND JSON_VALUE(policy.value_json,'$.enabled')=1
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.thresholdPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0)) BETWEEN 100 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.lowAdditionPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.highAdditionPaisa'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND 100000000
        AND JSON_TYPE(JSON_EXTRACT(policy.value_json,'$.nonReturnableBps'))='INTEGER' AND CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0)) BETWEEN 0 AND 10000
        AND CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0)) % 100=0 AND CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) % 100=0 AND CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) % 100=0))
      AND item.id=NEW.order_item_id AND BINARY item.id=BINARY NEW.order_item_id
      AND BINARY item.order_id=BINARY NEW.order_id AND item.created_at=NEW.created_at
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.ruleVersion')='variant-price-addition-v1'
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.offerId')=BINARY offer.offer_id
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.offerVersionId')=BINARY offer.version_id
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.publicVersionId')=BINARY JSON_VALUE(offer.snapshot_json,'$.publicVersionId')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.publicVersionId'))='STRING'
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.returnEligible'))='BOOLEAN'
      AND (JSON_UNQUOTE(JSON_EXTRACT(NEW.snapshot_json,'$.returnEligible'))='true')=item.return_eligible_snapshot
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.quantity'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.quantity')=item.quantity
      AND item.quantity BETWEEN 1 AND 1000
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.sellerBasePaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.sellerBasePaisa')=item.unit_price_paisa
      AND JSON_VALUE(offer.snapshot_json,'$.sellingPaisa')=item.unit_price_paisa
      AND item.unit_price_paisa BETWEEN 1 AND 9007199254740991
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.additionPaisa'))='INTEGER'
      AND addition BETWEEN 0 AND 9007199254740991
      AND addition=CASE
        WHEN policy.id IS NOT NULL THEN CASE
            WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<CAST(JSON_VALUE(policy.value_json,'$.thresholdPaisa') AS DECIMAL(25,0))
              THEN CAST(JSON_VALUE(policy.value_json,'$.lowAdditionPaisa') AS DECIMAL(25,0)) ELSE CAST(JSON_VALUE(policy.value_json,'$.highAdditionPaisa') AS DECIMAL(25,0)) END
            ELSE 100 * ((item.unit_price_paisa DIV 1000000) * CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0))
              + (((item.unit_price_paisa % 1000000) * CAST(JSON_VALUE(policy.value_json,'$.nonReturnableBps') AS DECIMAL(25,0)) + 500000) DIV 1000000))
          END
          WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<40000 THEN 4000 ELSE 8000 END
        ELSE 100 * ((item.unit_price_paisa DIV 2000)
          + CASE WHEN item.unit_price_paisa % 2000 >= 1000 THEN 1 ELSE 0 END)
      END
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerUnitPaisa'))='INTEGER'
      AND customer_unit BETWEEN 1 AND 9007199254740991
      AND customer_unit=item.unit_price_paisa+addition
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.sellerFundedPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.sellerFundedPaisa')=item.seller_discount_paisa
      AND item.seller_discount_paisa>=0
      AND item.line_total_paisa=item.unit_price_paisa*item.quantity-item.seller_discount_paisa
      AND item.line_total_paisa BETWEEN 0 AND 9007199254740991
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.platformPromoPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.platformPromoPaisa')=item.promo_discount_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.platformReferralPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.discounts.platformReferralPaisa')=item.referral_discount_paisa
      AND item.platform_discount_paisa=item.promo_discount_paisa+item.referral_discount_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.promoCampaignId')) IN ('STRING','NULL')
      AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.discounts.promoCampaignId') <=> BINARY purchase.promo_campaign_id)
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.discounts.promoVersion')) IN ('INTEGER','NULL')
      AND (JSON_VALUE(NEW.snapshot_json,'$.discounts.promoVersion') <=> purchase.promo_revision)
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.taxPaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.taxPaisa')=item.tax_paisa AND item.tax_paisa>=0
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerSubtotalPaisa'))='INTEGER'
      AND customer_subtotal BETWEEN 1 AND 9007199254740991
      AND customer_subtotal=customer_unit*item.quantity
      AND item.seller_discount_paisa+item.platform_discount_paisa<=customer_subtotal
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.customerTotalPaisa'))='INTEGER'
      AND customer_total BETWEEN 0 AND 9007199254740991
      AND customer_total=customer_subtotal-item.seller_discount_paisa-item.platform_discount_paisa+item.tax_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.creditAppliedPaisa'))='INTEGER'
      AND credit_applied BETWEEN 0 AND purchase.wallet_credit_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.cashPayablePaisa'))='INTEGER'
      AND cash_payable BETWEEN 0 AND 9007199254740991
      AND cash_payable=customer_total-credit_applied
      AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.ruleVersion')=BINARY item.commission_rule_version
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.settingVersionId')) IN ('STRING','NULL')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.acceptanceId')) IN ('STRING','NULL')
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.bps'))='INTEGER'
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.basePaisa'))='INTEGER'
      AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=item.line_total_paisa
      AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.amountPaisa'))='INTEGER'
      AND CAST(JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa') AS DECIMAL(25,0)) BETWEEN 0 AND item.line_total_paisa
      AND (
        (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.kind')='registered'
          AND managed.order_item_id IS NULL AND item.commission_rule_version<>'company-owned-v1'
          AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.agreementVersion')=BINARY item.seller_agreement_version
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.bps')=item.commission_bps
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=item.commission_base_paisa
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa')=item.commission_paisa
        ) OR
        (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.kind')='company_owned'
          AND managed.order_item_id IS NULL AND BINARY item.commission_rule_version='company-owned-v1'
          AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.agreementVersion')='company-owned-v1'
          AND JSON_TYPE(JSON_EXTRACT(NEW.snapshot_json,'$.commission.settingVersionId'))='NULL'
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.bps')=0 AND JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa')=0
          AND customer_total=10000 AND cash_payable=10000
          AND EXISTS(SELECT 1 FROM company_sale_lines l WHERE l.order_id=item.order_id AND l.order_item_id=item.id
            AND BINARY l.permit_id=BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.acceptanceId'))
        ) OR
        (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.kind')='managed_sale_linked'
          AND managed.record_kind='live' AND managed.commercial_model='managed_sale_linked_percentage_v1'
          AND managed.seller_id=item.seller_id
          AND managed.product_value_paisa=item.unit_price_paisa*item.quantity
          AND managed.maker_funded_discount_paisa=item.seller_discount_paisa
          AND managed.platform_funded_discount_paisa=item.platform_discount_paisa
          AND BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.agreementVersion')=BINARY managed.agreement_version
          AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.settingVersionId') <=> BINARY managed.terms_setting_version_id)
          AND (BINARY JSON_VALUE(NEW.snapshot_json,'$.commission.acceptanceId') <=> BINARY managed.accepted_managed_detail_id)
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.bps')=managed.platform_retention_bps
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.basePaisa')=managed.eligible_base_paisa
          AND JSON_VALUE(NEW.snapshot_json,'$.commission.amountPaisa')=managed.platform_retained_paisa
        )
      )
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='order_item_pricing_mismatch';
  END IF;
END$$
DELIMITER ;
