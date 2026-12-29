CREATE TABLE IF NOT EXISTS profiles(
 id INTEGER PRIMARY KEY,
 form TEXT NOT NULL DEFAULT '{}',
 changed INTEGER DEFAULT (unixepoch()),
 car TEXT,
 access TEXT NOT NULL DEFAULT 'none' CHECK(access IN ('none','pending','approved','blocked')),
 online INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS shifts ON profiles(access,online);
CREATE TABLE IF NOT EXISTS config(
 id INTEGER PRIMARY KEY CHECK(id=1),
 fare INTEGER NOT NULL CHECK(fare BETWEEN 1 AND 99999)
);
INSERT OR IGNORE INTO config VALUES(1,200);
CREATE TABLE IF NOT EXISTS rides(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 draft TEXT UNIQUE NOT NULL,
 rider INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
 driver INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
 pickup TEXT, destination TEXT,
 fare INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','taken','arrived','moving','done','cancelled')),
 stars INTEGER CHECK(stars BETWEEN 1 AND 5),
 created INTEGER DEFAULT (unixepoch()),
 closed INTEGER,
 CHECK(rider<>driver)
);
CREATE UNIQUE INDEX IF NOT EXISTS rider_busy ON rides(rider) WHERE closed IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS driver_busy ON rides(driver) WHERE closed IS NULL;
CREATE INDEX IF NOT EXISTS queue ON rides(state,created);
CREATE INDEX IF NOT EXISTS passenger_history ON rides(rider,id);
CREATE INDEX IF NOT EXISTS driver_history ON rides(driver,id);
CREATE TABLE IF NOT EXISTS handled(id INTEGER PRIMARY KEY, ts INTEGER DEFAULT (unixepoch()));
CREATE INDEX IF NOT EXISTS handled_time ON handled(ts);
