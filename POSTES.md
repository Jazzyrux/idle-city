# Postes des agents Idle City

Lancer `npm run dev` avec Node 24.14 ou supérieur, puis ouvrir http://127.0.0.1:3000/ et **Postes · Chat**. Le serveur Node écoute en boucle locale. Sa base SQLite est indépendante du site publié. L’ouverture de la ville ne lance aucun cycle. Le serveur conserve le verrou de la file existante.

## Observer et discuter

- Dans le Centre Data, cliquer sur un écran 3D ou choisir un nom dans le panneau. Les deux écrans de chaque bureau montrent les premiers agents classés par activité. Le panneau donne accès aux autres agents.
- Le poste consulte le journal toutes les trois secondes. Les entrées et sorties sont des traces applicatives. Les captures Chromium portent leur propre date. Le volet Agents donne l’historique des derniers cycles.
- Les messages sont partagés avec les membres qui ont accès à la ville. Chaque poste affiche ses 60 derniers messages. Les notes restent internes et ne modifient ni la file ni les consignes du moteur. La commande `/état` lit le journal sans appel IA.
- Les délégations et les retours de contrôle du flux principal sont publiés dans la transaction qui valide le cycle. Les agents recrutés apparaissent dans la liste. Les modules certifiés accessibles apparaissent avec les résultats de leur version.

## Services optionnels du serveur Node

Les secrets restent dans l’environnement du processus. Ne jamais les placer dans le code client. Le Worker publié séparément ne dispose pas automatiquement des services Node.

Pour le dialogue libre, définir `IDLE_DESK_CHAT_URL` (URL complète du service compatible chat/completions), `IDLE_DESK_MODEL` et au besoin `IDLE_DESK_KEY`. Utiliser HTTPS ou un modèle sur localhost. Le modèle doit répondre en JSON. Le bouton Demander partage la question, les échanges IA récents et le bilan de l’agent avec ce service. Une consultation de collègue ou une lecture d’outil est autorisée par demande. Les extraits lus peuvent être transmis au modèle. Aucun accès en écriture aux systèmes externes.

Pour le navigateur, installer `npm install --no-save playwright-core@1.62.1` puis configurer une seule option avant démarrage.

- `IDLE_CDP_URL` pour un navigateur cloud Chromium dédié, avec une adresse wss fournie par le prestataire.
- `IDLE_CHROMIUM` pour un chemin absolu vers un exécutable Chromium installé.

Chaque agent possède un contexte isolé en mémoire. Six contextes au maximum, fermeture après dix minutes d’inactivité. Navigation HTTPS en lecture seule, scripts désactivés. Les sites dépendant de JavaScript peuvent rester incomplets. Les domaines par défaut sont dati.gov.it, www.dati.gov.it, www.istat.it et data.europa.eu. Ajouter des hôtes publics de confiance dans `IDLE_WEB_HOSTS` séparés par des virgules. Les pages affichées, leurs liens et leurs captures sont visibles dans le poste partagé. Ne pas ouvrir de session personnelle.

`IDLE_AUTO_WEB=1` active une visite de la page publique de recherche CKAN lors de la collecte. Le contenu des lots est toujours validé par le connecteur existant. L’opérateur peut ouvrir, parcourir et capturer les pages dans le volet Navigateur. Les agents habilités au catalogue peuvent demander une lecture de page au cours d’une discussion.

## Vérifier

Après compilation, lancer `node tests/desk.mjs`, `node tests/control.mjs` et `node tests/modules.mjs`. Les échanges IA et les pages sont simulés dans les tests. Pour vérifier une connexion réelle, ouvrir un hôte autorisé et contrôler le titre et l’heure de la capture, puis fermer le contexte.
