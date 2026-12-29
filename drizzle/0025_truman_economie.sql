CREATE TABLE IF NOT EXISTS ville_economie (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  sim_jour INTEGER,
  sim_secondes REAL,
  circuit TEXT NOT NULL,
  compte TEXT NOT NULL,
  categorie TEXT NOT NULL,
  libelle TEXT NOT NULL,
  montant REAL NOT NULL,
  ref TEXT,
  execution_id INTEGER,
  modele TEXT,
  meta TEXT,
  cle TEXT UNIQUE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ville_economie_compte ON ville_economie(compte, at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ville_economie_circuit ON ville_economie(circuit, at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ville_economie_exec ON ville_economie(execution_id);
