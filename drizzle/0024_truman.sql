CREATE TABLE IF NOT EXISTS truman_state (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS truman_evenements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  sim_secondes REAL,
  type TEXT NOT NULL,
  nature TEXT NOT NULL,
  acteur TEXT,
  texte TEXT NOT NULL,
  ref TEXT,
  cle TEXT UNIQUE,
  meta TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS truman_evenements_at ON truman_evenements(at);
