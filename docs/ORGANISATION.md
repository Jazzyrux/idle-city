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

## Pack Edict · orchestration multi-agents

Le pack Edict (https://github.com/cft0808/edict, licence MIT) vit dans un seul fichier de données,
`public/data/ville/edict.json`. La migration `drizzle/0012_edict.sql` est générée depuis ce fichier au
build (`scripts/edict-sql.mjs`) : elle crée les tables `ville_edict_*` et insère les 12 rôles dans
`ville_personnages` et `ville_edict_roles`. Les rôles sont donc de vrais personnages de la ville,
rattachés aux bureaux existants et comptés par la carte comme les autres.

| Rôle | Rôle dans le flux | Bureau |
| --- | --- | --- |
| taizi | point d'entrée, tri conversation / ordre, création de la tâche | Mairie · Direction |
| zhongshu | planifie et découpe en sous-tâches (JSON) | Mairie · Direction |
| menxia | contrôle le plan, approuve ou rejette avec motif (plan vide = rejet) | Mairie · Direction |
| shangshu | distribue aux ministères, comptabilise et compile le rapport final | Mairie · Direction |
| hubu | données, budgets, rapports | Analyses et cartes |
| libu | documentation, normes, rapports | Sources |
| bingbu | code, algorithmes, vérifications | Bases et accès |
| xingbu | sécurité, conformité, audit | Nuit et chantier |
| gongbu | outils, automatisation, fabrication des robots | Bases et accès |
| libu_hr | personnel : enregistrement des agents et sous-agents | Mairie · Direction |
| zaochao | veille quotidienne et synthèse | Sources |
| main | ancien rôle principal, compatibilité avec taizi | Mairie · Direction |

Flux réel : ordre → taizi → zhongshu → menxia (approuve/rejette, rejet = retour en planification)
→ shangshu → ministères → rapport final. Chaque étape appelle réellement le modèle et les outils
(`villeRunTools`), et laisse une trace lisible dans `ville_edict_trace`. Les tâches vivent dans
`ville_edict_taches` avec les états reçue, planifiée, en revue, rejetée, distribuée, en cours, bloquée,
terminée. La matrice de permissions (`peut_parler_a`) est respectée par shangshu au moment de distribuer.

L'écran « Ordonner » (onglet du panneau Personnages, bouton sur la carte) parle directement à Taizi,
affiche les tâches et leur trace, les directives des rôles, les agents et robots créés, et les cadres :
budget par bureau, plafond d'agents (48) et de robots (8), coût en ₳ de chaque création (agent 40,
sous-agent 25, robot 60). Chaque création est enregistrée dans `ville_edict_creations` et débitée du
budget du bureau ; les robots vivent dans `ville_edict_robots` et apparaissent sur la carte via
`/api/ville/edict`.

## Livraisons ATLAS

Les bureaux qui mesurent la ville livrent leurs données réelles à ATLAS dans `data/atlas/idle-it/`
(volume de production : `/data/atlas/idle-it/`), au format unique documenté dans
`docs/ATLAS-LIVRAISONS.md` : identifiant, thème, zone, valeur, unité, date de mesure, source, bureau,
agent producteur et tâche Taizi d'origine. Le pipeline ATLAS lit ce dossier comme une source ordinaire
et pose une couche unique sur la carte.

L'écran `Production` du panneau Personnages relie chaque livraison à son agent, son bureau, sa
tâche, sa zone, sa source et sa mesure, jusqu'au calque ATLAS (`/api/ville/edict/production`,
`/api/ville/edict/atlas`). Il montre aussi qui travaille en ce moment et les comptes réels de
livraisons par agent et par bureau.

Un ordre « Produire les données de la ville pour ATLAS » (écran « Ordonner · Taizi » ou
`POST /api/ville/edict/ordre`) rend son identifiant tout de suite, puis traverse en arrière-plan la
chaîne réelle : taizi → zhongshu → menxia (peut rejeter) → shangshu → hubu, bingbu, libu_hr et gongbu.
Chaque bureau écrit ses fichiers mesurés, la trace porte une action `livraison`, le rapport en rend
compte, et `GET /api/ville/edict/livraisons` relit les fichiers du dossier. Le premier ordre couvre la
Calabre ; les suivants mesurent la région réelle suivante non encore livrée.

## Cycle autonome

Le processus de la ville (`scripts/vps.mjs`) lance un cycle Édict périodique (60 s par défaut,
`EDICT_CYCLE_MS`) sans cron externe ni service séparé. `POST /api/ville/edict/cycle` fait tourner
Taizi (file des tâches), Zhongshu (ce qui manque réellement), Menxia (contrôle), Shangshu
(distribution) et les ministères : lecture des sources datées `it-health.json` et `it-release.json`,
livraison de nouvelles régions et de nouveaux thèmes à ATLAS, création d'un agent ou d'un robot
quand le besoin et le budget du bureau le permettent, puis garde réelle d'un personnage de la ville.
Si rien de neuf n'est trouvé, le rapport cite la source et la date du relevé.

Chaque passage écrit dans `ville_executions` (kind `autonome`), met à jour l'état réel des
personnages (`status`, `lastAction`, `lastAt`, `lastExecutionAt`) et dépose un message `cycle` dans
le fil de Taizi, le Conseil de ville et le journal de la cité. `GET /api/ville/edict/taches` liste
les tâches avec statut, étape, heure de mise à jour et trace ; l'écran « Ordonner » suit l'avancement
sans attendre le rapport final.
