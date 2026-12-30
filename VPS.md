# ATLAS sur un VPS Hetzner

Un seul conteneur Linux x86-64 lance la ville, la base SQLite, OpenClaw, le navigateur à la demande et un modèle local. Le calcul d’inférence est sérialisé. Une forte charge augmente l’attente et peut provoquer des délais dépassés. Il n’y a ni autoscaling ni appel payant par défaut. En production, les bassins d’inférence peuvent utiliser une rotation de fournisseurs gratuits (`IDLE_INFERENCE_PROVIDERS`) et, si `DEEPSEEK_API_KEY` est fournie, une clé payante DeepSeek réservée aux agents de direction ; voir `docs/INFERENCE-BASSINS.md`.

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

Le gateway d’inférence sépare deux bassins configurés dans `deploiement/providers.json` : la **direction** (Taizi, ministres, RH, encadrement) sur DeepSeek officiel (`deepseek-flash`, clé unique `DEEPSEEK_API_KEY`, aucun repli gratuit) et les **micro-workers** (sous-agents, tâches ponctuelles, robots) sur la rotation gratuite `IDLE_INFERENCE_PROVIDERS` (`sandbase → orcarouter → tokenharbor → vaaya`, cooldown 60 s, attente si tout est épuisé). Sans `DEEPSEEK_API_KEY`, le bassin direction est marqué indisponible avec un blocage daté dans le panneau OpenClaw ; le micro continue de fonctionner. Le panneau affiche le coût réel par bassin (direction en `$`, micro en nombre d’appels gratuits). Détails : `docs/INFERENCE-BASSINS.md`.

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
