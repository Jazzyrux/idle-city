CREATE TABLE observations(
 id INTEGER PRIMARY KEY, source TEXT NOT NULL, at INTEGER NOT NULL, digest TEXT NOT NULL,
 endpoint TEXT NOT NULL, licence TEXT, payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX obs_source ON observations(source,id DESC);
--> statement-breakpoint
CREATE TABLE desk_memory(
 id INTEGER PRIMARY KEY AUTOINCREMENT, mission TEXT NOT NULL, agent INTEGER NOT NULL,
 body TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(mission,agent,body)
);
