CREATE TABLE IF NOT EXISTS ville_equipe (
  agent TEXT PRIMARY KEY,
  bureau TEXT NOT NULL,
  mission TEXT NOT NULL UNIQUE,
  mission_label TEXT NOT NULL,
  objectif TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'actif',
  remplacant TEXT,
  motif TEXT,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ville_taches_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ordre INTEGER,
  titre TEXT NOT NULL,
  objectif TEXT,
  bureau TEXT NOT NULL,
  agent TEXT NOT NULL,
  zone TEXT,
  source TEXT,
  mesure TEXT,
  mesures TEXT,
  livrable TEXT,
  outil TEXT,
  etat TEXT NOT NULL DEFAULT 'planifiee',
  livraison TEXT,
  motif TEXT,
  cree INTEGER NOT NULL,
  distribue INTEGER,
  debut INTEGER,
  fin INTEGER,
  maj INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_taches_agents_ordre ON ville_taches_agents(ordre, etat);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_taches_agents_agent ON ville_taches_agents(agent, etat);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ville_taches_agents_agent_actif ON ville_taches_agents(agent) WHERE etat IN ('planifiee','distribuee','en_cours');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ville_taches_agents_couple_actif ON ville_taches_agents(zone, source, mesure) WHERE etat IN ('planifiee','distribuee','en_cours') AND zone IS NOT NULL AND source IS NOT NULL AND mesure IS NOT NULL;
--> statement-breakpoint
ALTER TABLE ville_livraisons ADD COLUMN tache_agent INTEGER;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ville_livraisons_unite_jour ON ville_livraisons(unite, mesure_le);
--> statement-breakpoint
INSERT OR IGNORE INTO ville_equipe(agent,bureau,mission,mission_label,objectif,statut,remplacant,motif,maj) VALUES
('taizi','mairie','ordre','Réception et tri des ordres','Reçoit chaque ordre du propriétaire, le trie et le délègue à Zhongshu ; ne planifie pas lui-même.','actif',NULL,NULL,0),
('zhongshu','mairie','planification','Planification des tâches','Découpe chaque ordre en tâches concrètes avec bureau, agent, objectif, zone ou source cible et livrable attendu.','actif',NULL,NULL,0),
('menxia','mairie','controle','Contrôle des plans','Contrôle chaque plan avant distribution et rejette tout plan vide, non conforme ou en doublon.','actif',NULL,NULL,0),
('shangshu','mairie','distribution','Distribution et rapport','Distribue les tâches approuvées aux agents par les droits existants et l’OUTBOX, puis compile le rapport réel.','actif',NULL,NULL,0),
('libu_hr','mairie','personnel','Personnel et agents','Tient le registre du personnel et ne crée un agent que si une mission sans agent l’exige, avec un métier unique.','actif',NULL,NULL,0),
('libu','source','sources','Sources et données','Trouve et intègre de vraies sources et données pour une zone : référentiels, catalogues et jeux de données datés.','actif',NULL,NULL,0),
('hubu','analyses','analyses','Analyses et mesures','Mesure, croise et rapproche les données entre sources pour une zone et livre les mesures réelles.','actif',NULL,NULL,0),
('bingbu','bases','bases','Transformations et vérifications','Produit les transformations de données et refait chaque calcul par un contrôle indépendant.','actif',NULL,NULL,0),
('gongbu','bases','outils','Connecteurs et automatisation','Qualifie les connecteurs et l’automatisation ; fabrique un robot seulement quand une tâche le demande.','actif',NULL,NULL,0),
('xingbu','nuit','nuit','Traitement différé et journal','Audite la conformité des livraisons en traitement différé et consigne les décisions de la nuit.','actif',NULL,NULL,0),
('nova','mairie','retire:nova','Coordinatrice de la ville','Retirée : doublon de Taizi et Shangshu.','retire','taizi','Doublon de Taizi et Shangshu après revue de l’équipe.',0),
('ultron','mairie','retire:ultron','Contrôleur des preuves','Retiré : doublon du contrôle des preuves.','retire','menxia','Doublon du contrôle des preuves porté par Menxia et Bingbu.',0),
('jarvis','source','retire:jarvis','Chef du bureau des sources','Retiré : doublon du bureau des sources.','retire','libu','Doublon du bureau des sources ; la mission est portée par Libu.',0),
('veille','source','retire:veille','Veilleuse des sources','Retirée : doublon de la veille des sources.','retire','libu','Doublon de veille des sources ; la mission est portée par Libu.',0),
('collecte','source','retire:collecte','Agent de collecte','Retiré : doublon de la collecte.','retire','libu','Doublon de collecte ; l’intégration des sources est portée par Libu.',0),
('sources','source','retire:sources','Inventoriste des sources sans clé','Retiré : doublon de l’inventaire des sources.','retire','libu','Doublon de l’inventaire des sources ; la mission est portée par Libu.',0),
('revuelicence','source','retire:revuelicence','Analyste des licences','Retirée : doublon de l’analyse des licences.','retire','libu','Doublon de l’analyse des licences ; la mission est portée par Libu.',0),
('connecteurs','source','retire:connecteurs','Spécialiste des connecteurs','Retiré : doublon des connecteurs.','retire','gongbu','Doublon des connecteurs ; la mission est portée par Gongbu.',0),
('forge','bases','retire:forge','Chef du bureau des bases','Retiré : doublon du bureau des bases.','retire','bingbu','Doublon du bureau des bases ; la mission est portée par Bingbu.',0),
('constructeur','bases','retire:constructeur','Concepteur de transformations','Retiré : doublon des transformations.','retire','bingbu','Doublon des transformations ; la mission est portée par Bingbu.',0),
('qualite','bases','retire:qualite','Auditeur des métadonnées','Retiré : doublon du contrôle qualité.','retire','bingbu','Doublon du contrôle qualité ; la mission est portée par Bingbu.',0),
('enrichissement','bases','retire:enrichissement','Rattacheuse des activités','Retirée : doublon du rattachement des activités.','retire','hubu','Doublon du rattachement des activités ; la mission est portée par Hubu.',0),
('cartographe','analyses','retire:cartographe','Chef du bureau des analyses','Retirée : doublon du bureau des analyses.','retire','hubu','Doublon du bureau des analyses ; la mission est portée par Hubu.',0),
('macro','analyses','retire:macro','Analyste des agrégats','Retiré : doublon des agrégats.','retire','hubu','Doublon des agrégats ; la mission est portée par Hubu.',0),
('dresseur','analyses','retire:dresseur','Analyste du registre sanitaire','Retiré : doublon de l’analyse sanitaire.','retire','hubu','Doublon de l’analyse sanitaire ; la mission est portée par Hubu.',0),
('verificateur','analyses','retire:verificateur','Contrôleur des résultats','Retiré : doublon de la vérification.','retire','bingbu','Doublon de la vérification ; la mission est portée par Bingbu.',0),
('sentinelle','nuit','retire:sentinelle','Chef du bureau de nuit','Retirée : doublon du bureau de nuit.','retire','xingbu','Doublon du bureau de nuit ; la mission est portée par Xingbu.',0),
('archiviste','nuit','retire:archiviste','Gardienne des observations','Retirée : doublon de la conservation.','retire','xingbu','Doublon de la conservation ; la mission est portée par Xingbu.',0),
('mecanicien','nuit','retire:mecanicien','Diagnostiqueur des écarts','Retiré : doublon du diagnostic.','retire','xingbu','Doublon du diagnostic ; la mission est portée par Xingbu.',0),
('programmeur','nuit','retire:programmeur','Créateur d’opérateurs','Retiré : doublon de la création d’opérateurs.','retire','bingbu','Doublon de la création d’opérateurs ; la mission est portée par Bingbu.',0),
('batisseur','nuit','retire:batisseur','Chef de chantier','Retiré : doublon du chantier.','retire','xingbu','Doublon du chantier ; la mission est portée par Xingbu.',0),
('greffier','nuit','retire:greffier','Greffier du journal','Retiré : doublon du journal.','retire','xingbu','Doublon du journal ; la mission est portée par Xingbu.',0),
('zaochao','source','retire:zaochao','Veille quotidienne et synthèse','Retiré : doublon de la veille quotidienne.','retire','libu','Doublon de la veille quotidienne ; la mission est portée par Libu.',0),
('main','mairie','retire:main','Ancien rôle principal','Retiré : ancien alias de Taizi.','retire','taizi','Ancien alias de Taizi, retiré de l’équipe ; l’alias reste accepté pour l’historique.',0);
