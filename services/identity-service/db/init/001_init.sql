-- identity_db tables. Owner: Member 1 (Oeng Gechty).
-- Runs once, when the database volume is empty. Conventions: ../README.md
-- All DATETIME values are UTC. The admin account is seeded at service startup (src/jobs/index.js),
-- because a bcrypt hash of ADMIN_PASSWORD can't be made here.

-- Emails are stored lowercase by the service. utf8mb4_0900_ai_ci also compares them
-- case-insensitively, so the unique key rejects 'Dara@x.com' when 'dara@x.com' exists.
-- Column limits match what Booking accepts when it copies a passenger: full_name <= 255, phone <= 32.
-- The API allows a phone of at most 10 characters; the column stays wider so it can grow without a migration.
CREATE TABLE users (
  user_id       CHAR(36)                   NOT NULL,
  full_name     VARCHAR(255)               NOT NULL,
  email         VARCHAR(255)               NOT NULL,
  phone         VARCHAR(32)                NOT NULL,
  password_hash CHAR(60)                   NOT NULL,
  role          ENUM('PASSENGER', 'ADMIN') NOT NULL DEFAULT 'PASSENGER',
  created_at    DATETIME                   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME                   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
