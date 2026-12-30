# StarNet réel · mécaniques reprises de `androoAGI/starnet`

Source : dépôt `androoAGI/starnet`, commit `100e68a10801dc7a373ef09869462e92e1a0f291`, licence MIT
(`sidecar/capability/registry.js`, `resolve.js`, `capGate.js`, `toolsets.js`, `sidecar/budget.js`,
`sidecar/runstore.js`, `sidecar/deliverable-store.js`). Rien n'est remplacé dans le moteur Idle City :
la couche StarNet s'ajoute et lit les données réelles de la ville (pièces, postes, objets, dépenses).

## Ce qui est repris

| Mécanique StarNet | Fichier Idle City | Ce qui est réel |
| --- | --- | --- |
| Registre data-driven objet → droits | `public/data/ville/starnet-registre.json` | Chaque type d'objet actif porte des grants `{capId, tool, scope, requiresConsent, network}`. Les familles (`web`, `cabinet`, `orchestrator`, `workbench`, `stationinfo`, `connector`, `memory`, `deliverable`) sont des kill-switch par capacité. Le poste de travail est un objet synthétique `_poste` qui porte la porte `compute` (documenté dans le registre). |
| Résolveur par pièce (`resolveTools`) | `worker/starnet-reel.js` (`villeStarResoudre`) | Les outils d'un agent viennent de la pièce assignée (`ville_pieces`) et de ses objets actifs (`ville_objets`). `compute` est une porte non appelable. Une famille désactivée retire ses grants. Les doublons sont fusionnés. |
| Atténuation des délégations (`capGate`) | `worker/starnet-reel.js` (`villeStarAttenuer`), `worker/personnages.js` | Un cadre ne délègue que le sous-ensemble de droits réellement accordé par sa pièce. |
| Toolsets désactivables | table `ville_starnet_toolsets`, `POST /api/ville/starnet/toolsets` | Un toolset coupé retire le droit de la pièce à la résolution et à la vérification (`villeDroitsVerifier`). |
| Budget réel (plafonds et reprise) | tables `ville_starnet_budget_overrides`, règles `starnetPlafondRun/Agent/Jour/Global`, `POST /api/ville/starnet/budget/plafonds`, `POST /api/ville/starnet/budget/reprendre` | Priorité `run < agent < jour < global`, alerte à 80 %, arrêt avant dépense à 100 % (outcome `budget`), reprise avec montant supplémentaire persistant. `0` ou absent = non gouverné. Les plafonds historiques `plafondAgent` et `budgetParBureau` restent des compteurs non bloquants. |
| Journal immuable des runs | table `ville_starnet_runs`, `GET /api/ville/starnet/runs` | Chaque exécution réelle est enregistrée avec outcome (`done`, `budget`, `error`, …), outil, agent, bureau, coût, tokens, tours, livrable lié. |
| Livrables liés à l'OUTBOX | table `ville_starnet_livrables`, `GET /api/ville/starnet/livrables`, `POST /api/ville/starnet/livrables/statut` | Statuts `kept`, `implemented`, `discarded`, `failed` ; lien vers l'OUTBOX ; aucun fichier livré n'est supprimé par un changement de statut. |

## Routes HTTP

- `GET /api/ville/starnet/registre` : registre chargé (source, familles, objets, `_poste`).
- `GET /api/ville/starnet/station` : état bureaux / pièces / postes / agents / objets et droits résolus.
- `GET /api/ville/starnet/toolsets`, `POST /api/ville/starnet/toolsets` (`{capId, actif}`).
- `GET /api/ville/starnet/budget`, `POST /api/ville/starnet/budget/plafonds` (`{run|agent|jour|global}`), `POST /api/ville/starnet/budget/reprendre` (`{scope, montant}`).
- `GET /api/ville/starnet/runs`, `GET /api/ville/starnet/livrables`, `POST /api/ville/starnet/livrables/statut` (`{livrable_id, statut}`).
- `POST /api/ville/starnet/executer` : exécution réelle d'un outil autorisé par la pièce, avec contrôle des plafonds, run et livrable.

## Preuves

`tests/starnet-reel.test.mjs` couvre : registre et station par pièce/poste, porte `compute` et atténuation,
toolset désactivé qui refuse la mission puis la réaccepte, arrêt par plafond avant dépense + reprise + runs
immuables + livrables OUTBOX, délégation atténuée. Les tests existants `budget compteur`,
`droits-outbox`, `ville`, `mission-livrables` et `cahier-starnet` restent verts.
