-- schedule_db tables and seed data. Owner: Member 2 (Keo Sivmey).
-- Runs once, when the database volume is empty. Conventions: ../README.md
-- Seed trips with dates relative to NOW(), so the demo always has future trips.

-- All DATETIME values are UTC. Phnom Penh = UTC+7 (no daylight saving).


CREATE TABLE buses (
  bus_id        CHAR(36)         NOT NULL,
  name          VARCHAR(100)     NOT NULL,
  plate_number  VARCHAR(20)      NOT NULL,
  seat_capacity TINYINT UNSIGNED NOT NULL,
  created_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (bus_id),
  UNIQUE KEY uq_buses_plate_number (plate_number),
  CONSTRAINT chk_buses_seat_capacity CHECK (seat_capacity BETWEEN 10 AND 60)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- utf8mb4_0900_ai_ci is case-insensitive, so 'phnom penh' = 'Phnom Penh' in search.
CREATE TABLE routes (
  route_id    CHAR(36)     NOT NULL,
  origin      VARCHAR(100) NOT NULL,
  destination VARCHAR(100) NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (route_id),
  UNIQUE KEY uq_routes_origin_destination (origin, destination),
  CONSTRAINT chk_routes_different_cities CHECK (origin <> destination)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE trips (
  trip_id        CHAR(36)                       NOT NULL,
  bus_id         CHAR(36)                       NOT NULL,
  route_id       CHAR(36)                       NOT NULL,
  departure_time DATETIME                       NOT NULL,
  arrival_time   DATETIME                       NULL,
  fare           INT UNSIGNED                   NOT NULL,
  status         ENUM('SCHEDULED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  created_at     DATETIME                       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME                       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (trip_id),
  KEY idx_trips_route_departure (route_id, departure_time),
  KEY idx_trips_bus_departure (bus_id, departure_time),
  CONSTRAINT fk_trips_bus   FOREIGN KEY (bus_id)   REFERENCES buses (bus_id),
  CONSTRAINT fk_trips_route FOREIGN KEY (route_id) REFERENCES routes (route_id),
  CONSTRAINT chk_trips_fare CHECK (fare > 0),
  CONSTRAINT chk_trips_arrival CHECK (arrival_time IS NULL OR arrival_time > departure_time)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

-- ---------- Seed: 3 buses ----------
INSERT INTO buses (bus_id, name, plate_number, seat_capacity) VALUES
  ('6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a01', 'Express 01', '2A-1234', 40),
  ('6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a02', 'Express 02', '2B-5678', 40),
  ('6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a03', 'Mini Van 01', '2C-9012', 15);

-- ---------- Seed: 4 routes covering 5 cities ----------
INSERT INTO routes (route_id, origin, destination) VALUES
  ('1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601', 'Phnom Penh', 'Siem Reap'),
  ('1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f602', 'Phnom Penh', 'Battambang'),
  ('1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f603', 'Phnom Penh', 'Sihanoukville'),
  ('1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f604', 'Phnom Penh', 'Kampot');

-- ---------- Seed: trips for today + the next 7 days (Phnom Penh dates) ----------
-- Each template is one daily departure at a Phnom Penh local time.
-- Local time -> UTC: subtract 7 hours. Today's trips that already left won't appear in search.
-- The 100-riel trip at 20:00 is for real payment tests.
INSERT INTO trips (trip_id, bus_id, route_id, departure_time, arrival_time, fare)
WITH RECURSIVE
  days (d) AS (SELECT 0 UNION ALL SELECT d + 1 FROM days WHERE d < 7),
  pp_today (today) AS (SELECT DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR)),
  templates (bus_id, route_id, local_time, duration_minutes, fare) AS (
              SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a01', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601', '07:00:00', 360, 50000
    UNION ALL SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a02', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f602', '08:00:00', 300, 45000
    UNION ALL SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a03', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f603', '07:30:00', 240, 40000
    UNION ALL SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a03', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f604', '13:00:00', 180, 30000
    UNION ALL SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a02', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601', '14:00:00', 360, 50000
    UNION ALL SELECT '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a03', '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601', '20:00:00', 360, 100
  )
SELECT
  UUID(),
  t.bus_id,
  t.route_id,
  TIMESTAMP(p.today + INTERVAL d.d DAY, t.local_time) - INTERVAL 7 HOUR,
  TIMESTAMP(p.today + INTERVAL d.d DAY, t.local_time) - INTERVAL 7 HOUR + INTERVAL t.duration_minutes MINUTE,
  t.fare
FROM days d
CROSS JOIN pp_today p
CROSS JOIN templates t;