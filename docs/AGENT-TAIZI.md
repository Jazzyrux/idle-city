# Taizi · fiabilité de la boucle d'agent

`worker/agent-boucle.js` et `worker/personnages.js` appliquent ces règles à chaque message adressé à Taizi (et aux autres agents) via `/api/ville/chat`.

## Mémoire

- Aucun souvenir n'est injecté par défaut : la boucle ne lit plus les cinq derniers souvenirs à chaque message.
- Seuls les souvenirs durables (`ville_memoire.kind` `longue` ou `openclaw`, source propriétaire ou outil mémoire ; `ville_openclaw_memoire` hors traces automatiques `session:` et `hook:`) sont candidats.
- Un souvenir n'est retenu que si ses mots-clés recoupent la question (deux souvenirs au maximum). Le prompt le présente comme un rappel facultatif, sans ordre de citation ni de numéro de souvenir.
- Les échanges automatiques (`kind=courte`, source `chat:`) restent visibles dans l'écran Mémoire mais ne sont plus rappelés dans le prompt.
- `villeContext` ne réinjecte plus de bloc « Mémoire longue ».

## Outils et validation

- Protocole unique : appels de fonctions natifs (`tool_calls`). Le protocole texte JSON (`{"outil":…}`) est supprimé du prompt et de la boucle.
- Avant d'exécuter un outil, la boucle valide les arguments contre le schéma : outil connu, JSON valide, champs `required` présents et non vides, types et énumérations. En cas d'erreur, le modèle reçoit un message explicite (`Paramètre manquant : commande pour l’outil executer_commande…`) et l'appel n'est ni exécuté, ni tracé comme action, ni enregistré dans `ville_openclaw_etapes` ou `ville_executions`.
- Les appels invalides sont comptés dans `meta.engine.appels_invalides` et listés dans `meta.engine.invalides`.
- Une demande qui demande d'agir est traitée comme une mission : si le modèle rend d'abord un texte sans outil, la boucle le relance une fois avec la consigne d'appeler un outil réel ou de refuser avec un motif. Une réponse « conversation simple » sans action est remplacée par une phrase d'échec claire.

## Dernière étape et réponse finale

- Si la boucle atteint la limite d'étapes avec des appels d'outils (ou des appels invalides), une dernière étape est faite sans outils avec le message « Tu as fini. Réponds maintenant au propriétaire en une ou deux phrases, sans appeler d’outil. ».
- Le dump d'outils n'est jamais affiché comme réponse. Si cette étape ne produit aucun texte, la réponse est : « Je n’ai pas réussi à terminer cette demande : le modèle n’a pas produit de réponse finale après les outils. ».
- Le résultat de cette étape est visible dans `meta.engine.final_sans_outils`.

## Missions

- `mission_router` est réservé à Taizi, `main` et aux agents classés `direction`. Il crée une tâche réelle dans `ville_edict_taches`, trace sa réception et son routage, puis lance le circuit zhongshu → menxia → shangshu → ministères.
- Dans le chat de Taizi, une demande d'organisation (`organise`, `planifie`, `prépare`, `coordonne`, `mets en place`) est routée directement vers ce même circuit Edict : la réponse rend le numéro de tâche réelle, jamais « conversation simple ».
- Les autres missions passent par la boucle d'agent (fichier, commande, recherche, sous-agent, `mission_router`) et laissent une trace réelle dans `meta.tools` et en base.

## Tests

```sh
node scripts/build.mjs
node --test tests/agent-taizi-fiabilite.test.mjs tests/agent-openclaw.test.mjs tests/memoire-competences.test.mjs tests/console-outils-taizi.test.mjs tests/edict.test.mjs tests/ville.test.mjs
```

`tests/agent-taizi-fiabilite.test.mjs` couvre : question simple sans mémoire parasite, deux messages différents, commande vide refusée puis corrigée avec fichier réel, épuisement des étapes puis étape finale sans outils, étape finale vide avec phrase d'échec, texte JSON non exécuté, mission « organise une fête de quartier demain » routée aux ministères, outil `mission_router` et absence pour le micro.
