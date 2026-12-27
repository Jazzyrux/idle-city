CREATE TABLE IF NOT EXISTS ville_autonomie_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  fin INTEGER,
  duree_ms INTEGER,
  declencheur TEXT,
  acteur TEXT,
  tache INTEGER,
  statut TEXT NOT NULL DEFAULT 'en_cours',
  resume TEXT,
  donnees TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_autonomie_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle INTEGER,
  at INTEGER NOT NULL,
  acteur TEXT NOT NULL,
  acteur_nom TEXT,
  categorie TEXT,
  bureau TEXT,
  action TEXT NOT NULL,
  cible TEXT,
  cible_label TEXT,
  motif TEXT NOT NULL,
  declencheur TEXT,
  avant TEXT,
  apres TEXT,
  ref_tache INTEGER,
  ref_mission TEXT,
  ref_projet TEXT,
  ref_zone TEXT,
  ref_livraison TEXT,
  statut TEXT NOT NULL DEFAULT 'appliquee',
  maj INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_autonomie_decisions_at ON ville_autonomie_decisions(at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_autonomie_decisions_cycle ON ville_autonomie_decisions(cycle);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_autonomie_decisions_acteur ON ville_autonomie_decisions(acteur);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_autonomie_etat (
  cle TEXT PRIMARY KEY,
  valeur TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_autonomie_affectations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission TEXT NOT NULL,
  agent TEXT NOT NULL,
  role TEXT,
  bureau TEXT,
  projet TEXT,
  motif TEXT,
  cycle INTEGER,
  at INTEGER NOT NULL,
  statut TEXT NOT NULL DEFAULT 'active',
  fin INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_autonomie_affectations_mission ON ville_autonomie_affectations(mission);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_autonomie_affectations_agent ON ville_autonomie_affectations(agent);
