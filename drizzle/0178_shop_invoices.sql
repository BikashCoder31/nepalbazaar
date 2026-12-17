-- One writer row per database. Reprints, credits and payment receipts never update it.
CREATE TABLE shop_invoice_counter (
 id INTEGER PRIMARY KEY NOT NULL,
 last_number INTEGER NOT NULL,
 CONSTRAINT shop_invoice_singleton CHECK(id=1),
 CONSTRAINT shop_invoice_range CHECK(last_number>=0 AND last_number<=9007199254740991)
);
--> statement-breakpoint
INSERT INTO shop_invoice_counter(id,last_number) VALUES(1,0);
--> statement-breakpoint
CREATE TRIGGER shop_invoice_next BEFORE UPDATE ON shop_invoice_counter WHEN NEW.id<>OLD.id OR NEW.last_number<>OLD.last_number+1 BEGIN SELECT RAISE(ABORT,'shop_invoice_sequence_required'); END;
--> statement-breakpoint
CREATE TRIGGER shop_invoice_retain BEFORE DELETE ON shop_invoice_counter WHEN 1=1 BEGIN SELECT RAISE(ABORT,'shop_invoice_counter_retained'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_invoice_original_source;
--> statement-breakpoint
CREATE TRIGGER managed_live_invoice_original_source BEFORE INSERT ON managed_invoice_groups WHEN NEW.record_kind='live' AND NOT (
 EXISTS(SELECT 1 FROM managed_commercial_snapshots s JOIN order_items i ON i.id=s.order_item_id
   JOIN managed_live_financial_scopes f ON f.id=s.live_financial_scope_id
   WHERE i.order_id=NEW.order_id AND s.record_kind='live'
   AND ((json_type(NEW.snapshot_json,'$.shop') IS NULL AND s.invoice_issuer_reference=NEW.issuer_reference)
    OR (NEW.issuer_reference='shop:'||i.seller_id AND i.seller_id=s.seller_id
     AND i.seller_id=json_extract(NEW.snapshot_json,'$.shop.id')
     AND s.invoice_issuer_reference=json_extract(NEW.snapshot_json,'$.issuer.reference')
     AND json_extract(NEW.snapshot_json,'$.issuer.kind')='company'))
   AND f.id=json_extract(NEW.snapshot_json,'$.financialScopeId')
   AND f.issuer_model=json_extract(NEW.snapshot_json,'$.issuerModel')
   AND f.issuer_scope_digest=json_extract(NEW.snapshot_json,'$.issuerScopeDigest'))
 OR EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles p ON p.id=i.seller_id
   WHERE i.order_id=NEW.order_id AND NEW.issuer_reference='shop:'||i.seller_id
   AND i.seller_id=json_extract(NEW.snapshot_json,'$.shop.id')
   AND json_extract(NEW.snapshot_json,'$.issuer.kind')='registered'
   AND json_extract(NEW.snapshot_json,'$.issuer.reference')='registered:'||i.seller_id
   AND json_extract(NEW.snapshot_json,'$.issuerModel')='registered_shop_v1'
   AND json_type(NEW.snapshot_json,'$.financialScopeId') IS NULL
   AND p.status='approved' AND p.tax_mode IN ('PAN','VAT','BOTH') AND p.tax_mode=json_extract(NEW.snapshot_json,'$.issuer.taxMode')
   AND json_type(NEW.snapshot_json,'$.taxDocument')='false'
   AND length(p.tax_registration_number)=9 AND p.tax_registration_number=json_extract(NEW.snapshot_json,'$.issuer.pan')
   AND p.legal_name=json_extract(NEW.snapshot_json,'$.issuer.legalName')
   AND NOT EXISTS(SELECT 1 FROM seller_participation_profiles sp WHERE sp.seller_id=p.id AND sp.participation_route='managed_maker')
   AND NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots ms WHERE ms.order_item_id=i.id))
) BEGIN SELECT RAISE(ABORT,'managed_live_invoice_original_source_required'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_financial_scope_actor;
--> statement-breakpoint
CREATE TRIGGER managed_live_financial_scope_actor BEFORE INSERT ON managed_live_financial_scopes WHEN NOT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id=NEW.reviewed_by AND u.status='active' AND r.role='super_admin') OR length(NEW.company_scope_digest)<>64 OR length(NEW.issuer_scope_digest)<>64 OR substr(NEW.series_prefix,1,3)='SIM' OR COALESCE(json_extract(NEW.issuer_snapshot_json,'$.taxMode'),'')<>'PAN' OR (length(NEW.series_prefix)<3 AND NOT (HEX(NEW.series_prefix)=HEX('HB') AND NEW.opening_number=1)) OR length(NEW.series_prefix)>60 BEGIN SELECT RAISE(ABORT,'managed_live_financial_scope_review_required'); END;
