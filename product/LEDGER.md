# Registre local des mandats

Le module fonctionne côté serveur avec Node.js 22.13 ou plus récent et SQLite intégré. Tests exécutés sous Node.js 24.24 avec `node --test ledger.test.mjs`. Les données de test sont synthétiques et disparaissent en fin de test.

## Intégration

Le serveur de confiance ouvre `openLedger(path, cityId)` sur un disque local durable. Tous les workers d'une ville doivent partager le même fichier sur la même machine. Le mode WAL de SQLite suppose un système de fichiers local. Un hébergement sans disque persistant nécessite un autre adaptateur transactionnel.

- `importMandate({ id, bureau, agent, tool, input, mandateId })` importe un mandat existant après authentification et validation du bureau par le serveur. L'identifiant de mission doit rester stable. Le même contenu peut être réimporté. Un changement sous le même identifiant est refusé.
- `setSleeping(boolean)` est réservé au contrôle de veille autorisé. Une nouvelle ville démarre en veille. La fermeture de l'interface ne change pas cet état. La veille bloque les nouveaux départs, sans interrompre un appel déjà engagé.
- `await run(id, executor)` réserve la mission en une transaction puis appelle `executor(mission, { idempotencyKey })`. L'adaptateur sélectionne un outil autorisé, lui transmet la clé si possible, valide la réponse et ne retourne que le résultat JSON sans secret. Une erreur doit lever une exception. Le registre ne planifie aucune mission.
- `get(id)` relit le statut, le résultat éventuel et les empreintes SHA-256. `close()` doit attendre la fin des appels.

## Garanties et limites

Un appel terminé est relu sans nouvelle exécution. Une erreur est propagée au serveur après passage en `review`. En cas de mort du processus pendant un appel, la réservation reste en `running`. Le bureau doit rapprocher la tentative et la clé d'idempotence du journal du fournisseur avant toute reprise. Aucun déblocage automatique ni mécanisme de reprise n'est inclus. Une transaction SQLite ne peut garantir à elle seule l'exécution exactement une fois chez un tiers.

Les empreintes détectent une divergence du contenu enregistré, sans authentifier un tiers ni garantir la qualité du livrable. Le stockage est en clair. Protéger le répertoire et ses sauvegardes, exclure les secrets des entrées et sorties et valider les droits à chaque appel côté serveur.
