CREATE TABLE desk_messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, mission TEXT NOT NULL, cycle INTEGER,
 sender INTEGER NOT NULL, recipient INTEGER NOT NULL, body TEXT NOT NULL,
 kind TEXT NOT NULL, at INTEGER NOT NULL, reply INTEGER REFERENCES desk_messages(id)
);
--> statement-breakpoint
CREATE INDEX desk_thread ON desk_messages(mission,recipient,id);
--> statement-breakpoint
CREATE INDEX desk_sender ON desk_messages(mission,sender,id);
--> statement-breakpoint
CREATE TABLE desk_activity (
 mission TEXT NOT NULL, agent INTEGER NOT NULL, owner TEXT NOT NULL,
 cycle INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL,
 PRIMARY KEY(mission,agent)
);
