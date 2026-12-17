-- One writer row per database. Reprints, credits and payment receipts never update it.
CREATE TABLE shop_invoice_counter (
 id BIGINT PRIMARY KEY NOT NULL,
 last_number BIGINT NOT NULL,
 CONSTRAINT shop_invoice_singleton CHECK(id=1),
 CONSTRAINT shop_invoice_range CHECK(last_number>=0 AND last_number<=9007199254740991)
) ENGINE=InnoDB;
INSERT INTO shop_invoice_counter(id,last_number) VALUES(1,0);
DELIMITER $$
CREATE OR REPLACE TRIGGER shop_invoice_next BEFORE UPDATE ON shop_invoice_counter FOR EACH ROW BEGIN IF (NEW.id<>OLD.id OR NEW.last_number<>OLD.last_number+1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='shop_invoice_sequence_required'; END IF; END$$
DELIMITER ;
DELIMITER $$
CREATE OR REPLACE TRIGGER shop_invoice_retain BEFORE DELETE ON shop_invoice_counter FOR EACH ROW BEGIN IF (1=1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='shop_invoice_counter_retained'; END IF; END$$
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
CREATE OR REPLACE TRIGGER managed_live_financial_scope_actor BEFORE INSERT ON managed_live_financial_scopes FOR EACH ROW BEGIN IF (NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id=NEW.reviewed_by AND u.status='active' AND r.role='super_admin') OR length(NEW.company_scope_digest)<>64 OR length(NEW.issuer_scope_digest)<>64 OR substr(NEW.series_prefix,1,3)='SIM' OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(NEW.issuer_snapshot_json,'$.taxMode')),'')<>'PAN' OR (length(NEW.series_prefix)<3 AND NOT (HEX(NEW.series_prefix)=HEX('HB') AND NEW.opening_number=1)) OR length(NEW.series_prefix)>60) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='managed_live_financial_scope_review_required'; END IF; END$$
DELIMITER ;
