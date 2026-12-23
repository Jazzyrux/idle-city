CREATE TABLE staff_state (mission TEXT PRIMARY KEY, until_ms INTEGER NOT NULL DEFAULT 0, owner TEXT, snapshot TEXT);
--> statement-breakpoint
CREATE TABLE staff_documents (id TEXT PRIMARY KEY, publisher TEXT, title TEXT, licence TEXT, urls TEXT, updated TEXT);
--> statement-breakpoint
CREATE TABLE staff_journal (mission TEXT, cycle INTEGER, receipt TEXT, PRIMARY KEY(mission,cycle));
