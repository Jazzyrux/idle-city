# Idle City · livraisons vers ATLAS

Les bureaux de la ville écrivent leurs mesures réelles dans un seul dossier :

- dépôt : `data/atlas/idle-it/` (versionné, un fichier JSON daté par mesure) ;
- conteneur de production : `/data/atlas/idle-it/` (volume `donnees`, réglé par `ATLAS_DATA_ROOT`) ;
- le dossier peut être changé par `IDLE_ATLAS_DIR` (utilisé par les tests).

Aucun chiffre n'est inventé : un bureau n'écrit une livraison que lorsqu'il a mesuré la valeur
dans une source réelle ou dans la base de la ville. Un échec de mesure n'écrit rien et le dit dans la trace.

## Format unique `atlas-delivery/1`

Un fichier = une mesure. Nom : `idle-<bureau>-<unité>-<pays>[-<région>]-<AAAAMMJJ>.json`.

```json
{
  "schema": "atlas-delivery/1",
  "id": "idle-analyses-pharmacies-it-18-20261216",
  "theme": "sante",
  "zone": { "country": "IT", "region": "18", "label": "Calabria" },
  "value": 772,
  "unit": "pharmacies",
  "measuredAt": "2026-12-16T15:06:34.863Z",
  "writtenAt": "2026-12-26T12:00:00.000Z",
  "source": { "name": "Idle City", "dataset": "Ministero della Salute · ISTAT", "file": "public/data/it-health.json", "licence": "IODL 2.0" },
  "bureau": { "id": "analyses", "label": "Analyses et cartes" },
  "agent": { "id": "hubu", "name": "Hubu", "role": "Ministère des données, des budgets et des rapports" },
  "task": { "id": 3, "titre": "Produire les données de la ville pour ATLAS." }
}
```

Champs obligatoires :

| Champ | Rôle |
| --- | --- |
| `schema` | `atlas-delivery/1` |
| `id` | identifiant stable et lisible de la mesure |
| `theme` | thème ATLAS (`sante`, `ville`, …) |
| `zone` | code pays (`country`), code région (`region`) et libellé ; coordonnées ou géométrie si la source en fournit |
| `value` | nombre mesuré |
| `unit` | unité de la mesure |
| `measuredAt` | date réelle de la mesure ou du relevé source |
| `writtenAt` | date d'écriture de la livraison |
| `source` | `name` (Idle City) et jeu d'origine, licence, fichier ou URL |
| `bureau` | bureau qui a mesuré (`id`, `label`) |
| `agent` | agent qui a produit la livraison (`id`, `name`, `role`) |
| `task` | tâche Taizi d'origine (`id`, `titre`) |

## Qui livre quoi

| Rôle | Bureau | Mesures livrées |
| --- | --- | --- |
| `hubu` | analyses | ISTAT : pharmacies, parapharmacies, communes par région (relevé du 16 décembre 2026) |
| `bingbu` | bases | recalcul indépendant : communes sans pharmacie par région |
| `libu` | source | thème `territoire` par région (adresses, stations-service, parcelles, arrêts, équipements), thème `donnees` (jeux de données du relevé), zones françaises (`population`, `territoire` : habitants, km², communes, départements), zones italiennes depuis `italy-zones.json` (régions et provinces : habitants, km², communes, provinces) et pays des registres (`economie`, `numerique`) |
| `libu_hr` | mairie | effectifs réels de la ville (`ville_personnages`) |
| `gongbu` | bases | robots réels actifs (`ville_edict_robots`) |

### Découverte des zones et des thèmes

Aucune liste de pays ni de régions n'est écrite en dur. Le catalogue de zones lit les fichiers de source :

