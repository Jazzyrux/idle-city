# Paramètres · fournisseurs et clés, modèles, agents, gateway

L’écran unique de la ville (boutons **Écran** et **Paramètres** de la vue principale `/`, onglet **Paramètres**) contient tout ce qui pilote l’inférence et les agents. Sur `/`, les deux boutons sont dans la barre du haut, visibles à 390 px, et ouvrent le même module `src/ecran.js` que `/ancien` : une seule implémentation, aucun dialogue dupliqué. Le serveur démarre sans clé : chaque clé, chaque choix de modèle et chaque agent s’ajoute depuis l’écran, sans redéployer. Aucune clé n’est écrite dans le dépôt, dans `compose.yaml`, dans `compose.override.example.yml` ni dans le front.

## 0. Procédure complète depuis l’interface (aucune commande, aucun redéploiement)

Tout se fait depuis un navigateur, y compris à 390 px. Ouvrir `http://127.0.0.1:3000/` (ou l’adresse servie par le tunnel SSH), puis :

1. **Ouvrir l’écran** : toucher **Paramètres** dans la barre du haut de la vue principale. Le même écran s’ouvre directement sur l’onglet **Paramètres** ; le bouton **Écran** ouvre ce même écran sur son onglet courant. Les quatre onglets des paramètres sont toujours visibles : **Fournisseurs et clés**, **Modèles**, **Agents**, **Gateway**.
2. **Ajouter une clé** : dans **Fournisseurs et clés**, choisir **DeepSeek officiel** dans « Fournisseur connu » (le formulaire remplit le type `payant`, `https://api.deepseek.com`, `deepseek-flash` et les prix 0,15 / 0,60 / 0,003 $/M), coller la clé dans le champ **Clé**, puis toucher **Enregistrer la clé**. La clé est chiffrée dans le coffre SQLite, la carte affiche l’empreinte et « clé au coffre », et la gateway est rechargée immédiatement (`génération` + 1, journal `cle_ajoutee`). La clé n’est jamais réaffichée.
3. **Tester** : sur la carte du fournisseur, toucher **Tester**. Un vrai appel court est envoyé (`max_tokens: 16`, consigne « Réponds uniquement : OK ») avec la clé du coffre ; le résultat (réponse, modèle, durée ou erreur) s’affiche et s’inscrit au journal. Le même bouton **Tester** existe sur chaque bassin dans **Modèles**.
4. **Choisir un modèle pour chaque bassin** : ouvrir **Modèles**. Dans **Bassin direction (payant)**, choisir le fournisseur payant et saisir le modèle, puis **Tester** et **Enregistrer le choix**. Dans **Bassin micro (gratuits)**, choisir le fournisseur gratuit et le modèle, puis **Tester** et **Enregistrer le choix**. Chaque carte indique le fournisseur, le modèle effectif, le prix, l’état de la clé et si le choix vient de la base ou de la valeur par défaut ; la rotation micro affiche l’ordre réel. Le choix est enregistré dans `ville_inference_modeles` et relu à chaud.
5. **Redémarrer la gateway** : ouvrir **Gateway**, vérifier l’état (active, génération, source base/environnement, résumé direction et micro) puis toucher **Redémarrer la gateway**. La gateway est reconstruite depuis la base (fournisseurs, clés du coffre, choix des modèles), la génération augmente, les cooldowns sont remis à zéro et `redemarrage` s’inscrit au journal. Le rechargement est immédiat, sans redéploiement.

Confirmation : ajouter ou modifier une clé, tester un fournisseur ou un modèle, choisir le modèle de chaque bassin, gérer les agents et redémarrer la gateway se font **entièrement depuis l’interface**, sans éditer un fichier ni relancer le serveur. Taizi peut aussi faire ces opérations avec ses outils `cle_ajouter`, `modele_changer`, `gateway_etat` et `gateway_redemarrer` (voir plus bas).

## 0 bis. Migration de la clé DeepSeek de l’environnement vers le coffre

