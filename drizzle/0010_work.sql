CREATE TABLE city_work (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', query TEXT NOT NULL, ai INTEGER NOT NULL,
 created INTEGER NOT NULL, updated INTEGER NOT NULL, status TEXT NOT NULL,
 step INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL, token TEXT, expires INTEGER NOT NULL DEFAULT 0,
 history TEXT NOT NULL DEFAULT '[]', issue TEXT
);
--> statement-breakpoint
CREATE INDEX work_queue ON city_work(status,due,expires);
