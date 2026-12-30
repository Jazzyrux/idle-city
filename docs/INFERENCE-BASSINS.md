# Inférence · deux bassins de modèles séparés

Le gateway d'inférence (`scripts/inference.mjs`) route chaque appel modèle vers un seul bassin, selon le **rôle ou l'agent**, jamais selon la taille du prompt. La configuration des rôles et des valeurs par défaut vit dans un seul fichier, `deploiement/providers.json`, recopié dans le bundle serveur au build (`/data/ville/bassins.json`) pour que le panneau OpenClaw lise exactement la même source.

Les fournisseurs, leurs clés, les modèles choisis et les agents se gèrent maintenant depuis l'écran **Écran → Paramètres** (fournisseurs et clés, modèles, agents, gateway) ; voir `docs/PARAMETRES-CONSOLE.md`. Les choix enregistrés en base sont lus par la gateway à chaud et priment sur les variables d'environnement. Le serveur démarre sans clé.

## Les deux bassins

| Bassin | Qui | Fournisseur | Modèle | Prix / repli |
| --- | --- | --- | --- | --- |
| `direction` | Agents permanents de direction, planification, orchestration : Taizi le maire, ministres, RH, chefs de bureau et encadrement | DeepSeek officiel, une seule clé `DEEPSEEK_API_KEY`, base `https://api.deepseek.com` (format OpenAI) | `deepseek-flash` (servi par DeepSeek-V4.1-Flash-1214) | 0,15 $/M tokens en entrée, 0,60 $/M en sortie hors heures de pointe, cache hit 0,003 $/M. Aucune rotation, aucun repli sur les fournisseurs gratuits. |
| `micro` | Agents subalternes, sous-agents, tâches ponctuelles et robots | Rotation gratuite existante : `sandbase → orcarouter → tokenharbor → vaaya` | Ceux de `IDLE_INFERENCE_PROVIDERS` | Cooldown 60 s par fournisseur. Si aucun gratuit n'est disponible, la tâche attend (réponse 503 « tous les fournisseurs sont épuisés … bassin micro en attente ») et ne consomme jamais le payant. |

## Classement par rôle / agent

Le classement est fait uniquement par `bassinPourAgent()` dans `scripts/inference.mjs`, avec les données de `deploiement/providers.json` :

1. Un agent de `kind` listé dans `bassins.micro.kinds` (`robot`, `sous-agent`) est toujours `micro`.
2. Un identifiant listé dans `bassins.direction.agents` est `direction` (Taizi, ministres, `libu_hr`, `main`, chefs de bureau…).
3. Si `bassins.direction.inclure_chefs` vaut `true`, un agent marqué `chef: true` est `direction`.
4. Un rôle qui contient un motif de `bassins.direction.roles` (maire, prince héritier, ministre, ministère, département, chef, coordination, directeur, responsable, RH, ressources humaines…) est `direction`.
5. Tout le reste est `micro` (par défaut aussi quand aucun agent n'est transmis, par exemple une tâche ponctuelle).

Pour ajouter ou retirer un rôle de direction, modifier la liste `agents` ou `roles` dans `deploiement/providers.json` : le code n'est pas touché.

Les appelants transmettent l'identité de l'agent au gateway (`options.agent = ch.id`) depuis la boucle d'agent OpenClaw (`worker/agent-boucle.js`), le chat (`worker/personnages.js`) et les appels Édict (`worker/edict.js`). Le gateway relit lui-même le rôle, `kind` et `chef` de l'agent dans `ville_personnages`.

## Clé payante absente

La clé payante est lue d'abord dans le coffre SQLite (fournisseur `deepseek` ou fournisseur payant choisi dans Paramètres → Modèles), puis dans `env.DEEPSEEK_API_KEY` en repli quand aucun fournisseur n'est enregistré en base. Si aucune clé n'est disponible :

- le gateway ne plante pas : un appel `direction` répond 503 `Bassin direction indisponible : clé payante absente (DEEPSEEK_API_KEY). Aucun repli sur les fournisseurs gratuits.` sans aucun appel réseau ;
- le blocage daté `direction` est créé dans `ville_openclaw_blocages` (même table et même affichage que le blocage Telegram) et reste visible dans le panneau OpenClaw ; le motif indique aussi d'ajouter la clé depuis Paramètres → Fournisseurs et clés ;
- le bassin `micro` continue de fonctionner normalement sur les fournisseurs gratuits.

Quand la clé est présente (coffre ou environnement), le blocage `direction` disparaît. Une clé ajoutée ou modifiée depuis l'écran est prise en compte immédiatement, sans redéploiement.

## Coût réel par bassin

Le gateway enregistre chaque appel réel dans la table `ville_inference_bassins` :

- `direction` : `appels`, `appels_ok`, `echecs`, `tokens_entree`, `tokens_sortie`, `tokens_cache`, `cout_usd`. Le coût en dollars est calculé à partir de l'`usage` renvoyé par DeepSeek : entrée non cache (`prompt_cache_miss_tokens`) × 0,15 $/M, entrée cache (`prompt_cache_hit_tokens`) × 0,003 $/M, sortie (`completion_tokens`) × 0,60 $/M. Aucun chiffre n'est inventé si l'usage manque.
- `micro` : `appels` (nombre d'appels gratuits réellement envoyés aux fournisseurs, un par tentative de rotation), `appels_ok`, `echecs`, `attentes` (fois où un micro-worker a attendu faute de gratuit disponible).

Le panneau OpenClaw affiche une section « Bassins de modèles · direction payant et micro gratuit » avec l'état du bassin direction (disponible ou indisponible), le modèle, le coût payant en `$`, les tokens (dont cache) et le prix au million ; pour le micro, la rotation, le cooldown, le nombre d'appels gratuits et les attentes. `GET /api/ville/openclaw/bassins` renvoie la même vue en JSON.

## Variables d'environnement et écran

- L'écran **Paramètres → Fournisseurs et clés** permet d'ajouter n'importe quel fournisseur compatible OpenAI (DeepSeek payant, les quatre gratuits, autre) avec base URL, modèle et clé. Les clés sont rangées chiffrées dans le coffre en base (`ville_cles_coffre`) et jamais réaffichées.
- `IDLE_INFERENCE_PROVIDERS` : liste JSON des fournisseurs gratuits du bassin micro (nom, `baseUrl`, `model`, `apiKey`, `cooldownSeconds`). Reste lue en repli quand la base ne contient aucun fournisseur et complète le catalogue de l'écran ; sans aucun fournisseur en base ni variable, l'ancien chemin OpenClaw/local reste utilisé.
- `DEEPSEEK_API_KEY` : clé du bassin direction en repli quand le coffre est vide, et source de la migration automatique vers le coffre au démarrage (via la route des fournisseurs, sans toucher aux gratuits). Après migration, retirer la variable de `compose.override.yml` et de son exemple : la clé reste lue dans le volume SQLite. Plus besoin de la coller dans `.env` sur le VPS : l'écran suffit et la prise en compte est immédiate.
- **Paramètres → Modèles** choisit le fournisseur et le modèle de chaque bassin (prix affichés, test en un clic) ; le choix est stocké dans `ville_inference_modeles` et lu par la gateway.

## Tests

`node --test tests/bassins-inference.test.mjs tests/console-parametres.test.mjs tests/console-outils-taizi.test.mjs tests/console-ecran.test.mjs` après `node scripts/build.mjs` : classement par rôle/agent (y compris prompt très long et sous-agent), rotation gratuite et attente sans appel payant, clé absente et blocage daté, coût en dollars et compteurs affichés dans le panneau, écrans Paramètres et outils de Taizi.