- Au démarrage de `scripts/vps.mjs` (et de `scripts/serve.mjs`), `infMigrerCleEnvVault` lit `DEEPSEEK_API_KEY`. Si la clé est présente et que le coffre n’a pas déjà de clé pour le fournisseur `deepseek`, elle est rangée dans le coffre par la même opération que la route `POST /api/ville/console/fournisseurs` (chiffrement AES-256-GCM, empreinte, journal `cle_ajoutee` avec auteur `migration`, rechargement à chaud de la gateway). Aucune clé n’est écrite en clair en base, dans le journal ou dans les réponses.
- La migration est **idempotente** : si le coffre possède déjà la clé de DeepSeek (ou si elle a été ajoutée depuis l’écran), rien n’est réécrit et la gateway n’est pas rechargée inutilement. Si le coffre est vide et que `DEEPSEEK_API_KEY` est absente, rien ne se passe et le serveur démarre normalement.
- **Fournisseurs gratuits conservés** : la migration n’ajoute que DeepSeek en base. La rotation gratuite de `IDLE_INFERENCE_PROVIDERS` reste lue dans l’environnement et reste active même quand un fournisseur payant est enregistré en base ; aucun fournisseur gratuit n’est copié, modifié ou supprimé.
- **Ordre de déploiement sur le VPS** : déployer cette version, laisser le premier démarrage migrer la clé (le journal `GET /api/ville/console/gateway` montre `cle_ajoutee` / `migration` et la direction passe en source `base`), puis **retirer la ligne `DEEPSEEK_API_KEY` de `compose.override.yml` et de son exemple/template** en gardant `IDLE_INFERENCE_PROVIDERS`. Recréer le conteneur avec `docker compose up -d` (sans reconstruire l’image) : la clé reste lue dans le volume `/data/city.sqlite`.
- **Fallback intact** : tant que le coffre est vide, `DEEPSEEK_API_KEY` dans l’environnement continue de servir le bassin direction (source `environnement`) ; les appels réels utilisent cette clé sans migration préalable. Voir `tests/console-migration.test.mjs`.
- Le dépôt ne contient aucun `compose.override.yml` ni clé en clair ; `compose.override.example.yml` montre l’override sans clé payante, avec `IDLE_INFERENCE_PROVIDERS` pour les gratuits.

Le module d’écran est `src/console.js` (rendu et actions), intégré à `src/ecran.js` ; les styles mobiles sont dans `src/neighborhood.css` ; les routes sont dans `worker/console.js` ; le contrôle réel (coffre, gateway, journal) est dans `scripts/inference.mjs` (`createGatewayRuntime`). Les serveurs `scripts/serve.mjs` et `scripts/vps.mjs` branchent ce runtime sur `env.GATEWAY` et `env.GATEWAY_CONTROL`.

## 1. Fournisseurs et clés

- Ajouter une clé : nom, type `payant` (bassin direction) ou `gratuit` (bassin micro), base URL compatible OpenAI, modèle, clé, prix par million de tokens (entrée, sortie, cache) et cooldown. Un sélecteur propose le catalogue serveur construit depuis `deploiement/providers.json` (DeepSeek payant, les quatre gratuits) et, si la variable existe, depuis `IDLE_INFERENCE_PROVIDERS` ; « Nouveau fournisseur compatible OpenAI » accepte n’importe quel autre fournisseur (l’URL doit être `http(s)`, sans identifiants ni requête).
- Tester en un clic : `POST /api/ville/console/fournisseurs/tester` fait un vrai appel court (`max_tokens: 16`, consigne « Réponds uniquement : OK ») avec la clé lue dans le coffre, et affiche la réponse du fournisseur, le modèle et la durée. Le résultat (réussi ou en échec) est enregistré sur le fournisseur (`dernier_test_ok`, `dernier_test_at`, `dernier_test_detail`) et au journal.
- Modifier / supprimer : la modification peut remplacer le nom, l’URL, le modèle, le type, les prix, le cooldown ou la clé. Si le champ clé reste vide, la clé du coffre est conservée. La suppression retire aussi la clé du coffre et vide le choix de bassin qui pointait sur ce fournisseur.
- Coffre : la clé est chiffrée en AES-256-GCM dans `ville_cles_coffre.secret_chiffre` (portée `inference`, une ligne par fournisseur). La clé maître est aléatoire, stockée dans `ville_coffre_meta` et n’est jamais renvoyée. L’empreinte affichée est `sha256('inference:<slug>:<clé>')` tronquée à 12 caractères suivie de `…`. Aucune route, page, trace ou journal ne réaffiche la clé en clair.
- Prise en compte à chaud : chaque ajout, modification ou suppression reconstruit la gateway (`refresh`), incrémente `generation` et écrit une ligne au journal (`cle_ajoutee`, `fournisseur_modifie`, `fournisseur_supprime`). Aucun redémarrage du serveur n’est nécessaire.

