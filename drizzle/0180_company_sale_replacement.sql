-- Install after 0179 with writers paused. A cancelled HB-01 remains in the ledger.
-- A second claim requires a separate immutable review, the same buyer, offer and
-- reviewer, and the remaining time on the original permit. Neither issuer advances here.
-- Apply the entire migration atomically. Recreate the original table name in
-- place to preserve every referring trigger without changing legacy_alter_table.
CREATE TABLE company_sale_lines_0180 (
  permit_id TEXT NOT NULL PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  order_item_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  verified INTEGER NOT NULL DEFAULT 1 CHECK(verified=1)
);
--> statement-breakpoint
CREATE TABLE company_sale_replacements (
  permit_id TEXT NOT NULL REFERENCES company_sale_permits(id),
  original_order_id TEXT NOT NULL REFERENCES orders(id),
  approved_by TEXT NOT NULL REFERENCES users(id),
  approved_at INTEGER NOT NULL,
  evidence_reference TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  request_id TEXT NOT NULL,
  PRIMARY KEY (permit_id),
  UNIQUE (original_order_id),
  UNIQUE (request_id),
  CONSTRAINT company_replacement_reference CHECK(length(trim(evidence_reference)) BETWEEN 10 AND 191
    AND length(trim(request_id)) BETWEEN 1 AND 191),
  CONSTRAINT company_replacement_digest CHECK(length(evidence_digest)=64 AND evidence_digest NOT GLOB '*[^a-f0-9]*')
);
--> statement-breakpoint
INSERT INTO company_sale_lines_0180(permit_id,order_id,order_item_id,created_at)
  SELECT permit_id,order_id,order_item_id,created_at FROM company_sale_lines;
--> statement-breakpoint
-- Abort if even one original row is missing or different in the private copy.
INSERT INTO company_sale_lines_0180(permit_id,order_id,order_item_id,created_at,verified)
  SELECT permit_id,order_id,order_item_id,created_at,0 FROM company_sale_lines
  EXCEPT SELECT permit_id,order_id,order_item_id,created_at,0 FROM company_sale_lines_0180;
