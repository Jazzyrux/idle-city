# Idle City · moteur de travail ATLAS

La ville représente les bureaux. Les bâtiments et les habitants restent simulés. Seuls les reçus du serveur attestent une exécution. Ce moteur déterministe utilise des outils JavaScript, sans modèle de langage ni dépendance à OpenClaw.

## Exécution locale

Node 24.14 ou ultérieur. Lancer `npm ci`, puis `npm run dev` et ouvrir http://127.0.0.1:3000. SQLite conserve les résultats dans .idle.sqlite. Les migrations initialisent le mandat Italie sur une base neuve. La page lit le serveur sans déclencher de traitement.

Pour exécuter le mandat localement, serveur ouvert, utiliser `curl -X POST -H 'x-city: 1' http://127.0.0.1:3000/api/staff/pulse`. Cette commande contacte le catalogue public italien via le serveur. Un ordonnanceur externe doit appeler ce point d’entrée pour un fonctionnement sans navigateur. Protéger cet accès par authentification avant exposition réseau, x-city seul ne constitue pas une authentification.

- worker/runtime.js ordonne les outils selon leurs dépendances et trace les résultats, erreurs et blocages.
- worker/staff.js gère le mandat, le verrou, la reprise et les opérations CKAN. Les agrégats Santé utilisent le relevé local, pas une collecte en direct.
- GET /api/staff expose le dernier bilan. GET /api/staff/documents fournit les 50 dernières notices dans STARNET → Livrables. Les ressources elles-mêmes ne sont pas téléchargées. Aucune écriture directe dans Sextant.
- Vérifier avec `npm run build && node tests/runtime.mjs && node tests/server.mjs && npm test`. Le test du moteur simule CKAN et utilise SQLite en mémoire.

