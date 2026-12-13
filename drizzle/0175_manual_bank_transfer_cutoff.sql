-- Preserve historical instruction deadlines and review buffers.
ALTER TABLE manual_payment_windows ADD COLUMN strict_cutoff_at INTEGER CHECK(strict_cutoff_at IS NULL OR strict_cutoff_at=issued_at+3600000);
--> statement-breakpoint
DROP VIEW manual_payment_cutoffs;
--> statement-breakpoint
-- A timely report has no automatic review expiry (9007199254740991).
CREATE VIEW manual_payment_cutoffs AS SELECT w.order_id,w.amount_paisa,w.issued_at,
 COALESCE(w.strict_cutoff_at,w.deadline_at) AS deadline_at,
 w.buffer_end_at,w.calendar_version,w.last_event_id,w.revision,w.paid_at,w.closed_at,w.released_at,w.closure_reason,w.strict_cutoff_at,
 CASE WHEN w.strict_cutoff_at IS NOT NULL THEN
  CASE WHEN w.closed_at IS NULL AND EXISTS (
   SELECT 1 FROM manual_payment_claim_events e
   WHERE e.order_id=w.order_id AND e.occurred_at<w.strict_cutoff_at AND e.state IN ('submitted','clarified')
    AND NOT EXISTS (
     SELECT 1 FROM manual_payment_claim_events later
     WHERE later.claim_id=e.claim_id AND later.revision>e.revision AND later.state IN ('rejected','withdrawn')
    )
  ) THEN 9007199254740991 ELSE w.strict_cutoff_at END
 WHEN EXISTS(SELECT 1 FROM manual_payment_claim_events e WHERE e.order_id=w.order_id AND e.occurred_at<w.deadline_at
  AND e.state IN('submitted','clarified','needs_information') AND NOT EXISTS(SELECT 1 FROM manual_payment_claim_events later WHERE later.order_id=e.order_id AND later.occurred_at<w.deadline_at AND (later.occurred_at>e.occurred_at OR later.occurred_at=e.occurred_at AND later.revision>e.revision)))
  OR COALESCE((SELECT SUM(a.amount_paisa) FROM manual_payment_allocations a WHERE a.order_id=w.order_id AND a.allocated_at<w.deadline_at AND COALESCE((SELECT SUM(r.amount_minor) FROM company_receipt_reversals r WHERE r.receipt_id=a.receipt_id AND r.recorded_at<w.deadline_at),0)<(SELECT amount_minor FROM company_money_receipts WHERE id=a.receipt_id)),0)>0
 THEN w.buffer_end_at ELSE w.deadline_at END AS cutoff_at FROM manual_payment_windows w;
--> statement-breakpoint
CREATE TRIGGER manual_window_strict_cutoff_immutable BEFORE UPDATE OF strict_cutoff_at ON manual_payment_windows
WHEN NEW.strict_cutoff_at IS NOT OLD.strict_cutoff_at
BEGIN SELECT RAISE(ABORT,'manual_window_strict_cutoff_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER manual_allocation_buyer_deadline BEFORE INSERT ON manual_payment_allocations
WHEN EXISTS (
 SELECT 1 FROM manual_payment_windows w JOIN company_money_receipts r ON r.id=NEW.receipt_id
 WHERE w.order_id=NEW.order_id AND w.strict_cutoff_at IS NOT NULL AND r.bank_at>=w.strict_cutoff_at
)
BEGIN SELECT RAISE(ABORT,'manual_transfer_after_deadline'); END;
--> statement-breakpoint
CREATE TABLE manual_payment_replacements (
 original_order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id),
 replacement_order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
 receipt_id TEXT NOT NULL UNIQUE REFERENCES company_money_receipts(id),
 claim_id TEXT NOT NULL REFERENCES manual_payment_claims(id),
 actor_id TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL,
 CHECK(original_order_id<>replacement_order_id)
);
--> statement-breakpoint
CREATE TRIGGER manual_payment_replacement_immutable BEFORE UPDATE ON manual_payment_replacements
BEGIN SELECT RAISE(ABORT,'manual_payment_replacement_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER manual_payment_replacement_retained BEFORE DELETE ON manual_payment_replacements
BEGIN SELECT RAISE(ABORT,'manual_payment_replacement_retained'); END;
