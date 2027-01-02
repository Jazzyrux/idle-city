// STARNET — The Truman Project · quartier 1 (Phases 0 et 1)
// Simulation déterministe côté serveur, sans aucun appel d'IA : tram T1, café, chantier, PNJ.
// Le réel (agents, exécutions, tâches, outbox, budget) est lu dans la base, jamais inventé.
// Trois plans étiquetés : réel, simulé, représentation.

const TRUMAN_CYCLE_CAFE_MS = 40000
const TRUMAN_REAPPRO_MS = 8 * 60000
const TRUMAN_PHASE_MS = 30000
const TRUMAN_PHASES = [
  { id: 'terrassement', label: 'Terrassement' },
  { id: 'structure', label: 'Structure' },
  { id: 'raccordement', label: 'Raccordement' },
  { id: 'finitions', label: 'Finitions et contrôle' },
]
const TRUMAN_TRAM_CAPACITE = 24
const TRUMAN_TRAM_VITESSE = 6
const TRUMAN_TRAM_DWELL = 3
const TRUMAN_TRAM_X0 = -46
const TRUMAN_TRAM_S_MAX = 78
const TRUMAN_ARRETS_TRAM = [
  { nom: 'Dépôt T1', s: 0 },
  { nom: 'Station STARNET', s: 26 },
  { nom: 'Place STARNET', s: 44 },
  { nom: 'Rue commerçante', s: 78 },
]
const TRUMAN_PRIX_REPAS = 4.5
const TRUMAN_ECO_CYCLE_MS = 2 * 60 * 1000
// Économie simulée du quartier (circuit fermé, ₳ virtuel) : montants par cycle économique de 2 min simulées.
const TRUMAN_ECO = {
  dotation: {
    'menage:lina': 700, 'menage:nora': 700, 'menage:sam': 700, 'menage:theo': 700, 'menage:ines': 700, 'menage:marc': 700,
    cafe: 750, boutique: 500, bailleur: 60, starnet: 60, ville: 250,
  },
  dotationNouveauMenage: 700,
  loyerMenage: 0.9, loyerCafe: 0.4, loyerBoutique: 0.4, loyerStarnet: 0.8, taxeLoyer: 0.25,
  achatBoutique: 0.82, tvaBoutique: 0.1,
  impotLocalMenage: 0.80, transport: 0.3,
  impotCafe: 0.93, impotBoutique: 0.4, impotStarnet: 0.4,
  entretienBailleur: 9.3,
  tvaRepas: 0.1, approRepasPrix: 1.0,
  pensionMarc: 2.75,
  dotationStarnetBase: 6.6, dotationStarnetPosteAnnexe: 2.7,
  salaireAnnexe: 2.7,
  // Dotation du siège STARNET au travail réel des agents (par cycle, versée à la caisse de
  // production réelle puis répartie chaque journée simulée sur les agents actifs, via le pont réel).
  dotationTravailReel: 0.1,
}
const TRUMAN_POSTES_INITIAUX = [
  { id: 'cafe-cuisine', titre: 'Cuisinière du café', employeur: 'cafe', lieu: 'cafe', debut: 7 * 3600, fin: 19 * 3600, salaire: 2.7, occupePar: 'nora', source: 'initial' },
  { id: 'boutique-vente', titre: 'Vendeuse à la Maison Lumen', employeur: 'boutique', lieu: 'boutique', debut: 8.5 * 3600, fin: 18 * 3600, salaire: 2.7, occupePar: 'ines', source: 'initial' },
  { id: 'starnet-accueil', titre: 'Agent d’accueil du siège STARNET', employeur: 'starnet', lieu: 'starnet', debut: 8 * 3600, fin: 17.5 * 3600, salaire: 2.7, occupePar: 'sam', source: 'initial' },
  { id: 'starnet-chantier', titre: 'Ouvrier du chantier', employeur: 'starnet', lieu: 'terrain', debut: 7 * 3600 + 40 * 60, fin: 17 * 3600, salaire: 2.7, occupePar: 'theo', source: 'initial' },
  { id: 'tram-conduite', titre: 'Conductrice du tram T1', employeur: 'ville', lieu: 'depot', debut: 6 * 3600, fin: 14 * 3600, salaire: 2.75, occupePar: 'lina', source: 'initial' },
]
const TRUMAN_ANNEXE_ROLES = [
  'Accueil annexe', 'Accueil annexe', 'Bureau d’équipe annexe', 'Bureau d’équipe annexe',
  'Bureau d’équipe annexe', 'Bureau d’équipe annexe', 'Logistique annexe', 'Logistique annexe',
  'Cafétéria d’étage annexe', 'Cafétéria d’étage annexe', 'Support annexe', 'Support annexe',
]
const TRUMAN_NOUVEAUX_RESIDENTS = [
  { nom: 'Awa', genre: 'f', couleur: '#d977a8' }, { nom: 'Yanis', genre: 'm', couleur: '#5fb0e8' },
  { nom: 'Salomé', genre: 'f', couleur: '#e0a458' }, { nom: 'Nour', genre: 'f', couleur: '#6fd3a7' },
  { nom: 'Hugo', genre: 'm', couleur: '#b08be0' }, { nom: 'Léna', genre: 'f', couleur: '#e07a6a' },
]
const TRUMAN_STOCK_MAX = 20
const TRUMAN_STOCK_INITIAL = 5
const TRUMAN_BUDGET_INITIAL = 5000
const TRUMAN_COUT_CHANTIER = 4000
const TRUMAN_COUT_RESEAU = 800
const TRUMAN_RESEAU_INITIAL = 55
const TRUMAN_RESEAU_REQUIS = 60
const TRUMAN_RESEAU_EXTENSION = 70
const TRUMAN_VERROU_BAIL_MS = 60000
// Budget réel d'un tick : même avec un retard accumulé, la boucle rend la main
// régulièrement pour que les requêtes HTTP restent servies.
const TRUMAN_TICK_BUDGET_MS = 150

const TRUMAN_RUES = {
  chaussees: [
    { id: 'avenue', nom: 'Avenue STARNET', x0: -56, x1: 60, z0: -4.5, z1: 4.5 },
    { id: 'rue', nom: 'Rue des Ateliers', x0: 12, x1: 20, z0: -44, z1: -4.5 },
  ],
  trottoirs: [
    { x0: -56, x1: 60, z0: -8, z1: -4.5 },
    { x0: -56, x1: 60, z0: 4.5, z1: 8 },
    { x0: 8.5, x1: 12, z0: -44, z1: -8 },
    { x0: 20, x1: 23.5, z0: -44, z1: -8 },
  ],
  passages: [
    { x: -10, z: 0 },
    { x: 8, z: 0 },
  ],
  place: { x0: -28, x1: 6, z0: 11, z1: 36 },
  parc: { x0: 46, x1: 60, z0: 11, z1: 34 },
}

const TRUMAN_BATIMENTS = [
  {
    id: 'depot', nom: 'Dépôt T1', type: 'depot', x0: -54, x1: -36, z0: -30, z1: -12, hauteur: 8.5,
    couleur: '#8fa3b8', toit: '#5d6f82', entree: { x: -45, z: -11.6 }, interieur: null, enseigne: 'DÉPÔT T1',
    fonction: 'Remisage et entretien de la rame T1', horaires: '05:30–22:30 (simulé)', capacite: '1 rame · dépôt technique',
    proprietaire: 'Régie de transport (simulé)',
    description: 'Bâtiment technique fermé au public : la rame T1 y stationne hors service.',
  },
  {
    id: 'starnet', nom: 'Siège STARNET', type: 'siege', x0: -32, x1: 8, z0: -36, z1: -12, hauteur: 24,
    couleur: '#dbe7f0', couleurBase: '#34536f', toit: '#9fb4c6', entree: { x: -12, z: -11.6 }, interieur: 'starnet', enseigne: 'STARNET',
    fonction: 'Siège de STARNET : accueil, bureau d’équipe, salle de réunion et café d’étage',
    horaires: 'Accueil 08:00–18:00 (simulé) · agents réels selon exécutions', capacite: '4 espaces accessibles · agents réels représentés',
    proprietaire: 'STARNET (simulé)',
    description: 'Les agents réels du serveur (Taizi, ministères, bureaux) sont représentés dans le siège. Leur activité et leurs preuves viennent de la base.',
  },
  {
    id: 'immeuble', nom: 'Immeuble Les Verrières', type: 'logement', x0: 24, x1: 42, z0: -36, z1: -12, hauteur: 20,
    couleur: '#cf9873', toit: '#8b5e4a', entree: { x: 33, z: -11.6 }, interieur: 'immeuble', enseigne: 'LES VERRIÈRES',
    fonction: 'Logements simulés · un appartement visitable', horaires: 'Hall ouvert 06:00–22:00 (simulé)', capacite: '12 logements simulés · 6 résidents PNJ',
    proprietaire: 'Bailleur simulé (simulé)',
    description: 'Domicile des PNJ du quartier (Lina, Nora, Sam, Théo, Inès, Marc). Aucune donnée personnelle réelle.',
  },
  {
    id: 'terrain', nom: 'Terrain constructible', type: 'terrain', x0: 46, x1: 60, z0: -32, z1: -12, hauteur: 0,
    couleur: '#c9b28b', toit: '#b8a27c', entree: { x: 53, z: -11.6 }, interieur: null, enseigne: 'TERRAIN CONSTRUCTIBLE',
    fonction: 'Parcelle constructible · projet « Annexe STARNET » (simulé)', horaires: 'Chantier 07:40–17:00 (simulé)',
    capacite: 'Extension de réseau et budget virtuel requis', proprietaire: 'STARNET (simulé)',
    description: 'Terrain nu : le projet ajoute une annexe de 12 postes à l’ouverture, après validation des ressources virtuelles.',
  },
  {
    id: 'station', nom: 'Station STARNET', type: 'station', x0: -28, x1: -14, z0: -8.6, z1: -4.9, hauteur: 3.2,
    couleur: '#e8eef2', toit: '#476b8a', entree: { x: -20, z: -6.6 }, interieur: null, enseigne: 'STATION T1',
    fonction: 'Arrêt du tram T1 · abri et information voyageurs', horaires: 'Tram T1 de 06:00 à 22:00 (simulé)',
    capacite: 'Capacité rame : 24 voyageurs', proprietaire: 'Régie de transport (simulé)',
    description: 'Abri ouvert sur le trottoir. Aucun guichet réel.',
  },
  {
    id: 'cafe', nom: 'Café Le Comptoir', type: 'cafe', x0: 12, x1: 26, z0: 12, z1: 26, hauteur: 7,
    couleur: '#f0d2ae', toit: '#b65a4a', entree: { x: 18, z: 11.6 }, interieur: 'cafe', enseigne: 'CAFÉ LE COMPTOIR',
    fonction: 'Café de quartier · cuisine et service (simulé)', horaires: '07:00–19:00 (simulé)', capacite: '24 places · stock max 20 repas',
    proprietaire: 'Nora et associés (simulé)',
    description: 'Nora cuisine et sert des repas virtuels. Stock, file et revenus sont des données simulées, jamais de l’argent réel.',
  },
  {
    id: 'boutique', nom: 'Maison Lumen', type: 'commerce', x0: 30, x1: 44, z0: 12, z1: 24, hauteur: 8.5,
    couleur: '#e6c49a', toit: '#7a6350', entree: { x: 37, z: 11.6 }, interieur: null, enseigne: 'MAISON LUMEN',
    fonction: 'Commerce de luminaires (simulé) · fermé au public', horaires: '08:30–18:00 (simulé)',
    capacite: 'Intérieur non ouvert dans cette phase', proprietaire: 'Maison Lumen (simulé)',
    description: 'Commerce visible et identifiable ; son intérieur n’est pas encore jouable et l’indique.',
  },
]

const TRUMAN_PLACES = {
  immeuble: { label: 'Immeuble Les Verrières', x: 33, z: -13.2, noeud: [33, -6.4], interieur: 'immeuble' },
  starnet: { label: 'Siège STARNET', x: -12, z: -13.2, noeud: [-12, -6.4], interieur: 'starnet' },
  depot: { label: 'Dépôt T1', x: -45, z: -13.2, noeud: [-45, -6.4], interieur: 'depot' },
  terrain: { label: 'Terrain constructible', x: 53, z: -13.4, noeud: [53, -6.4], interieur: null },
  cafe: { label: 'Café Le Comptoir', x: 18, z: 13.2, noeud: [18, 6.4], interieur: 'cafe' },
  boutique: { label: 'Maison Lumen', x: 37, z: 13.2, noeud: [37, 6.4], interieur: 'boutique' },
  station: { label: 'Station STARNET · T1', x: -20, z: -6.6, noeud: [-20, -6.4], interieur: null },
  place: { label: 'Place STARNET', x: 0, z: 22, noeud: [-2, 6.4], interieur: null },
  terrasse: { label: 'Terrasse du café', x: 19, z: 9.6, noeud: [19, 6.4], interieur: null },
  banc_place: { label: 'Place STARNET · bancs', x: -10, z: 18, noeud: [-10, 6.4], interieur: null },
}

