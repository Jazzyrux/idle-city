# ATLAS sur un VPS Hetzner

Un seul conteneur Linux x86-64 lance la ville, la base SQLite, OpenClaw, le navigateur à la demande et un modèle local. Le calcul d’inférence est sérialisé. Une forte charge augmente l’attente et peut provoquer des délais dépassés. Il n’y a ni autoscaling ni appel payant par défaut. En production, les fournisseurs et les clés s’ajoutent depuis la vue principale `/` avec les boutons **Écran** ou **Paramètres** (onglet **Paramètres → Fournisseurs et clés**) : le serveur démarre sans clé et prend les ajouts à chaud, sans redéploiement. Une clé `DEEPSEEK_API_KEY` encore présente dans `compose.override.yml` est migrée une fois vers le coffre SQLite au démarrage (via la route des fournisseurs) ; retirer ensuite la variable du fichier et de son exemple en gardant `IDLE_INFERENCE_PROVIDERS`, qui reste le repli des fournisseurs gratuits. Sans clé dans le coffre, `DEEPSEEK_API_KEY` reste le repli du bassin direction. Voir `docs/INFERENCE-BASSINS.md` et `docs/PARAMETRES-CONSOLE.md`.

Prévoir Docker Engine avec Compose v2. Point de départ proposé pour le modèle livré par défaut : 16 Go de RAM et 30 Go libres. Dimensionnement à vérifier sur la charge réelle.

```sh
git clone https://github.com/Jazzyrux/idle-city.git
cd idle-city
docker compose up -d --build
docker compose logs -f ville
```