--> statement-breakpoint
DROP TABLE company_sale_lines;
--> statement-breakpoint
CREATE TABLE company_sale_lines (
  permit_id TEXT NOT NULL REFERENCES company_sale_permits(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  order_item_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (permit_id,attempt),
  UNIQUE (order_id),
  UNIQUE (order_item_id),
  CONSTRAINT company_sale_attempt CHECK(attempt IN (1,2))
);
--> statement-breakpoint
INSERT INTO company_sale_lines(permit_id,order_id,order_item_id,created_at,attempt)
  SELECT permit_id,order_id,order_item_id,created_at,1 FROM company_sale_lines_0180;
--> statement-breakpoint
-- A missing or altered claim fails the verified constraint before the copy is removed.
INSERT INTO company_sale_lines_0180(permit_id,order_id,order_item_id,created_at,verified)
  SELECT permit_id,order_id,order_item_id,created_at,0 FROM company_sale_lines_0180
  EXCEPT SELECT permit_id,order_id,order_item_id,created_at,0 FROM company_sale_lines WHERE attempt=1;
--> statement-breakpoint
DROP TABLE company_sale_lines_0180;
--> statement-breakpoint
CREATE TRIGGER company_sale_replacement_source BEFORE INSERT ON company_sale_replacements
WHEN EXISTS (SELECT 1 FROM company_sale_replacements r
    WHERE r.permit_id=NEW.permit_id OR r.original_order_id=NEW.original_order_id OR r.request_id=NEW.request_id)
  OR NOT EXISTS (
    SELECT 1 FROM company_sale_permits permit
    JOIN company_sale_lines first_line ON first_line.permit_id=permit.id AND first_line.attempt=1
    JOIN orders cancelled_order ON cancelled_order.id=first_line.order_id AND cancelled_order.customer_id=permit.buyer_id
    JOIN order_items item ON item.id=first_line.order_item_id AND item.order_id=cancelled_order.id
    JOIN offer_stock_reservations released ON released.id=item.offer_reservation_id
    JOIN payments payment ON payment.order_id=cancelled_order.id
    JOIN fonepay_checkout_intents intent ON intent.order_id=cancelled_order.id AND intent.payment_id=payment.id
    JOIN managed_invoice_groups invoice ON invoice.order_id=cancelled_order.id AND invoice.record_kind='live'
    JOIN managed_live_invoice_numbers original ON original.invoice_group_id=invoice.id
      AND original.financial_scope_id=permit.financial_scope_id AND original.invoice_number=invoice.invoice_number
    JOIN users approver ON approver.id=permit.approved_by AND approver.status='active'
    JOIN user_roles authority ON authority.user_id=approver.id AND authority.role='super_admin'
    JOIN seller_profiles shop ON shop.id=permit.seller_id AND shop.user_id=permit.owner_id
    WHERE permit.id=NEW.permit_id AND cancelled_order.id=NEW.original_order_id AND approver.id=NEW.approved_by
      AND approver.id<>permit.owner_id AND approver.id<>permit.buyer_id
      AND NOT EXISTS (SELECT 1 FROM managed_maker_application_details d WHERE d.seller_id=shop.id AND d.agreement_accepted_by=approver.id)
      AND NOT EXISTS (SELECT 1 FROM managed_live_clearances c WHERE c.seller_id=shop.id AND c.owner_id=approver.id)
      AND NOT EXISTS (SELECT 1 FROM managed_live_activation_decisions d WHERE d.seller_id=shop.id AND d.owner_id=approver.id)
      AND permit.approved_at<=first_line.created_at AND first_line.created_at<=NEW.approved_at
      AND NEW.approved_at<permit.expires_at AND (CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)) BETWEEN permit.approved_at AND permit.expires_at-1
      AND NOT EXISTS (SELECT 1 FROM company_sale_revocations v WHERE v.permit_id=permit.id)
      AND invoice.invoice_number='HB-01' AND original.sequence=1
      AND EXISTS (SELECT 1 FROM shop_invoice_counter counter WHERE counter.id=1 AND counter.last_number=1)
      AND cancelled_order.status='cancelled' AND cancelled_order.payment_status='cancelled' AND cancelled_order.cancelled_at IS NOT NULL
      AND cancelled_order.current_total_paisa=0 AND cancelled_order.grand_total_paisa=22000 AND cancelled_order.currency='NPR' AND cancelled_order.payment_mode='prepaid'
      AND item.fulfillment_status='cancelled' AND item.commission_rule_version='company-owned-v1'
      AND item.seller_id=permit.seller_id AND item.product_id=permit.product_id AND item.quantity=1
      AND released.state='released' AND released.quantity=1 AND released.customer_id=permit.buyer_id
      AND released.offer_id=permit.offer_id AND released.version_id=permit.offer_version_id
      AND payment.status='cancelled' AND payment.provider='fonepay' AND payment.method='bank'
      AND payment.amount_paisa=22000 AND payment.currency='NPR'
      AND intent.trace_id IS NULL AND intent.captured_at IS NULL AND intent.qr_payload IS NULL
      AND intent.qr_blocked_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id=cancelled_order.id AND p.id<>payment.id)
      AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=cancelled_order.id AND i.id<>item.id)
      AND EXISTS (SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=item.id
        AND h.source_type='fonepay_delivery_test' AND h.source_id=cancelled_order.id AND h.ended_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=item.id AND h.ended_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM shipping_jobs j JOIN ncm_bookings b ON b.job_id=j.id WHERE j.order_id=cancelled_order.id)
      AND EXISTS (SELECT 1 FROM offer_stock stock WHERE stock.offer_id=permit.offer_id AND stock.available=1
        AND stock.reserved=0 AND stock.paused=0 AND stock.needs_reconfirmation=0)
  )
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_replacement_update BEFORE UPDATE ON company_sale_replacements
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_replacement_delete BEFORE DELETE ON company_sale_replacements
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_source BEFORE INSERT ON company_sale_lines
WHEN EXISTS (SELECT 1 FROM company_sale_lines l
    WHERE l.order_item_id=NEW.order_item_id OR (l.permit_id=NEW.permit_id AND l.attempt=NEW.attempt) OR l.order_id=NEW.order_id)
  OR (NEW.attempt=2 AND NOT EXISTS (
    SELECT 1 FROM company_sale_permits permit
    JOIN company_sale_replacements review ON review.permit_id=permit.id
    JOIN company_sale_lines first_line ON first_line.permit_id=permit.id AND first_line.attempt=1
    JOIN orders cancelled_order ON cancelled_order.id=first_line.order_id AND cancelled_order.customer_id=permit.buyer_id
    JOIN order_items item ON item.id=first_line.order_item_id AND item.order_id=cancelled_order.id
    JOIN offer_stock_reservations released ON released.id=item.offer_reservation_id
    JOIN payments payment ON payment.order_id=cancelled_order.id
    JOIN fonepay_checkout_intents intent ON intent.order_id=cancelled_order.id AND intent.payment_id=payment.id
    JOIN managed_invoice_groups invoice ON invoice.order_id=cancelled_order.id AND invoice.record_kind='live'
    JOIN managed_live_invoice_numbers original ON original.invoice_group_id=invoice.id
      AND original.financial_scope_id=permit.financial_scope_id AND original.invoice_number=invoice.invoice_number
    JOIN users approver ON approver.id=permit.approved_by AND approver.status='active'
    JOIN user_roles authority ON authority.user_id=approver.id AND authority.role='super_admin'
    JOIN seller_profiles shop ON shop.id=permit.seller_id AND shop.user_id=permit.owner_id
    WHERE permit.id=NEW.permit_id AND cancelled_order.id=review.original_order_id AND approver.id=review.approved_by
      AND approver.id<>permit.owner_id AND approver.id<>permit.buyer_id
      AND NOT EXISTS (SELECT 1 FROM managed_maker_application_details d WHERE d.seller_id=shop.id AND d.agreement_accepted_by=approver.id)
      AND NOT EXISTS (SELECT 1 FROM managed_live_clearances c WHERE c.seller_id=shop.id AND c.owner_id=approver.id)
      AND NOT EXISTS (SELECT 1 FROM managed_live_activation_decisions d WHERE d.seller_id=shop.id AND d.owner_id=approver.id)
      AND permit.approved_at<=first_line.created_at AND first_line.created_at<=review.approved_at
      AND review.approved_at<permit.expires_at AND (CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER)) BETWEEN permit.approved_at AND permit.expires_at-1
      AND NOT EXISTS (SELECT 1 FROM company_sale_revocations v WHERE v.permit_id=permit.id)
      AND invoice.invoice_number='HB-01' AND original.sequence=1
      AND EXISTS (SELECT 1 FROM shop_invoice_counter counter WHERE counter.id=1 AND counter.last_number=1)
      AND cancelled_order.status='cancelled' AND cancelled_order.payment_status='cancelled' AND cancelled_order.cancelled_at IS NOT NULL
      AND cancelled_order.current_total_paisa=0 AND cancelled_order.grand_total_paisa=22000 AND cancelled_order.currency='NPR' AND cancelled_order.payment_mode='prepaid'
      AND item.fulfillment_status='cancelled' AND item.commission_rule_version='company-owned-v1'
      AND item.seller_id=permit.seller_id AND item.product_id=permit.product_id AND item.quantity=1
      AND released.state='released' AND released.quantity=1 AND released.customer_id=permit.buyer_id
      AND released.offer_id=permit.offer_id AND released.version_id=permit.offer_version_id
      AND payment.status='cancelled' AND payment.provider='fonepay' AND payment.method='bank'
      AND payment.amount_paisa=22000 AND payment.currency='NPR'
      AND intent.trace_id IS NULL AND intent.captured_at IS NULL AND intent.qr_payload IS NULL
      AND intent.qr_blocked_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id=cancelled_order.id AND p.id<>payment.id)
      AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=cancelled_order.id AND i.id<>item.id)
      AND EXISTS (SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=item.id
        AND h.source_type='fonepay_delivery_test' AND h.source_id=cancelled_order.id AND h.ended_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=item.id AND h.ended_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM shipping_jobs j JOIN ncm_bookings b ON b.job_id=j.id WHERE j.order_id=cancelled_order.id)
      AND review.approved_at<=NEW.created_at AND review.original_order_id<>NEW.order_id
  ))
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
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.deliveryType')='Door2Door'
      AND json_array_length(json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments'))=1
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].sellerId')=a.seller_id
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].amountPaisa')=12000
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].originBranch')='BIRGUNJ'
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].destinationBranch')='BIRGUNJ'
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
  )
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_update BEFORE UPDATE ON company_sale_lines
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_delete BEFORE DELETE ON company_sale_lines
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
