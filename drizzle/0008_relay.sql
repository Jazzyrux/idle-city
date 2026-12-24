CREATE TABLE idle_relay(id TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, request TEXT, result TEXT);
--> statement-breakpoint
CREATE INDEX relay_cleanup ON idle_relay(until_ms);
