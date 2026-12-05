CREATE TABLE IF NOT EXISTS bookings (
  booking_id CHAR(36) PRIMARY KEY,
  booking_reference CHAR(9) NOT NULL,
  user_id CHAR(36) NOT NULL,
  trip_id CHAR(36) NOT NULL,
  origin VARCHAR(255) NOT NULL,
  destination VARCHAR(255) NOT NULL,
  departure_time DATETIME(3) NOT NULL,
  bus_name VARCHAR(255) NOT NULL,
  passenger_name VARCHAR(255) NOT NULL,
  passenger_phone VARCHAR(32) NOT NULL,
  total_amount INT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL,
  status ENUM('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'EXPIRED') NOT NULL,
  hold_expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  confirmed_at DATETIME(3),
  cancelled_at DATETIME(3),
  expired_at DATETIME(3) NULL,
  payment_id CHAR(36) NULL,
  payment_reference VARCHAR(16) NULL,
  paid_at DATETIME(3) NULL,
  UNIQUE KEY uq_booking_reference (booking_reference),
  UNIQUE KEY uq_booking_payment (payment_id),
  KEY ix_bookings_user_created (user_id, created_at),
  KEY ix_bookings_trip (trip_id),
  KEY ix_bookings_status_hold (status, hold_expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS booking_seats (
  booking_id CHAR(36) NOT NULL,
  seat_number INT UNSIGNED NOT NULL,
  PRIMARY KEY (booking_id, seat_number),
  CONSTRAINT fk_booking_seat_booking FOREIGN KEY (booking_id) REFERENCES bookings (booking_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS seat_allocations (
  trip_id CHAR(36) NOT NULL,
  seat_number INT UNSIGNED NOT NULL,
  booking_id CHAR(36) NOT NULL,
  hold_expires_at DATETIME(3),
  UNIQUE KEY uq_trip_seat (trip_id, seat_number),
  KEY ix_allocation_booking (booking_id, seat_number),
  CONSTRAINT fk_allocation_booking_seat FOREIGN KEY (booking_id, seat_number)
    REFERENCES booking_seats (booking_id, seat_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
