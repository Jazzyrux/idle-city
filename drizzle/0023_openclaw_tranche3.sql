-- Idle City · OpenClaw, première tranche : canaux cœur réels, moteur d'outils,
-- sessions isolées, file d'attente et réessai, mémoire active avec provenance.
CREATE TABLE IF NOT EXISTS ville_openclaw_canaux (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  coeur INTEGER NOT NULL DEFAULT 0,
  etat TEXT NOT NULL DEFAULT 'debranche',
  detail TEXT,
  dernier_at INTEGER,
  dernier_message INTEGER,
  dernier_agent TEXT,
  dernier_test TEXT,
  maj INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ville_openclaw_sessions (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  canal TEXT,
  question TEXT,
  contexte TEXT,
  resultat TEXT,
  statut TEXT NOT NULL,
  at INTEGER NOT NULL,
  fin INTEGER,
  ms INTEGER,
  cout REAL,
  retry_de INTEGER,
  tentative INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ville_openclaw_sessions_agent ON ville_openclaw_sessions(agent, at);

CREATE TABLE IF NOT EXISTS ville_openclaw_etapes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL,
  execution_id INTEGER,
  agent TEXT,
  outil TEXT NOT NULL,
  entree TEXT,
  sortie TEXT,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  cout REAL,
  at INTEGER NOT NULL,
  compacte INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ville_openclaw_etapes_session ON ville_openclaw_etapes(session, id);

CREATE TABLE IF NOT EXISTS ville_openclaw_file (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT,
  agent TEXT NOT NULL,
  canal TEXT,
  outils TEXT,
  question TEXT,
  statut TEXT NOT NULL DEFAULT 'en_attente',
  tentative INTEGER NOT NULL DEFAULT 1,
  erreur TEXT,
  execution_id INTEGER,
  premiere_execution_id INTEGER,
  premiere_erreur TEXT,
  resultat TEXT,
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ville_openclaw_memoire (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  session TEXT,
  execution_id INTEGER,
  contenu TEXT NOT NULL,
  provenance TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ville_openclaw_memoire_agent ON ville_openclaw_memoire(agent, id);

CREATE TABLE IF NOT EXISTS ville_openclaw_presence (
  agent TEXT PRIMARY KEY,
  session TEXT,
  statut TEXT,
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ville_openclaw_compactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT,
  agent TEXT,
  nb_etapes INTEGER NOT NULL,
  resume TEXT,
  provenance TEXT,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ville_openclaw_elagues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  etape_id INTEGER NOT NULL,
  session TEXT,
  outil TEXT,
  sortie TEXT,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ville_openclaw_pilotage (
  cle TEXT PRIMARY KEY,
  valeur TEXT,
  maj INTEGER NOT NULL
);
