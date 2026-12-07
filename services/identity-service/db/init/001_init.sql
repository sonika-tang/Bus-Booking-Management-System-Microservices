-- identity_db tables. Owner: Member 1 (Oeng Gechty).
-- Runs once, when the database volume is empty. Conventions: ../README.md
-- All DATETIME values are UTC. The admin account is seeded at service startup (src/jobs/index.js),
-- because a bcrypt hash of ADMIN_PASSWORD can't be made here.

-- email uses utf8mb4_bin: the unique key compares exact bytes, so 'josé@x.com' and 'jose@x.com' are
-- different accounts (the table's utf8mb4_0900_ai_ci would treat them as one, being accent-insensitive).
-- Letter case is handled by the service, which stores and looks up every email in lowercase.
-- Column limits match what Booking accepts when it copies a passenger: full_name <= 255, phone <= 32.
-- The API stores a phone as 8–15 digits (spaces and + removed); the column stays wider so it can grow without a migration.
CREATE TABLE users (
  user_id       CHAR(36)                   NOT NULL,
  full_name     VARCHAR(255)               NOT NULL,
  email         VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  phone         VARCHAR(32)                NOT NULL,
  password_hash CHAR(60)                   NOT NULL,
  role          ENUM('PASSENGER', 'ADMIN') NOT NULL DEFAULT 'PASSENGER',
  created_at    DATETIME                   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME                   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