Tables : `ville_inference_fournisseurs`, `ville_cles_coffre`, `ville_coffre_meta`, `ville_gateway_journal`.

## 2. Modèles

- Deux bassins : **direction** (payant uniquement) et **micro** (gratuits uniquement). Chaque carte affiche le fournisseur et le modèle servis, le prix par million de tokens (entrée, sortie, cache), l’état de la clé et si le choix vient de la base ou de la valeur par défaut.
- Le choix est enregistré dans `ville_inference_modeles` (clé primaire `bassin`, `fournisseur_id`, `modele`, `maj`). La gateway relit cette table à chaque reconstruction : le fournisseur choisi sert le bassin, avec le modèle choisi ; pour le micro, le fournisseur choisi passe en tête de la rotation, les autres suivent.
- `POST /api/ville/console/modeles` accepte un bassin (`bassin`, `fournisseur_id`, `modele`) ou les deux (`direction`, `micro`). Le type est contrôlé : un fournisseur gratuit est refusé pour la direction, un payant est refusé pour le micro.
- Tester en un clic : `POST /api/ville/console/modeles/tester` utilise le fournisseur et le modèle enregistrés (ou ceux du formulaire), fait un appel court réel avec la clé du coffre et affiche la réponse. Sans fournisseur ou sans clé, le test répond proprement avec le motif (`Clé absente…`, `Aucun fournisseur gratuit configuré…`) et l’échec est inscrit au journal.
- La gateway est rechargée immédiatement (`generation` + 1, journal `modele_change`). Sans choix en base, la direction retombe sur la configuration `deploiement/providers.json` (DeepSeek officiel) et le micro sur les fournisseurs gratuits présents.

## 3. Gestionnaire d’agents

`GET /api/ville/console/agents` lit tous les agents réels de `ville_personnages` (aucune liste figée dans le front) avec nom, rôle, `kind`, parent, bureau, bassin (`direction` ou `micro`, forcé ou déduit du rôle), modèle (`auto` ou modèle explicite, et modèle effectif du bassin), outils, budget, dépense, état actif/arrêté et motif d’arrêt. La vue renvoie aussi les compteurs et les outils disponibles déclarés par le serveur (`villeOcAgentSchemas`).

- **Créer** (`POST /api/ville/console/agents/creer`) : insère un vrai personnage dans `ville_personnages`, crée sa mission d’équipe (`ville_equipe`, code `console-<id>`), l’ajoute aux canaux de la ville et écrit sa directive. Champs : nom, rôle, bassin (`micro` par défaut), modèle (vide = `auto`), outils (aucun coché = tous les outils par défaut), budget (vide = sans limite).
- **Configurer** (`POST /api/ville/console/agents/configurer`) : nom, rôle, bassin (`auto` efface le forçage et suit le rôle, `direction` ou `micro` force le bassin), modèle (`auto` efface le modèle explicite), outils et budget. Les valeurs sont écrites dans `ville_personnages` et relues par la gateway et la boucle d’agent.
- **Arrêter** (`POST /api/ville/console/agents/arreter`) : passe `actif: false`, `retire: true`, enregistre le motif et met `ville_equipe.statut = 'retire'`.
- **Relancer** (`POST /api/ville/console/agents/relancer`) : passe `actif: true`, `retire: false`, remet l’équipe en `actif` (ou recrée la mission si besoin).
- **Promouvoir** (`POST /api/ville/console/agents/promouvoir`) : force `bassin = 'direction'` et `chef: true` ; l’agent passe sur le bassin payant.
- **Sous-agent** (`POST /api/ville/console/agents/sous-agent`) : crée un personnage `kind: 'sous-agent'` rattaché à un parent réel (`parent`), toujours en bassin `micro` (même si `direction` est demandé), avec nom par défaut `Sous-agent de <parent>`, outils et budget.

