CREATE INDEX IF NOT EXISTS idx_ville_economie_circuit_id ON ville_economie(circuit, id, categorie, montant);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ville_economie_circuit_categorie_compte ON ville_economie(circuit, categorie, compte, montant, execution_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_ville_executions_personnage_ok_cout ON ville_executions(personnage, ok, cout);
