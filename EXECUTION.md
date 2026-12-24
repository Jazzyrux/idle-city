# ATLAS · Exécution des agents

Cette couche coordonne les appels des bureaux, des postes et des collègues. Les bureaux conservent les décisions, le recrutement, la validation et la reprise de leurs travaux. Le lancement du serveur ne déclenche aucune mission. La base de développement est distincte de celle du site.

## Diagnostic et changements

| Observation | Choix d’architecture | Contrôle |
|---|---|---|
| Le dialogue et les décisions utilisaient deux chemins indépendants. | En mode OpenClaw, les deux utilisent une passerelle locale. Une panne ne déclenche aucun renvoi au fournisseur public. | Test de panne dans execution.test.mjs |
| Un contrôleur sollicité depuis deux branches pouvait perdre son identité ou traiter deux revues simultanées. | Identifiant du contrôleur conservé et appels ordonnés par profil dans le cycle. | tests/control.mjs |
| Une discussion simultanée pouvait croiser le contexte d’une autre. | Verrou de discussion par poste et dédoublonnage par identifiant de demande sur 24 h. | Tests de concurrence et de rejeu |
| Le navigateur du poste acceptait une action directe sans contrôler le droit du profil. | Vérification côté serveur des droits et des consultations. | Test de refus et de délégation récursive |
| Le suivi était centré sur le produit des cycles. | Vue Exécution, journal par profil et mesures de durée, capacité, échec et expiration. | GET /api/staff/runtime en lecture seule |

## Exploitation locale

Node 24.14 ou supérieur. Installer les dépendances du projet avec `npm ci`. La commande `npm run check` compile et vérifie les deux moteurs. La nouvelle migration 0007 est appliquée automatiquement sur SQLite au lancement. Le moteur hébergé exige cette migration sur D1 avant une éventuelle mise en ligne.

Pour utiliser la passerelle, installer la CLI OpenClaw 2026.12.19 dans un environnement dédié. Le lanceur reconnaît `openclaw` dans PATH ou `OPENCLAW_BIN`. La commande `npm run test:openclaw` utilise deux profils, un fournisseur HTTP local simulé, une base en mémoire et le port 18977. Elle détruit son profil temporaire en sortie.

Pour un modèle déjà disponible, définir `ATLAS_MODEL` avec son identifiant et exécuter `npm run dev:openclaw`. Par défaut, le fournisseur compatible OpenAI est sur http://127.0.0.1:11434/v1. Pour un autre fournisseur, définir `ATLAS_INFERENCE_URL` et injecter `ATLAS_INFERENCE_KEY` dans l’environnement. Le modèle doit suivre les contrats de réponse JSON des agents. Un fournisseur distant reçoit les requêtes des bureaux et les extraits nécessaires au dialogue.

Le lanceur crée un profil dédié dans .idle-openclaw au premier démarrage et refuse d’écraser un profil de modèle différent. Il crée un jeton éphémère, valide la configuration et attend la disponibilité de la passerelle sur la boucle locale au port 18789. Le serveur ATLAS écoute ensuite sur http://127.0.0.1:3000. Arrêter avec Ctrl+C. Le mode classique `npm run dev` conserve son fournisseur antérieur.

## Interpréter la supervision

Dans Supervision → Exécution, la capacité mesure les appels de modèle actifs. Une discussion complète est comptée séparément des appels nécessaires à sa réalisation. Le journal technique conserve les états et horaires, sans inclure les prompts ni les secrets. Les conversations restent partagées entre les utilisateurs de la ville. Les profils utilisent des espaces de travail distincts dans le même domaine de confiance. Une session de modèle neuve reçoit le contexte sélectionné à chaque appel. Les outils natifs de la passerelle sont interdits. Les outils de la ville restent contrôlés par le serveur.

La limite globale est de quatre appels par mission. Un appel possède un bail de 30 secondes et une discussion de 110 secondes. Une interruption libère la capacité à expiration. Un doublon de demande terminée reçoit un accusé sans second appel. Un conflit de discussion renvoie HTTP 409 et une saturation HTTP 429. Le système ne rejoue pas automatiquement une action dont l’issue est incertaine. La suppression des anciennes traces est progressive lors des admissions suivantes.

## Références

- [Passerelle OpenClaw](https://docs.openclaw.ai/concepts/architecture)
- [Routage et sessions HTTP](https://docs.openclaw.ai/gateway/openai-http-api)
- [Ordonnancement des appels](https://docs.openclaw.ai/queue)
- [Limites de confiance](https://docs.openclaw.ai/gateway/security)
- [Signaux d’observabilité](https://opentelemetry.io/docs/what-is-opentelemetry/)

## Postes hébergés et modèle local

La version 20 ajoute un relais HTTPS sortant pour le dialogue et Chromium. Les cycles autonomes conservent leur moteur configuré. Le Worker applique la migration 0008 et utilise le secret IDLE_RELAY_KEY. Le relais ne reçoit aucune connexion entrante publique. Les demandes expirent en 26 secondes et les postes signalent la déconnexion après 18 secondes sans contact. Les captures du poste sont partagées avec les utilisateurs autorisés de la ville.

Le processus Node scripts/live-bridge.mjs utilise OpenClaw 2026.12.19 (OPENCLAW_BIN), Chromium (IDLE_CHROMIUM), playwright-core 1.62.1, node-llama-cpp 3.22.5 (IDLE_LLAMA_MODULE pour une installation externe) et un modèle local Qwen2.5-1.5B-Instruct Q4_K_M (IDLE_GGUF). La télémétrie de mise à jour est désactivée. Les téléchargements du navigateur passent par Node, en lecture seule sur les domaines autorisés. Seul le document principal est rendu, sans scripts, feuilles de style externes ni images distantes.

Au démarrage, fournir sur l’entrée standard privée une ligne JSON avec les champs key (secret du relais) et access (accès de service Sites). Ne jamais enregistrer cette ligne dans le dépôt, un historique ou des journaux. Le processus s’arrête après huit échecs de connexion consécutifs. Le modèle et le navigateur nécessitent un hôte actif.

## Hébergement du relais

Le fichier railway.gateway.toml sélectionne Dockerfile.gateway sur Linux x86-64. Une seule réplique interroge la file, avec la mise en veille désactivée et dix redémarrages sur échec. Aucune entrée HTTP publique n’est nécessaire. Le conteneur attend les secrets IDLE_RELAY_KEY et IDLE_SITE_ACCESS. Le premier doit être identique au secret du Worker. Le second est un accès de service au site, à renouveler en cas de révocation ou d’expiration. Conserver ces valeurs dans le gestionnaire de secrets de l’hébergeur. Le modèle local est contrôlé par son empreinte SHA-256 pendant la construction. Une machine active maintient les postes disponibles, la fréquence de traitement des missions dépend toujours du réveil configuré sur le site.

La page /productions lit le journal en base, les calculs et les dernières exécutions de modules. Le catalogue est paginé par 50 notices. Une lecture de cette page ne provoque aucun traitement. Les exports JSON contiennent les éléments enregistrés et les preuves disponibles.