Au premier lancement, le programme télécharge [Ministral 3 8B Instruct Q4_K_M](https://huggingface.co/unsloth/Ministral-3-8B-Instruct-2512-GGUF) dans le volume et contrôle son empreinte. Le fichier fait 5,20 Go. Pour utiliser un autre GGUF compatible, le copier dans le volume et définir IDLE_GGUF=/data/mon-modele.gguf dans .env avant de relancer Compose. Les poids ne sont jamais inclus dans l’image.

L’adresse est privée. Depuis ton ordinateur, ouvrir un tunnel SSH en remplaçant utilisateur et adresse par ceux du VPS.

```sh
ssh -N -L 3000:127.0.0.1:3000 utilisateur@adresse
```

Ouvrir http://127.0.0.1:3000/productions ou http://127.0.0.1:3000/ pour la ville. Aucun port public de l’application à ouvrir. Le port SSH doit rester accessible.

## Bassins de modèles

**GitHub réel des agents** : les agents disposent de l’outil `git_livrer` (branche `idle-mission/...`, fichier sous `livraisons/`, commit, push de la branche, PR réelle par GitHub Actions, jamais de push direct sur `main`). La deploy key SSH vient du coffre (Écran → Coffre → « GitHub · clé privée SSH de déploiement », stockée chiffrée) ou de l’environnement (`IDLE_GIT_SSH_KEY` = chemin ou contenu PEM, ou `GITHUB_DEPLOY_KEY`) ; elle n’est jamais dans le dépôt ni affichée. L’écran « GitHub · missions réelles des agents » montre dépôt, branche, hash du commit, URL et état GitHub de la PR. Preuve manuelle depuis le VPS ou en local : `node scripts/preuve-github.mjs` (serveur démarré, `IDLE_URL` si besoin) ou `node scripts/preuve-github.mjs --local`. Sans clé au coffre sur le VPS, monter la clé lisible par l’utilisateur du conteneur (`/data/.ssh/id_ed25519`, 0600) ou la passer par le coffre ; `/root/.ssh` seule n’est pas lisible par l’utilisateur `node` du conteneur. Le réglage du dépôt GitHub « Allow GitHub Actions to create and approve pull requests » est activé sur `Jazzyrux/idle-city` pour que le workflow de branche ouvre la PR avec le jeton éphémère fourni par GitHub (aucun jeton stocké).

Le gateway d’inférence sépare deux bassins : la **direction** (Taizi, ministres, RH, encadrement) sur un fournisseur payant (DeepSeek officiel par défaut, aucun repli gratuit) et les **micro-workers** (sous-agents, tâches ponctuelles, robots) sur la rotation des fournisseurs gratuits (`sandbase → orcarouter → tokenharbor → vaaya` par défaut, cooldown 60 s, attente si tout est épuisé). Les fournisseurs, les clés (rangées chiffrées dans le coffre SQLite, jamais réaffichées), le choix des modèles par bassin et les agents se gèrent depuis **Écran → Paramètres** ; chaque changement recharge la gateway à chaud et s’inscrit au journal. Le serveur démarre sans clé : sans fournisseur disponible, le bassin direction est marqué indisponible avec un blocage daté dans le panneau OpenClaw et le micro reste en attente. Taizi dispose aussi d’outils pour consulter et redémarrer sa gateway, changer son modèle et ajouter une clé. Détails : `docs/INFERENCE-BASSINS.md` et `docs/PARAMETRES-CONSOLE.md`.

## Moteur OpenClaw réel et Telegram

Le serveur `scripts/vps.mjs` lance toujours le vrai gateway OpenClaw (`openclaw gateway run --port 18789`, paquet npm officiel installé dans l'image) et lui écrit son profil `/data/profiles/openclaw.json` (0600), lu par le gateway via `OPENCLAW_CONFIG_PATH` explicite : fournisseurs direction et micro issus du coffre/runtime, un agent par personnage Idle City, canal Telegram et serveur MCP local `/api/ville/openclaw/mcp`. Le même profil est copié dans `$HOME/.openclaw/openclaw.json` pour que le CLI `openclaw channels status --json` lancé sans variables mesure le même gateway. Le jeton d'authentification du gateway est généré au premier démarrage, conservé dans `/data/profiles/gateway-token` (0600) et dans `gateway.auth.token` du profil (0600) ; il n'est jamais en dur dans le dépôt. `GATEWAY` envoie les appels de modèle à ce gateway (`openclaw/<agent>`). Les réponses Telegram sont reçues par le long polling du gateway : exporter `TELEGRAM_BOT_TOKEN` et `TELEGRAM_CHAT_ID` dans `compose.override.yml` (le jeton bot reste en environnement, jamais dans la config) ; `TELEGRAM_API_ROOT` est optionnel (tests). Le serveur MCP local est déclaré dans le profil à l'adresse du serveur HTTP d'Idle City (`http://127.0.0.1:3000/api/ville/openclaw/mcp`, export `openclawVilleMcpUrl`), pas sur le port du gateway (18789). L'agent `taizi` crée les ordres via l'outil MCP `idle-ville__ville_ordre_creer`, confirme le numéro de tâche par le bot, et le message entrant comme la confirmation sont visibles dans le chat Idle City `person:taizi`. Son identité est fixée dans le profil (`name`/`identity` Taizi, `skipBootstrap: true`) et son espace de travail contient `AGENTS.md`, `IDENTITY.md`, `SOUL.md`, `USER.md` ; `BOOTSTRAP.md` est supprimé. Les canaux par plugins OpenClaw (Discord, Slack, Signal, Matrix, LINE, ACP) sont déclarés dans le profil, activés seulement si leurs variables d'environnement existent, et leur état n'est marqué branché que par la sonde réelle du gateway. L'écran OpenClaw et Paramètres → Gateway montrent l'état sondé en direct : `/readyz` brut (corps vide signalé), repli `/healthz`/`/startupz` + `/v1/models` si `/readyz` est vide, `openclaw channels status --json` avec le même état et le même jeton (version ou motif d'échec, config attendue/lue, canaux configurés, preuve Telegram et heure) ; tant que la sonde n'a pas confirmé, le canal est affiché non vérifié.

## Bascule

Le volume atlas_donnees conserve /data/city.sqlite, les profils et le modèle. Une première installation initialise une base locale avec les migrations du projet. Le conteneur ne copie pas les données D1 et ne contacte pas le site hébergé. Avant la bascule, importer une sauvegarde SQLite compatible dans le volume, vérifier les numéros de cycles et les productions, puis désactiver le réveil distant. Ne jamais lancer deux traitements sur deux copies différentes du même mandat.

Le service tourne en permanence. Le déclenchement des cycles est séparé et désactivé à l’installation. Après bascule, définir ATLAS_AUTO=1 dans .env et exécuter docker compose up -d. Le premier réveil a lieu après une heure et respecte le verrou métier.

## Maintenance

```sh
docker compose ps
docker compose exec -T ville curl -fsS http://127.0.0.1:3000/healthz
docker compose stop ville
docker compose cp ville:/data/city.sqlite ./sauvegarde.sqlite
docker compose start ville
```

Conserver les sauvegardes hors du serveur. Pour une mise à jour, exécuter git pull --ff-only puis docker compose up -d --build. Préserver le volume de données.
