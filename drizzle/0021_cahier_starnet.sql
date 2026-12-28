CREATE TABLE IF NOT EXISTS ville_backlog (
  id TEXT PRIMARY KEY,
  parent TEXT,
  kind TEXT NOT NULL,
  lot INTEGER,
  rang INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  detail TEXT,
  bureau TEXT,
  agent TEXT,
  tache INTEGER,
  etat TEXT NOT NULL DEFAULT 'ouverte',
  executable INTEGER NOT NULL DEFAULT 0,
  verif TEXT,
  preuve TEXT,
  source TEXT,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  fin INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_backlog_kind ON ville_backlog(kind, etat);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_backlog_parent ON ville_backlog(parent);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_depenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  bureau TEXT,
  agent TEXT,
  type TEXT NOT NULL,
  ref TEXT,
  tache INTEGER,
  cout REAL NOT NULL DEFAULT 0,
  detail TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_depenses_bureau ON ville_depenses(bureau, at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_depenses_agent ON ville_depenses(agent, at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_recrutements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  candidat TEXT NOT NULL,
  role TEXT NOT NULL,
  bureau TEXT NOT NULL,
  dossier TEXT,
  dossier_at INTEGER NOT NULL,
  entrevue TEXT,
  entrevue_at INTEGER,
  statut TEXT NOT NULL DEFAULT 'dossier',
  decide_at INTEGER,
  agent TEXT,
  motif TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_recrutements_statut ON ville_recrutements(statut, id);
--> statement-breakpoint
ALTER TABLE ville_executions ADD COLUMN bureau TEXT;
--> statement-breakpoint
ALTER TABLE ville_executions ADD COLUMN cout REAL;
--> statement-breakpoint
ALTER TABLE ville_executions ADD COLUMN tentative INTEGER;
--> statement-breakpoint
ALTER TABLE ville_executions ADD COLUMN retry_de INTEGER;
--> statement-breakpoint
ALTER TABLE ville_executions ADD COLUMN budget_bloque INTEGER DEFAULT 0;
--> statement-breakpoint
INSERT OR IGNORE INTO ville_edict_regles(cle,valeur) VALUES ('coutExecution','1'),('plafondAgent','100');
--> statement-breakpoint
INSERT INTO ville_depenses(at,bureau,agent,type,ref,tache,cout,detail)
  SELECT at,bureau,cible,'creation','creation:'||id,tache,cout,'Création '||type||' · '||nom FROM ville_edict_creations;