- `public/data/it-release.json` : régions italiennes (`it_regione`, `name`), couches `observed_layers` et `catalogue_entries` ;
- `public/data/italy-zones.json` : zones administratives italiennes officielles relevées par `scripts/build-italy-zones.mjs` : codes ISTAT (régions, unités territoriales sovracomunali, sigles, type, NUTS 2024) lus dans `Elenco-comuni-italiani.xlsx` (21 février 2026, 110 unités territoriales dont les 8 provinces sardes), population résidente (31/12/2024), superficie territoriale et nombre de communes agrégés depuis `Classificazioni statistiche e dimensione dei comuni` (21 février 2026), et géométrie `MultiPolygon` complète de chaque région et de chaque province depuis les shapefiles ISTAT **non généralisés** `Confini delle unità amministrative a fini statistici` (`Limiti01012026.zip`, fichiers `Reg01012026/Reg01012026_WGS84.shp` et `ProvCM01012026/ProvCM01012026_WGS84.shp`, projection `EPSG:32632 → EPSG:4326`, 769 198 points régionaux et 1 354 858 points provinciaux) reprise entière, sans simplification, arrondi ni plafond de points. Chaque zone porte son `contourSource` (jeu ISTAT non généralisé, niveau, fichier, projection, URL, nombre de points, polygones, anneaux) repris en clair dans la fiche de livraison (`zone.contourSource`). Si une zone n'a aucune géométrie disponible, un `contourBlockage` daté est écrit dans le fichier (`blockages`) et dans la fiche, jamais présenté comme une limite acceptée. Une livraison de zone italienne sans `MultiPolygon` complet est refusée. Le relevé pèse ~80 Mo : il n'est pas embarqué dans le bundle, le worker le lit sur disque et le sert à la demande sur `/data/italy-zones.json` ; les fiches de livraison gardent la géométrie complète en fichier, tandis que la base et les API de la ville n'exposent qu'une vue légère (`geometryPoints`, `contourSource`) et `GET /api/ville/edict/livraisons?geometry=1` sert le `MultiPolygon` complet à la demande ;
- `public/data/france-zones.json` : zones administratives françaises officielles (régions et départements avec leur code officiel, population, superficie, nombre de communes et `geometry` `MultiPolygon` complet), relevées par `scripts/build-france-zones.mjs` depuis `geo.api.gouv.fr`. Le champ `contour` n'étant pas rendu par l'API pour les régions et départements, la géométrie vient du jeu officiel « Contours administratifs » (Etalab / data.gouv.fr, niveau `100m`) sans aucune simplification, arrondi ni plafond de points ; chaque zone porte un `contourBlockage` daté et la fiche de livraison le reprend dans `zone.contourBlockage`. Si une zone n'a aucun contour, le blocage daté est écrit dans le fichier (`blockages`) et dans la fiche, jamais présenté comme une limite acceptée. Une livraison de zone sans `MultiPolygon` complet est refusée quand la source en fournit un ;
- `public/data/starnet-catalog.json` : pays présents dans les registres et sources sans clé.

L'identifiant d'une livraison est `idle-<bureau>-<unité>-<pays>-<type de zone>-<code de zone>-<date>`. Le type de zone (`zone.type` : `departement`, `province`… ; `zone.scope` : `country`, `ville`…) est découvert dans la zone elle-même, sans liste ni table de correspondance : un département 11 (`fr-departement-11`) et une région 11 (`fr-11`) ne partagent plus jamais un identifiant, dans n'importe quel pays. Le type historique `region` garde son identifiant sans type pour laisser intactes les fiches de régions existantes. Au début de chaque cycle, une migration idempotente renomme les fiches déjà écrites avant cette règle (provinces, départements, pays, ville) vers leur identifiant typé, avec le même contenu et la même mesure, après sauvegarde de la base (`backups/city-avant-migration-id-<horodatage>.sqlite`) ; une fiche déjà typée ou de région n'est jamais retouchée.

Au début de chaque cycle autonome, les anciennes livraisons de zones (régions italiennes, départements français…) dont la fiche n'a pas le contour complet du relevé (zone sans géométrie, affichée en contour géocodé simplifié par la carte) sont régénérées depuis le relevé qui porte la géométrie (`public/data/italy-zones.json`, `public/data/france-zones.json`) avec l'écrivain unique : même identifiant, même mesure, même source, même date, `MultiPolygon` complet et `contourSource` du relevé en clair. La base est d'abord sauvegardée par `VACUUM INTO` dans le volume (`backups/city-avant-reprise-contours-<horodatage>.sqlite`) ; sans sauvegarde, aucune réécriture. La reprise est idempotente : une fois les fiches complètes, elle ne réécrit rien. Aucune zone n'est écrite en dur : toute zone du catalogue qui porte une géométrie et un `contourSource` est concernée. Le cycle autonome couvre seul les 20 régions italiennes, les 110 provinces, les zones françaises, les autres pays et les nouveaux thèmes (`donnees`, `population`, `economie`, `numerique`). L'ordre de priorité est découvert depuis les données : une zone à contour relevé qui a déjà une fiche passe avant une zone à contour relevé jamais touchée, qui passe elle-même avant une zone sans contour relevé (les provinces italiennes passent donc avant les pays du catalogue). À rang égal, l'ordre du catalogue décide.

