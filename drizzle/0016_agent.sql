CREATE TABLE IF NOT EXISTS agent_navigations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  agent_nom TEXT,
  tache TEXT,
  url TEXT NOT NULL,
  titre TEXT,
  extrait TEXT,
  empreinte TEXT,
  capture TEXT,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_navigations_agent ON agent_navigations(agent, at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_navigations_nom ON agent_navigations(agent_nom, at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS agent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  de TEXT NOT NULL,
  vers TEXT NOT NULL,
  sujet TEXT,
  contenu TEXT NOT NULL,
  tache TEXT,
  zone TEXT,
  mesure TEXT,
  at INTEGER NOT NULL,
  reponse INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_messages_de ON agent_messages(de, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_messages_vers ON agent_messages(vers, id);