const TRUMAN_NPCS = [
  {
    id: 'lina', nom: 'Lina', metier: 'Conductrice du tram T1', genre: 'f', couleur: '#e26d5a', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 6 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 6 * 3600, f: 6 * 3600 + 18 * 60, trajet: ['immeuble', 'depot'], activite: 'Trajet vers le dépôt T1', dest: 'Dépôt T1' },
      { d: 6 * 3600 + 18 * 60, f: 14 * 3600, lieu: 'tram', activite: 'Conduite du tram T1', dest: 'Ligne T1' },
      { d: 14 * 3600, f: 14 * 3600 + 15 * 60, trajet: ['depot', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 14 * 3600 + 15 * 60, f: 15 * 3600, lieu: 'terrasse', activite: 'Pause au café avec une amie', dest: 'Terrasse du café' },
      { d: 15 * 3600, f: 15 * 3600 + 15 * 60, trajet: ['terrasse', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 15 * 3600 + 15 * 60, f: 18 * 3600 + 30 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 18 * 3600 + 30 * 60, f: 18 * 3600 + 45 * 60, trajet: ['immeuble', 'place'], activite: 'Promenade vers la place', dest: 'Place STARNET' },
      { d: 18 * 3600 + 45 * 60, f: 19 * 3600 + 30 * 60, lieu: 'place', activite: 'Promenade sur la place', dest: 'Place STARNET' },
      { d: 19 * 3600 + 30 * 60, f: 19 * 3600 + 45 * 60, trajet: ['place', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 19 * 3600 + 45 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
  {
    id: 'nora', nom: 'Nora', metier: 'Cuisinière du café', genre: 'f', couleur: '#f2b84b', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 6 * 3600 + 45 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 6 * 3600 + 45 * 60, f: 7 * 3600, trajet: ['immeuble', 'cafe'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 7 * 3600, f: 19 * 3600, lieu: 'cafe', piece: 'comptoir', activite: 'Cuisine et service du café', dest: 'Café Le Comptoir' },
      { d: 19 * 3600, f: 19 * 3600 + 15 * 60, trajet: ['cafe', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 19 * 3600 + 15 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
  {
    id: 'sam', nom: 'Sam', metier: 'Agent d’accueil du siège STARNET', genre: 'm', couleur: '#4f8fd6', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 7 * 3600 + 40 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 7 * 3600 + 40 * 60, f: 8 * 3600, trajet: ['immeuble', 'starnet'], activite: 'Trajet vers le siège STARNET', dest: 'Siège STARNET' },
      { d: 8 * 3600, f: 12 * 3600 + 30 * 60, lieu: 'starnet', piece: 'accueil', activite: 'Accueil du siège STARNET', dest: 'Siège STARNET · Accueil' },
      { d: 12 * 3600 + 30 * 60, f: 12 * 3600 + 45 * 60, trajet: ['starnet', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 12 * 3600 + 45 * 60, f: 13 * 3600 + 25 * 60, lieu: 'terrasse', activite: 'Déjeuner au café', dest: 'Terrasse du café' },
      { d: 13 * 3600 + 25 * 60, f: 13 * 3600 + 40 * 60, trajet: ['terrasse', 'starnet'], activite: 'Retour au siège', dest: 'Siège STARNET' },
      { d: 13 * 3600 + 40 * 60, f: 17 * 3600 + 30 * 60, lieu: 'starnet', piece: 'accueil', activite: 'Accueil du siège STARNET', dest: 'Siège STARNET · Accueil' },
      { d: 17 * 3600 + 30 * 60, f: 17 * 3600 + 50 * 60, trajet: ['starnet', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 17 * 3600 + 50 * 60, f: 18 * 3600 + 30 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 18 * 3600 + 30 * 60, f: 18 * 3600 + 40 * 60, trajet: ['immeuble', 'banc_place'], activite: 'Promenade vers la place', dest: 'Place STARNET' },
      { d: 18 * 3600 + 40 * 60, f: 19 * 3600 + 15 * 60, lieu: 'banc_place', activite: 'Discussion sur la place', dest: 'Place STARNET' },
      { d: 19 * 3600 + 15 * 60, f: 19 * 3600 + 25 * 60, trajet: ['banc_place', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 19 * 3600 + 25 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
  {
    id: 'theo', nom: 'Théo', metier: 'Ouvrier du chantier', genre: 'm', couleur: '#f08a3c', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 7 * 3600 + 20 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 7 * 3600 + 20 * 60, f: 7 * 3600 + 40 * 60, trajet: ['immeuble', 'terrain'], activite: 'Trajet vers le chantier', dest: 'Terrain constructible' },
      { d: 7 * 3600 + 40 * 60, f: 12 * 3600, lieu: 'terrain', activite: 'Travaux sur le terrain constructible', dest: 'Terrain constructible' },
      { d: 12 * 3600, f: 12 * 3600 + 15 * 60, trajet: ['terrain', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 12 * 3600 + 15 * 60, f: 12 * 3600 + 50 * 60, lieu: 'terrasse', activite: 'Pause déjeuner', dest: 'Terrasse du café' },
      { d: 12 * 3600 + 50 * 60, f: 13 * 3600 + 5 * 60, trajet: ['terrasse', 'terrain'], activite: 'Retour au chantier', dest: 'Terrain constructible' },
      { d: 13 * 3600 + 5 * 60, f: 17 * 3600, lieu: 'terrain', activite: 'Travaux sur le terrain constructible', dest: 'Terrain constructible' },
      { d: 17 * 3600, f: 17 * 3600 + 20 * 60, trajet: ['terrain', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 17 * 3600 + 20 * 60, f: 18 * 3600 + 20 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 18 * 3600 + 20 * 60, f: 18 * 3600 + 35 * 60, trajet: ['immeuble', 'place'], activite: 'Promenade vers la place', dest: 'Place STARNET' },
      { d: 18 * 3600 + 35 * 60, f: 19 * 3600 + 10 * 60, lieu: 'place', activite: 'Pause sur la place', dest: 'Place STARNET' },
      { d: 19 * 3600 + 10 * 60, f: 19 * 3600 + 25 * 60, trajet: ['place', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 19 * 3600 + 25 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
  {
    id: 'ines', nom: 'Inès', metier: 'Vendeuse à la Maison Lumen', genre: 'f', couleur: '#9b6bd6', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 8 * 3600 + 30 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 8 * 3600 + 30 * 60, f: 8 * 3600 + 50 * 60, trajet: ['immeuble', 'boutique'], activite: 'Trajet vers la Maison Lumen', dest: 'Maison Lumen' },
      { d: 8 * 3600 + 50 * 60, f: 18 * 3600, lieu: 'boutique', piece: 'vente', activite: 'Vente à la Maison Lumen', dest: 'Maison Lumen' },
      { d: 18 * 3600, f: 18 * 3600 + 20 * 60, trajet: ['boutique', 'place'], activite: 'Promenade vers la place', dest: 'Place STARNET' },
      { d: 18 * 3600 + 20 * 60, f: 19 * 3600, lieu: 'place', activite: 'Détente sur la place', dest: 'Place STARNET' },
      { d: 19 * 3600, f: 19 * 3600 + 20 * 60, trajet: ['place', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 19 * 3600 + 20 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
  {
    id: 'marc', nom: 'Marc', metier: 'Résident · lecteur de la place', genre: 'm', couleur: '#4fb58a', maison: 'immeuble',
    creneaux: [
      { d: 0, f: 9 * 3600 + 30 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 9 * 3600 + 30 * 60, f: 9 * 3600 + 45 * 60, trajet: ['immeuble', 'banc_place'], activite: 'Trajet vers la place', dest: 'Place STARNET' },
      { d: 9 * 3600 + 45 * 60, f: 10 * 3600 + 45 * 60, lieu: 'banc_place', activite: 'Lecture sur la place', dest: 'Place STARNET' },
      { d: 10 * 3600 + 45 * 60, f: 11 * 3600, trajet: ['banc_place', 'station'], activite: 'Trajet vers la station T1', dest: 'Station STARNET' },
      { d: 11 * 3600, f: 11 * 3600 + 10 * 60, lieu: 'station', activite: 'Attente du tram T1', dest: 'Station STARNET' },
      { d: 11 * 3600 + 10 * 60, f: 11 * 3600 + 25 * 60, trajet: ['station', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 11 * 3600 + 25 * 60, f: 12 * 3600, lieu: 'terrasse', activite: 'Café en terrasse', dest: 'Terrasse du café' },
      { d: 12 * 3600, f: 12 * 3600 + 15 * 60, trajet: ['terrasse', 'place'], activite: 'Trajet vers la place', dest: 'Place STARNET' },
      { d: 12 * 3600 + 15 * 60, f: 13 * 3600, lieu: 'place', activite: 'Promenade sur la place', dest: 'Place STARNET' },
      { d: 13 * 3600, f: 13 * 3600 + 15 * 60, trajet: ['place', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 13 * 3600 + 15 * 60, f: 16 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
      { d: 16 * 3600, f: 16 * 3600 + 20 * 60, trajet: ['immeuble', 'station'], activite: 'Trajet vers la station T1', dest: 'Station STARNET' },
      { d: 16 * 3600 + 20 * 60, f: 16 * 3600 + 30 * 60, lieu: 'station', activite: 'Attente du tram T1', dest: 'Station STARNET' },
      { d: 16 * 3600 + 30 * 60, f: 16 * 3600 + 45 * 60, trajet: ['station', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
      { d: 16 * 3600 + 45 * 60, f: 17 * 3600 + 30 * 60, lieu: 'terrasse', activite: 'Café en terrasse', dest: 'Terrasse du café' },
      { d: 17 * 3600 + 30 * 60, f: 17 * 3600 + 45 * 60, trajet: ['terrasse', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
      { d: 17 * 3600 + 45 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    ],
  },
]

// ── Utilitaires déterministes ───────────────────────────────────────────────

function trumanHash(a, b = 0, c = 0, d = 0) {
  let h = 2166136261 >>> 0
  for (const v of [a, b, c, d]) {
    h ^= Math.imul((v | 0) + 0x9e3779b9, 2654435761)
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
  }
  return (h >>> 0) / 4294967296
}

const trumanPad = n => String(n).padStart(2, '0')
function trumanHeureTexte(sec) {
  const s = ((sec % 86400) + 86400) % 86400
  return trumanPad(Math.floor(s / 3600)) + ':' + trumanPad(Math.floor((s % 3600) / 60))
}
const trumanCafeOuvert = simSecondes => simSecondes >= 7 * 3600 && simSecondes < 19 * 3600

function trumanSim(monde, now) {
  const ecoule = Math.max(0, now - monde.epoch)
  const abs = 36000 + ecoule / 1000
  const simSecondes = abs % 86400
  const jour = 1 + Math.floor(abs / 86400)
  const hhmm = trumanHeureTexte(simSecondes)
  return {
    now, ecoule, simSecondes, jour, hhmm,
    heure: Math.floor(simSecondes / 3600),
    ouvertCafe: trumanCafeOuvert(simSecondes),
    simTexte: `Jour ${jour} · ${hhmm} (simulé)`,
  }
}

// ── Tram T1 : rames, arrêts, capacité ───────────────────────────────────────

let __trumanTramSegments = null
function trumanTramSegments() {
  if (__trumanTramSegments) return __trumanTramSegments
  const segs = []
  const move = (fromS, toS, dir) => segs.push({ type: 'move', fromS, toS, dir, dur: Math.abs(toS - fromS) / TRUMAN_TRAM_VITESSE })
  const dwell = (stop, dir) => segs.push({ type: 'dwell', stop, dir, dur: TRUMAN_TRAM_DWELL })
  move(0, 26, 1); dwell(1, 1)
  move(26, 44, 1); dwell(2, 1)
  move(44, TRUMAN_TRAM_S_MAX, 1); dwell(3, 1)
  move(TRUMAN_TRAM_S_MAX, 44, -1); dwell(2, -1)
  move(44, 26, -1); dwell(1, -1)
  move(26, 0, -1); dwell(0, -1)
  let acc = 0
  for (const s of segs) { s.debut = acc; acc += s.dur }
  __trumanTramSegments = { segs, total: acc }
  return __trumanTramSegments
}

function trumanTramEchange(cycle, visite, stopIdx, onboard, actif) {
  if (stopIdx === 0) return { onboard: 0, refuses: 0, desc: onboard, embarques: 0, montes: 0 }
  const graine = cycle * 131 + visite * 17 + stopIdx * 7
  const montes = actif ? 2 + Math.round(trumanHash(graine, 1, stopIdx) * 10) : 0
  const desc = Math.min(onboard, Math.round(onboard * (0.12 + 0.25 * trumanHash(graine, 2, stopIdx))))
  const restants = onboard - desc
  const embarques = Math.max(0, Math.min(TRUMAN_TRAM_CAPACITE - restants, montes))
  return { onboard: restants + embarques, refuses: Math.max(0, montes - embarques), desc, embarques, montes }
}

function trumanTramEtat(simSecondes) {
  const { segs, total } = trumanTramSegments()
  const cycle = Math.floor(simSecondes / total)
  const t = simSecondes - cycle * total
  const heure = Math.floor(simSecondes / 3600)
  const actif = heure >= 6 && heure < 22
  let onboard = 0, refuses = 0, visite = 0
  let out = null
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    // Un échange n'a lieu qu'à l'arrivée de l'arrêt, une seule fois par visite.
    if (seg.type === 'dwell') {
      const ech = trumanTramEchange(cycle, visite, seg.stop, onboard, actif)
      onboard = ech.onboard
      refuses += ech.refuses
      visite++
    }
    if (out || t >= seg.debut + seg.dur) continue
    let s, dir, enArret, arretCourant
    if (seg.type === 'dwell') {
      s = TRUMAN_ARRETS_TRAM[seg.stop].s
      dir = seg.dir; enArret = true; arretCourant = TRUMAN_ARRETS_TRAM[seg.stop].nom
    } else {
      const k = (t - seg.debut) / seg.dur
      s = seg.fromS + (seg.toS - seg.fromS) * k
      dir = seg.dir; enArret = false; arretCourant = null
    }
    const suivant = segs.slice(i + 1).find(x => x.type === 'dwell')
    const prochainArret = suivant ? TRUMAN_ARRETS_TRAM[suivant.stop].nom : TRUMAN_ARRETS_TRAM[1].nom
    out = { s, dir, enArret, arretCourant, prochainArret, passagers: onboard, refuses }
    break
  }
  if (!out) out = { s: 0, dir: -1, enArret: true, arretCourant: TRUMAN_ARRETS_TRAM[0].nom, prochainArret: TRUMAN_ARRETS_TRAM[1].nom, passagers: onboard, refuses }
  return {
    x: TRUMAN_TRAM_X0 + out.s, z: 0, s: out.s, direction: out.dir, enArret: out.enArret, arretCourant: out.arretCourant,
    prochainArret: out.prochainArret, passagers: out.passagers, refuses: out.refuses,
    capacite: TRUMAN_TRAM_CAPACITE, enService: actif, tour: cycle, vitesse: TRUMAN_TRAM_VITESSE,
  }
}

function trumanTramCycleAbs(monde, now) {
  // Numéro de tour depuis le début de la simulation (époch), pas depuis minuit :
  // le tour k se termine à l'heure simulée (36000 + k * total) secondes.
  const { total } = trumanTramSegments()
  return Math.floor(Math.max(0, now - monde.epoch) / 1000 / total)
}

// ── Itinéraires des PNJ ─────────────────────────────────────────────────────

function trumanItineraire(da, vers, places = TRUMAN_PLACES) {
  const a = places[da], b = places[vers]
  if (!a || !b || da === vers) return [[a?.x ?? 0, a?.z ?? 0], [b?.x ?? 0, b?.z ?? 0]]
  const pts = [[a.x, a.z]]
  const nordA = a.z < 0, nordB = b.z < 0
  const za = nordA ? -6.4 : 6.4, zb = nordB ? -6.4 : 6.4
  pts.push([a.noeud[0], za])
  if (nordA !== nordB) {
    const croix = (a.noeud[0] < 0 && b.noeud[0] < 0) ? -10 : 8
    pts.push([croix, za], [croix, zb])
  }
  pts.push([b.noeud[0], zb], [b.x, b.z])
  const out = []
  for (const p of pts) {
    const last = out.at(-1)
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 0.05) out.push(p)
  }
  return out
}

function trumanPointSur(points, p) {
  if (!points.length) return { x: 0, z: 0, cap: 0 }
  const k = Math.max(0, Math.min(1, p))
  const lengths = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    lengths.push(d); total += d
  }
  if (total <= 0) return { x: points[0][0], z: points[0][1], cap: 0 }
  let cible = k * total
  for (let i = 1; i < points.length; i++) {
    const d = lengths[i - 1]
    if (cible <= d || i === points.length - 1) {
      const r = d > 0 ? Math.min(1, cible / d) : 0
      const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * r
      const z = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * r
      return { x, z, cap: Math.atan2(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) }
    }
    cible -= d
  }
  const last = points.at(-1)
  return { x: last[0], z: last[1], cap: 0 }
}

function trumanNpcEtat(npc, simSecondes, tramEtat, places = TRUMAN_PLACES) {
  const creneau = npc.creneaux.find(c => simSecondes >= c.d && simSecondes < c.f) || npc.creneaux.at(-1)
  const base = {
    id: npc.id, nom: npc.nom, metier: npc.metier, genre: npc.genre, couleur: npc.couleur, nouveau: !!npc.nouveau,
    nature: 'simule', activite: creneau.activite, dest: creneau.dest || '',
    horaire: npc.creneaux.filter(c => !c.repos).map(c => ({
      debut: trumanHeureTexte(c.d), fin: trumanHeureTexte(c.f), activite: c.activite,
    })),
  }
  if (creneau.trajet) {
    const points = trumanItineraire(creneau.trajet[0], creneau.trajet[1], places)
    const p = (simSecondes - creneau.d) / Math.max(1, creneau.f - creneau.d)
    const pos = trumanPointSur(points, p)
    const arr = places[creneau.trajet[1]]
    return {
      ...base, interieur: null, visible: true, piece: null,
      x: +pos.x.toFixed(2), z: +pos.z.toFixed(2), cap: +pos.cap.toFixed(3),
      trajet: { points, debut: creneau.d, fin: creneau.f, simRef: simSecondes },
      lieu: { id: creneau.trajet[1], label: arr.label },
    }
  }
  if (creneau.lieu === 'tram') {
    return {
      ...base, interieur: null, visible: true, piece: 'tram', x: +tramEtat.x.toFixed(2), z: 0,
      cap: tramEtat.direction > 0 ? Math.PI / 2 : -Math.PI / 2, trajet: null,
      lieu: { id: 'tram', label: 'Tram T1 · ' + (tramEtat.arretCourant || tramEtat.prochainArret) },
    }
  }
  if (creneau.repos) {
    const pl = places[creneau.repos]
    return { ...base, interieur: pl.interieur, visible: false, piece: creneau.piece || null, x: pl.x, z: pl.z, cap: 0, trajet: null, lieu: { id: creneau.repos, label: pl.label } }
  }
  const pl = places[creneau.lieu]
  return {
    ...base, interieur: pl.interieur || null, visible: !pl.interieur, piece: creneau.piece || null,
    x: pl.x, z: pl.z, cap: 0, trajet: null, lieu: { id: creneau.lieu, label: pl.label },
  }
}

// ── Café : stock, file, revenus virtuels ────────────────────────────────────

function trumanCafeServir(monde) {
  const cafe = monde.cafe
  if (cafe.stock > 0) {
    cafe.stock--
    cafe.servis++
    cafe.revenus = Math.round((cafe.revenus + TRUMAN_PRIX_REPAS) * 100) / 100
    return { servi: true, stock: cafe.stock, prix: TRUMAN_PRIX_REPAS }
  }
  cafe.file++
  cafe.attentes++
  return { servi: false, attente: true, stock: cafe.stock, file: cafe.file, prix: TRUMAN_PRIX_REPAS }
}

// ── Journal d'événements (réel, simulé, représentation) ─────────────────────

async function trumanEvent(db, ev) {
  try {
    await sql(db,
      'INSERT OR IGNORE INTO truman_evenements(at,sim_secondes,type,nature,acteur,texte,ref,cle,meta) VALUES(?,?,?,?,?,?,?,?,?)',
      ev.at, ev.simSecondes ?? null, ev.type, ev.nature, ev.acteur ?? null, ev.texte, ev.ref ?? null, ev.cle ?? null, ev.meta ? JSON.stringify(ev.meta) : null).run()
  } catch {}
}

function trumanEtatParDefaut(now) {
  return {
    version: 1,
    epoch: now,
    cafe: {
      stock: TRUMAN_STOCK_INITIAL, stockMax: TRUMAN_STOCK_MAX, file: 0, servis: 0, attentes: 0,
      revenus: 0, dernierAuto: now, dernierReappro: now, dernierService: null,
    },
    tram: { dernierTour: null },
    chantier: {
      statut: 'disponible', budget: TRUMAN_BUDGET_INITIAL, cout: TRUMAN_COUT_CHANTIER,
      reseau: TRUMAN_RESEAU_INITIAL, reseauRequis: TRUMAN_RESEAU_REQUIS, extensionCout: TRUMAN_COUT_RESEAU,
      debut: null, fin: null, phasesEmises: 0, capaciteAjoutee: false, raison: null,
    },
    reel: { dernierExec: 0 },
    economie: { dernierPaye: null, derniereReprise: 0, dernierCycle: null, cycles: 0, impayes: 0, dernierImpaye: null, absents: {} },
    postes: null, residents: null,
  }
}

async function trumanLireMonde(db, now) {
  const row = await sql(db, "SELECT valeur FROM truman_state WHERE cle='monde'").first()
  let monde = null
  if (row?.valeur) { try { monde = JSON.parse(row.valeur) } catch { monde = null } }
  if (!monde || typeof monde !== 'object' || !monde.epoch) {
    monde = trumanEtatParDefaut(now)
    await trumanEcrireMonde(db, monde, now)
  }
  // Compatibilité douce avec un état plus ancien.
  const def = trumanEtatParDefaut(monde.epoch)
  for (const k of Object.keys(def)) if (monde[k] == null) monde[k] = def[k]
  for (const k of Object.keys(def.cafe)) if (monde.cafe[k] == null) monde.cafe[k] = def.cafe[k]
  for (const k of Object.keys(def.chantier)) if (monde.chantier[k] == null) monde.chantier[k] = def.chantier[k]
  for (const k of Object.keys(def.tram)) if (monde.tram[k] == null) monde.tram[k] = def.tram[k]
  for (const k of Object.keys(def.reel)) if (monde.reel[k] == null) monde.reel[k] = def.reel[k]
  for (const k of Object.keys(def.economie)) if (monde.economie[k] == null) monde.economie[k] = def.economie[k]
  if (monde.economie.absents == null || typeof monde.economie.absents !== 'object') monde.economie.absents = {}
  return monde
}

async function trumanEcrireMonde(db, monde, now) {
  await sql(db, "INSERT INTO truman_state(cle,valeur,maj) VALUES('monde',?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur,maj=excluded.maj",
    JSON.stringify(monde), now).run()
}

// ── Miroir des exécutions réelles dans le journal ───────────────────────────

function trumanActiviteExec(e) {
  const outil = String(e.tool || e.kind || '').toLowerCase()
  if (outil.includes('edict') || e.kind === 'lot' || e.kind === 'ordre') return 'travail sur une ordonnance au bureau d’équipe'
  if (e.kind === 'chat' || outil.includes('chat')) return 'échange au poste de travail'
  if (['ckan', 'istat', 'annuaire', 'mcp', 'observations', 'documents', 'connecteurs'].some(x => outil.includes(x))) return 'consultation des sources au poste'
  return 'travail au poste'
}

async function trumanMiroirExecutions(db, monde, rows) {
  if (!rows.length) return
  const persRows = (await sql(db, 'SELECT id,data FROM ville_personnages').all()).results
  const noms = new Map()
  for (const r of persRows) { try { const d = JSON.parse(r.data || '{}'); noms.set(r.id, d.name || r.id) } catch { noms.set(r.id, r.id) } }
  for (const r of rows) {
    const nom = noms.get(r.personnage) || r.personnage
    const simR = trumanSim(monde, r.at || Date.now())
    const etat = r.ok ? 'réussie' : 'en échec'
    const cout = r.cout != null ? ` · ${r.cout} ₳` : ''
    const plafond = r.budget_bloque ? ' · plafond dépassé (information)' : ''
    await trumanEvent(db, {
      at: r.at || Date.now(), simSecondes: simR.simSecondes, type: 'execution', nature: 'reel', acteur: r.personnage,
      texte: `${nom} · exécution ${r.tool || r.kind} ${etat}${cout}${plafond} · ${r.ms ?? '—'} ms`,
      ref: 'exec:' + r.id, cle: 'exec:' + r.id,
      meta: { id: r.id, personnage: r.personnage, kind: r.kind, tool: r.tool, ok: Boolean(r.ok), ms: r.ms, cout: r.cout ?? null, budgetBloque: Boolean(r.budget_bloque), sortie: String(r.output || '').slice(0, 400) },
    })
    await trumanEvent(db, {
      at: r.at || Date.now(), simSecondes: simR.simSecondes, type: 'avatar.activite', nature: 'representation', acteur: r.personnage,
      texte: `${nom} est représenté au siège : ${trumanActiviteExec(r)} (représentation d’une exécution réelle n°${r.id}${r.ok ? '' : ' en échec'})`,
      ref: 'exec:' + r.id, cle: 'rep:exec:' + r.id,
      meta: { execution: r.id, activite: trumanActiviteExec(r) },
    })
  }
}

// ── Garde-fou anti-double simulation : un seul propriétaire à la fois ────────
// Verrou atomique daté dans truman_state (bail 60 s) + drapeau en mémoire par processus.
// Un second conteneur ou un redémarrage ne fait pas tourner la simulation en double.

function trumanProprietaire() {
  if (!globalThis.__trumanProprietaire) {
    const proc = globalThis.process || {}
    globalThis.__trumanProprietaire = `${proc.pid || 0}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  }
  return globalThis.__trumanProprietaire
}

async function trumanVerrouAcquerir(db, now) {
  const owner = trumanProprietaire()
  const valeur = `${now + TRUMAN_VERROU_BAIL_MS}#${owner}`
  try {
    await sql(db, "INSERT OR IGNORE INTO truman_state(cle,valeur,maj) VALUES('verrou',?,?)", valeur, now).run()
    const r = await sql(db, "UPDATE truman_state SET valeur=?,maj=? WHERE cle='verrou' AND (maj=0 OR maj < ? OR valeur LIKE ?)",
      valeur, now, now - TRUMAN_VERROU_BAIL_MS, '%#' + owner).run()
    const changes = Number(r?.meta?.changes ?? r?.changes ?? 0)
    return changes > 0 ? { owner, valeur } : null
  } catch { return null }
}
async function trumanVerrouLiberer(db, verrou) {
  if (!verrou) return
  try { await sql(db, "UPDATE truman_state SET maj=0,valeur='' WHERE cle='verrou' AND valeur=?", verrou.valeur).run() } catch {}
}

// ── Pont réel → économie du jeu : chaque exécution réelle réussie est payée ──
// Trois écritures équilibrées par exécution (circuit « pont_reel ») :
//   production facturée (simulée) +S · salaire simulé agent +S · caisse −S.
// Le salaire crédite l'enveloppe de l'agent et celle de son bureau pour la journée simulée.

function trumanModeleExec(r) {
  if (!r) return null
  let input = r.input
  try { input = typeof input === 'string' ? JSON.parse(input || '{}') : (input || {}) } catch { input = {} }
  const m = input?.modele
  if (typeof m === 'string' && m.trim()) return m.trim().slice(0, 80)
  if (r.kind === 'modele' && r.tool && r.tool !== 'auto') return String(r.tool).slice(0, 80)
  return null
}

async function villeEconomiePayerTravail(db, exec, { maintenant = null } = {}) {
  if (!exec || Number(exec.ok) !== 1 || Number(exec.budget_bloque) === 1 || !exec.personnage) return null
  const id = Number(exec.id)
  if (!Number.isFinite(id) || id <= 0) return null
  let regles = { salaireExecution: 2 }
  try { if (typeof villeBudgetRegles === 'function') regles = await villeBudgetRegles(db) } catch {}
  const montant = Math.max(0, Number(regles.salaireExecution ?? 2) || 0)
  if (montant <= 0) return null
  const at = Number(exec.at) || Date.now()
  const monde = await trumanLireMonde(db, maintenant ?? at)
  const sim = trumanSim(monde, at)
  const bureau = exec.bureau || (typeof villeBudgetBureauAgent === 'function' ? await villeBudgetBureauAgent(db, exec.personnage) : null)
  const modele = trumanModeleExec(exec)
  const compteAgent = 'agent:' + exec.personnage
  const action = `${exec.kind || 'execution'}${exec.tool ? ' · ' + exec.tool : ''}`
  const traceModele = modele ? `modèle ${modele}` : 'modèle non tracé (exécution sans appel de modèle)'
  const libelleProd = `Production réelle facturée (simulée) · exécution n°${id} · ${exec.personnage} · ${action} · ${traceModele}`
  const libelleSalaire = `Salaire simulé pour travail réel · exécution n°${id} · ${exec.personnage} · ${action} · ${traceModele}`
  const meta = JSON.stringify({
    execution: id, personnage: exec.personnage, bureau: bureau || null, kind: exec.kind || null, tool: exec.tool || null,
    modele, at, at_iso: new Date(at).toISOString(), sim_jour: sim.jour, sim_heure: sim.hhmm, sortie: String(exec.output || '').slice(0, 160),
  })
  const lignes = [
    { cle: `pont:exec:${id}:valeur`, compte: 'travail_reel', categorie: 'revenu_travail_reel', montant: -montant, libelle: libelleProd },
    { cle: `pont:exec:${id}:production`, compte: 'starnet:production', categorie: 'revenu_travail_reel', montant, libelle: libelleProd },
    { cle: `pont:exec:${id}:salaire`, compte: compteAgent, categorie: 'salaire_reel', montant, libelle: libelleSalaire },
    { cle: `pont:exec:${id}:caisse`, compte: 'starnet:production', categorie: 'salaire_reel', montant: -montant, libelle: libelleSalaire },
  ]
  let paye = false
  for (const l of lignes) {
    try {
      const r = await sql(db, `INSERT OR IGNORE INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,ref,execution_id,modele,meta,cle)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        at, sim.jour, sim.simSecondes, 'pont_reel', l.compte, l.categorie, l.libelle, l.montant, 'exec:' + id, id, modele, meta, l.cle).run()
      if (Number(r?.meta?.changes ?? r?.changes ?? 0) > 0) paye = true
    } catch { /* base ancienne sans tableau : rien n'est inventé */ }
  }
  return paye ? { montant, modele, compteAgent, bureau } : null
}

// Rattrapage idempotent des exécutions enregistrées directement en SQL (hors budget.js).
async function trumanPontReel(db, monde, now) {
  let modifie = false
  try {
    const maxRow = await sql(db, 'SELECT MAX(id) m FROM ville_executions').first()
    const maxId = Number(maxRow?.m || 0)
    const eco = monde.economie
    if (eco.dernierPaye == null) { eco.dernierPaye = maxId; modifie = true }
    if (maxId > eco.dernierPaye) {
      const rows = (await sql(db, 'SELECT id,personnage,kind,tool,input,output,ok,at,ms,bureau,cout,budget_bloque FROM ville_executions WHERE id > ? AND ok=1 AND budget_bloque=0 AND personnage IS NOT NULL ORDER BY id ASC LIMIT 120', eco.dernierPaye).all()).results
      for (const r of rows) await villeEconomiePayerTravail(db, r, { maintenant: now })
      eco.dernierPaye = Math.max(eco.dernierPaye, rows.length ? rows.at(-1).id : maxId)
      modifie = true
    }
  } catch {}
  return modifie
}

// Reprise réelle : une tâche bloquée pour cause de plafond/budget est rouverte dès que le
// budget de son agent et de son bureau est de nouveau disponible (journée simulée + revenus).
async function trumanEconomieReprises(db, monde, now) {
  let rouverts = 0
  let details = [], approuvees = 0, missions = 0
  try {
    if (typeof villeBacklogReprisesBudget === 'function') {
      const r = await villeBacklogReprisesBudget(db, { at: now })
      rouverts = r.rouverts || 0
      details = r.details || []
    }
    if (typeof villeOrgBudgetDebloquer === 'function') {
      const o = await villeOrgBudgetDebloquer(db, now).catch(() => null)
      approuvees = o?.approbations || 0
      missions = o?.missions || 0
    }
  } catch {}
  if (rouverts > 0 || approuvees > 0 || missions > 0) {
    const sim = trumanSim(monde, now)
    await trumanEvent(db, {
      at: now, simSecondes: sim.simSecondes, type: 'economie.reprise', nature: 'simule', acteur: 'economie',
      texte: `Budget compteur : ${rouverts} tâche(s) rouverte(s) sans blocage, ${approuvees} approbation(s) clôturée(s), ${missions} mission(s) relancée(s) — la production continue`,
      cle: 'reprise:' + now, meta: { rouverts, ids: details.slice(0, 30), approbations: approuvees, missions },
    })
  }
  return rouverts
}

// ── Phase 2 · Ville autonome : ménages, postes, économie en circuit fermé ──

const trumanRound2 = n => Math.round((Number(n) || 0) * 100) / 100

function trumanCompteLabel(compte, menages = null) {
  const c = String(compte || '')
  if (c.startsWith('menage:')) {
    const id = c.slice(7)
    const m = (menages || []).find(x => x.id === id)
    return m?.nom || (id === 'lina' ? 'Lina' : id === 'nora' ? 'Nora' : id === 'sam' ? 'Sam' : id === 'theo' ? 'Théo' : id === 'ines' ? 'Inès' : id === 'marc' ? 'Marc' : id)
  }
  return ({ cafe: 'Café Le Comptoir', boutique: 'Maison Lumen', bailleur: 'Bailleur Les Verrières', starnet: 'STARNET', 'starnet:production': 'STARNET · caisse de production réelle (travail des agents)', ville: 'Ville · mairie et régie' })[c] || c
}

// Dotation quotidienne du siège STARNET au travail réel : la caisse de production réelle du
// quartier (alimentée à chaque cycle par la dotation publique) verse une part à chaque agent
// actif via le pont réel. L'écriture est idempotente par journée simulée.
async function trumanDotationAgentsReels(db, monde, t, sim) {
  const eco = monde.economie
  const cyclesParJour = Math.round(86400000 / TRUMAN_ECO_CYCLE_MS)
  const total = trumanRound2(TRUMAN_ECO.dotationTravailReel * cyclesParJour)
  const chars = await getPersonnages(db).catch(() => [])
  const actifs = (chars || []).filter(c => c && c.id && c.retire !== true && c.actif !== false)
  const n = actifs.length
  eco.dernierJourDotation = sim.jour
  if (total <= 0 || !n) return 0
  const part = Math.floor((total / n) * 100) / 100
  if (part <= 0) return 0
  const totalPaye = trumanRound2(part * n)
  const meta = JSON.stringify({ jour: sim.jour, agents: n, part, total: totalPaye, source: 'starnet:production' })
  const libelle = `Dotation du siège STARNET · travail réel · jour ${sim.jour} · ${part.toFixed(2)} ₳ par agent actif (${n} agents)`
  let ecrites = 0
  for (const c of actifs) {
    const r = await sql(db, `INSERT OR IGNORE INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,ref,modele,meta,cle)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      t, sim.jour, sim.simSecondes, 'pont_reel', 'agent:' + c.id, 'dotation_reelle', libelle, part, 'dotation:jour:' + sim.jour, null, meta, `dotation:jour:${sim.jour}:agent:${c.id}`).run()
    ecrites += Number(r?.meta?.changes ?? r?.changes ?? 0)
  }
  if (ecrites > 0) {
    await sql(db, `INSERT OR IGNORE INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,ref,modele,meta,cle)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      t, sim.jour, sim.simSecondes, 'pont_reel', 'starnet:production', 'dotation_reelle', `Sortie de la caisse de production réelle · dotation jour ${sim.jour} (${n} agents)`, -totalPaye, 'dotation:jour:' + sim.jour, null, meta, `dotation:jour:${sim.jour}:caisse`).run()
    await trumanEvent(db, {
      at: t, simSecondes: sim.simSecondes, type: 'economie.dotation_reel', nature: 'simule', acteur: 'starnet',
      texte: `Dotation du siège STARNET au travail réel · jour ${sim.jour} : ${totalPaye.toFixed(2).replace('.', ',')} ₳ versés depuis la caisse de production du quartier à ${n} agents actifs (${part.toFixed(2).replace('.', ',')} ₳ chacun)`,
      cle: `dotation:reel:${sim.jour}`, meta: { jour: sim.jour, agents: n, part, total: totalPaye, table: 'ville_economie', circuit: 'pont_reel', categorie: 'dotation_reelle' },
    })
  }
  return ecrites
}

function trumanMenages(monde) {
  const base = TRUMAN_NPCS.map(n => ({ id: n.id, nom: n.nom, genre: n.genre, couleur: n.couleur, maison: n.maison }))
  const res = (monde.residents || []).map(r => ({ id: r.id, nom: r.nom, genre: r.genre, couleur: r.couleur, maison: 'immeuble', nouveau: true, posteId: r.posteId }))
  return [...base, ...res]
}

function trumanPostesAnnexeCreer(monde, t) {
  if (!monde.postes) monde.postes = []
  if (monde.postes.some(p => p.source === 'annexe')) return 0
  TRUMAN_ANNEXE_ROLES.forEach((titre, i) => {
    monde.postes.push({
      id: 'annexe-' + (i + 1), titre, employeur: 'starnet', lieu: 'terrain', debut: 8 * 3600, fin: 17 * 3600,
      salaire: TRUMAN_ECO.salaireAnnexe, occupePar: null, depuis: null, source: 'annexe', cree: t,
    })
  })
  return TRUMAN_ANNEXE_ROLES.length
}

function trumanResidentCreneaux(poste) {
  const titre = poste?.titre || 'Annexe'
  return [
    { d: 0, f: 7 * 3600 + 30 * 60, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
    { d: 7 * 3600 + 30 * 60, f: 7 * 3600 + 50 * 60, trajet: ['immeuble', 'terrain'], activite: 'Trajet vers l’Annexe STARNET', dest: 'Annexe STARNET' },
    { d: 7 * 3600 + 50 * 60, f: 12 * 3600, lieu: 'terrain', activite: `Travail à l’Annexe · ${titre}`, dest: 'Annexe STARNET' },
    { d: 12 * 3600, f: 12 * 3600 + 15 * 60, trajet: ['terrain', 'terrasse'], activite: 'Trajet vers le café', dest: 'Café Le Comptoir' },
    { d: 12 * 3600 + 15 * 60, f: 12 * 3600 + 45 * 60, lieu: 'terrasse', activite: 'Pause déjeuner au café', dest: 'Terrasse du café' },
    { d: 12 * 3600 + 45 * 60, f: 13 * 3600, trajet: ['terrasse', 'terrain'], activite: 'Retour à l’Annexe', dest: 'Annexe STARNET' },
    { d: 13 * 3600, f: 17 * 3600, lieu: 'terrain', activite: `Travail à l’Annexe · ${titre}`, dest: 'Annexe STARNET' },
    { d: 17 * 3600, f: 17 * 3600 + 20 * 60, trajet: ['terrain', 'immeuble'], activite: 'Retour au domicile', dest: 'Immeuble Les Verrières' },
    { d: 17 * 3600 + 20 * 60, f: 24 * 3600, repos: 'immeuble', activite: 'Repos à domicile', dest: 'Domicile' },
  ]
}

function trumanNpcListe(monde) {
  const out = TRUMAN_NPCS.map(n => ({ ...n, nouveau: false }))
  for (const r of monde.residents || []) {
    const p = (monde.postes || []).find(x => x.id === r.posteId)
    out.push({
      id: r.id, nom: r.nom, genre: r.genre, couleur: r.couleur, maison: 'immeuble', nouveau: true,
      metier: p?.titre || 'Habitant de l’Annexe', creneaux: trumanResidentCreneaux(p),
    })
  }
  return out
}

function trumanPlacesVue(monde) {
  if (monde.chantier?.statut !== 'livre') return TRUMAN_PLACES
  return { ...TRUMAN_PLACES, terrain: { ...TRUMAN_PLACES.terrain, label: 'Annexe STARNET' } }
}

async function trumanEcoEcriture(db, { at, simJour = null, simSecondes = null, compte, categorie, libelle, montant, ref = null, meta = null, cle }) {
  try {
    const r = await sql(db, `INSERT OR IGNORE INTO ville_economie(at,sim_jour,sim_secondes,circuit,compte,categorie,libelle,montant,ref,meta,cle)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, at, simJour, simSecondes, 'quartier', compte, categorie, libelle, trumanRound2(montant), ref, meta ? JSON.stringify(meta) : null, cle).run()
    return Number(r?.meta?.changes ?? r?.changes ?? 0) > 0
  } catch { return false }
}

async function trumanEcoSolde(db, compte) {
  try {
    const row = await sql(db, "SELECT COALESCE(SUM(montant),0) s FROM ville_economie WHERE circuit='quartier' AND compte=?", compte).first()
    return trumanRound2(row?.s)
  } catch { return 0 }
}

// Assure l'état Phase 2 : postes initiaux, résidents, dotations d'ouverture (idempotent), horloge économique.
async function trumanEcoAssurer(db, monde, now) {
  let modifie = false
  if (!Array.isArray(monde.postes)) {
    monde.postes = TRUMAN_POSTES_INITIAUX.map(p => ({ ...p, depuis: monde.epoch, cree: monde.epoch }))
    modifie = true
  }
  if (!Array.isArray(monde.residents)) { monde.residents = []; modifie = true }
  if (monde.economie.dernierCycle == null) { monde.economie.dernierCycle = now; modifie = true }
  // Dotations d'ouverture, une seule fois par compte (clé unique).
  const sim0 = trumanSim(monde, monde.epoch)
  for (const [compte, montant] of Object.entries(TRUMAN_ECO.dotation)) {
    await trumanEcoEcriture(db, {
      at: monde.epoch, simJour: sim0.jour, simSecondes: sim0.simSecondes, compte, categorie: 'dotation',
      libelle: `Dotation simulée d'ouverture · ${trumanCompteLabel(compte)}`, montant, cle: `dotation:${compte}`, ref: 'dotation',
    })
  }
  return modifie
}

async function trumanEcoTransfert(db, ctx, { de, vers, montant, categorie, libelle, cle, meta = {} }) {
  const m = trumanRound2(montant)
  if (!(m > 0)) return { ok: false, cause: 'montant nul' }
  const soldeDe = ctx.soldes.has(de) ? ctx.soldes.get(de) : await trumanEcoSolde(db, de)
  if (soldeDe + 1e-9 < m) {
    return { ok: false, cause: `budget insuffisant : ${trumanCompteLabel(de, ctx.menages)} a ${soldeDe.toFixed(2)} ₳ < ${m.toFixed(2)} ₳`, solde: soldeDe }
  }
  const texte = `${libelle} · ${trumanCompteLabel(de, ctx.menages)} → ${trumanCompteLabel(vers, ctx.menages)}`
  const base = { at: ctx.at, simJour: ctx.sim.jour, simSecondes: ctx.sim.simSecondes }
  const metaT = { de, vers, cycle: ctx.cycleNum, ...meta }
  const d = await trumanEcoEcriture(db, { ...base, compte: de, categorie, libelle: texte, montant: -m, cle: `${cle}:debit`, meta: metaT })
  if (!d) return { ok: true, deja: true }
  await trumanEcoEcriture(db, { ...base, compte: vers, categorie, libelle: texte, montant: m, cle: `${cle}:credit`, meta: metaT })
  ctx.soldes.set(de, trumanRound2(soldeDe - m))
  const soldeVers = ctx.soldes.has(vers) ? ctx.soldes.get(vers) : await trumanEcoSolde(db, vers)
  ctx.soldes.set(vers, trumanRound2(soldeVers + m))
  ctx.flux++
  ctx.totaux[categorie] = trumanRound2((ctx.totaux[categorie] || 0) + m)
  return { ok: true }
}

async function trumanEcoImpaye(db, ctx, { compte, type, cause, meta = {} }) {
  ctx.impayes++
  ctx.dernierImpaye = { at: ctx.at, type, compte, cause: String(cause).slice(0, 220), cycle: ctx.cycleNum }
  await trumanEcoEcriture(db, { at: ctx.at, simJour: ctx.sim.jour, simSecondes: ctx.sim.simSecondes, compte: compte || 'impaye', categorie: 'impaye', libelle: `${type} · ${cause}`, montant: 0, cle: `impaye:${ctx.cycleNum}:${type}:${compte || 'x'}`, meta: { ...meta, type, cause } }).catch(() => null)
  await trumanEvent(db, {
    at: ctx.at, simSecondes: ctx.sim.simSecondes, type: 'eco.impaye', nature: 'simule', acteur: 'economie',
    texte: `${type} · ${cause}`, cle: `impaye:${ctx.cycleNum}:${type}:${compte || 'x'}`,
    meta: { ...meta, type, compte: compte || null, cause, cycle: ctx.cycleNum },
  })
}

function trumanHoraireActif(poste, simSecondes) {
  return simSecondes >= poste.debut && simSecondes < poste.fin
}

async function trumanCycleEconomique(db, monde, t) {
  const eco = monde.economie
  const sim = trumanSim(monde, t)
  const menages = trumanMenages(monde)
  const cycleNum = (eco.cycles || 0) + 1
  const ctx = { at: t, sim, cycleNum, menages, soldes: new Map(), flux: 0, impayes: 0, totaux: {}, dernierImpaye: null }
  const payer = async ({ de, vers, montant, categorie, libelle, cle, typeImpaye, compteImpaye = de, meta = {} }) => {
    const r = await trumanEcoTransfert(db, ctx, { de, vers, montant, categorie, libelle, cle, meta })
    if (!r.ok) await trumanEcoImpaye(db, ctx, { compte: compteImpaye, type: typeImpaye || libelle, cause: r.cause, meta })
    return r
  }
  // 1. Dotation publique de STARNET : services numériques + postes de l'annexe pourvus (versée avant les salaires).
  const annexePourvus = (monde.postes || []).filter(p => p.source === 'annexe' && p.occupePar).length
  const dotation = trumanRound2(TRUMAN_ECO.dotationStarnetBase + annexePourvus * TRUMAN_ECO.dotationStarnetPosteAnnexe + TRUMAN_ECO.dotationTravailReel)
  if (dotation > 0) await payer({ de: 'ville', vers: 'starnet', montant: dotation, categorie: 'dotation_service', libelle: `Dotation services numériques${annexePourvus ? ` + annexe (${annexePourvus} poste(s))` : ''} + travail réel des agents (${TRUMAN_ECO.dotationTravailReel.toFixed(2)} ₳)`, cle: `eco:${cycleNum}:dotation-starnet`, typeImpaye: 'Dotation impayée' })
  // 1 bis. Le siège STARNET verse la dotation de travail réel à sa caisse de production réelle :
  // la dépense sort du compte STARNET du quartier, le pont réel la répartit ensuite sur les agents.
  if (TRUMAN_ECO.dotationTravailReel > 0) await payer({ de: 'starnet', vers: 'starnet:production', montant: TRUMAN_ECO.dotationTravailReel, categorie: 'dotation_travail_reel', libelle: 'Dotation du siège STARNET au travail réel des agents (caisse de production)', cle: `eco:${cycleNum}:dotation-travail-reel`, typeImpaye: 'Dotation travail réel impayée' })
  // 2. Salaires lissés : chaque poste pourvu est payé à chaque cycle ; un impayé rend l'employé absent de son service.
  for (const poste of monde.postes || []) {
    if (!poste.occupePar) continue
    const compte = 'menage:' + poste.occupePar
    const libelle = `Salaire · ${poste.titre}`
    const r = await trumanEcoTransfert(db, ctx, { de: poste.employeur, vers: compte, montant: poste.salaire, categorie: 'salaire', libelle, cle: `eco:${cycleNum}:salaire:${poste.id}:${poste.occupePar}` })
    if (r.ok && !r.deja) {
      if (eco.absents?.[poste.occupePar]) {
        const nom = menages.find(m => m.id === poste.occupePar)?.nom || poste.occupePar
        delete eco.absents[poste.occupePar]
        await trumanEvent(db, { at: t, simSecondes: sim.simSecondes, type: 'service.retour', nature: 'simule', acteur: poste.occupePar, texte: `${nom} de retour à son poste (${poste.titre}) : salaire payé par ${trumanCompteLabel(poste.employeur, menages)}`, cle: `retour:${cycleNum}:${poste.occupePar}` })
      }
    } else if (!r.ok) {
      const nom = menages.find(m => m.id === poste.occupePar)?.nom || poste.occupePar
      eco.absents = eco.absents || {}
      if (!eco.absents[poste.occupePar]) {
        eco.absents[poste.occupePar] = { depuis: t, cause: `salaire impayé (${r.cause})` }
        await trumanEvent(db, { at: t, simSecondes: sim.simSecondes, type: 'service.absence', nature: 'simule', acteur: poste.occupePar, texte: `${nom} absente de son poste (${poste.titre}) : ${eco.absents[poste.occupePar].cause}`, cle: `absence:${cycleNum}:${poste.occupePar}`, meta: { poste: poste.id, cause: eco.absents[poste.occupePar].cause } })
      }
      await trumanEcoImpaye(db, ctx, { compte: poste.employeur, type: 'Salaire impayé', cause: `${poste.titre} · ${r.cause}`, meta: { poste: poste.id, employe: poste.occupePar } })
    }
  }
  // 3. Pension simulée de Marc (résident sans emploi).
  if (!(monde.postes || []).some(p => p.occupePar === 'marc')) {
    await payer({ de: 'ville', vers: 'menage:marc', montant: TRUMAN_ECO.pensionMarc, categorie: 'pension', libelle: 'Pension simulée (résident sans emploi)', cle: `eco:${cycleNum}:pension:marc`, typeImpaye: 'Pension impayée' })
  }
  // 4. Loyers : ménages + commerces + siège, avec taxe communale simulée.
  const loyers = [
    ...menages.map(m => ({ de: 'menage:' + m.id, montant: TRUMAN_ECO.loyerMenage, cle: 'menage:' + m.id })),
    { de: 'cafe', montant: TRUMAN_ECO.loyerCafe, cle: 'cafe' },
    { de: 'boutique', montant: TRUMAN_ECO.loyerBoutique, cle: 'boutique' },
    { de: 'starnet', montant: TRUMAN_ECO.loyerStarnet, cle: 'starnet' },
  ]
  for (const l of loyers) {
    const partBailleur = trumanRound2(l.montant * (1 - TRUMAN_ECO.taxeLoyer))
    const partVille = trumanRound2(l.montant - partBailleur)
    const solde = ctx.soldes.has(l.de) ? ctx.soldes.get(l.de) : await trumanEcoSolde(db, l.de)
    if (solde + 1e-9 < l.montant) {
      await trumanEcoImpaye(db, ctx, { compte: l.de, type: 'Loyer impayé', cause: `budget insuffisant : ${trumanCompteLabel(l.de, menages)} a ${solde.toFixed(2)} ₳ < ${l.montant.toFixed(2)} ₳ de loyer`, meta: { loyer: l.montant } })
      continue
    }
    await trumanEcoTransfert(db, ctx, { de: l.de, vers: 'bailleur', montant: partBailleur, categorie: 'loyer', libelle: 'Loyer simulé', cle: `eco:${cycleNum}:loyer:${l.cle}:bailleur` })
    await trumanEcoTransfert(db, ctx, { de: l.de, vers: 'ville', montant: partVille, categorie: 'taxe_loyer', libelle: 'Taxe simulée sur loyer', cle: `eco:${cycleNum}:loyer:${l.cle}:ville` })
  }
  // 5. Achats à la Maison Lumen (si ouverte et Inès présente).
  const boutiqueOuverte = sim.simSecondes >= 8.5 * 3600 && sim.simSecondes < 18 * 3600 && !eco.absents?.ines
  if (boutiqueOuverte) {
    const tva = trumanRound2(TRUMAN_ECO.achatBoutique * TRUMAN_ECO.tvaBoutique)
    const net = trumanRound2(TRUMAN_ECO.achatBoutique - tva)
    for (const m of menages) {
      const de = 'menage:' + m.id
      const solde = ctx.soldes.has(de) ? ctx.soldes.get(de) : await trumanEcoSolde(db, de)
      if (solde + 1e-9 < TRUMAN_ECO.achatBoutique) {
        await trumanEcoImpaye(db, ctx, { compte: de, type: 'Achat non réalisé', cause: `budget insuffisant : ${m.nom} a ${solde.toFixed(2)} ₳ < ${TRUMAN_ECO.achatBoutique.toFixed(2)} ₳ pour un achat à la Maison Lumen` })
        continue
      }
      await trumanEcoTransfert(db, ctx, { de, vers: 'boutique', montant: net, categorie: 'achat', libelle: 'Achat simulé Maison Lumen', cle: `eco:${cycleNum}:achat:${m.id}:boutique` })
      await trumanEcoTransfert(db, ctx, { de, vers: 'ville', montant: tva, categorie: 'tva_achat', libelle: 'TVA simulée sur achat', cle: `eco:${cycleNum}:achat:${m.id}:ville` })
    }
  }
  // 6. Impôts locaux des ménages + titre de transport (si le tram circule).
  const tramEnService = sim.simSecondes >= 6 * 3600 && sim.simSecondes < 22 * 3600 && !eco.absents?.lina
  for (const m of menages) {
    const de = 'menage:' + m.id
    await payer({ de, vers: 'ville', montant: TRUMAN_ECO.impotLocalMenage, categorie: 'impot_local', libelle: 'Contribution locale simulée', cle: `eco:${cycleNum}:impot:${m.id}`, typeImpaye: 'Impôt local impayé' })
    if (tramEnService) await payer({ de, vers: 'ville', montant: TRUMAN_ECO.transport, categorie: 'transport', libelle: 'Titre de transport T1 simulé', cle: `eco:${cycleNum}:transport:${m.id}`, typeImpaye: 'Titre de transport impayé' })
  }
  // 7. Impôts des entreprises et entretien de l'immeuble.
  await payer({ de: 'cafe', vers: 'ville', montant: TRUMAN_ECO.impotCafe, categorie: 'impot', libelle: 'Impôt simulé du café', cle: `eco:${cycleNum}:impot:cafe`, typeImpaye: 'Impôt impayé' })
  await payer({ de: 'boutique', vers: 'ville', montant: TRUMAN_ECO.impotBoutique, categorie: 'impot', libelle: 'Impôt simulé de la Maison Lumen', cle: `eco:${cycleNum}:impot:boutique`, typeImpaye: 'Impôt impayé' })
  await payer({ de: 'starnet', vers: 'ville', montant: TRUMAN_ECO.impotStarnet, categorie: 'impot', libelle: 'Impôt simulé de STARNET', cle: `eco:${cycleNum}:impot:starnet`, typeImpaye: 'Impôt impayé' })
  // Entretien = quote-part des loyers encaissés (le bailleur reverse 75 % à la régie technique simulée de la ville).
  const loyersEncaisses = menages.length * TRUMAN_ECO.loyerMenage + TRUMAN_ECO.loyerCafe + TRUMAN_ECO.loyerBoutique + TRUMAN_ECO.loyerStarnet
  const entretien = trumanRound2(0.75 * loyersEncaisses)
  await payer({ de: 'bailleur', vers: 'ville', montant: entretien, categorie: 'entretien', libelle: 'Entretien de l’immeuble (régie technique simulée)', cle: `eco:${cycleNum}:entretien`, typeImpaye: 'Entretien impayé' })
  // 8. Arrivées simulées : l'annexe ouverte crée des postes ; un nouveau ménage s'installe par cycle tant qu'il reste un poste et un logement.
  const vacantAnnexe = (monde.postes || []).find(p => p.source === 'annexe' && !p.occupePar)
  if (vacantAnnexe && (monde.residents || []).length < TRUMAN_NOUVEAUX_RESIDENTS.length && menages.length < 12) {
    const tpl = TRUMAN_NOUVEAUX_RESIDENTS[(monde.residents || []).length]
    const id = 'r' + ((monde.residents || []).length + 1)
    const resident = { id, nom: tpl.nom, genre: tpl.genre, couleur: tpl.couleur, posteId: vacantAnnexe.id, arrivee: t }
    monde.residents = [...(monde.residents || []), resident]
    vacantAnnexe.occupePar = id
    vacantAnnexe.depuis = t
    const logement = menages.length + 1
    await trumanEcoEcriture(db, { at: t, simJour: sim.jour, simSecondes: sim.simSecondes, compte: 'menage:' + id, categorie: 'dotation', libelle: `Dotation d'installation simulée · ${tpl.nom} (logement ${logement}/12)`, montant: TRUMAN_ECO.dotationNouveauMenage, cle: `dotation:menage:${id}`, ref: 'dotation' })
    ctx.soldes.delete('menage:' + id)
    ctx.menages = trumanMenages(monde)
    await trumanEvent(db, {
      at: t, simSecondes: sim.simSecondes, type: 'emploi.embauche', nature: 'simule', acteur: id,
      texte: `${tpl.nom} s'installe dans l'immeuble (logement ${logement}/12) et prend le poste « ${vacantAnnexe.titre} » à l'Annexe STARNET · ${TRUMAN_ECO.salaireAnnexe.toFixed(2)} ₳ simulés par cycle`,
      cle: `embauche:${cycleNum}:${id}`, meta: { resident: id, poste: vacantAnnexe.id, logement },
    })
  }
  // 9. Bilan daté du cycle : tout est visible à l'écran et dans le journal.
  await trumanEvent(db, {
    at: t, simSecondes: sim.simSecondes, type: 'eco.cycle', nature: 'simule', acteur: 'economie',
    texte: `Cycle économique n°${cycleNum} · ${ctx.flux} flux (${ctx.totaux.salaire ? `salaires ${trumanRound2(ctx.totaux.salaire).toFixed(2)} ₳` : 'aucun salaire'}${ctx.totaux.repas ? `, repas ${trumanRound2(ctx.totaux.repas + (ctx.totaux.tva_repas || 0)).toFixed(2)} ₳` : ''}${ctx.totaux.loyer ? `, loyers ${trumanRound2(ctx.totaux.loyer + (ctx.totaux.taxe_loyer || 0)).toFixed(2)} ₳` : ''})${ctx.impayes ? ` · ${ctx.impayes} impayé(s)` : ''}`,
    cle: `eco:cycle:${cycleNum}`,
    meta: { cycle: cycleNum, flux: ctx.flux, impayes: ctx.impayes, totaux: ctx.totaux, postes: { total: (monde.postes || []).length, pourvus: (monde.postes || []).filter(p => p.occupePar).length }, residents: (monde.residents || []).length },
  })
  // 10. Dotation quotidienne du siège STARNET aux agents réels (pont réel), une fois par journée simulée.
  if (sim.jour > (eco.dernierJourDotation || 0)) await trumanDotationAgentsReels(db, monde, t, sim).catch(() => 0)
  eco.cycles = cycleNum
  eco.dernierCycle = t
  eco.impayes = (eco.impayes || 0) + ctx.impayes
  if (ctx.dernierImpaye) eco.dernierImpaye = ctx.dernierImpaye
  return ctx
}

function trumanCafeOuvertEffectif(monde, sim) {
  return Boolean(sim.ouvertCafe) && !monde.economie.absents?.nora
}
function trumanCafeCauseFermeture(monde, sim) {
  if (!sim.ouvertCafe) return 'Hors horaires : service de 07:00 à 19:00 (simulé)'
  if (monde.economie.absents?.nora) return `Employée absente : ${monde.economie.absents.nora.cause}`
  return null
}

// Vente d'un repas : un ménage simulé paie (net au café + TVA à la ville).
async function trumanCafeVendre(db, monde, t, { source = 'auto', payer = null, graine = 0 } = {}) {
  const cafe = monde.cafe
  const sim = trumanSim(monde, t)
  if (!trumanCafeOuvertEffectif(monde, sim)) return { servi: false, ferme: true, cause: trumanCafeCauseFermeture(monde, sim) }
  if (cafe.stock <= 0) {
    cafe.file++; cafe.attentes++; cafe.dernierService = t
    return { servi: false, attente: true, stock: 0, file: cafe.file, prix: TRUMAN_PRIX_REPAS }
  }
  const menages = trumanMenages(monde)
  const prix = TRUMAN_PRIX_REPAS
  let client = payer ? menages.find(m => m.id === payer) : null
  if (!client) {
    const debut = Math.floor(trumanHash(sim.jour, Math.floor(t / 1000), graine, 11) * menages.length)
    for (let i = 0; i < menages.length; i++) {
      const m = menages[(debut + i) % menages.length]
      if (await trumanEcoSolde(db, 'menage:' + m.id) >= prix) { client = m; break }
    }
  } else if (await trumanEcoSolde(db, 'menage:' + client.id) < prix) {
    return { servi: false, impaye: true, cause: `${client.nom} n’a pas le budget pour un repas (${prix.toFixed(2)} ₳)` }
  }
  if (!client) return { servi: false, impaye: true, cause: `aucun ménage n’a le budget pour un repas (${prix.toFixed(2)} ₳)` }
  const tva = trumanRound2(prix * TRUMAN_ECO.tvaRepas)
  const net = trumanRound2(prix - tva)
  const ctx = { at: t, sim, cycleNum: 'vente:' + Math.round(t), menages, soldes: new Map(), flux: 0, impayes: 0, totaux: {} }
  const id = `repas:${Math.round(t)}:${source}:${cafe.servis + 1}`
  const r1 = await trumanEcoTransfert(db, ctx, { de: 'menage:' + client.id, vers: 'cafe', montant: net, categorie: 'repas', libelle: `Repas au Comptoir (${client.nom}${source === 'joueur' ? ' · commande joueur' : source === 'file' ? ' · file d’attente' : ''})`, cle: id + ':repas', meta: { client: client.id } })
  if (!r1.ok) return { servi: false, impaye: true, cause: r1.cause }
  await trumanEcoTransfert(db, ctx, { de: 'menage:' + client.id, vers: 'ville', montant: tva, categorie: 'tva_repas', libelle: 'TVA simulée sur repas', cle: id + ':tva', meta: { client: client.id } })
  cafe.stock--; cafe.servis++; if (source === 'file' && cafe.file > 0) cafe.file--; cafe.dernierService = t
  cafe.revenus = trumanRound2(cafe.revenus + prix)
  return { servi: true, stock: cafe.stock, prix, client: client.nom, clientId: client.id, file: cafe.file }
}

function trumanEtatsService(monde, sim, tramBase) {
  const abs = monde.economie?.absents || {}
  const h = sim.simSecondes
  const cafeHoraire = trumanCafeOuvert(h)
  const cafeCause = !cafeHoraire ? 'Hors horaires : service de 07:00 à 19:00 (simulé)' : (abs.nora ? `Employée absente : ${abs.nora.cause}` : (monde.cafe.dernierReapproCause && monde.cafe.stock <= 0 ? `Rupture de stock · ${monde.cafe.dernierReapproCause}` : null))
  const boutiqueHoraire = h >= 8.5 * 3600 && h < 18 * 3600
  const boutiqueOuverte = boutiqueHoraire && !abs.ines
  const boutiqueCause = !boutiqueHoraire ? 'Hors horaires : 08:30–18:00 (simulé)' : (abs.ines ? `Employée absente : ${abs.ines.cause}` : (boutiqueOuverte ? 'Intérieur non ouvert au public dans cette phase' : 'Fermée'))
  const starnetHoraire = h >= 8 * 3600 && h < 18 * 3600
  const tramHoraire = h >= 6 * 3600 && h < 22 * 3600
  const tramArret = abs.lina ? { actif: true, cause: `Conductrice absente : ${abs.lina.cause}` } : (!tramHoraire ? { actif: true, cause: 'Hors service : nuit simulée (service 06:00–22:00)' } : null)
  const postes = monde.postes || []
  const vacants = postes.filter(p => !p.occupePar)
  return {
    cafe: { ouvert: cafeHoraire && !abs.nora, horaire: cafeHoraire, employe: 'nora', employeNom: 'Nora', employePresent: !abs.nora, cause: cafeCause, stock: monde.cafe.stock, rupture: monde.cafe.stock <= 0, reapproCause: monde.cafe.dernierReapproCause || null },
    boutique: { ouvert: boutiqueOuverte, horaire: boutiqueHoraire, employe: 'ines', employeNom: 'Inès', employePresent: !abs.ines, cause: boutiqueCause },
    starnet: { ouvert: starnetHoraire, horaire: starnetHoraire, cause: starnetHoraire ? null : 'Hors horaires d’accueil : 08:00–18:00 (simulé)' },
    tram: { enService: Boolean(tramBase.enService) && !abs.lina, horaire: tramHoraire, arrete: Boolean(tramArret), cause: tramArret?.cause || null, plein: Boolean(tramBase.enService) && tramBase.passagers >= TRUMAN_TRAM_CAPACITE - 1, passagers: tramBase.passagers, capacite: TRUMAN_TRAM_CAPACITE, refuses: tramBase.refuses },
    chantier: { statut: monde.chantier.statut, cause: monde.chantier.statut === 'livre' ? null : (monde.chantier.raison || (monde.chantier.statut === 'en_cours' ? null : (monde.chantier.reseau < monde.chantier.reseauRequis ? `Réseau d’énergie insuffisant : ${monde.chantier.reseau} % < ${monde.chantier.reseauRequis} % requis` : (monde.chantier.budget < monde.chantier.cout ? `Budget virtuel insuffisant : ${monde.chantier.budget} ₳ < ${monde.chantier.cout} ₳` : null)))) },
    postes: { total: postes.length, pourvus: postes.length - vacants.length, vacants: vacants.length, causeVacance: vacants.length ? ((monde.residents || []).length >= TRUMAN_NOUVEAUX_RESIDENTS.length ? 'aucun candidat : 12 logements simulés occupés' : 'un nouveau ménage s’installe à chaque cycle économique tant qu’un poste et un logement restent libres') : null },
  }
}

async function trumanRows(db, q, ...params) {
  try { const r = await sql(db, q, ...params).all(); return r?.results || [] } catch { return [] }
}

async function trumanEconomieVue(db, monde, now) {
  const eco = monde.economie
  const menages = trumanMenages(monde)
  const rows = await trumanRows(db, "SELECT compte, COALESCE(SUM(montant),0) solde, COALESCE(SUM(CASE WHEN montant>0 THEN montant ELSE 0 END),0) entrees, COALESCE(SUM(CASE WHEN montant<0 THEN -montant ELSE 0 END),0) sorties FROM ville_economie WHERE circuit='quartier' GROUP BY compte")
  const byCompte = new Map(rows.map(r => [r.compte, r]))
  const comptesDef = [
    ...menages.map(m => ({ id: 'menage:' + m.id, label: `${m.nom} (ménage${m.nouveau ? ' · nouveau' : ''})`, type: 'menage' })),
    { id: 'cafe', label: 'Café Le Comptoir (entreprise)', type: 'entreprise' },
    { id: 'boutique', label: 'Maison Lumen (entreprise)', type: 'entreprise' },
    { id: 'bailleur', label: 'Bailleur Les Verrières', type: 'entreprise' },
    { id: 'starnet', label: 'STARNET (siège + annexe)', type: 'entreprise' },
    { id: 'starnet:production', label: 'STARNET · caisse de production réelle (travail des agents, transit pont)', type: 'entreprise' },
    { id: 'ville', label: 'Ville · mairie et régie (simulée)', type: 'ville' },
  ]
  const comptes = comptesDef.map(c => {
    const r = byCompte.get(c.id) || {}
    return { ...c, solde: trumanRound2(r.solde), revenus: trumanRound2(r.entrees), depenses: trumanRound2(r.sorties) }
  })
  const masseMonetaire = trumanRound2(comptes.reduce((n, c) => n + c.solde, 0))
  let dotRow = null
  try { dotRow = await sql(db, "SELECT COALESCE(SUM(montant),0) d FROM ville_economie WHERE circuit='quartier' AND categorie='dotation'").first() } catch {}
  const dotations = trumanRound2(dotRow?.d)
  const fluxRows = await trumanRows(db, "SELECT at,sim_secondes,compte,montant,categorie,libelle,meta FROM ville_economie WHERE circuit='quartier' AND montant<0 AND categorie!='dotation' ORDER BY id DESC LIMIT 24")
  const fluxRecents = fluxRows.map(r => {
    let meta = {}; try { meta = JSON.parse(r.meta || '{}') } catch {}
    return { at: r.at, simSecondes: r.sim_secondes, de: trumanCompteLabel(r.compte, menages), deId: r.compte, vers: trumanCompteLabel(meta.vers, menages), versId: meta.vers || null, montant: trumanRound2(-r.montant), categorie: r.categorie, libelle: r.libelle }
  })
  const postes = (monde.postes || []).map(p => {
    const emp = menages.find(m => m.id === p.occupePar) || null
    return {
      id: p.id, titre: p.titre, employeur: p.employeur, employeurLabel: trumanCompteLabel(p.employeur, menages), lieu: p.lieu,
      lieuLabel: p.lieu === 'terrain' ? (monde.chantier?.statut === 'livre' ? 'Annexe STARNET' : 'Terrain constructible') : (TRUMAN_PLACES[p.lieu]?.label || p.lieu),
      debut: p.debut, fin: p.fin, horaire: `${trumanHeureTexte(p.debut)}–${trumanHeureTexte(p.fin)} (simulé)`, salaire: p.salaire,
      occupePar: p.occupePar || null, occupeNom: emp?.nom || null, depuis: p.depuis || null, source: p.source,
      statut: p.occupePar ? 'pourvu' : 'vacant',
      cause: p.occupePar ? null : ((monde.residents || []).length >= TRUMAN_NOUVEAUX_RESIDENTS.length ? 'aucun candidat : 12 logements simulés occupés' : 'un nouveau ménage s’installe au prochain cycle économique'),
    }
  })
  const absents = Object.entries(eco.absents || {}).map(([id, a]) => ({ id, nom: menages.find(m => m.id === id)?.nom || id, depuis: a.depuis, cause: a.cause }))
  const impayesRows = await trumanRows(db, "SELECT at,sim_secondes,compte,libelle,meta FROM ville_economie WHERE circuit='quartier' AND categorie='impaye' ORDER BY id DESC LIMIT 8")
  return {
    nature: 'simule', monnaie: '₳ simulé', circuit: 'quartier (circuit fermé) + pont réel (salaires)',
    cycleMs: TRUMAN_ECO_CYCLE_MS, cycles: eco.cycles || 0, dernierCycleAt: eco.dernierCycle,
    prochainCycleDansSec: eco.dernierCycle ? Math.max(0, Math.round((eco.dernierCycle + TRUMAN_ECO_CYCLE_MS - now) / 1000)) : null,
    comptes, masseMonetaire, dotations, ecartMasse: trumanRound2(masseMonetaire - dotations),
    fluxRecents, postes, postesCounts: { total: postes.length, pourvus: postes.filter(p => p.statut === 'pourvu').length, vacants: postes.filter(p => p.statut === 'vacant').length },
    residents: (monde.residents || []).length, logements: { occupes: menages.length, total: 12 },
    impayes: eco.impayes || 0, dernierImpaye: eco.dernierImpaye || null, absents,
    impayesRecents: impayesRows.map(r => { let m = {}; try { m = JSON.parse(r.meta || '{}') } catch {}; return { at: r.at, simSecondes: r.sim_secondes, compte: r.compte, libelle: r.libelle, type: m.type || null, cause: m.cause || null } }),
    repasPrix: TRUMAN_PRIX_REPAS, tvaRepas: TRUMAN_ECO.tvaRepas,
    budgetProjetChantier: { montant: monde.chantier.budget, note: 'Budget virtuel du projet de chantier, distinct du circuit des ménages.' },
  }
}

// ── Tick serveur : la ville avance sans navigateur ──────────────────────────

async function villeTrumanTick(db, now = Date.now(), options = {}) {
  if (!db?.prepare) return null
  if (globalThis.__trumanTickEnCours) return await trumanLireMonde(db, now)
  const verrou = options.sansVerrou ? { owner: 'test', valeur: '' } : await trumanVerrouAcquerir(db, now)
  if (!verrou) return await trumanLireMonde(db, now)
  globalThis.__trumanTickEnCours = true
  let transactionOuverte = false
  try {
    // Toutes les écritures du tick sont regroupées dans une transaction : sans cela,
    // chaque INSERT ouvrait sa propre transaction SQLite et un cycle de 2 min simulées
    // bloquait la boucle d'événements pendant près d'une seconde.
    if (typeof db.exec === 'function') {
      try { db.exec('BEGIN IMMEDIATE'); transactionOuverte = true } catch {}
    }
    const resultat = await villeTrumanTickCorps(db, now, { budgetMs: options.budgetMs })
    if (transactionOuverte) { db.exec('COMMIT'); transactionOuverte = false }
    return resultat
  } catch (error) {
    if (transactionOuverte) { try { db.exec('ROLLBACK') } catch {} }
    throw error
  } finally {
    globalThis.__trumanTickEnCours = false
    if (!options.sansVerrou) await trumanVerrouLiberer(db, verrou)
  }
}

async function villeTrumanTickCorps(db, now = Date.now(), { budgetMs = TRUMAN_TICK_BUDGET_MS } = {}) {
  const echeance = Date.now() + Math.max(1, Number(budgetMs) || TRUMAN_TICK_BUDGET_MS)
  const monde = await trumanLireMonde(db, now)
  const sim = trumanSim(monde, now)
  let modifie = false
  if (await trumanEcoAssurer(db, monde, now)) modifie = true

  // 1. Miroir des exécutions réelles.
  try {
    const maxRow = await sql(db, 'SELECT MAX(id) m FROM ville_executions').first()
    const maxId = Number(maxRow?.m || 0)
    if (monde.reel.dernierExec === 0) {
      const rows = (await sql(db, 'SELECT id,personnage,kind,tool,ok,at,ms,output,cout,budget_bloque FROM ville_executions ORDER BY id DESC LIMIT 8').all()).results.reverse()
      await trumanMiroirExecutions(db, monde, rows)
      monde.reel.dernierExec = maxId
      modifie = true
    } else if (maxId > monde.reel.dernierExec) {
      const rows = (await sql(db, 'SELECT id,personnage,kind,tool,ok,at,ms,output,cout,budget_bloque FROM ville_executions WHERE id > ? ORDER BY id ASC LIMIT 20', monde.reel.dernierExec).all()).results
      await trumanMiroirExecutions(db, monde, rows)
      monde.reel.dernierExec = rows.length ? rows.at(-1).id : maxId
      modifie = true
    }
  } catch {}

  // 1 bis. Pont réel → économie : salaires simulés des exécutions réussies, puis reprise des tâches bloquées.
  if (await trumanPontReel(db, monde, now)) modifie = true
  try { await trumanEconomieReprises(db, monde, now) } catch {}

  // 2. Économie du quartier : cycles de 2 min simulées (salaires, loyers, repas, impôts, dotations).
  {
    let steps = 0
    while (monde.economie.dernierCycle + TRUMAN_ECO_CYCLE_MS <= now && steps < 400 && Date.now() < echeance) {
      const t = monde.economie.dernierCycle + TRUMAN_ECO_CYCLE_MS
      await trumanCycleEconomique(db, monde, t)
      modifie = true
      steps++
    }
    if (steps >= 400 && monde.economie.dernierCycle + TRUMAN_ECO_CYCLE_MS <= now) monde.economie.dernierCycle = now
  }

  // 2 bis. Café : clients automatiques, repas payés par les ménages, réapprovisionnement payé par le café.
  {
    const cafe = monde.cafe
    let nextAuto = cafe.dernierAuto + TRUMAN_CYCLE_CAFE_MS
    let nextReappro = cafe.dernierReappro + TRUMAN_REAPPRO_MS
    let steps = 0
    while (steps < 320) {
      if (Date.now() >= echeance) break
      const t = Math.min(nextAuto, nextReappro)
      if (t > now) break
      const simT = trumanSim(monde, t)
      if (nextReappro <= nextAuto) {
        if (cafe.stock <= 10) {
          const ajoutes = cafe.stockMax - cafe.stock
          if (ajoutes > 0) {
            const cout = trumanRound2(ajoutes * TRUMAN_ECO.approRepasPrix)
            const solde = await trumanEcoSolde(db, 'cafe')
            const ctx = { at: t, sim: simT, cycleNum: 'reappro:' + Math.round(nextReappro), menages: trumanMenages(monde), soldes: new Map(), flux: 0, impayes: 0, totaux: {} }
            let paye = false
            if (solde + 1e-9 >= cout) {
              const r = await trumanEcoTransfert(db, ctx, { de: 'cafe', vers: 'ville', montant: cout, categorie: 'achat_stock', libelle: `Réapprovisionnement · ${ajoutes} repas (régie approvisionnement simulée)`, cle: `eco:reappro:${Math.round(nextReappro)}`, meta: { repas: ajoutes } })
              paye = r.ok
            }
            if (paye) {
              cafe.dernierReapproCause = null
              cafe.stock += ajoutes
              let servisFile = 0, bloques = 0
              while (cafe.file > 0 && cafe.stock > 0) {
                const v = await trumanCafeVendre(db, monde, t, { source: 'file', graine: 5 })
                if (!v.servi) { if (v.impaye) bloques++; break }
                servisFile++
              }
              cafe.dernierService = t
              await trumanEvent(db, {
                at: t, simSecondes: simT.simSecondes, type: 'cafe.livraison', nature: 'simule', acteur: 'cafe',
                texte: `Café · livraison virtuelle de ${ajoutes} repas payée ${cout.toFixed(2)} ₳ simulés${servisFile ? `, ${servisFile} commande(s) en attente servie(s)` : ''}${bloques ? `, ${bloques} client(s) sans budget` : ''} · stock ${cafe.stock}/${cafe.stockMax}`,
                cle: 'reappro:' + Math.round(nextReappro), meta: { ajoutes, servisFile, stock: cafe.stock, file: cafe.file, cout },
              })
              modifie = true
            } else {
              const cause = `Trésorerie du café insuffisante : ${solde.toFixed(2)} ₳ < ${cout.toFixed(2)} ₳ pour ${ajoutes} repas`
              cafe.dernierReapproCause = cause
              await trumanEvent(db, {
                at: t, simSecondes: simT.simSecondes, type: 'cafe.reappro_bloque', nature: 'simule', acteur: 'cafe',
                texte: `Café · réapprovisionnement impossible · ${cause} · stock ${cafe.stock}/${cafe.stockMax}`,
                cle: 'reappro-bloque:' + Math.round(nextReappro), meta: { cause, stock: cafe.stock, cout },
              })
              modifie = true
            }
          }
        }
        cafe.dernierReappro = nextReappro
        nextReappro += TRUMAN_REAPPRO_MS
        steps++
        continue
      }
      if (trumanCafeOuvertEffectif(monde, simT)) {
        const graine = Math.floor(t / TRUMAN_CYCLE_CAFE_MS)
        if (trumanHash(simT.jour, graine, 3, 5) > 0.12) {
          const avant = cafe.file
          const r = await trumanCafeVendre(db, monde, t, { source: 'auto', graine: 3 })
          if (r.servi) {
            await trumanEvent(db, {
              at: t, simSecondes: simT.simSecondes, type: 'cafe.vente', nature: 'simule', acteur: 'cafe',
              texte: `Café · un client est servi (${r.client}) · stock ${cafe.stock}/${cafe.stockMax} · +${TRUMAN_PRIX_REPAS.toFixed(2).replace('.', ',')} ₳ virtuel payé par le ménage`,
              cle: 'vente:' + Math.round(t),
              meta: { stock: cafe.stock, revenus: cafe.revenus, source: 'auto', client: r.client },
            })
            modifie = true
          } else if (r.attente && avant === 0) {
            await trumanEvent(db, {
              at: t, simSecondes: simT.simSecondes, type: 'cafe.rupture', nature: 'simule', acteur: 'cafe',
              texte: 'Café · stock épuisé : un client attend le réapprovisionnement',
              cle: 'rupture:' + Math.round(t), meta: { file: cafe.file },
            })
            modifie = true
          } else if (r.impaye) {
            await trumanEvent(db, {
              at: t, simSecondes: simT.simSecondes, type: 'cafe.impaye', nature: 'simule', acteur: 'cafe',
              texte: `Café · client non servi : ${r.cause}`,
              cle: 'cafe-impaye:' + Math.round(t), meta: { cause: r.cause },
            })
            modifie = true
          }
        }
      }
      cafe.dernierAuto = nextAuto
      nextAuto += TRUMAN_CYCLE_CAFE_MS
      steps++
    }
    if (steps >= 320) {
      if (cafe.dernierAuto < now) { cafe.dernierAuto = now; modifie = true }
      if (cafe.dernierReappro < now) { cafe.dernierReappro = now; modifie = true }
    }
    if (nextAuto <= now) modifie = true
  }

  // 3. Tram T1 : un événement par tour terminé (capacité 24).
  try {
    const { total } = trumanTramSegments()
    const cycleAbs = trumanTramCycleAbs(monde, now)
    if (monde.tram.dernierTour == null) { monde.tram.dernierTour = cycleAbs; modifie = true }
    else if (monde.tram.dernierTour > cycleAbs) {
      // Ancien état incohérent (compteur décalé) : on repart du tour courant sans inventer d'événement.
      monde.tram.dernierTour = cycleAbs; modifie = true
    } else if (cycleAbs > monde.tram.dernierTour) {
      const depuis = Math.max(monde.tram.dernierTour + 1, cycleAbs - 1)
      for (let k = depuis; k <= cycleAbs; k++) {
        const simFin = ((36000 + k * total) % 86400 + 86400) % 86400
        const etat = trumanTramEtat((simFin - TRUMAN_TRAM_DWELL - 0.05 + 86400) % 86400)
        const at = monde.epoch + Math.round(k * total * 1000)
        await trumanEvent(db, {
          at: Math.min(now, Math.max(monde.epoch, at)), simSecondes: simFin, type: 'tram.tour', nature: 'simule', acteur: 'tram',
          texte: `Tram T1 · tour ${k + 1} terminé · ${etat.passagers} passager(s) à bord, ${etat.refuses} refusé(s) (capacité ${TRUMAN_TRAM_CAPACITE})`,
          cle: 'tram:' + k, meta: { tour: k, passagers: etat.passagers, refuses: etat.refuses, capacite: TRUMAN_TRAM_CAPACITE },
        })
      }
      monde.tram.dernierTour = cycleAbs
      modifie = true
    }
  } catch {}

  // 4. Chantier : phases de 30 s simulées.
  {
    const ch = monde.chantier
    // Chantier déjà livré avant l'arrivée des postes d'annexe (base migrée) : on crée les 12 postes une seule fois.
    if (ch.statut === 'livre' && !(monde.postes || []).some(p => p.source === 'annexe')) {
      const at = ch.fin || now
      const crees = trumanPostesAnnexeCreer(monde, at)
      if (crees > 0) {
        const simP = trumanSim(monde, at)
        await trumanEvent(db, {
          at, simSecondes: simP.simSecondes, type: 'emploi.postes', nature: 'simule', acteur: 'chantier',
          texte: `Annexe STARNET : ${crees} postes créés (à pourvoir · les nouveaux ménages simulés arrivent aux prochains cycles économiques)`,
          cle: `emploi:postes:${ch.fin || ch.debut || 'migration'}`, meta: { postes: crees },
        })
        modifie = true
      }
    }
    if (ch.statut === 'en_cours' && ch.debut) {
      const ecoule = Math.max(0, now - ch.debut)
      const faites = Math.min(TRUMAN_PHASES.length, Math.floor(ecoule / TRUMAN_PHASE_MS))
      for (let i = ch.phasesEmises + 1; i <= faites; i++) {
        const at = ch.debut + i * TRUMAN_PHASE_MS
        const simT = trumanSim(monde, at)
        const texte = i < TRUMAN_PHASES.length
          ? `Chantier · ${TRUMAN_PHASES[i - 1].label} terminé · phase ${i + 1}/${TRUMAN_PHASES.length} : ${TRUMAN_PHASES[i].label}`
          : 'Chantier livré · Annexe STARNET ouverte · +12 postes (capacité simulée)'
        await trumanEvent(db, {
          at, simSecondes: simT.simSecondes, type: i < TRUMAN_PHASES.length ? 'chantier.phase' : 'chantier.livre', nature: 'simule', acteur: 'chantier',
          texte, cle: `chantier:${ch.debut}:${i}`, meta: { phase: i },
        })
        ch.phasesEmises = i
        if (i >= TRUMAN_PHASES.length) {
          ch.statut = 'livre'
          ch.fin = at
          ch.capaciteAjoutee = true
          const crees = trumanPostesAnnexeCreer(monde, at)
          if (crees > 0) {
            const simP = trumanSim(monde, at)
            await trumanEvent(db, {
              at, simSecondes: simP.simSecondes, type: 'emploi.postes', nature: 'simule', acteur: 'chantier',
              texte: `Annexe STARNET : ${crees} postes créés (à pourvoir · les nouveaux ménages simulés arrivent aux prochains cycles économiques)`,
              cle: `emploi:postes:${ch.debut}`, meta: { postes: crees },
            })
          }
        }
        modifie = true
      }
    }
  }

  if (modifie) await trumanEcrireMonde(db, monde, now)
  return monde
}

// ── Vue du chantier et du café ──────────────────────────────────────────────

function trumanChantierVue(monde, now) {
  const ch = monde.chantier
  let phaseCourante = 0, progression = 0, phaseLabel = 'Terrain nu'
  if (ch.statut === 'en_cours' && ch.debut) {
    const ecoule = Math.max(0, now - ch.debut)
    progression = Math.min(1, ecoule / (TRUMAN_PHASE_MS * TRUMAN_PHASES.length))
    phaseCourante = Math.min(TRUMAN_PHASES.length, Math.floor(ecoule / TRUMAN_PHASE_MS) + 1)
    phaseLabel = TRUMAN_PHASES[phaseCourante - 1]?.label || ''
  } else if (ch.statut === 'livre') {
    progression = 1
    phaseCourante = TRUMAN_PHASES.length
    phaseLabel = 'Annexe STARNET ouverte'
  }
  return {
    ...ch, phases: TRUMAN_PHASES, phaseCourante, phaseLabel, progression,
    dureePhaseMs: TRUMAN_PHASE_MS, dureeMs: TRUMAN_PHASE_MS * TRUMAN_PHASES.length,
    ouvrier: 'Théo (simulé)', capaciteAjoutee: ch.capaciteAjoutee, nature: 'simule',
    libelleBudget: 'Budget virtuel (₳ simulé)',
  }
}

function trumanCafeVue(monde, now, sim, etats = null) {
  const c = monde.cafe
  const depuis = Math.max(0, now - c.dernierReappro)
  const dans = Math.max(0, TRUMAN_REAPPRO_MS - depuis)
  const e = etats?.cafe || null
  return {
    nom: 'Café Le Comptoir', ouvert: e ? e.ouvert : sim.ouvertCafe, horaireOuvert: sim.ouvertCafe,
    causeFermeture: e ? e.cause : null, employePresent: e ? e.employePresent : true,
    stock: c.stock, stockMax: c.stockMax,
    file: c.file, servis: c.servis, attentes: c.attentes, revenus: c.revenus, prix: TRUMAN_PRIX_REPAS,
    repasMaxParLivraison: c.stockMax, reapproDansSec: Math.round(dans / 1000), reapproCause: c.dernierReapproCause || null,
    dernierService: c.dernierService, cuisinier: 'Nora (simulée)', horaires: '07:00–19:00 (simulé)',
    plat: 'Menu du jour : plat chaud et boisson (simulé)', nature: 'simule', monnaie: '₳ virtuel',
  }
}

// ── Réel : agents, exécutions, missions, outbox ─────────────────────────────

const TRUMAN_PRIORITE = ['taizi', 'nova', 'zhongshu', 'menxia', 'shangshu', 'hubu', 'libu', 'bingbu', 'gongbu', 'xingbu', 'libu_hr', 'ultron', 'jarvis', 'forge', 'cartographe', 'sentinelle']
const TRUMAN_PIECES = { accueil: 'Accueil', equipe: 'Bureau d’équipe', reunion: 'Salle de réunion', cafe_etage: 'Café d’étage' }

function trumanPieceAgent(a) {
  if (['taizi', 'nova', 'ultron'].includes(a.id)) return 'accueil'
  if (['zhongshu', 'menxia', 'shangshu'].includes(a.id)) return 'reunion'
  return 'equipe'
}

const TRUMAN_ETATS = {
  recue: 'reçue', planifiee: 'planifiée', en_revue: 'en revue', rejetee: 'rejetée', decoupee: 'découpée',
  distribuee: 'distribuée', attribuee: 'attribuée', en_cours: 'en cours', bloquee: 'bloquée', terminee: 'terminée',
  ouverte: 'ouverte', planifie: 'planifié', bloque: 'bloqué', annulee: 'annulée', livree: 'livrée',
  attribue: 'attribué', livre: 'livré', bloque_plafond: 'bloquée',
}
const trumanEtatLabel = e => TRUMAN_ETATS[e] || e || '—'
const TRUMAN_STATUTS = { disponible: 'disponible', en_cours: 'en cours', en_attente: 'en attente', erreur: 'erreur', hors_service: 'hors service' }

async function trumanReel(db, now) {
  let org = { bureaux: [], personnages: [] }
  try { org = JSON.parse(files['/data/ville/organisation.json']) } catch {}
  const persRows = (await sql(db, 'SELECT id,data,status,model,updated FROM ville_personnages ORDER BY id').all()).results
  const dbChars = new Map()
  for (const r of persRows) {
    let d = {}; try { d = JSON.parse(r.data || '{}') } catch {}
    dbChars.set(r.id, { ...d, id: r.id, status: r.status, model: r.model, updated: r.updated })
  }
  const roster = []
  const seen = new Set()
  for (const p of org.personnages || []) {
    const c = dbChars.get(p.id) || {}
    roster.push({ ...p, ...c, id: p.id, nom: c.name || p.name, role: c.role || p.role, office: c.office || p.office })
    seen.add(p.id)
  }
  for (const [id, c] of dbChars) {
    if (seen.has(id) || !c.name) continue
    roster.push({ ...c, id, nom: c.name, role: c.role || 'Agent', office: c.office || null })
  }

  let execAgg = [], execRows = [], totalExec = { n: 0, ok: 0, echec: 0, cout: 0 }
  try {
    execAgg = (await sql(db, 'SELECT personnage, COUNT(*) n, SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END) ok, SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) echec, SUM(COALESCE(cout,0)) cout, SUM(CASE WHEN cout IS NOT NULL THEN 1 ELSE 0 END) coutLignes, MAX(at) dernier FROM ville_executions GROUP BY personnage').all()).results
    execRows = (await sql(db, 'SELECT id,personnage,kind,tool,ok,at,ms,output,cout,budget_bloque FROM ville_executions ORDER BY id DESC LIMIT 400').all()).results
    const t = (await sql(db, 'SELECT COUNT(*) n, SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END) ok, SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) echec, SUM(COALESCE(cout,0)) cout, SUM(CASE WHEN cout IS NOT NULL THEN 1 ELSE 0 END) coutLignes FROM ville_executions').first()) || {}
    totalExec = { n: Number(t.n || 0), ok: Number(t.ok || 0), echec: Number(t.echec || 0), cout: Math.round(Number(t.cout || 0) * 100) / 100, coutLignes: Number(t.coutLignes || 0) }
  } catch {}
  const execParAgent = new Map(execAgg.map(r => [r.personnage, r]))
  const derniereParAgent = new Map()
  const dernieresExecutions = []
  for (const e of execRows) {
    if (!derniereParAgent.has(e.personnage)) derniereParAgent.set(e.personnage, e)
    if (dernieresExecutions.length < 12) dernieresExecutions.push({
      id: e.id, personnage: e.personnage, kind: e.kind, tool: e.tool, ok: Boolean(e.ok), at: e.at, ms: e.ms,
      cout: e.cout ?? null, budgetBloque: Boolean(e.budget_bloque), sortie: String(e.output || '').slice(0, 240),
    })
  }
  let outboxParAgent = new Map(), outboxTotal = 0, dernierOutbox = null
  try {
    outboxTotal = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_outbox').first())?.n || 0)
    outboxParAgent = new Map((await sql(db, 'SELECT agent, COUNT(*) n, MAX(at) dernier FROM ville_outbox WHERE agent IS NOT NULL GROUP BY agent').all()).results.map(r => [r.agent, r]))
    dernierOutbox = (await sql(db, 'SELECT id,bureau,nom,agent,fichier,at FROM ville_outbox ORDER BY id DESC LIMIT 1').first()) || null
  } catch {}
  let tachesActives = new Map()
  try {
    for (const r of (await sql(db, "SELECT agent, titre FROM ville_taches_agents WHERE etat='en_cours' ORDER BY id DESC LIMIT 50").all()).results) if (!tachesActives.has(r.agent)) tachesActives.set(r.agent, r.titre)
  } catch {}
  let pontParAgent = new Map(), pontDerniers = [], pontTotal = { executions: 0, salaires: 0, dotations: 0 }
  let pontDotParAgent = new Map(), pontDotationDerniers = []
  try {
    for (const r of (await sql(db, "SELECT compte, COUNT(*) n, COALESCE(SUM(montant),0) total FROM ville_economie WHERE circuit='pont_reel' AND categorie='dotation_reelle' AND compte LIKE 'agent:%' GROUP BY compte").all()).results) {
      const total = Math.round(Number(r.total || 0) * 100) / 100
      pontDotParAgent.set(String(r.compte || '').slice(6), { versements: Number(r.n || 0), total })
      pontTotal.dotations = Math.round((pontTotal.dotations + total) * 100) / 100
    }
    for (const r of (await sql(db, "SELECT at,compte,montant,sim_jour,libelle FROM ville_economie WHERE circuit='pont_reel' AND categorie='dotation_reelle' AND compte LIKE 'agent:%' ORDER BY id DESC LIMIT 6").all()).results) {
      pontDotationDerniers.push({ at: r.at, agent: String(r.compte || '').slice(6), montant: Number(r.montant), sim_jour: r.sim_jour ?? null, libelle: r.libelle })
    }
    for (const r of (await sql(db, "SELECT compte, COUNT(*) n, COALESCE(SUM(montant),0) total FROM ville_economie WHERE circuit='pont_reel' AND categorie='salaire_reel' AND compte LIKE 'agent:%' GROUP BY compte").all()).results) {
      pontParAgent.set(String(r.compte || '').slice(6), { versements: Number(r.n || 0), total: Math.round(Number(r.total || 0) * 100) / 100 })
    }
    for (const r of (await sql(db, "SELECT at,compte,montant,execution_id,modele,libelle FROM ville_economie WHERE circuit='pont_reel' AND categorie='salaire_reel' AND compte LIKE 'agent:%' ORDER BY id DESC LIMIT 12").all()).results) {
      pontDerniers.push({ at: r.at, agent: String(r.compte || '').slice(6), montant: Number(r.montant), execution_id: r.execution_id ?? null, modele: r.modele || null, libelle: r.libelle })
    }
    const pt = (await sql(db, "SELECT COUNT(DISTINCT execution_id) n, COALESCE(SUM(CASE WHEN categorie='salaire_reel' AND compte LIKE 'agent:%' THEN montant ELSE 0 END),0) salaires FROM ville_economie WHERE circuit='pont_reel'").first()) || {}
    pontTotal = { executions: Number(pt.n || 0), salaires: Math.round(Number(pt.salaires || 0) * 100) / 100 }
  } catch {}
  let hierCounts = {}, edictCounts = {}, livraisonsTotal = 0
  try {
    for (const r of (await sql(db, 'SELECT etat, COUNT(*) n FROM ville_hierarchie_taches GROUP BY etat').all()).results) hierCounts[r.etat] = Number(r.n)
    for (const r of (await sql(db, 'SELECT etat, COUNT(*) n FROM ville_edict_taches GROUP BY etat').all()).results) edictCounts[r.etat] = Number(r.n)
    livraisonsTotal = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_livraisons').first())?.n || 0)
  } catch {}

  // Sièges de représentation dans le siège (16 emplacements au plus) :
  // les agents encore en service d'abord ; un agent retiré de la base reste « hors service ».
  const parPiece = { accueil: 0, equipe: 0, reunion: 0, cafe_etage: 0 }
  const representes = new Set()
  const actifs = roster.filter(a => a.retire !== true)
  const ordre = [...TRUMAN_PRIORITE, ...roster.map(a => a.id).filter(id => !TRUMAN_PRIORITE.includes(id))]
  for (const id of ordre) {
    if (representes.size >= 16) break
    const a = actifs.find(x => x.id === id)
    if (a && !representes.has(id)) representes.add(id)
  }
  if (!representes.size) for (const id of TRUMAN_PRIORITE) if (roster.some(a => a.id === id) && representes.size < 16) representes.add(id)

  const agents = roster.map(a => {
    const agg = execParAgent.get(a.id) || {}
    const last = derniereParAgent.get(a.id) || null
    const ob = outboxParAgent.get(a.id) || {}
    const tacheActive = tachesActives.get(a.id) || null
    let statut = 'disponible'
    if (a.retire === true) statut = 'hors_service'
    else if (a.status === 'working' || tacheActive) statut = 'en_cours'
    else if (a.status === 'blocked') statut = 'en_attente'
    else if (last && !last.ok) statut = 'erreur'
    const represente = representes.has(a.id)
    const piece = trumanPieceAgent(a)
    const place = represente ? parPiece[piece]++ : null
    return {
      id: a.id, nom: a.nom, role: a.role, bureau: a.office || null, bureauLabel: (org.bureaux || []).find(b => b.id === a.office)?.label || a.office || 'Direction',
      nature: 'reel', represente, piece, pieceLabel: TRUMAN_PIECES[piece], place,
      statut, statutLabel: TRUMAN_STATUTS[statut] || statut,
      statutDetail: `dérivé de ville_personnages.status=${a.status || '—'}${last ? ` · dernière exécution n°${last.id} ${last.ok ? 'réussie' : 'en échec'}` : ' · aucune exécution'}`,
      statutBase: a.status || null, modele: a.model || 'auto',
      executions: { total: Number(agg.n || 0), ok: Number(agg.ok || 0), echec: Number(agg.echec || 0), cout: Math.round(Number(agg.cout || 0) * 100) / 100, coutLignes: Number(agg.coutLignes || 0) },
      derniereExecution: last ? { id: last.id, kind: last.kind, tool: last.tool, ok: Boolean(last.ok), at: last.at, ms: last.ms, cout: last.cout ?? null, budgetBloque: Boolean(last.budget_bloque), sortie: String(last.output || '').slice(0, 600) } : null,
      tacheActive, outbox: { total: Number(ob.n || 0), dernierAt: ob.dernier || null },
      salaireSimule: pontParAgent.get(a.id) || { versements: 0, total: 0 },
      dotationSimulee: pontDotParAgent.get(a.id) || { versements: 0, total: 0 },
      activiteRepresentee: last ? trumanActiviteExec(last) : 'au poste, sans exécution enregistrée',
      libelle: 'Activité réelle issue de la base ; position et apparence sont une représentation.',
    }
  })
  const nomDe = id => roster.find(a => a.id === id)?.nom || id

  // Missions réelles : ordres Édict et missions de la hiérarchie.
  const missions = []
  try {
    const outboxParTache = new Map((await sql(db, 'SELECT tache, COUNT(*) n FROM ville_outbox WHERE tache IS NOT NULL GROUP BY tache').all()).results.map(r => [Number(r.tache), Number(r.n)]))
    const edict = (await sql(db, 'SELECT id,titre,etat,cree,maj,plan,resultats,rapport,auteur FROM ville_edict_taches ORDER BY id DESC LIMIT 6').all()).results
    for (const t of edict) {
      let plan = []; try { plan = JSON.parse(t.plan || '[]') } catch {}
      if (!Array.isArray(plan)) plan = []
      const fait = plan.filter(p => ['livre', 'termine', 'terminee', 'ok'].includes(p?.etat)).length
      const total = plan.length || (t.etat === 'terminee' ? 1 : 0)
      const faitTotal = plan.length ? fait : (t.etat === 'terminee' ? 1 : 0)
      missions.push({
        id: 'edict:' + t.id, source: 'edict', sourceLabel: 'Ordre Édict', titre: t.titre, etat: t.etat,
        etatLabel: trumanEtatLabel(t.etat), statutReel: t.etat === 'terminee' ? 'réussie (confirmée)' : (['bloquee', 'rejetee'].includes(t.etat) ? 'bloquée' : t.etat === 'en_cours' ? 'en cours' : 'en attente'),
        bureau: t.auteur === 'autonome' ? 'cycle autonome' : (t.auteur || 'Taizi'), agent: t.auteur || null,
        cree: t.cree, maj: t.maj, progression: { fait: faitTotal, total, pct: total ? Math.round(100 * faitTotal / total) : 0 },
        taches: plan.slice(0, 8).map(p => ({ titre: p.titre || p.role || '—', role: p.role || null, etat: p.etat || null, etatLabel: trumanEtatLabel(p.etat) })),
        preuves: { count: outboxParTache.get(Number(t.id)) || 0, libelle: 'fichiers outbox liés à cet ordre' },
        rapport: String(t.rapport || '').slice(0, 500), nature: 'reel',
      })
    }
    const hm = (await sql(db, 'SELECT id,label,statut,bureau,tache,debut,fin,resultat,maj FROM ville_hierarchie_missions ORDER BY maj DESC LIMIT 6').all()).results
    const tachesParMission = new Map()
    for (const r of (await sql(db, "SELECT mission, COUNT(*) total, SUM(CASE WHEN etat='terminee' THEN 1 ELSE 0 END) fait, SUM(CASE WHEN etat='bloquee' THEN 1 ELSE 0 END) bloquees FROM ville_hierarchie_taches WHERE kind='tache' GROUP BY mission").all()).results) {
      tachesParMission.set(r.mission, { total: Number(r.total || 0), fait: Number(r.fait || 0), bloquees: Number(r.bloquees || 0) })
    }
    const livParTache = new Map((await sql(db, 'SELECT tache, COUNT(*) n FROM ville_livraisons WHERE tache IS NOT NULL GROUP BY tache').all()).results.map(r => [Number(r.tache), Number(r.n)]))
    const exemples = new Map()
    for (const r of (await sql(db, "SELECT mission, label, etat FROM ville_hierarchie_taches WHERE kind='tache' ORDER BY maj DESC LIMIT 120").all()).results) {
      const arr = exemples.get(r.mission) || []
      if (arr.length < 5) { arr.push({ titre: r.label, etat: r.etat, etatLabel: trumanEtatLabel(r.etat) }); exemples.set(r.mission, arr) }
    }
    for (const m of hm) {
      const agg = tachesParMission.get(m.id) || { total: 0, fait: 0 }
      const bloque = m.statut === 'bloque' || ['bloquee', 'bloque'].includes(m.statut)
      missions.push({
        id: m.id, source: 'hierarchie', sourceLabel: 'Mission hiérarchie', titre: m.label, etat: m.statut,
        etatLabel: trumanEtatLabel(m.statut), statutReel: m.statut === 'terminee' ? 'réussie (confirmée)' : bloque ? 'bloquée' : m.statut === 'en_cours' ? 'en cours' : 'en attente / à vérifier',
        bureau: m.bureau || '—', agent: null, cree: m.debut, maj: m.maj,
        progression: { fait: agg.fait, total: agg.total, pct: agg.total ? Math.round(100 * agg.fait / agg.total) : 0 },
        taches: exemples.get(m.id) || [], preuves: { count: livParTache.get(Number(m.tache)) || 0, libelle: 'livraisons ATLAS rattachées' },
        rapport: String(m.resultat || '').slice(0, 500), nature: 'reel',
      })
    }
  } catch {}
  missions.sort((a, b) => Number(b.maj || 0) - Number(a.maj || 0))

  return {
    at: now, source: 'ville_personnages, ville_executions, ville_taches_agents, ville_outbox, ville_edict_taches, ville_hierarchie_*',
    kpis: {
      agents: roster.length, agentsRepresentes: representes.size,
      executions: totalExec.n, executionsOk: totalExec.ok, executionsEchec: totalExec.echec,
      coutObserve: totalExec.cout, coutLignes: totalExec.coutLignes,
      tachesHierarchie: hierCounts, tachesEdict: edictCounts,
      outbox: outboxTotal, livraisons: livraisonsTotal,
    },
    agents, missions, dernieresExecutions,
    pont: { executionsPayees: pontTotal.executions, salairesVerses: pontTotal.salaires, dotationsVersees: pontTotal.dotations, derniers: pontDerniers, dotationsDernieres: pontDotationDerniers },
    outbox: { total: outboxTotal, dernier: dernierOutbox ? { id: dernierOutbox.id, nom: dernierOutbox.nom, agent: dernierOutbox.agent, nomAgent: nomDe(dernierOutbox.agent), bureau: dernierOutbox.bureau, fichier: dernierOutbox.fichier, at: dernierOutbox.at } : null },
  }
}

// ── Actions du joueur (simulées) ────────────────────────────────────────────

async function villeTrumanAction(db, body, { now = Date.now() } = {}) {
  const action = String(body?.action || '')
  const monde = await villeTrumanTick(db, now)
  let resultat = { ok: false, message: 'Action inconnue' }
  if (action === 'cafe.commander') {
    const sim = trumanSim(monde, now)
    const r = await trumanCafeVendre(db, monde, now, { source: 'joueur', payer: null })
    if (r.ferme) {
      resultat = { ok: false, message: `Café fermé · ${r.cause}` }
    } else if (r.servi) {
      await trumanEvent(db, {
        at: now, simSecondes: sim.simSecondes, type: 'cafe.vente', nature: 'simule', acteur: 'cafe',
        texte: `Café · commande servie (${r.client}) · stock ${monde.cafe.stock}/${monde.cafe.stockMax} · +${TRUMAN_PRIX_REPAS.toFixed(2).replace('.', ',')} ₳ virtuel payé par le ménage de ${r.client}`,
        meta: { stock: monde.cafe.stock, revenus: monde.cafe.revenus, source: 'joueur', client: r.client },
      })
      resultat = { ok: true, servi: true, stock: monde.cafe.stock, client: r.client, message: `Commande servie · stock ${monde.cafe.stock}/${monde.cafe.stockMax} · payée par ${r.client} (+4,50 ₳ virtuel)` }
    } else if (r.attente) {
      await trumanEvent(db, {
        at: now, simSecondes: sim.simSecondes, type: 'cafe.rupture', nature: 'simule', acteur: 'cafe',
        texte: `Café · stock épuisé : commande mise en attente (file ${monde.cafe.file})`,
        meta: { file: monde.cafe.file, source: 'joueur' },
      })
      resultat = { ok: true, servi: false, attente: true, file: monde.cafe.file, message: `Stock épuisé · commande en attente (file ${monde.cafe.file})` }
    } else {
      await trumanEvent(db, {
        at: now, simSecondes: sim.simSecondes, type: 'cafe.impaye', nature: 'simule', acteur: 'cafe',
        texte: `Café · commande refusée : ${r.cause}`,
        meta: { cause: r.cause, source: 'joueur' },
      })
      resultat = { ok: false, servi: false, cause: r.cause, message: `Commande refusée : ${r.cause}` }
    }
  } else if (action === 'reseau.etendre') {
    const ch = monde.chantier
    const sim = trumanSim(monde, now)
    if (ch.statut === 'livre') resultat = { ok: false, message: 'Chantier déjà livré' }
    else if (ch.reseau >= ch.reseauRequis) resultat = { ok: false, message: `Réseau déjà suffisant (${ch.reseau} % ≥ ${ch.reseauRequis} %)` }
    else if (ch.budget < ch.extensionCout) resultat = { ok: false, message: `Budget virtuel insuffisant : ${ch.budget} ₳ < ${ch.extensionCout} ₳` }
    else {
      ch.budget = Math.round((ch.budget - ch.extensionCout) * 100) / 100
      ch.reseau = TRUMAN_RESEAU_EXTENSION
      await trumanEvent(db, {
        at: now, simSecondes: sim.simSecondes, type: 'reseau.extension', nature: 'simule', acteur: 'chantier',
        texte: `Réseau étendu · ${TRUMAN_RESEAU_INITIAL} % → ${ch.reseau} % · −${ch.extensionCout} ₳ virtuels · budget ${ch.budget} ₳`,
        meta: { reseau: ch.reseau, budget: ch.budget },
      })
      resultat = { ok: true, message: `Réseau étendu à ${ch.reseau} % · budget virtuel ${ch.budget} ₳` }
    }
  } else if (action === 'chantier.lancer') {
    const ch = monde.chantier
    const sim = trumanSim(monde, now)
    if (ch.statut === 'livre') resultat = { ok: false, message: 'Annexe déjà livrée' }
    else if (ch.statut === 'en_cours') resultat = { ok: false, message: 'Chantier déjà en cours' }
    else if (ch.reseau < ch.reseauRequis) {
      ch.raison = `Réseau d’énergie insuffisant : ${ch.reseau} % < ${ch.reseauRequis} % requis`
      resultat = { ok: false, raison: ch.raison, message: ch.raison }
    } else if (ch.budget < ch.cout) {
      ch.raison = `Budget virtuel insuffisant : ${ch.budget} ₳ < ${ch.cout} ₳`
      resultat = { ok: false, raison: ch.raison, message: ch.raison }
    } else {
      ch.statut = 'en_cours'
      ch.debut = now
      ch.budget = Math.round((ch.budget - ch.cout) * 100) / 100
      ch.raison = null
      ch.phasesEmises = 0
      await trumanEvent(db, {
        at: now, simSecondes: sim.simSecondes, type: 'chantier.debut', nature: 'simule', acteur: 'chantier',
        texte: `Chantier de l’Annexe STARNET lancé · ${ch.cout} ₳ virtuels · 4 phases · réseau ${ch.reseau} %`,
        meta: { budget: ch.budget, reseau: ch.reseau },
      })
      resultat = { ok: true, message: 'Chantier lancé · terrassement en cours (4 phases, 30 s simulées chacune)' }
    }
  } else if (action === 'org.approuver' || action === 'org.refuser') {
    if (typeof villeOrgEtendueDecider !== 'function') resultat = { ok: false, message: 'Organisation étendue indisponible' }
    else {
      const r = await villeOrgEtendueDecider(db, { id: body.id, decision: action === 'org.approuver' ? 'approuver' : 'refuser', par: body.par || 'proprietaire', at: now })
      resultat = r.ok
        ? { ok: true, message: r.approbation.statut === 'approuvee' ? `Approbation n°${r.approbation.id} approuvée · budget de la mission étendu de ${r.extension} ₳` : `Approbation n°${r.approbation.id} refusée · mission suspendue` }
        : { ok: false, message: r.error || 'Décision impossible' }
    }
  }
  await trumanEcrireMonde(db, monde, now)
  const etat = await villeTrumanEtat(db, { now })
  return { ok: true, resultat, etat }
}

// ── Instantané complet pour le client ───────────────────────────────────────

async function villeTrumanEtat(db, { now = Date.now() } = {}) {
  const monde = await villeTrumanTick(db, now)
  const sim = trumanSim(monde, now)
  const tramBase = trumanTramEtat(sim.simSecondes)
  const etats = trumanEtatsService(monde, sim, tramBase)
  const tram = {
    ligne: 'T1', nom: 'Tram T1 · Dépôt ↔ Rue commerçante', vitesse: TRUMAN_TRAM_VITESSE, dwell: TRUMAN_TRAM_DWELL,
    longueur: TRUMAN_TRAM_S_MAX, xMin: TRUMAN_TRAM_X0, xMax: TRUMAN_TRAM_X0 + TRUMAN_TRAM_S_MAX,
    arrets: TRUMAN_ARRETS_TRAM.map(a => ({ nom: a.nom, s: a.s, x: TRUMAN_TRAM_X0 + a.s })),
    capacite: TRUMAN_TRAM_CAPACITE, horaires: '06:00–22:00 (simulé)', nature: 'simule', conductrice: 'Lina (simulée)',
    etat: { ...tramBase, tourAbs: trumanTramCycleAbs(monde, now), simRef: sim.simSecondes },
  }
  const places = trumanPlacesVue(monde)
  const npcs = trumanNpcListe(monde).map(n => trumanNpcEtat(n, sim.simSecondes, tramBase, places))
  if (etats.tram.arrete) { tram.etat.enService = false; tram.etat.passagers = 0; tram.arretCause = etats.tram.cause }
  else tram.etat.plein = etats.tram.plein
  const reel = await trumanReel(db, now)
  try {
    if (typeof villeBudgetVue === 'function') {
      const bv = await villeBudgetVue(db)
      reel.budget = {
        periode: bv.periode, regles: bv.regles, counts: bv.counts, pontReel: bv.pontReel,
        agents: (bv.agents || []).map(a => ({ id: a.id, depense: a.depense, plafond: a.plafond, revenu: a.revenu, plafondEffectif: a.plafondEffectif, resteEffectif: a.resteEffectif, bloque: false, depasse: Boolean(a.depasse) })),
        bureaux: (bv.bureaux || []).map(b => ({ bureau: b.bureau, label: b.label, budget: b.budget, depense: b.depense, revenu: b.revenu, budgetEffectif: b.budgetEffectif, restantEffectif: b.restantEffectif, agentsBloques: 0, agentsDepasses: b.agentsDepasses ?? 0 })),
      }
      for (const a of reel.agents) { const ba = reel.budget.agents.find(x => x.id === a.id); if (ba) a.budget = ba }
    }
  } catch {}
  const eco = await trumanEconomieVue(db, monde, now)
  try { if (typeof villeOrgEtendueVue === 'function') reel.organisation = await villeOrgEtendueVue(db, now) } catch {}
  const journalRows = (await sql(db, 'SELECT id,at,sim_secondes,type,nature,acteur,texte,ref,meta FROM truman_evenements ORDER BY id DESC LIMIT 60').all()).results
  const curseur = Number((await sql(db, 'SELECT MAX(id) m FROM truman_evenements').first())?.m || 0)
  // Purge douce : on garde les 2500 derniers événements.
  if (curseur > 3000) { try { await sql(db, 'DELETE FROM truman_evenements WHERE id < ?', curseur - 2500).run() } catch {} }
  const evenements = journalRows.map(r => {
    let meta = null; try { meta = r.meta ? JSON.parse(r.meta) : null } catch {}
    return { id: r.id, at: r.at, simSecondes: r.sim_secondes, type: r.type, nature: r.nature, acteur: r.acteur, texte: r.texte, ref: r.ref, meta }
  })
  return {
    ok: true, at: now,
    plan: 'quartier 1 · démonstration fondatrice (Phases 0 et 1)',
    horloge: {
      now, epoch: monde.epoch, simSecondes: sim.simSecondes, jour: sim.jour, hhmm: sim.hhmm, simTexte: sim.simTexte,
      ouvertCafe: sim.ouvertCafe, meteo: { libelle: 'Ciel dégagé', temperature: 21, nature: 'simule' },
      ratio: '1 seconde réelle = 1 seconde simulée · journée de 24 h simulées',
    },
    rues: TRUMAN_RUES,
    batiments: TRUMAN_BATIMENTS.map(b => {
      if (b.id === 'starnet') return { ...b, etatService: etats.starnet, activite: `${reel.kpis.agentsRepresentes} agent(s) réel(s) représenté(s) · ${reel.kpis.executions} exécution(s) en base${etats.starnet.ouvert ? '' : ' · accueil fermé (' + etats.starnet.cause + ')'}`, capaciteReelle: `${reel.kpis.agentsRepresentes} postes occupés · ${reel.kpis.agents} agents` }
      if (b.id === 'cafe') return { ...b, etatService: etats.cafe, cause: etats.cafe.cause, activite: `stock ${monde.cafe.stock}/${monde.cafe.stockMax} · ${monde.cafe.servis} repas servis (simulé) · file ${monde.cafe.file} · ${etats.cafe.ouvert ? 'ouvert' : 'fermé : ' + etats.cafe.cause}` }
      if (b.id === 'terrain') {
        const nom = monde.chantier.statut === 'livre' ? 'Annexe STARNET' : b.nom
        const activite = monde.chantier.statut === 'livre'
          ? `Annexe STARNET · ${etats.postes.total} postes créés · ${etats.postes.pourvus} pourvu(s)${etats.postes.vacants ? ` · ${etats.postes.vacants} vacant(s) : ${etats.postes.causeVacance}` : ''}`
          : monde.chantier.statut === 'en_cours' ? `Chantier en cours · ${trumanChantierVue(monde, now).phaseLabel}`
          : (etats.chantier.cause || 'Terrain disponible · projet en attente de lancement')
        return { ...b, nom, etatService: etats.chantier, postes: etats.postes, cause: etats.chantier.cause, activite }
      }
      if (b.id === 'immeuble') return { ...b, activite: `${npcs.filter(n => n.interieur === 'immeuble').length} résident(s) à l’intérieur · ${eco.logements.occupes}/${eco.logements.total} logements occupés · ${eco.postesCounts.pourvus}/${eco.postesCounts.total} postes pourvus` }
      if (b.id === 'depot') return { ...b, activite: `Rame T1 remisée hors service · dépôt fermé au public` }
      if (b.id === 'boutique') return { ...b, etatService: etats.boutique, cause: etats.boutique.cause, activite: `Inès (simulée) ${etats.boutique.ouvert ? 'au service : achats simulés des ménages' : 'absente ou fermée : ' + etats.boutique.cause} · intérieur non ouvert dans cette phase` }
      if (b.id === 'station') return { ...b, etatService: etats.tram, activite: `Tram T1 · ${etats.tram.enService ? (tramBase.enArret ? 'à quai à ' + tramBase.arretCourant : 'en route vers ' + tramBase.prochainArret) : 'arrêté : ' + (etats.tram.cause || 'hors service')}${etats.tram.enService ? (etats.tram.plein ? ' · rame pleine' : '') : ''} · ${etats.tram.enService ? tramBase.passagers : 0}/${TRUMAN_TRAM_CAPACITE} voyageurs` }
      return b
    }),
    tram, npcs, cafe: trumanCafeVue(monde, now, sim, etats), chantier: trumanChantierVue(monde, now),
    etatsService: etats, economie: eco, postes: eco.postes,
    reel, journal: { curseur, evenements },
  }
}

async function trumanApi(req, env, url) {
  const db = env.DB
  const pathname = url.pathname.replace(/^\/api\/truman/, '').replace(/\/+$/, '') || '/'
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  if (req.method === 'GET' && (pathname === '/etat' || pathname === '/')) {
    try { return json(await villeTrumanEtat(db, {})) } catch (error) { return json({ ok: false, error: String(error?.message || error) }, 500) }
  }
  if (req.method === 'POST' && pathname === '/action') {
    if (req.headers.get('x-city') !== '1' || !villeEdictOrigineOk(req, url)) return json({ ok: false, error: 'Origine refusée' }, 403)
    let body
    try { body = JSON.parse((await req.text()) || '{}') } catch { return json({ ok: false, error: 'Corps JSON illisible' }, 400) }
    try { return json(await villeTrumanAction(db, body, {})) } catch (error) { return json({ ok: false, error: String(error?.message || error) }, 500) }
  }
  return json({ ok: false, error: 'Route inconnue' }, 404)
}

if (typeof globalThis !== 'undefined') {
  globalThis.__trumanTestHooks = {
    villeTrumanTick, villeTrumanTickCorps, trumanVerrouAcquerir, trumanVerrouLiberer, trumanProprietaire,
    villeEconomiePayerTravail, trumanModeleExec, trumanPontReel, trumanEconomieReprises, trumanEtatParDefaut,
    trumanSim, TRUMAN_VERROU_BAIL_MS,
    trumanEcoAssurer, trumanCycleEconomique, trumanEconomieVue, trumanEtatsService, trumanCafeVendre, trumanEcoSolde, trumanMenages, trumanDotationAgentsReels,
    trumanPostesAnnexeCreer, TRUMAN_ECO, TRUMAN_ECO_CYCLE_MS, trumanPlacesVue, trumanNpcListe,
  }
}
