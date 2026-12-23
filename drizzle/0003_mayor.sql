CREATE TABLE mayor_offices(id TEXT PRIMARY KEY, label TEXT, lead TEXT, mission TEXT);
CREATE TABLE mayor_orders(id TEXT PRIMARY KEY, priority INTEGER, objective TEXT, domain TEXT, issued_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE office_inbox(order_id TEXT PRIMARY KEY, office TEXT NOT NULL, delegated_at TEXT DEFAULT CURRENT_TIMESTAMP, acknowledged_at TEXT);
CREATE TRIGGER mayor_delegate AFTER INSERT ON mayor_orders
BEGIN
 INSERT INTO office_inbox(order_id,office)
 SELECT NEW.id,o.id FROM mayor_offices o
 WHERE o.lead IS NOT NULL
 ORDER BY (instr(lower(o.mission),lower(NEW.domain))>0) DESC,
 (SELECT count(*) FROM office_inbox i WHERE i.office=o.id AND i.acknowledged_at IS NULL),o.id LIMIT 1;
END;
INSERT INTO mayor_offices VALUES ('acquisition','Bureau des armées','ULTRON','Prendre le terrain : une unité par pays, un registre, une source nationale, aucun point inventé.');
INSERT INTO mayor_offices VALUES ('source','Bureau de la source','JARVIS','Faire entrer les jeux de données publics, les qualifier et tenir le curseur de lecture.');
INSERT INTO mayor_offices VALUES ('nuit','Quart de nuit','FORGE','Améliorer l’app sans intervention : lire l’état, forger la compétence manquante, charger le module écrit et recouper les recettes.');
INSERT INTO mayor_orders(id,priority,objective,domain) VALUES ('atlas-it-1',0,'ATLAS · Italie — priorité, mandate un bureau.','données');
