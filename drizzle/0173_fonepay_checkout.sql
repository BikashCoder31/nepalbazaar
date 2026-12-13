-- Owner applied. Existing orders and payments require no backfill.
CREATE TABLE fonepay_checkout_intents (
  order_id TEXT NOT NULL PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  terminal_id TEXT NOT NULL,
  reference_label TEXT NOT NULL,
  qr_requested_at INTEGER,
  qr_blocked_at INTEGER,
  qr_payload TEXT,
  qr_display_name TEXT,
  trace_id TEXT,
  captured_at INTEGER,
  CONSTRAINT fonepay_qr_pair CHECK ((qr_payload IS NULL) = (qr_display_name IS NULL)),
  CONSTRAINT fonepay_capture_pair CHECK ((trace_id IS NULL) = (captured_at IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_fonepay_payment ON fonepay_checkout_intents(payment_id);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_fonepay_terminal_reference ON fonepay_checkout_intents(terminal_id, reference_label);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_fonepay_terminal_trace ON fonepay_checkout_intents(terminal_id, trace_id);
