-- Owner-applied. Pause writers and verify a backup before applying.
ALTER TABLE manual_payment_windows ADD COLUMN strict_cutoff_at BIGINT,
 ADD CONSTRAINT manual_window_one_hour CHECK(strict_cutoff_at IS NULL OR strict_cutoff_at=issued_at+3600000);

-- A timely report has no automatic review expiry (9007199254740991).
CREATE OR REPLACE VIEW manual_payment_cutoffs AS SELECT w.order_id,w.amount_paisa,w.issued_at,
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

DELIMITER $$
CREATE TRIGGER manual_window_strict_cutoff_immutable BEFORE UPDATE ON manual_payment_windows FOR EACH ROW BEGIN
 IF NOT (NEW.strict_cutoff_at <=> OLD.strict_cutoff_at) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='manual_window_strict_cutoff_immutable';
 END IF;
END$$
DELIMITER ;

DELIMITER $$
CREATE TRIGGER manual_allocation_buyer_deadline BEFORE INSERT ON manual_payment_allocations FOR EACH ROW BEGIN
 IF EXISTS (
  SELECT 1 FROM manual_payment_windows w JOIN company_money_receipts r ON r.id=NEW.receipt_id
  WHERE w.order_id=NEW.order_id AND w.strict_cutoff_at IS NOT NULL AND r.bank_at>=w.strict_cutoff_at
 ) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='manual_transfer_after_deadline';
 END IF;
END$$
DELIMITER ;

CREATE TABLE manual_payment_replacements (
 original_order_id VARCHAR(191) NOT NULL,
 replacement_order_id VARCHAR(191) NOT NULL,
 receipt_id VARCHAR(191) NOT NULL,
 claim_id VARCHAR(191) NOT NULL,
 actor_id VARCHAR(191) NOT NULL,
 created_at BIGINT NOT NULL,
 PRIMARY KEY(original_order_id),
 UNIQUE KEY manual_replacement_order(replacement_order_id),
 UNIQUE KEY manual_replacement_receipt(receipt_id),
 CONSTRAINT manual_replacement_distinct CHECK(original_order_id<>replacement_order_id),
 FOREIGN KEY (original_order_id) REFERENCES orders(id),
 FOREIGN KEY (replacement_order_id) REFERENCES orders(id),
 FOREIGN KEY (receipt_id) REFERENCES company_money_receipts(id),
 FOREIGN KEY (claim_id) REFERENCES manual_payment_claims(id),
 FOREIGN KEY (actor_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER $$
CREATE TRIGGER manual_payment_replacement_immutable BEFORE UPDATE ON manual_payment_replacements FOR EACH ROW BEGIN
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='manual_payment_replacement_immutable';
END$$
DELIMITER ;

DELIMITER $$
CREATE TRIGGER manual_payment_replacement_retained BEFORE DELETE ON manual_payment_replacements FOR EACH ROW BEGIN
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='manual_payment_replacement_retained';
END$$
DELIMITER ;