Un agent créé ou configuré est immédiatement utilisable par le chat (`/api/ville/chat`, canal `person:<id>`) : sa boucle transmet `options.agent`, `options.model` si un modèle explicite est défini, et filtre les schémas d’outils selon `outils`.

## 4. Contrôle de la gateway

- `GET /api/ville/console/gateway` renvoie l’état réel : actif ou non, mode (`bassins`, `secours`, `aucun`), source (`base`, `environnement`, `aucune`), génération, dernier rechargement, résumé direction (nom, modèle, clé prête ou absente, appels, coût `$`) et micro (fournisseurs dans l’ordre, en repos, appels gratuits, attentes), plus les 30 dernières lignes du journal (`ville_gateway_journal` : date, action, détail, ok, auteur).
- `POST /api/ville/console/gateway/redemarrer` reconstruit la gateway depuis la base (fournisseurs, clés du coffre, choix de modèles), incrémente la génération, remet les cooldowns à zéro et inscrit `redemarrage` au journal avec l’auteur.
- Dans l’écran : bouton « Redémarrer la gateway », état et journal lisible (dates, badges ok/échec, détail), jamais de JSON brut.

## Outils de Taizi

Taizi (et tout agent classé `direction`, ainsi que `main`) reçoit cinq outils supplémentaires dans sa boucle d’agent (`worker/agent-boucle.js`) :

| Outil | Effet réel |
| --- | --- |
| `mission_router` | Crée une tâche réelle dans `ville_edict_taches` (auteur `taizi`), trace `reception` puis `routage`, et lance le circuit des ministères (zhongshu → menxia → shangshu). Pour une demande d’organisation comme « organise une fête de quartier demain », le chat de Taizi route aussi directement la mission vers ce circuit. |
| `gateway_etat` | Lit `controle.etat()` : état, mode, source, génération, résumé direction/micro, dernier événement du journal. |
| `gateway_redemarrer` | Appelle `controle.restart(ch.id)` : reconstruction depuis la base, génération + 1, journal `redemarrage` avec auteur = agent. |
| `modele_changer` | Enregistre le fournisseur/modèle d’un bassin (`bassin` requis, `fournisseur` et `modele` facultatifs) via la même route interne que l’écran, recharge la gateway et journalise `modele_change`. |
| `cle_ajouter` | Ajoute un fournisseur et sa clé au coffre (`nom`, `base_url`, `modele`, `cle`, `type` facultatif), recharge la gateway et journalise `cle_ajoutee`. La clé n’est jamais réécrite dans la sortie de l’outil (empreinte seule). |

Les appels d’outils sont tracés dans le message (`meta.tools`) ; les arguments dont le nom contient `cle`, `key`, `token`, `secret`, `password` ou `passwd` sont masqués par `•••`. Les agents `micro` ne reçoivent pas ces outils. Une mission comme « redémarre ta gateway et remets-toi en route » exécute donc réellement les outils, modifie la base et la gateway, puis rend une réponse finale.

## Routes

Toutes sous `/api/ville/console`. Les POST exigent l’en-tête `x-city: 1` et une origine autorisée (comme les autres routes d’écriture), sinon `403`. Sans `env.GATEWAY_CONTROL` (serveur sans contrôle branché), les POST répondent `503« Contrôle de la gateway indisponible sur ce serveur. »` et les lectures `fournisseurs`, `modeles`, `gateway` répondent `200` avec `ok: false` et ce même message ; `GET /agents` reste lisible.

