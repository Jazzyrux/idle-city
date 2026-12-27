CREATE TABLE IF NOT EXISTS ville_pieces (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  building TEXT NOT NULL,
  room TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_objets_types (
  type TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  outil TEXT NOT NULL,
  icone TEXT,
  description TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_objets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  piece TEXT NOT NULL,
  type TEXT NOT NULL,
  actif INTEGER NOT NULL DEFAULT 1,
  at INTEGER NOT NULL,
  par TEXT,
  motif TEXT,
  retire_at INTEGER,
  maj INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_objets_piece ON ville_objets(piece, actif);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_postes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL UNIQUE,
  piece TEXT NOT NULL,
  poste TEXT,
  depuis INTEGER NOT NULL,
  par TEXT,
  maj INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_postes_piece ON ville_postes(piece);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_droits_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  piece TEXT,
  agent TEXT,
  outil TEXT,
  objet TEXT,
  motif TEXT,
  par TEXT,
  contexte TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_droits_journal_at ON ville_droits_journal(at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_droits_etat (
  cle TEXT PRIMARY KEY,
  valeur TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bureau TEXT NOT NULL,
  nom TEXT NOT NULL,
  fichier TEXT NOT NULL,
  source_id TEXT UNIQUE,
  taille INTEGER NOT NULL,
  type TEXT NOT NULL,
  empreinte TEXT NOT NULL,
  at INTEGER NOT NULL,
  agent TEXT,
  agent_nom TEXT,
  tache INTEGER,
  zone TEXT,
  mesure TEXT,
  source TEXT,
  livraison_id TEXT,
  output_id INTEGER,
  run_id TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_outbox_bureau ON ville_outbox(bureau, at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_outbox_livraison ON ville_outbox(livraison_id);
