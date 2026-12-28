CREATE TABLE IF NOT EXISTS ville_starnet_capacites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  categorie TEXT,
  label TEXT NOT NULL,
  etat TEXT NOT NULL DEFAULT 'actif',
  detail TEXT,
  preuve TEXT,
  tache TEXT,
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_starnet_capacites_categorie ON ville_starnet_capacites(categorie, etat);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_approbations_sensibles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  agent TEXT,
  bureau TEXT,
  action TEXT NOT NULL,
  cible TEXT,
  motif TEXT,
  danger TEXT,
  montant REAL,
  payload TEXT,
  statut TEXT NOT NULL DEFAULT 'en_attente',
  decide_par TEXT,
  decide_at INTEGER,
  execution_id INTEGER,
  resultat TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_approbations_sensibles_statut ON ville_approbations_sensibles(statut, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_briefs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tache TEXT,
  tache_numero INTEGER,
  agent TEXT,
  bureau TEXT,
  question TEXT NOT NULL,
  options TEXT,
  reponse TEXT,
  reponse_par TEXT,
  reponse_at INTEGER,
  utilise INTEGER NOT NULL DEFAULT 0,
  execution_id INTEGER,
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_briefs_tache ON ville_briefs(tache, id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_connexions_outils (
  outil TEXT PRIMARY KEY,
  etat TEXT NOT NULL DEFAULT 'branche',
  motif TEXT,
  depuis INTEGER NOT NULL,
  maj INTEGER NOT NULL,
  derniere_utilisation INTEGER,
  derniere_execution INTEGER,
  par TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_delegations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  cadre TEXT NOT NULL,
  agent TEXT NOT NULL,
  tache TEXT,
  mission TEXT,
  motif TEXT,
  statut TEXT NOT NULL DEFAULT 'planifiee',
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_imports_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,
  nom TEXT NOT NULL,
  role TEXT,
  bureau TEXT,
  statut TEXT NOT NULL DEFAULT 'importe',
  preuve TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_cles_coffre (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fournisseur TEXT NOT NULL,
  portee TEXT,
  libelle TEXT,
  empreinte TEXT,
  statut TEXT NOT NULL DEFAULT 'non_configure',
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_couloirs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batiment TEXT NOT NULL,
  piece_a TEXT NOT NULL,
  piece_b TEXT NOT NULL,
  autorise INTEGER NOT NULL DEFAULT 1,
  motif TEXT,
  at INTEGER NOT NULL,
  maj INTEGER NOT NULL,
  UNIQUE(piece_a, piece_b)
);
--> statement-breakpoint
ALTER TABLE ville_objets_types ADD COLUMN fournisseur TEXT;
--> statement-breakpoint
ALTER TABLE ville_objets_types ADD COLUMN version TEXT;
--> statement-breakpoint
ALTER TABLE ville_objets_types ADD COLUMN touches TEXT;
--> statement-breakpoint
ALTER TABLE ville_backlog ADD COLUMN raison TEXT;
--> statement-breakpoint
INSERT OR IGNORE INTO ville_edict_regles(cle,valeur) VALUES ('seuilApprobation','50'),('laisseNuit','3');
