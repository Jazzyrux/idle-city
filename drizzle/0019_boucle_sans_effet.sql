CREATE TABLE IF NOT EXISTS ville_autonomie_compteurs (
  cle TEXT PRIMARY KEY,
  valeur INTEGER NOT NULL DEFAULT 0,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO ville_autonomie_compteurs(cle,valeur,maj) VALUES ('passesUtiles',0,0),('passesSansEffet',0,0),('serieSansEffet',0,0);
--> statement-breakpoint
INSERT OR IGNORE INTO ville_edict_regles(cle,valeur) VALUES ('passesSansEffetMax','3');
