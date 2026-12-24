CREATE TABLE agent_runs (
 mission TEXT NOT NULL, agent INTEGER NOT NULL, lane TEXT NOT NULL,
 id TEXT NOT NULL, started INTEGER NOT NULL, expires INTEGER NOT NULL,
 finished INTEGER, state TEXT NOT NULL, PRIMARY KEY(mission,agent,lane,id)
);
--> statement-breakpoint
CREATE INDEX agent_active ON agent_runs(mission,state,expires);
--> statement-breakpoint
CREATE INDEX agent_recent ON agent_runs(mission,agent,started DESC);
