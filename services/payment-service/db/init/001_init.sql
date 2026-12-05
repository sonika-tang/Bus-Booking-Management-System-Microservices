-- payment_db tables. Owner: Member 4 (Kem Veysean).
-- Runs once, when the database volume is empty. Conventions: ../README.md
-- Never store bank credentials or the Bakong API token in the database.

-- All DATETIME values are UTC. Milliseconds are kept so expires_at equals Booking's holdExpiresAt exactly.
-- MySQL has no filtered unique index. The generated columns below are NULL unless the status matches,
-- and a UNIQUE key allows many NULLs: so at most one PENDING and one PAID payment per booking.
-- No UNIQUE key on md5: a duplicate-key error message would contain the hash.
CREATE TABLE payments (
  payment_id           CHAR(36)                                     NOT NULL,
  payment_reference    CHAR(12)                                     NOT NULL,
  booking_id           CHAR(36)                                     NOT NULL,
  booking_reference    VARCHAR(16)                                  NOT NULL,
  user_id              CHAR(36)                                     NOT NULL,
  amount               INT UNSIGNED                                 NOT NULL,
  currency             CHAR(3)                                      NOT NULL,
  status               ENUM('PENDING', 'PAID', 'FAILED', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
  provider             ENUM('MOCK', 'BAKONG')                       NOT NULL,
  qr_string            VARCHAR(512)                                 NOT NULL,
  md5                  CHAR(32)                                     NOT NULL,
  transaction_hash     VARCHAR(128)                                 NULL,
  needs_reconciliation BOOLEAN                                      NOT NULL DEFAULT FALSE,
  booking_notified     BOOLEAN                                      NOT NULL DEFAULT FALSE,
  expires_at           DATETIME(3)                                  NOT NULL,
  paid_at              DATETIME(3)                                  NULL,
  created_at           DATETIME(3)                                  NOT NULL,
  pending_booking_id   CHAR(36) GENERATED ALWAYS AS (IF(status = 'PENDING', booking_id, NULL)) VIRTUAL,
  paid_booking_id      CHAR(36) GENERATED ALWAYS AS (IF(status = 'PAID', booking_id, NULL)) VIRTUAL,
  PRIMARY KEY (payment_id),
  UNIQUE KEY uq_payments_reference (payment_reference),
  UNIQUE KEY uq_payments_pending_booking (pending_booking_id),
  UNIQUE KEY uq_payments_paid_booking (paid_booking_id),
  KEY idx_payments_booking (booking_id),
  CONSTRAINT chk_payments_amount CHECK (amount > 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
