-- Issue #54: brings a bookings table created before Dec 5 up to date with 002_bookings.sql.
-- On Dec 5, ce4e4b7 (indexes) and bfac899 (expiry and payment columns) edited 002 in place. 002 uses
-- CREATE TABLE IF NOT EXISTS and MySQL runs db/init only on an empty volume, so an older table never
-- got them. Without expired_at the expiry job fails every 30 seconds, and without the payment
-- columns no booking can be confirmed.
--
-- A fresh volume already has everything from 002, so each part is added only when it's missing.
-- Safe to run more than once. Every new column is NULL, so existing rows and code keep working.
-- migrate.sh applies it to existing databases.

-- ce4e4b7: the indexes behind "my bookings", the trip seat lists and the expiry job.
SET @add_indexes = IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND INDEX_NAME = 'ix_bookings_status_hold') = 0,
  'ALTER TABLE bookings
     ADD KEY ix_bookings_user_created (user_id, created_at),
     ADD KEY ix_bookings_trip (trip_id),
     ADD KEY ix_bookings_status_hold (status, hold_expires_at)',
  'DO 0');
PREPARE add_indexes FROM @add_indexes;
EXECUTE add_indexes;
DEALLOCATE PREPARE add_indexes;

-- bfac899: when a hold expired, and which payment confirmed the booking (one booking per payment).
SET @add_columns = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND COLUMN_NAME = 'expired_at') = 0,
  'ALTER TABLE bookings
     ADD COLUMN expired_at DATETIME(3) NULL,
     ADD COLUMN payment_id CHAR(36) NULL,
     ADD COLUMN payment_reference VARCHAR(16) NULL,
     ADD COLUMN paid_at DATETIME(3) NULL,
     ADD UNIQUE KEY uq_booking_payment (payment_id)',
  'DO 0');
PREPARE add_columns FROM @add_columns;
EXECUTE add_columns;
DEALLOCATE PREPARE add_columns;
