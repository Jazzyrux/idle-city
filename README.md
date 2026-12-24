# Idle City · ATLAS

**[Déploiement autonome sur un VPS avec Docker Compose](VPS.md)**

Lire le [guide d’exécution des agents](EXECUTION.md) pour la passerelle OpenClaw, la supervision et les tests d’isolation.
Le moteur principal gère les bureaux, le registre de compétences, le recrutement, les recettes statistiques et les modules de traitement des données publiques. Les travailleurs partagent un service de modèle. Chaque profil dispose de droits, de traces et d’une mémoire bornée. Le moteur vérifie les habilitations, les contrats et les preuves avant activation.

Lire le [guide de démarrage](DEMARRAGE.md) pour les deux modes, les limites, les tests et les points d’entrée. Après installation avec `npm ci`, utiliser `npm run check` puis `npm run dev` pour l’écosystème. Le dossier `worker/` contient le serveur de production. La liaison D1 et l’identifiant du projet hébergé restent dans l’environnement de publication.

## Mode local de livraison Sextant

Les paragraphes suivants s’appliquent à `npm run dev:sextant`.

La ville affiche les reçus du serveur. Les 27 identités partagent un moteur de décision, chacune possède sa mémoire et peut déléguer. Une impulsion autorisée traite jusqu’à trois tours de modèle ou une publication en attente. NOVA reçoit le mandat Italie existant. Le verrou de deux minutes reste actif sans navigateur.

## Configuration du serveur local

Node 24.14+, npm ci puis npm run dev:sextant sur 127.0.0.1:3000. Définir les variables dans le processus serveur avant le démarrage. Ne jamais publier de clé. Garder le serveur sur la boucle locale, x-city ne fournit aucune authentification.

