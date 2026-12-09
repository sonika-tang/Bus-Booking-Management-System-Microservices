-- Issue #9: background checks and retries. Runs after 001 on an empty volume. On an existing volume,
-- apply it once by hand (see ../../README.md, "Existing volume"). Every column is NULL or has a default,
-- so existing rows and code keep working.
--
-- provider_checked_at  last time the provider (Bakong) was asked about this payment, by
--                      POST .../check or by the job. At most one check per PAYMENT_PROVIDER_MIN_CHECK_SECONDS.
-- next_attempt_at      the job may not take this payment before this time. Set when a job run claims the
--                      payment (a short lease, so two replicas never take the same one) and after a failure
--                      (backoff). NULL: due now.
-- job_attempts         failures in a row, for the backoff. Back to 0 after a success.
-- idx_payments_status_expires  the job's verify list: status IN (...) AND expires_at > ? ORDER BY expires_at
-- idx_payments_unnotified      the job's notify list: status, booking_notified, needs_reconciliation ORDER BY paid_at
ALTER TABLE payments
  ADD COLUMN provider_checked_at DATETIME(3)       NULL,
  ADD COLUMN next_attempt_at     DATETIME(3)       NULL,
  ADD COLUMN job_attempts        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  ADD KEY idx_payments_status_expires (status, expires_at),
  ADD KEY idx_payments_unnotified (status, booking_notified, needs_reconciliation, paid_at);
