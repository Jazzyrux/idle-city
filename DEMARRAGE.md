# Idle City · démarrage et exploitation

Utiliser Node 24.14 ou supérieur. Depuis la racine, exécuter `npm ci`, puis `npm run check` pour reconstruire les deux moteurs et exécuter leurs tests avec des réponses simulées.

## Écosystème

Lancer `npm run dev` sans variables du mode Sextant et ouvrir http://127.0.0.1:3000. Le serveur utilise SQLite dans `.idle.sqlite.ecosystem`. Le site hébergé utilise D1 et les migrations ordonnées de `drizzle/`. Le navigateur peut déclencher un traitement à l’ouverture et après deux minutes. Pour traiter la file sans navigateur, envoyer une seule requête POST vide à `/api/staff/pulse` avec `x-city: 1` et l’authentification du site. Respecter le verrou de 120 secondes. L’en-tête seul ne fournit aucune authentification.

- Dans **Agents · ULTRON → Écosystème**, consulter profils, compétences, droits et reprises. Les décisions utilisent Free.ai en mode auto. Le service reçoit les descriptions de rôles et outils, des exemples et des statistiques publiques. Sa disponibilité et les quotas peuvent varier.
- Dans **Modules**, consulter les versions, les contrôles et les résultats. Les agents proposent des programmes bornés de transformation JSON. Les sources prises en charge sont le registre de notices, la projection Santé et des opérations de lecture de dati.gov.it. La publication active un module dans le registre du serveur. Le fichier .mjs exporté contient la transformation pure et son contrat. Il ne contient aucune clé et ne gère pas la pagination.
- Une proposition doit passer la validation de structure, un exemple de référence, un essai sur la source, une vérification de reproductibilité et une revue distincte. Une version refusée laisse la précédente active. L’atelier peut demander son retour à une version archivée ou son retrait. Le registre conserve 12 modules actifs au maximum, les 12 versions archivées les plus récentes et 30 événements. Les exécutions sont stockées dans staff_module_runs. Prévoir une politique d’archivage en fonction du volume.
- Le journal de supervision conserve jusqu’à 61 passages et affiche les 60 derniers. Les notes sont les justifications déclarées. Vérifier les paramètres, la population, les unités et les preuves pour interpréter les chiffres. Une notice CKAN ne constitue pas le fichier de données correspondant.

## Vérifications en lecture

- `GET /api/staff` renvoie le dernier cycle, les travaux en cours, les extensions, les incidents et les reprises.
- `GET /api/staff/inspect?agent=24` fournit l’historique d’ULTRON. Utiliser les identifiants du registre pour les profils dynamiques.
- `GET /api/staff/modules?id=ext-N` renvoie le programme actif et ses cinq dernières exécutions de même empreinte. Ajouter `&format=js` pour exporter la transformation.
- `GET /api/staff/documents` fournit les 50 dernières notices.

## Mode de livraison Sextant

Lancer `npm run dev:sextant`. Les variables SEXTANT_TOKEN, IDLE_CHAT_URL, IDLE_MODEL ou IDLE_BRAIN sélectionnent également ce mode pour conserver les installations existantes. Il utilise `.idle.sqlite`, les sources dans `sextant/` et le moteur de livraison antérieur. Le site de production n’embarque pas ce moteur de publication GitHub. Garder les secrets dans le processus serveur et conserver le serveur local sur la boucle locale.
