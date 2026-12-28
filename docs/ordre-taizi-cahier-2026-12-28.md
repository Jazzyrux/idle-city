# Idle City — cahier des charges et to-do complète (remis à Taizi le 2026-12-28 16:20)

Donné par Jules à Taizi, chat `0bd023a1-57d7-4d80-9ac1-8484589d2ff2`.

## Consignes de Jules

- Aucune fonctionnalité ne se supprime pour « faire propre ». On garde l'existant et on conçoit l'expérience utilisateur : quoi est visible tout de suite, quoi est rangé derrière un clic, comment la ville sert de menu. Ses mots : « comment on peut supprimer autant de trucs au lieu de juste réfléchir à comment rendre l'expérience utilisateur sympa avec ces fonctionnalités ».
- Seules les coquilles vides, les doublons et les copies mortes se retirent.
- Taizi orchestre : il planifie, distribue aux ministères (zhongshu → menxia → shangshu → ministères → bingbu), recoupe, assemble. Il ne fait jamais tout seul.
- Un vrai métier par agent, une tâche à la fois, anti-doublon.
- Travail atomique dans le dépôt existant `Jazzyrux/idle-city`, branche `main`, sur place, petits diffs, une seule version de chaque logique.
- Interdit de toucher `src/` (sauf si le ministère compétent en a la charge dans le cadre de l'écran).
- Zéro hardcode, zéro chiffre inventé, champ absent = « — ».
- Chaque étape finie : commit sur `main`, poussé, déployé, vérifié en ligne (chargement à froid, 390 px).
- Pas de missions automatiques inutiles, pas de livraisons auto-mesures.
- Direction : Idle City devient le nouvel OpenClaw à partir des vrais projets StarNet (`androoAGI/starnet`) et OpenClaw (`openclaw/openclaw`), pas la copie cassée de sextant.

## To-do complète (version 6 du scratchpad)

Base : `main` = `e3fa6bc`. On porte les fonctionnalités des vrais projets téléchargeables StarNet (`androoAGI/starnet`) et OpenClaw (`openclaw/openclaw`) dans Idle City, pas la copie cassée de sextant.

**Déjà en ligne** : bureaux visitables, production en direct, trajets, 190 tests. Hiérarchie en cours.

### 0. Écosystème autonome
- [ ] Les agents se gèrent seuls : RH menées par l'agent RH (recrute, mute, répartit les profils, promeut, crée agents, sous-agents, robots).
- [ ] L'évolution vient d'une mécanique réelle : mesure → besoin → décision → recrutement/commande → exécution → livraison → notation → progression.
- [ ] Le maire Taizi reçoit le cap et délègue l'évolution du projet aux agents. Jules ne tranche que les blocages.
- [ ] Aucune tâche n'attend un humain. Journal des décisions autonomes lisible.

### 1. Hiérarchie du travail
- [ ] Objectif d'ensemble, projets et sous-projets, missions, objectifs, tâches et sous-tâches, côté serveur et jeu.
- [ ] Navigation dans les deux sens jusqu'à l'agent, la livraison, la zone et la mesure.

### 2. StarNet — station d'agents (la ville)
- [ ] Pièce = équipe aux droits bornés ; couloir = passage autorisé ; objet posé = vrai droit (décor marqué sans outil).
- [ ] Un poste par agent ; bureau partagé possible, équipements communs.
- [ ] Recrutement avec dossier et entrevue ; plusieurs agents en même temps, indicateur qui travaille.
- [ ] Déléguer à un cadre ; importer un agent OpenClaw ou Hermes.
- [ ] Clés par utilisateur (OpenRouter) ou compte (Anthropic, OpenAI, Google) ou Ollama local ; clés au coffre.
- [ ] Dépenses, budgets et historique réels par agent et bureau ; coût par exécution ; plafond qui arrête l'agent ; journal des exécutions ; réessai propre.
- [ ] Outils avec provenance ; accès complet et profils d'exécution ; autorisation avant action sensible ; baie d'approbation dans la ville ; retirer un objet enlève l'outil ; sandbox ; contrôle d'applications ; vrai état de connexion.
- [ ] Brief de tâche (question concrète avec options) ; OUTBOX des vrais fichiers ; recettes ; compétences ; routines ; tâches ; lignes de convoyage (aperçu et essai réel).
- [ ] Canaux : Telegram, Discord, Slack, Signal, Matrix, webhooks LINE, ACP, API OpenAI-compatible.
- [ ] Quart de nuit : laisse réglable, actions journalisées.
- [ ] MCP, connecteurs à clé et OAuth. Voix : dicter et entendre. Panneau de commande vivant. Flux d'événements.

### 3. OpenClaw — passerelle et moteur
- [ ] Canaux cœur (WebChat, Telegram, A2A, Reef) et plugins (Discord, Feishu, Google Chat, iMessage, IRC, LINE, Matrix, Mattermost, Teams, Nextcloud Talk, Nostr, QQ Bot, Raft, Signal, Slack, SMS, Synology Chat, Tlon, Twitch, appel vocal, WhatsApp, Zalo).
- [ ] Mention dans les groupes, listes d'autorisation et appairage, groupes d'accès, diffusion, routage, anti-boucle, réactions, localisation.
- [ ] Moteur d'agent avec outils en continu ; sessions isolées ; flux et découpage ; espace de travail, consignes, âme, fuseau.
- [ ] Compaction, élagage, file d'attente, pilotage, réessai, bascule de modèle.
- [ ] Mémoire active, recherche, provenance ; intentions durables ; brouillons ; présence ; sous-agents et délégation.
- [ ] Fournisseurs et OAuth abonnement ; auto-hébergés (vLLM, SGLang, Ollama, llama.cpp, LM Studio, compatible OpenAI/Anthropic).
- [ ] Médias entrée/sortie, images et vidéos, musique, transcription vocale, synthèse vocale, PDF.
- [ ] Outils : navigateur, commandes, sandbox, approbations, mode élevé, code, correctifs, diffs, capture ; question à l'utilisateur, carte de progression, widgets, slash, secrets.
- [ ] Recherche web (Brave, DuckDuckGo, Exa, Firecrawl, Gemini, Grok, Kimi, MiniMax, Ollama, Perplexity, SearXNG, Tavily).
- [ ] Cron, heartbeat, hooks, workflows Lobster, compétences, plugins. Interfaces : WebChat, Control UI, barre de menu macOS, applications Windows, nœuds iOS et Android.

### 4. Ce que ça devient dans la ville
- [ ] Bureau = room ; objet = droit réel ; personnage = agent complet ; ordre au maire = demande routée.
- [ ] Autorisation = carte d'approbation ; livraison = fichier OUTBOX ouvrable ; tâche/mission/projet = tâche routée.
- [ ] Budget en ₳ = vrai plafond ; quart de nuit = ce que font les agents quand Jules dort ; canal = parler aux agents hors de la ville.
- [ ] Chaque fonctionnalité a un écran où on la voit marcher.

### 5. Jeu, mobile, preuves
- [ ] Économie réelle, objectifs reliés aux missions, jour/nuit et bonheur reliés au travail, événements avec effet, déblocages, sauvegarde.
- [ ] Zéro hardcode, zéro chiffre inventé, champ absent = « — ».
- [ ] Tests à chaque pièce, 190 actuels verts ; une vérification en ligne par publication ; capture à chaque changement visible.
- [ ] iPhone : zones 44 px, une seule vue, pas de JSON brut, pas de bouton mort.
- [ ] Modèle branché en production (Token Harbor, DeepSeek V4.1 Flash gratuit) avec coût réel visible.
- [ ] Blocages datés (modèle, clés, canal non branché, plafond).

## NOUVELLE EXIGENCE DE JULES (prioritaire sur le reste)

« T'as toujours pas compris que à l'écran je veux pouvoir voir ce qu'il en est, tout le temps et pas juste spécifiquement pour cette demande. L'UX et l'UI pour suivre les agents et leurs prods seuls ou en équipe, spontanée, planifiée ou missionnée. Je veux tout voir et tu dis ça aussi à Taizi ! »

- À l'écran, Jules voit en permanence l'état réel du travail, sans rien demander : les agents, ce qu'ils produisent, où ils en sont, seuls ou en équipe.
- Trois natures de travail visibles et reconnaissables : spontané (l'agent décide), planifié (routine, quart de nuit, cron), missionné (ordre de Taizi ou de Jules). Pour chacune : qui, quoi, pour qui, depuis quand, où ça en est, et la production liée.
- Ce n'est pas un écran pour cette demande-ci : toute fonctionnalité future arrive avec sa façon de se voir à l'écran, et l'écran d'ensemble montre toujours l'activité en cours, la dernière livraison, ce qui attend, ce qui est bloqué.
- Tout ce qui est dans la to-do doit être atteignable en clics depuis cet écran, lisible à 390 px, sans JSON brut, sans bouton mort, sans chiffre inventé.
- Taizi traite cet ordre, le découpe et l'attribue à ses ministères. Chaque ministère a sa part.
