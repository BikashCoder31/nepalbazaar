-- Owner applied. Existing orders and payments require no backfill.
CREATE TABLE fonepay_checkout_intents (
  order_id VARCHAR(191) NOT NULL,
  payment_id VARCHAR(191) NOT NULL,
  terminal_id VARCHAR(16) COLLATE utf8mb4_nopad_bin NOT NULL,
  reference_label VARCHAR(30) COLLATE utf8mb4_nopad_bin NOT NULL,
  qr_requested_at BIGINT,
  qr_blocked_at BIGINT,
  qr_payload TEXT,
  qr_display_name VARCHAR(160),
  trace_id VARCHAR(32) COLLATE utf8mb4_nopad_bin,
  captured_at BIGINT,
  PRIMARY KEY (order_id),
  UNIQUE KEY idx_fonepay_payment (payment_id),
  UNIQUE KEY idx_fonepay_terminal_reference (terminal_id, reference_label),
  UNIQUE KEY idx_fonepay_terminal_trace (terminal_id, trace_id),
  CONSTRAINT fonepay_intent_order_fk FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fonepay_intent_payment_fk FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT,
  CONSTRAINT fonepay_qr_pair CHECK ((qr_payload IS NULL) = (qr_display_name IS NULL)),
  CONSTRAINT fonepay_capture_pair CHECK ((trace_id IS NULL) = (captured_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
