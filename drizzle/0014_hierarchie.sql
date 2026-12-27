CREATE TABLE IF NOT EXISTS ville_hierarchie_objectif (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  cible REAL,
  atteint REAL,
  unite TEXT,
  source TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_hierarchie_projets (
  id TEXT PRIMARY KEY,
  parent TEXT,
  kind TEXT NOT NULL DEFAULT 'projet',
  label TEXT NOT NULL,
  source TEXT,
  statut TEXT NOT NULL DEFAULT 'planifie',
  budget REAL,
  zone TEXT,
  echeance TEXT,
  progression REAL,
  details TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_hierarchie_projets_parent ON ville_hierarchie_projets(parent);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_hierarchie_missions (
  id TEXT PRIMARY KEY,
  projet TEXT NOT NULL,
  tache INTEGER,
  label TEXT NOT NULL,
  bureau TEXT,
  statut TEXT NOT NULL DEFAULT 'planifiee',
  zone TEXT,
  source TEXT,
  debut INTEGER,
  fin INTEGER,
  resultat TEXT,
  details TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_hierarchie_missions_projet ON ville_hierarchie_missions(projet);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_hierarchie_objectifs (
  id TEXT PRIMARY KEY,
  mission TEXT NOT NULL,
  label TEXT NOT NULL,
  cible REAL,
  atteint REAL,
  unite TEXT,
  source TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_hierarchie_objectifs_mission ON ville_hierarchie_objectifs(mission);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_hierarchie_taches (
  id TEXT PRIMARY KEY,
  mission TEXT NOT NULL,
  parent TEXT,
  kind TEXT NOT NULL DEFAULT 'tache',
  tache INTEGER,
  ordre INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  etat TEXT NOT NULL DEFAULT 'planifiee',
  agent TEXT,
  bureau TEXT,
  zone TEXT,
  source TEXT,
  livraison TEXT,
  livraisons TEXT,
  debut INTEGER,
  fin INTEGER,
  resultat TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_hierarchie_taches_mission ON ville_hierarchie_taches(mission);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_hierarchie_taches_parent ON ville_hierarchie_taches(parent);
