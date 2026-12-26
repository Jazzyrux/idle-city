CREATE TABLE IF NOT EXISTS ville_personnages (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  model TEXT NOT NULL DEFAULT 'auto',
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  personnage TEXT,
  sender TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  model TEXT,
  at INTEGER NOT NULL,
  meta TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_thread ON ville_messages(channel,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_memoire (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personnage TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'courte',
  at INTEGER NOT NULL,
  source TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_memoire_idx ON ville_memoire(personnage,id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_canaux (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  members TEXT NOT NULL,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_taches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personnage TEXT NOT NULL,
  title TEXT NOT NULL,
  every_minutes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  due INTEGER NOT NULL,
  created INTEGER NOT NULL,
  last_run INTEGER,
  last_result TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personnage TEXT NOT NULL,
  kind TEXT NOT NULL,
  tool TEXT,
  input TEXT,
  output TEXT,
  ok INTEGER NOT NULL DEFAULT 1,
  at INTEGER NOT NULL,
  ms INTEGER
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_approbations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personnage TEXT NOT NULL,
  action TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  at INTEGER NOT NULL,
  decided INTEGER
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_outputs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  personnage TEXT NOT NULL,
  bureau TEXT,
  connector TEXT NOT NULL,
  query TEXT,
  summary TEXT NOT NULL,
  rows INTEGER NOT NULL DEFAULT 0,
  digest TEXT NOT NULL,
  proof TEXT,
  file TEXT,
  run_id TEXT
);