| Méthode | Chemin | Action |
| --- | --- | --- |
| GET | `/fournisseurs` | Liste des fournisseurs (sans clé), catalogue serveur, fournisseurs d’environnement. |
| GET | `/modeles` | État des bassins direction et micro, options et prix, choix en base ou défaut. |
| GET | `/agents` | Liste réelle des agents, compteurs, bassins, outils disponibles. |
| GET | `/gateway` | État gateway, résumé des bassins, journal récent. |
| POST | `/fournisseurs` (ou `/fournisseurs/ajouter`) | Ajoute un fournisseur et range sa clé au coffre, recharge la gateway. |
| POST | `/fournisseurs/modifier` | Modifie un fournisseur ; clé vide = clé conservée ; recharge la gateway. |
| POST | `/fournisseurs/supprimer` | Supprime le fournisseur et sa clé du coffre, nettoie les choix de bassin. |
| POST | `/fournisseurs/tester` | Appel court réel avec la clé du coffre, enregistre le résultat. |
| POST | `/modeles` | Enregistre le fournisseur/modèle d’un ou des deux bassins, recharge la gateway. |
| POST | `/modeles/tester` | Appel court réel sur le choix enregistré ou fourni. |
| POST | `/gateway/redemarrer` | Redémarre la gateway depuis la base et journalise. |
| POST | `/agents/creer` | Crée un agent réel. |
| POST | `/agents/configurer` | Configure nom, rôle, bassin, modèle, outils, budget. |
| POST | `/agents/arreter` | Arrête l’agent. |
| POST | `/agents/relancer` | Relance l’agent. |
| POST | `/agents/promouvoir` | Promeut l’agent en direction. |
| POST | `/agents/sous-agent` | Crée un sous-agent rattaché à un parent. |

## Variables d’environnement

- Aucune clé n’est obligatoire au démarrage. `DEEPSEEK_API_KEY` reste lue en repli quand le coffre est vide, et sert de source à la migration automatique vers le coffre au premier démarrage ; une fois la clé au coffre, la variable peut être retirée de `compose.override.yml`. `IDLE_INFERENCE_PROVIDERS` reste lue pour la rotation des fournisseurs gratuits et pour compléter le catalogue. Les clés ajoutées par l’écran vivent dans le coffre SQLite et ne dépendent pas de `.env`.
- `GATEWAY_CONTROL` est injecté par `scripts/serve.mjs` et `scripts/vps.mjs` ; il n’y a rien à définir à la main.
- `deploiement/providers.json` reste la source des rôles de direction, des noms des quatre gratuits et des prix par défaut DeepSeek. Aucune clé n’y figure.

## Tests

Après `node scripts/build.mjs` :

```sh
node --test tests/console-parametres.test.mjs tests/console-outils-taizi.test.mjs tests/console-ecran.test.mjs tests/console-migration.test.mjs tests/ecran-racine.test.mjs
```

- `tests/console-parametres.test.mjs` : protection des routes, CRUD fournisseurs, coffre chiffré et clé jamais réaffichée, test en un clic, modification/suppression, prise en compte à chaud, choix des modèles, persistance et relecture par la gateway, gestion complète des agents, redémarrage et journal.
- `tests/console-outils-taizi.test.mjs` : mission réelle de Taizi exécutant `cle_ajouter`, `modele_changer`, `gateway_etat`, `gateway_redemarrer` ; masquage de la clé ; absence des outils de pilotage pour le micro ; filtrage par `outils` et transmission du modèle d’agent.
- `tests/console-ecran.test.mjs` : rendu des quatre sections avec des données de routes réelles, absence de JSON brut et de clé, boutons et formulaires reliés aux routes avec en-têtes et corps, câblage dans l’écran unique, aucune liste figée dans le front, zones tactiles de 44 px et styles mobile 390 px.
- `tests/console-migration.test.mjs` : migration idempotente de `DEEPSEEK_API_KEY` vers le coffre via la route fournisseurs, clé chiffrée et jamais réaffichée, prise à chaud, rotation des quatre gratuits conservée, coffre prioritaire après retrait de la variable, repli par variable si le coffre est vide, hooks `vps.mjs` et `serve.mjs`, absence de clé en clair dans les compose.
- `tests/ecran-racine.test.mjs` : boutons Écran et Paramètres dans la vue principale, styles et module unique `src/ecran.js` partagés avec `/ancien`, quatre onglets des paramètres présents, zone tactile 44 px à 390 px.