Un ordre ATLAS peut nommer une zone (libellé, code officiel avec son type, ou pays). Si la zone nommée est encore incomplète, elle est mesurée. Si elle est déjà livrée, la réponse et le rapport le disent clairement, et la ville mesure la zone suivante non livrée (ou demande laquelle en cas d'ambiguïté) : plus aucun repli silencieux sur la Calabre. Si plusieurs zones portent le même code (par exemple `région 01` pour Piemonte et Guadeloupe), la ville demande de préciser.

« Rien de neuf trouvé » n'est annoncé que lorsque toutes les zones et tous les thèmes découverts sont réellement livrés ; le message donne alors le nombre de zones et de pays, la liste des thèmes, les fichiers de source et les dates de relevé balayés.

## Chaîne réelle

Un ordre donné à Taizi (« Produire les données de la ville pour ATLAS », champ de l'écran
« Ordonner · Taizi » ou `POST /api/ville/edict/ordre`) rend son identifiant tout de suite, puis :
Taizi → Zhongshu (plan) → Menxia (contrôle, peut rejeter) → Shangshu (distribution) → bureaux
(hubu, bingbu, libu_hr, gongbu) → livraisons écrites dans `data/atlas/idle-it/` → rapport final
tracé dans `ville_edict_trace`. Le cycle autonome de la ville fait la même chaîne toutes les
60 secondes pour une nouvelle région et de nouveaux thèmes, sans attendre d'ordre. Les livraisons
sont aussi lisibles par `GET /api/ville/edict/livraisons` (vue légère par défaut : `zone.contourSource`, `zone.geometryPoints` ; `?geometry=1` pour le `MultiPolygon` complet). Chaque fichier de livraison garde le `MultiPolygon` entier.

Côté ATLAS, le service `pipeline` lit ce dossier comme un dossier de livraison ordinaire
(`GEV_DELIVERIES_DIR`) et publie une couche unique sur la carte, vérifiable par
`GET /api/pipeline/deliveries/layer` (chaque fiche porte agent, source et date).

## Découverte de nouveaux champs de travail

Quand toutes les mesures connues d'une zone sont livrées, le cycle ne s'arrête pas : il relit les schémas des sources déjà branchées et en tire de nouvelles mesures réelles, sans liste de zones, de pays ni de thèmes écrite dans le code. Chaque nouvelle mesure passe par le même écrivain `villeAtlasWriteDelivery` (contour complet exigé, aucun contour simplifié) et garde tous les liens (agent, bureau, tâche, zone et type, source et URL, mesure, date).

- Table de santé `public/data/it-health.json` (lignes `[type, région, commune]`) : pour chaque zone administrative dont le code est le préfixe du code commune (province via `codeProvince`, région), le cycle compte les lignes par type de service et les communes servies ou non. Le thème `sante` et les libellés de type viennent des mesures déjà livrées ; aucune zone n'est nommée.
- Relevé `public/data/it-release.json` : chaque compteur numérique de `report.results` devient une mesure du pays dont les régions portent les noms du relevé ; le thème est la clé de section du relevé (`entreprises`, `mobilite`, `environnement`, `catalogues`, `integration`…), l'unité est `section · champ`.
- Catalogue `public/data/starnet-catalog.json` : pour chaque pays, le schéma de son registre donne le nombre de champs décrits, le mode d'accès (`registres <access>`) et la clé requise (`registres avec clé`) dans le thème `entreprises`.

Une seule zone est traitée par tâche, dans l'ordre de priorité des zones (contour déjà commencé, contour jamais touché, puis sans contour). L'écran `Production` affiche la file restante : zones à découvrir, thèmes à découvrir, mesures à découvrir, thèmes disponibles, prochain travail et détail par thème (`GET /api/ville/edict/production`, champ `discovery`). Après un cycle qui a livré du travail neuf, le processus de la ville enchaîne le suivant au plus vite après 15 s ; un cycle sans rien de neuf garde le rythme normal d'une minute.

## Écran unique de production et liens réels

L'écran `Production` (onglet du panneau Personnages, bouton `Production` sur la carte, API
`GET /api/ville/edict/production`) montre le travail en train de se faire et relie chaque
livraison à ses entités réelles par identifiants : agent, bureau, tâche du cycle, zone avec son
type, source avec son URL, mesure et date. Tout est calculé depuis la base
(`ville_livraisons`, `ville_edict_taches`, `ville_personnages`), le catalogue des zones et
l'organisation ; aucun libellé n'est deviné et aucun chiffre n'est inventé.

- En tête : tâches ouvertes du cycle (rôles, étape, zone en cours) et agents dont la dernière
exécution est récente (bureau, action, tâche, zone). Les comptes réels par agent et par bureau
sortent de `ville_livraisons` (un agent sans livraison reste à 0).
- « Vient d'être livré » : les dernières livraisons de la base, cliquables.
- Fiches liées : `?kind=delivery&id=…`, `?kind=agent&id=…`, `?kind=bureau&id=…`,
`?kind=zone&id=…` (clé `pays:type:code`), `?kind=source&id=…` (fichier ou jeu),
`?kind=task&id=…`. Chaque fiche liste en retour les livraisons produites ; une zone du
catalogue sans mesure affiche « Aucune mesure pour le moment. ». Le fil d'un agent
(`GET /api/ville/personnages?id=…`) liste aussi ses livraisons ATLAS.
- Source : l'URL déjà portée par la source, sinon le fichier servi par la ville (`/data/…`),
sinon l'API interne qui expose la mesure (`/api/ville/personnages`, `/api/ville/edict`).
- ATLAS : depuis une livraison, `GET /api/ville/edict/atlas?id=…` lit le calque
`/api/pipeline/deliveries/layer` (mis en cache 30 s, sans géométrie) et compare champ par champ
ce qu'Idle City a livré à ce que la carte reçoit ; `&geometry=1` demande le contour à la carte
via `/api/pipeline/deliveries/geometry?zone=…` et vérifie le nombre de points et les
identifiants liés. L'adresse du pipeline vient de `ATLAS_PIPELINE_URL`, sinon de l'hôte public
annoncé par le proxy (`X-Forwarded-Host`, car le proxy local réécrit `Host` en boucle locale)
(`bureaux.<hôte>` → `pipeline.<hôte>`). La géométrie n'est jamais chargée avec le calque.
