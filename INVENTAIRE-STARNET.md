# Inventaire StarNet et OpenClaw — reprise dans Idle City

Cet inventaire compare le service `starnet` de `Jazzyrux/sextant`
(`services/starnet/api/services/read-model.mjs` et `services/starnet/core`) et
la passerelle OpenClaw d’Idle City avec ce qu’Idle City exposait déjà.

## Écrans et lectures StarNet

| Écran StarNet | Route API | État dans Idle City avant | Repris |
| --- | --- | --- | --- |
| Statut / vue d’ensemble | `GET /api/starnet/` et `/status` | absent | oui, `starnet.js` | 
| Monde | `GET /api/starnet/world` | absent | oui |
| Objectif | `GET /api/starnet/goal` | absent | oui |
| Bureaux | `GET /api/starnet/offices` | absent | oui |
| Armées | `GET /api/starnet/armies` | absent | oui |
| Factions | `GET /api/starnet/factions` | absent | oui |
| Équipage / agents | `GET /api/starnet/crew` et `/agents` | absent | oui |
| Carte | `GET /api/starnet/map` | absent | oui |
| Systèmes | `GET /api/starnet/systems` | absent | oui |
| Chantier | `GET /api/starnet/chantier` | absent | oui |
| Production | `GET /api/starnet/production` | absent | oui |
| Feuille de route | `GET /api/starnet/roadmap` | absent | oui |
| Cité | `GET /api/starnet/city` | absent | oui |
| Ask monde | `GET /api/starnet/ask?q=` | absent | oui |
| Ask cité | `GET /api/starnet/city/ask?q=` | absent | oui |
| Cockpit ATLAS | `GET /api/starnet/atlas/cockpit` | absent | oui |
| Runtime | `GET /api/starnet/runtime` | absent | oui |
| Intel | `GET /api/starnet/intel` | absent | oui |
| Plateforme | `GET /api/starnet/platform` | absent | oui |
| Production d’une cellule | `POST /api/starnet/produce` | absent | oui, portage de `services/starnet/api` |
| Notation d’un livrable | `POST /api/starnet/city/rate` | absent | oui, portage de `services/starnet/api` |
| Mandat | `POST /api/starnet/mandate` | absent | refus 403/503 sans identité, comme le service |

Les lectures portées réutilisent directement `services/starnet/core/*`,
`services/starnet/runtime/*`, `services/starnet/agents/{sectors,worldRegisters}.js`,
`services/starnet/intel/reference.js` et `services/shared/*` copiés de
`Jazzyrux/sextant`. Les données de référence réelles sont copiées à l’identique :
`data/starnet/roadmap.json`, `data/atlas/*`, `docs/dataset-coverage.json`,
`services/registers/data/entities.json`.

Une donnée absente reste absente et affichée comme blocage mesuré : factions,
équipage, cité, production et chantier lisent `.gev/agents/*` et
`.starnet-workspace/*`, absents du dépôt et du serveur. Aucun chiffre n’est
remplacé par zéro ni inventé.

## Écrans et fonctions OpenClaw

| Fonction OpenClaw | Route / fichier | État avant | Repris |
| --- | --- | --- | --- |
| Passerelle locale et jetons | `scripts/gateway.mjs`, `/api/staff/desk` | présent | inchangé |
| Profils d’agents (96) | `scripts/openclaw-profile.mjs`, `/api/staff/desk` | présent | inchangé |
| Mémoire, outils, notices | `/api/staff/desk?agent=` | présent (dialogues) | écran dédié `/openclaw` |
| Supervision et exécution | `/api/staff/runtime` | présent (Supervision) | écran dédié `/openclaw` |
| Relais et verrou | `/api/staff/relay`, `/api/staff/runtime` | présent | inchangé |

L’écran `/openclaw` ajoute une page autonome, mobile, qui lit uniquement les
routes réelles `/api/staff/runtime` et `/api/staff/desk`. Les dialogues existants
(Postes, Supervision) restent disponibles.

## Tests ajoutés

`tests/starnet-screens.test.mjs` vérifie chaque lecture StarNet, les refus
typés, les écrans `/starnet` et `/openclaw`, leurs assets et la lecture réelle
de la supervision OpenClaw.
