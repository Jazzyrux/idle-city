CREATE TABLE staff_module_runs (
 mission TEXT NOT NULL,
 cycle INTEGER NOT NULL,
 module_id TEXT NOT NULL,
 version_hash TEXT NOT NULL,
 proof TEXT NOT NULL,
 payload TEXT NOT NULL,
 PRIMARY KEY (mission,cycle,module_id)
);
--> statement-breakpoint
CREATE INDEX staff_module_history ON staff_module_runs(mission,module_id,cycle DESC);
