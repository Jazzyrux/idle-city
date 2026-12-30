# OpenClaw · moteur réel repris du dépôt officiel (MIT)

Depuis ce tour, Idle City n'utilise plus une imitation pour le gateway : le paquet npm officiel `openclaw` (MIT, Copyright (c) 2026 OpenClaw Foundation, `https://github.com/openclaw/openclaw`) est installé dans l'image (`Dockerfile`, version épinglée `openclaw@2026.12.24`) et lancé comme processus réel par `scripts/vps.mjs` :

```
openclaw gateway run --port 18789
```

## Ce qui tourne réellement

| Brique | Fichier | Ce qui est réel |
| --- | --- | --- |
| Gateway et moteur d'agent | `scripts/vps.mjs`, `scripts/openclaw-profile.mjs` | Profil `openclaw.json` généré (mode 0600) dans `/data/profiles` : fournisseurs direction (payant) et rotation micro (gratuits), un agent par personnage Idle City (`agents.entries`), `skills: []`, outils `minimal` + `bundle-mcp`, `toolSearch: false`. Le gateway tourne en continu ; `runtime.restart` régénère le profil, tue l'ancien processus et en relance un neuf. |
| Appels modèle d'Idle City | `scripts/gateway.mjs` | `GATEWAY` appelle `/v1/chat/completions` du gateway OpenClaw (`openclaw/<agentId>` pour chaque agent déclaré, sinon `openclaw/idle-N` historique). C'est la boucle d'agent outillée d'OpenClaw qui exécute les appels, plus le code Idle City. |
| Réception Telegram | `channels.telegram` du profil + `TELEGRAM_BOT_TOKEN` en env | Le gateway OpenClaw fait le long polling (`getUpdates`) et `sendMessage` lui-même. `dmPolicy: "allowlist"`, `allowFrom: [TELEGRAM_CHAT_ID]` ; le jeton reste uniquement dans l'environnement, jamais dans le fichier. `TELEGRAM_API_ROOT` optionnel (tests). Binding Telegram → agent `taizi`. |
| Ordres depuis Telegram | `worker/openclaw-mcp.js` (route `POST /api/ville/openclaw/mcp`) | Serveur MCP local protégé par `x-idle-mcp-token` (`IDLE_MCP_TOKEN` aléatoire par processus). Outils `ville_ordre_creer` (crée une vraie tâche `ville_edict_taches`, renvoie `Tâche réelle n°N`) et `ville_etat`. L'agent `taizi` reçoit un `AGENTS.md` qui lui demande d'appeler `idle-ville__ville_ordre_creer` et de confirmer le numéro. |
| État vérifié en direct | `scripts/openclaw-probe.mjs`, `worker/openclaw-reel.js`, `worker/openclaw-tranche3.js`, `src/pieces.js`, `src/console.js` | Sonde réelle : `/readyz`, `/v1/models` (jeton gateway), `openclaw channels status --json` (cycle, connecté, mode polling, source du jeton, dernier entrant/sortant, erreur). L'écran OpenClaw et la console Gateway affichent version, config, modèles, preuve Telegram et heure de sonde ; sans sonde, l'état est explicitement « non vérifié » et Telegram n'est jamais marqué « branché ». |

## Ce qui n'est pas encore repris d'OpenClaw / reste à faire

- Les autres canaux (Discord, Slack, Signal, Matrix, webhooks, ACP, API, voix) restent des adaptateurs Idle City dans `worker/openclaw-*.js` ; ils ne sont pas encore pilotés par les plugins du gateway OpenClaw.
- Mémoire active, compaction, sous-agents, cron/heartbeat, hooks, workflows et UI de session restent les implémentations Idle City ; la boucle réelle d'OpenClaw est utilisée pour les appels de modèle et Telegram, pas encore pour toutes ces surfaces.
- Le vrai StarNet (`androoAGI/starnet`) n'est pas encore repris dans le back end : prochain tour.
- Preuves de ce tour : test d'intégration réel `tests/openclaw-reel.test.mjs` avec le binaire OpenClaw (`config validate`, gateway, stub API Telegram, modèle mock, serveur MCP Idle City réel) et sonde `channels status --json`. Le vrai bot Telegram de production et la vraie clé DeepSeek n'ont pas été appelés depuis cet environnement.
