# Idle City • édition locale 0.2
 
**File de travaux** — Dans Accueil, cliquer sur Activer la file pour démarrer les traitements locaux. Chaque nouvelle base démarre en veille. Le registre est conservé dans la base de la ville.

Cette édition autonome sert à créer plusieurs villes pour un même propriétaire. Chaque ville démarre vide ou depuis un fichier de configuration. Elle conserve son propre registre de postes, ses connexions, ses travaux et sa carte. Aucun jeu de données métier ne fait partie de cette distribution.

## Lancement

Utiliser Node.js 24.14 ou plus récent et npm. Depuis le dossier qui contient ce fichier, lancer les commandes suivantes.

```sh
npm ci --ignore-scripts
npm test
npm start
```

Ouvrir http://127.0.0.1:3030 dans le navigateur de la machine. Le serveur écoute uniquement sur la boucle locale. Le premier démarrage crée le répertoire .idle-private. Le chemin est configurable avec IDLE_DATA. Utiliser un seul processus par répertoire et conserver la clé vault.key avec les bases lors des sauvegardes hors ligne. Ne pas la distribuer. Utiliser un répertoire protégé accessible seulement au propriétaire.

## Parcours sans code

1. Nommer la ville et décrire l’activité et les limites du mandat. Les villes existantes restent accessibles dans le sélecteur.
2. Dans Connexions, choisir un protocole, un identifiant de modèle disponible chez le fournisseur et la clé correspondante. L’adresse peut être modifiée pour un autre fournisseur compatible. Vérifier l’hôte avant de saisir une clé. Le modèle est réellement interrogé lors de la première demande.
3. Ajouter les services voulus. Une API de lecture utilise une adresse JSON fixe. Un serveur MCP HTTP accepte la découverte des outils et leur appel. Utiliser uniquement des services de confiance. Le jeton est facultatif, au format Bearer ou X-API-Key.
4. Dans Équipe, demander au modèle une proposition de postes ou saisir les rôles à la main. Les rôles suggérés sont à relire puis à enregistrer un par un. Les capacités sont refusées par défaut. Cocher uniquement les outils nécessaires à chacun.
5. Dans Travaux, choisir un modèle, un responsable et éventuellement un autre agent pour relire le résultat. L’agent propose une action ou répond directement. Pour une proposition, vérifier le service, les arguments et le risque de modification avant de l’autoriser. Le résultat de l’outil sera envoyé au modèle pour la synthèse et, le cas échéant, la relecture. Aucun appel à un outil métier sans accord. Une relecture IA reste un avis.
6. Dans la ville 3D, ouvrir les bureaux ou suivre un habitant. Le bouton Poste revient aux travaux de cet agent. L’activité quotidienne des personnages est simulée. Elle ne donne aucun droit sur les données.
7. Dans Accueil, ouvrir Paramètres et modèle de ville et exporter un JSON réutilisable. Le fichier contient uniquement le nom, l’objectif et les textes des postes. Relire les champs libres avant de les partager. L’import se fait dans + Ville. Le destinataire choisit ses connexions et ses permissions.

## Protocoles de cette version

| Type | Configuration |
| --- | --- |
| Compatible Chat Completions | Adresse intégrale de la route, identifiant du modèle, clé Bearer si nécessaire |
| Anthropic Messages | Adresse Messages, nom du modèle et clé fournisseur |
| Gemini | Base des modèles, identifiant sans préfixe models/ et clé fournisseur |
| API | GET fixe, réponse JSON, sans paramètres, taille maximale de 2 Mo |
| MCP | Streamable HTTP, liste d’outils et appel, jeton statique facultatif |

Un fournisseur local compatible peut être explicitement autorisé au démarrage avec IDLE_LOCAL_ORIGINS. Exemple sous Bash pour un service local déjà installé sur le port 11434.

```sh
IDLE_LOCAL_ORIGINS=http://127.0.0.1:11434 npm start
```

Renseigner ensuite l’adresse complète compatible, par exemple http://127.0.0.1:11434/v1/chat/completions si le service expose cette route. Séparer plusieurs origines par des virgules. Les autres services doivent utiliser HTTPS, un nom DNS et une adresse IPv4 publique. Les redirections et paramètres dans les URL sont refusés.

## Limites avant commercialisation

- Une instance locale correspond à un propriétaire. Tout programme ou utilisateur ayant accès au serveur local peut administrer les villes. Les bases distinctes ne remplacent pas une authentification, l’isolation entre clients et les droits d’un service hébergé. Ne pas publier le port sur Internet.
- Les clés sont chiffrées avec une clé locale commune. Objectifs, fiches de poste, identifiants de modèles, résultats et observations sont stockés en clair dans les bases. Les messages restent consultables par le propriétaire. Déconnecter un service retire sa configuration active et ne révoque pas le jeton chez le fournisseur.
- Une tâche accepte une proposition d’outil puis une synthèse et une relecture facultative. Les réponses d’outils sont limitées à 16 000 caractères. Une interruption d’appel externe laisse un statut à vérifier et ne provoque aucun rejeu automatique. Les tâches utilisent les rôles enregistrés au moment de chaque étape. Les 60 travaux les plus récents sont affichés.
- L’agent produit une proposition structurée par consigne de modèle. Tous les modèles ne respectent pas ce format. L’authentification OAuth, MCP stdio, les serveurs de ressources et les workflows arbitraires à plusieurs appels restent à développer.
- Limite de 192 postes par ville. Six espaces sont visibles simultanément dans le bâtiment des bureaux. Au-delà de cinq bureaux nommés, le sixième espace regroupe les suivants. Les connecteurs ne sont pas des habitants.
- Pour une distribution payante, compléter les tests fournisseurs réels, l’audit de sécurité et de licences, la gestion des comptes, les quotas, la facturation, les sauvegardes et l’installateur. Les tests réseau automatisés utilisent des services locaux de test.

## Conteneur privé

Depuis ce dossier, lancer `docker compose up -d --build`. Le port 3030 est publié sur la boucle locale de l’hôte. Conserver le volume idle_data. Pour un hôte distant, utiliser un tunnel SSH privé. Ne pas exposer ce port sur Internet. Les connexions MCP fonctionnent avec le client intégré. La vérification facultative par le CLI OpenClaw nécessite une installation séparée, décrite dans OPENCLAW.md.
