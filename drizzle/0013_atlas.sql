CREATE TABLE IF NOT EXISTS ville_livraisons (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  zone TEXT NOT NULL,
  valeur REAL NOT NULL,
  unite TEXT NOT NULL,
  mesure_le TEXT NOT NULL,
  source TEXT NOT NULL,
  bureau TEXT NOT NULL,
  agent TEXT NOT NULL,
  tache INTEGER,
  fichier TEXT NOT NULL,
  at INTEGER NOT NULL
);