- Par défaut le serveur Node utilise Free.ai en accès anonyme avec auto-reasoning, sans clé ni bascule payante. La disponibilité et le modèle varient. Le mode public limite les appels aux consignes statistiques génériques et aux mesures numériques publiques. Le choix de la mesure, son interprétation et sa revue sont demandés séparément. Le contexte interne reste local. Les rôles mobilisés dans ce mode sont NOVA et Contrôle.
- Premier résultat du mode public, [Calabre, 386 communes représentées](https://github.com/Jazzyrux/sextant/blob/814efab17374cf16f5888f6c7f2a30239920ae64/data/atlas/idle-it/it-18-0-towns-20261216.json). Produit en local, publié via le connecteur GitHub. Le compteur de chaque base SQLite est propre à cette instance.
- En option pour un fournisseur de confiance, IDLE_CHAT_URL (URL complète Chat Completions HTTPS ou HTTP sur localhost), IDLE_MODEL et si nécessaire IDLE_CHAT_KEY. Le fournisseur reçoit le mandat, les rôles, les observations et un historique limité. Chaque tour peut être facturé.
- Autre option explicite, IDLE_BRAIN=codex utilise le client Codex local déjà authentifié en lecture seule. Prévoir un environnement isolé pour le client.
- SEXTANT_TOKEN permet au serveur d’écrire dans Jazzyrux/sextant. Limiter les permissions à Contents en lecture et écriture sur ce seul dépôt. Le modèle ne reçoit jamais ce jeton.
- Sans modèle, aucun choix automatique. Sans écriture vérifiée, aucun crédit. Une livraison en attente conserve son contenu pour la prochaine vérification.
- Un ordonnanceur externe appelle POST /api/staff/pulse avec x-city égal à 1. GET /api/staff expose les décisions et GET /api/staff/documents les notices CKAN.

## Périmètre du mode Sextant

Le modèle peut lire CKAN, composer et réutiliser des outils déclaratifs de calcul sur la projection Santé du 16 décembre 2026, déléguer, soumettre ou réviser. Les opérations disponibles couvrent le comptage, les communes distinctes et le maximum par commune. Aucun code arbitraire généré ne tourne dans le serveur. Les notices ne comptent jamais comme livraisons.

Après revue par une autre identité, le serveur crée un fichier par mesure dans data/atlas/idle-it sur main, sans écraser un fichier différent. Il relit le contenu et conserve le SHA Git. Le cockpit de Sextant recoupe les données à la lecture. Le compteur Idle mesure les livraisons vérifiées à la date d’écriture. Les deux identités peuvent utiliser le même modèle.

Tests locaux avec réponses simulées et SQLite en mémoire, npm run build && node tests/agents.mjs && node tests/runtime.mjs && node tests/server.mjs && npm test.

## Documentation historique du jeu initial

# Idle City

Jeu mobile (web, iPhone d'abord) de simulation de ville : un **maire autonome**, des **agents** employés des bureaux (sources, données, intégration) et des **habitants (PNJ)** qui produisent les services du quotidien. Les agents travaillent sur de **vrais chantiers** (relevé réel daté du dépôt `Jazzyrux/sextant`), chaque agent développe une **conscience relative simulée** à partir de son vécu, et la ville prolifère ou se vide selon les règles et la graine.

- Dépôt : <https://github.com/Jazzyrux/idle-city>
- Relevé réel intégré : `public/data/releve.json` (généré depuis `Jazzyrux/sextant` au commit `ebb9ea29668b66225288b74ed0e8147df85975f2`, daté du 2026-12-16)
- Inventaire des connecteurs : `public/data/connecteurs.json`

## Ce que fait le jeu

| Élément | Implémentation |
| --- | --- |
| Grille 12×12 | 9 îlots, routes aux colonnes/lignes 3 et 7, 10 bâtiments de départ (3 logements : chambre modeste, appartement, dortoir ; 3 commerces ; 1 bureau ; 1 usine ; 1 bar ; 1 hôpital) |
| Cycle | 24 min réelles = 24 h de jeu (1 min réelle = 1 h), blocs **Nuit** 0–6 h, **Aube** 6–12 h, **Jour** 12–18 h, **Soir** 18–24 h ; bouton **×3 Nuit** ; décor de ciel, lampadaires, fenêtres allumées, étoiles/lune variables selon le bloc |
| Agents (bureaux) | NOVA (maire), 3 patrons (ULTRON, JARVIS, FORGE) et 23 agents issus du roster réel STARNET, répartis en 3 bureaux actifs (acquisition, source, nuit) ; 3 bureaux déclarés sans équipe (marketing, analytics, commerce) |
| Habitants (PNJ) | 20 au départ (santé, nourriture, loisirs, artisanat, école, transport), avec métier, âge, enfants, revenu, logement, lieu de travail, horaires, humeur, fatigue, portrait généré. Ils produisent les services, **ne font pas le travail des bureaux** |
| Mission « Reprendre le flambeau » | 12 chantiers réels, 40 tâches à relire par bureau. Chaque tâche relue cite sa preuve (source, commit, date) au journal. Les chiffres mesurés affichés sont ceux du relevé, jamais modifiés |
| Contrat « Hôpital de nuit » | 8 soignants (habitants) sur le bloc Nuit, fiabilité +10 %, 14 jours, 12 000 € ; bilan chaque nuit à 6 h ; succès si ≥ 85 % des nuits couvertes et fiabilité +10 |
| Maire autonome | Ouvre des bâtiments, recrute, arbitre seul hors ligne, journal daté et lisible ; conflits remontés au joueur (bus de nuit, renfort hôpital, permis dortoir, plainte de quartier) |
| Planning | Grille construite par les patrons (couverture vert/rouge par bureau et par bloc), fatigue, logements, trajets |
| Décrets | 2 décrets (logement : +6 lits ; prime de nuit : +2 soignants 2 nuits), 2 charges chacun, recharge horaire |
| Coup de main | Toucher un bâtiment qui déborde : particules, combo enchaîné (gain croissant), boost de capacité |
| Absence | Simulation hors ligne depuis l'horloge réelle, gains plafonnés à 10 h au-delà (ville au ralenti), rapport d'absence d'une page : 3 vignettes (réussite, catastrophe, PNJ qui change de vie), missions, deltas, avancées réelles avec preuves, refus du maire |
| Conscience relative | Souvenirs datés (travail, patron, maire, ville, fatigue, vie, relations), opinions —100..+100 sur le maire, le patron, la ville, le travail, traits et récit. **Simulée** à partir du vécu, clairement étiquetée comme telle ; influence la productivité et le journal |
| Prolifération | Naissances, arrivées, ouvertures, fermetures, départs : règles + graine uniquement, jamais scripté. Ville mal gérée (lits pleins, services débordés, fatigue) : stagnation ou départs |
| Mobile | iPhone d'abord, plein écran, cibles tactiles ≥ 44 px, sauvegarde locale automatique, onboarding en 3 écrans |

## Structure du dépôt

```
index.html                  page unique du jeu (mobile-first)
src/
  main.js                   amorçage : données, sauvegarde, boucle temps réel, absence
  ui.js                     HUD, onglets, fiches, onboarding, rapport d'absence, toasts
  render.js                 scène SVG animée (ville, personnages, fenêtres, FX)
  styles.css                direction artistique et thèmes de blocs
  game/
    constants.js            constantes de la spec (grille, blocs, logements, contrat hôpital, décrets)
    rng.js                  graine déterministe, noms et portraits générés
    mind.js                 journal, souvenirs, conscience relative dérivée
    world.js                construction de la ville depuis le relevé + planning des patrons
    sim.js                  services, missions, conflits, décrets, coup de main, croissance, absence
public/
  data/releve.json          relevé réel daté (généré, jamais édité à la main)
  data/connecteurs.json     inventaire daté des 72 connecteurs (sans identifiant)
  manifest.json             manifeste PWA
connectors/                 copie intégrale STARNET depuis sextant (voir plus bas)
  index.js                  couche d'accès des agents : inventaire, sonde, lecture, MCP
  COPIE.json                manifeste de la copie (76 fichiers, 3 167 283 octets)
scripts/
  build-releve.mjs          génère public/data/releve.json depuis un clone de sextant
  build-connectors-snapshot.mjs  génère public/data/connecteurs.json
  build.mjs                 construit dist/
  serve.mjs                 serveur statique local
connectors + tests          connecteurs/services/starnet/agents/**/*.test.mjs
tests/game.test.mjs         16 tests du jeu (déterminisme, zéro hardcode, offline, conscience…)
```

## Lancer le jeu

```bash
npm ci            # dépendances des connecteurs (pg, mysql2) — le jeu lui-même n'en a aucune
npm run build     # copie index.html, src/, public/data → dist/
npm run dev       # http://localhost:3000 (sert dist/)
```

Le site publié ne sert que `dist/` : c'est un site statique (aucun serveur Node, aucun secret).

## Lancer les tests

```bash
npm run connectors:test   # 91 tests des connecteurs STARNET copiés
npm test                  # 91 tests connecteurs + 16 tests jeu = 107
node --test tests/game.test.mjs   # tests du jeu seulement
```

Les tests du jeu vérifient notamment : déterminisme par graine, horloge (1 min = 1 h) et nuit ×3, mission « Reprendre le flambeau » avec preuves réelles et chiffres intacts, contrat hôpital, décrets, coup de main et combo, planning vert/rouge, arbitrage, rapport d'absence et plafond 10 h, conscience relative qui évolue avec les souvenirs, sauvegarde JSON, prolifération bornée par la grille, et **zéro hardcode** (noms des agents, titres de chantiers et chiffres mesurés absents du code du jeu).

## Relevé réel daté (zéro hardcode)

Tous les noms, rôles, chantiers, chiffres mesurés et preuves affichés viennent de `public/data/releve.json`, généré depuis le dépôt `Jazzyrux/sextant` (jamais modifié) :

```bash
git clone https://github.com/Jazzyrux/sextant /tmp/sextant-src
git -C /tmp/sextant-src checkout ebb9ea29668b66225288b74ed0e8147df85975f2
node scripts/build-releve.mjs /tmp/sextant-src   # ou SEXTANT_DIR=/chemin/vers/sextant
npm run connectors:snapshot                       # public/data/connecteurs.json
```

Le script échoue bruyamment si un fichier source de sextant change ou si une mesure ne correspond plus aux motifs attendus : le relevé ne peut pas dériver en silence. Chaque chiffre porte sa source, son commit et sa date.

## Connecteurs STARNET copiés

Copie **intégrale** depuis `Jazzyrux/sextant` au commit `ebb9ea29668b66225288b74ed0e8147df85975f2` : 76 fichiers, 3 167 283 octets, arborescence interne conservée sous `connectors/` (détail dans `connectors/COPIE.json`).

Inclus : les **72 connecteurs entreprise** (`connectors/services/starnet/agents/enterpriseConnectors.js`), les adaptateurs **postgres, mysql, s3, s3-archive, netsuite, probe**, la **chaîne MCP** (`mcpClient.js`, 8 modules), les **sources sans clé** (31 sources, 16 API), les **9 sources à compte**, les **85 registres mondiaux**, le coffre de connexion (`server/security/connectionVault.js`, `server/vectors/crypto.js`), les scripts et la documentation (`connectors/docs/ENTERPRISE-CONNECTORS.md`). Aucun `.env` ni secret n'a été copié (contrôle automatique dans la copie).

Couche d'accès des agents : `connectors/index.js` — `connectorInventory()`, `connectorById()`, `probeConnector(id, { env })`, `readConnector(id, { env, params })`, `readConnectorSummary()`, `openMcpSession` (MCP). **Sans serveur Node ni variables d'environnement, tout est « config manquante » ou « sonde indisponible »** : le site statique l'affiche honnêtement (onglet Outils) et s'appuie sur le relevé daté ; il n'invente aucune disponibilité.

Liste des 72 connecteurs copiés (les mentions « sans sonde » sont les connecteurs sans sonde opérationnelle dans le registre STARNET ; 55 disposent d'une sonde réelle) :

- **crm** (9) : Salesforce (`salesforce`), HubSpot (`hubspot`), Pipedrive (`pipedrive`), Zoho CRM (`zoho-crm`), Microsoft Dynamics 365 (`dynamics-365`), Freshsales (`freshsales`), Copper CRM (`copper`), Close (`close-crm`), Attio (`attio`)
- **erp** (4) : SAP S/4HANA (`sap-s4hana`), Oracle NetSuite (`netsuite`), Odoo (`odoo`) [sans sonde], Microsoft Dynamics 365 Business Central (`business-central`) [sans sonde]
- **finance** (8) : Sage Intacct (`sage-intacct`) [sans sonde], QuickBooks Online (`quickbooks`), Xero (`xero`), Stripe (`stripe`), Chargebee (`chargebee`), Zuora (`zuora`) [sans sonde], Pennylane (`pennylane`), Tiime (`tiime`) [sans sonde]
- **commerce** (6) : Shopify (`shopify`), WooCommerce (`woocommerce`), BigCommerce (`bigcommerce`), Adobe Commerce / Magento (`magento`), PrestaShop (`prestashop`), Squarespace Commerce (`squarespace`) [sans sonde]
- **database** (8) : PostgreSQL (`postgresql`), MySQL / MariaDB (`mysql`), Microsoft SQL Server (`sql-server`) [sans sonde], Oracle Database (`oracle-database`) [sans sonde], MongoDB (`mongodb`) [sans sonde], Supabase (`supabase`) [sans sonde], Firebase / Firestore (`firebase`) [sans sonde], DuckDB (`duckdb`) [sans sonde]
- **warehouse** (5) : Snowflake (`snowflake`) [sans sonde], Google BigQuery (`bigquery`), Amazon Redshift (`redshift`) [sans sonde], Databricks (`databricks`), ClickHouse (`clickhouse`)
- **spreadsheet** (5) : Google Sheets (`google-sheets`), Airtable (`airtable`), Notion (`notion`), Smartsheet (`smartsheet`), Microsoft Excel / OneDrive (`microsoft-excel`)
- **productivity** (1) : SharePoint (`sharepoint`)
- **storage** (6) : Google Drive (`google-drive`), Amazon S3 (`amazon-s3`), Backblaze B2 (`backblaze-b2`), Google Cloud Storage (`google-cloud-storage`), Azure Blob Storage (`azure-blob`), Dropbox (`dropbox`)
- **support** (5) : Zendesk (`zendesk`), Intercom (`intercom`), Freshdesk (`freshdesk`), Front (`front`), Help Scout (`help-scout`)
- **project** (5) : Jira (`jira`), Asana (`asana`), monday.com (`monday`), Trello (`trello`), Linear (`linear`)
- **marketing** (4) : Klaviyo (`klaviyo`), Mailchimp (`mailchimp`), Braze (`braze`) [sans sonde], Customer.io (`customerio`) [sans sonde]
- **communication** (2) : Slack (`slack`), Microsoft Teams (`microsoft-teams`)
- **cdp** (1) : Segment (`segment`) [sans sonde]
- **elt** (3) : Fivetran (`fivetran`), Airbyte (`airbyte`), dbt Cloud (`dbt-cloud`)

Tests des connecteurs copiés :

```bash
npm run connectors:test
# node --test connectors/services/starnet/agents/*.test.mjs connectors/services/starnet/agents/adapters/*.test.mjs
# → 91 tests, 91 passent, 0 échec
```

## Limites honnêtes

- **Site statique** : aucune sonde de connecteur n'est exécutée dans le navigateur, aucun secret n'est présent. L'onglet Outils montre l'inventaire daté calculé sans identifiant ; côté serveur Node, les agents utilisent `connectors/index.js` et sondent réellement dès que les variables existent.
- **Réel vs simulation** : les chiffres, preuves, noms et rôles des bureaux sont réels et datés ; le déroulé de la ville (habitants, humeurs, conscience, croissance, événements) est simulé par les règles et la graine. Un agent ne déclare jamais fait ce que la preuve ne montre pas ; les blocages réels du relevé sont relus comme des tâches honnêtes.
- **Conscience relative** : simulée à partir des souvenirs vécus dans le jeu ; ce n'est pas une pensée réelle et l'interface l'indique sur chaque fiche.
- Les chantiers de la première mission sont livrés par le relevé de sextant ; le jeu ne modifie jamais le dépôt `Jazzyrux/sextant`.
