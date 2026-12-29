# OpenClaw · briques reprises du dépôt officiel (MIT)

Copie temporaire de `https://github.com/openclaw/openclaw.git` clonée dans `/tmp/openclaw-ref` au commit `935db2505aeeccb4aa315097e67775366208c4b6` (licence MIT, Copyright (c) 2026 OpenClaw Foundation), supprimée après ce commit. Aucun fichier OpenClaw n'est embarqué : seuls les formats et schémas ont été réutilisés, réécrits dans le code Idle City.

| Brique Idle City | Fichier | Format OpenClaw repris | Doc source |
| --- | --- | --- | --- |
| Routines, heartbeat, cron | `worker/openclaw-routines.js` | Plans `intervalle`, `quotidien` (heure locale) et `heartbeat` (premier battement immédiat puis `fin + every`), historique d'exécutions daté (début, fin, ms, outils, coût, session) | `docs/automation/cron-jobs.md`, `docs/automation/cron-jobs/schedules.md` |
| API OpenAI-compatible | `worker/openclaw-canaux.js` | `POST /v1/chat/completions`, `GET /v1/models` (modèle = cible d'agent `idle-city/<agent>`), champ `user` = session continue, en-tête `x-openclaw-session-key`, refus du flux SSE | `docs/gateway/openai-http-api.md` |
| Webhook entrant | `worker/openclaw-canaux.js` | `POST /hooks/agent`, `POST /hooks/wake`, jeton `Authorization: Bearer` ou `x-openclaw-token`, jeton en query refusé | `docs/automation/cron-jobs/webhooks.md`, `docs/automation/hooks.md` |
| Compétences (skills) | `public/data/openclaw/competences.json`, `worker/openclaw-workflows.js` | Catalogue de compétences avec déclencheurs, instruction et outils associés, invocable comme outil réel `competence(code)` | `docs/tools/skills.md`, `skills/trello/SKILL.md` |
| Canaux | `public/data/ville/openclaw.json` | Liste des canaux cœur et plugins (WebChat, A2A, API, webhook, Telegram, etc.), réservés aux canaux locaux ; Telegram reste bloqué sans jeton côté propriétaire | `docs/gateway/openai-http-api.md` |

La copie `/tmp/openclaw-ref` est supprimée après ce commit ; rien ne dépend d'elle.
