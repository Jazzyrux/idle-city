# Idle City · carte des systèmes et organisation des équipes

La ville est un OpenClaw complet. Son organisation ne vient pas d'une liste posée au hasard :
elle descend des systèmes réels déjà présents dans le dépôt (`public/data/ville/organisation.json`).

## Carte des systèmes réels

| Système réel | Où il vit | Ce qu'il apporte à la ville |
| --- | --- | --- |
| Connecteurs natifs STARNET | `connectors/services/starnet/agents/enterpriseConnectors.js`, `connectors/index.js` | PostgreSQL, MySQL, S3, s3-archive, NetSuite, MCP, 31 sources sans clé, 85 registres |
| Chaîne MCP | `connectors/services/starnet/agents/mcp*.js` | découverte, recettes, jetons, lecture MCP |
| Pipeline et couches ATLAS | `docs/dataset-coverage.json`, `public/data/*.json` | couverture des sources, couches réelles, observations datées |
| Fonctions StarNet | `services/starnet/core/*` | monde, objectif, bureaux, armées, factions, équipage, carte, systèmes, chantier, production, feuille de route, cité, cockpit, intel, plateforme, runtime |
| Données publiques | CKAN dati.gov.it, ISTAT / Ministero della Salute (16 décembre 2026), annuaire des entreprises | lectures réelles datées |
| Capacités OpenClaw | `scripts/gateway.mjs`, `scripts/desk.mjs`, `worker/desk.js`, `worker/runtime.js`, `worker/ecosystem.js`, `worker/modules.js` | passerelle, profils, mémoire, outils, sessions, canaux, tâches planifiées, sous-agents, permissions, modèles |

## Bureaux déduits de la carte

| Bureau | Bâtiment · salle | Systèmes servis | Rôles (personnages) |
| --- | --- | --- | --- |
| Mairie · Direction (`mai`) | Mairie · Conseil | fonctions StarNet, OpenClaw, approbations | NOVA, ULTRON |
| Bureau des sources (`src`) | Centre Data · Territoires | CKAN, annuaire, observations, registre | JARVIS, Veille, Collecte, Sources, Revue licence, Connecteurs |
| Bureau des bases et des accès (`bas`) | Informatique · Serveurs | PostgreSQL, MySQL, S3, NetSuite, MCP, transformations | FORGE, Constructeur connecteur, Contrôle qualité, Enrichissement |
| Bureau des analyses et des cartes (`ana`) | Siège ATLAS · Cartographie | mesures ISTAT, cartes, vérification | Cartographe, Macro, Dresseur, Vérificateur |
| Bureau de nuit et chantier (`nui`) | StarNet · Recherche | production, chantier, feuille de route, journal, réveils | Sentinelle, Archiviste, Mécanicien, Programmeur, Bâtisseur, Greffier |

Chaque personnage est créé dans le volume de données (`/data/city.sqlite`, table `ville_personnages`)
au démarrage, depuis `organisation.json`. Les factions, l'équipage, la cité, la production et le chantier
StarNet sont projetés depuis ces mêmes personnages dans le volume (`/data/.gev`, `/data/.starnet-workspace`).

## Capacités OpenClaw couvertes

- passerelle et sessions : `env.GATEWAY` (OpenClaw local) ou modèle local ;
- profils : un profil de passerelle par personnage (`profile` 0..95) ;
- mémoire courte (fil) et longue (`ville_memoire`, consolidation, oubli) ;
- outils et compétences : lectures réelles par personnage (notices, sources, connecteurs, ISTAT, production, runtime, chantier) ;
- canaux : fil direct par personnage et canal de groupe par bureau avec mention `@Nom` ;
- tâches planifiées et réveils : `ville_taches`, approbation par le propriétaire, réveil automatique ;
- sous-agents et délégation : `POST /api/ville/deleguer` exécute une mission chez un autre personnage ;
- permissions et approbation : chaque personnage a des droits ; les tâches planifiées passent par approbation ;
- journal des exécutions : `ville_executions` (outil, entrée, sortie, durée, succès) ;
- gestion des modèles : modèle du personnage, passage par la passerelle ou le modèle local.
