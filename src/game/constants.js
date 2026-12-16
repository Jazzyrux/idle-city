/**
 * Constantes de la spec (bâtiments, logements, blocs horaires, contrat hôpital).
 * Aucun nom d'agent, aucun chiffre de relevé, aucune mission réelle : ces
 * matières viennent de public/data/releve.json et public/data/connecteurs.json.
 */
export const GRID = 12;
export const MS_PER_GAME_HOUR = 60_000; // 1 min réelle = 1 h de jeu
export const HOURS_PER_DAY = 24;
export const DAY_MS = HOURS_PER_DAY * MS_PER_GAME_HOUR; // 24 min réelles
export const NIGHT_SPEED = 3;
export const OFFLINE_CAP_MS = 10 * 3600 * 1000; // gains plafonnés à 10 h d'absence
export const OFFLINE_MIN_MS = 45_000; // seuil minimal pour parler d'absence
export const SAVE_KEY = 'idle-city-save-v1';
export const TICK_MS = 400;
export const WORK_UNITS_PER_TASK = 2.4; // heures-agent pour relire une tâche
export const POP_MAX = 400;

export const BLOCKS = [
  { id: 'nuit', label: 'Nuit', short: 'Nuit', start: 0, end: 6, glyph: '☾', range: '0 h – 6 h' },
  { id: 'aube', label: 'Aube', short: 'Aube', start: 6, end: 12, glyph: '🌅', range: '6 h – 12 h' },
  { id: 'jour', label: 'Jour', short: 'Jour', start: 12, end: 18, glyph: '☀', range: '12 h – 18 h' },
  { id: 'soir', label: 'Soir', short: 'Soir', start: 18, end: 24, glyph: '🌆', range: '18 h – 24 h' },
];
export const BLOCK_BY_ID = Object.fromEntries(BLOCKS.map((block) => [block.id, block]));

export function blockOfHour(hour) {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  return BLOCKS.find((block) => h >= block.start && h < block.end);
}

// ── Logements (spec) : chambre modeste (loyer bas), appartement (confort), dortoir (places, fatigue)
export const HOUSING_KINDS = {
  chambre: { label: 'Chambres modestes', short: 'Chambre', beds: 12, comfort: 0.55, fatigue: 0.05, rent: 0.8, glyph: '🛏' },
  appartement: { label: 'Appartements', short: 'Appartement', beds: 12, comfort: 1.0, fatigue: 0.0, rent: 1.25, glyph: '🏢' },
  dortoir: { label: 'Dortoirs', short: 'Dortoir', beds: 26, comfort: 0.4, fatigue: 0.14, rent: 0.45, glyph: '🛌' },
};

// ── Bâtiments (spec : 3 logements, 3 commerces, bureau, usine, bar, hôpital)
export const BUILDING_TYPES = {
  logement: { label: 'Logement', glyph: '🏠', size: 'large', needs: ['logement'], jobs: 0, blocks: ['aube', 'jour', 'soir', 'nuit'], base: 0 },
  commerce: { label: 'Commerce', glyph: '🛍', size: 'small', needs: ['nourriture'], jobs: 2, blocks: ['aube', 'jour', 'soir'], base: 16 },
  bureau: { label: 'Bureau', glyph: '🏙', size: 'large', needs: [], jobs: 0, blocks: ['aube', 'jour', 'soir'], base: 0 },
  usine: { label: 'Usine', glyph: '🏭', size: 'small', needs: ['artisanat'], jobs: 4, blocks: ['aube', 'jour', 'soir'], base: 10 },
  bar: { label: 'Bar', glyph: '🍸', size: 'small', needs: ['loisirs'], jobs: 2, blocks: ['soir', 'nuit'], base: 14 },
  hopital: { label: 'Hôpital', glyph: '🏥', size: 'large', needs: ['sante'], jobs: 3, blocks: ['aube', 'jour', 'soir', 'nuit'], base: 6 },
  ecole: { label: 'École', glyph: '🎓', size: 'small', needs: ['ecole'], jobs: 2, blocks: ['aube', 'jour'], base: 12 },
};
export const INITIAL_BUILDINGS = [
  { type: 'logement', kind: 'chambre' },
  { type: 'logement', kind: 'appartement' },
  { type: 'logement', kind: 'dortoir' },
  { type: 'commerce' },
  { type: 'commerce' },
  { type: 'commerce' },
  { type: 'bureau' },
  { type: 'usine' },
  { type: 'bar' },
  { type: 'hopital' },
];

export const COMMERCE_KINDS = [
  { id: 'boulangerie', label: 'Boulangerie', glyph: '🥖', service: 'nourriture' },
  { id: 'superette', label: 'Supérette', glyph: '🛒', service: 'nourriture' },
  { id: 'pharmacie', label: 'Pharmacie', glyph: '💊', service: 'sante' },
  { id: 'librairie', label: 'Librairie', glyph: '📚', service: 'loisirs' },
  { id: 'quincaillerie', label: 'Quincaillerie', glyph: '🔧', service: 'artisanat' },
  { id: 'coiffeur', label: 'Salon de coiffure', glyph: '💈', service: 'loisirs' },
  { id: 'cafe', label: 'Café de quartier', glyph: '☕', service: 'loisirs' },
  { id: 'fleuriste', label: 'Fleuriste', glyph: '💐', service: 'loisirs' },
  { id: 'epicerie', label: 'Épicerie fine', glyph: '🧺', service: 'nourriture' },
];

export const NEEDS = {
  logement: { label: 'Logement', glyph: '🏠' },
  nourriture: { label: 'Nourriture', glyph: '🥖' },
  sante: { label: 'Santé', glyph: '❤' },
  transport: { label: 'Transport', glyph: '🚌' },
  ecole: { label: 'École', glyph: '🎓' },
  loisirs: { label: 'Loisirs', glyph: '🎭' },
  artisanat: { label: 'Artisanat', glyph: '🔧' },
};

// Métiers des habitants (PNJ) : ils produisent les services du quotidien.
export const PNJ_JOBS = [
  { id: 'soignant', label: 'Soignant·e', service: 'sante', building: 'hopital' },
  { id: 'aide-soignant', label: 'Aide-soignant·e', service: 'sante', building: 'hopital' },
  { id: 'pharmacien', label: 'Pharmacien·ne', service: 'sante', building: 'commerce' },
  { id: 'medecin', label: 'Médecin', service: 'sante', building: 'hopital' },
  { id: 'boulanger', label: 'Boulanger·ère', service: 'nourriture', building: 'commerce' },
  { id: 'vendeur', label: 'Vendeur·se', service: 'nourriture', building: 'commerce' },
  { id: 'caissier', label: 'Caissier·ère', service: 'nourriture', building: 'commerce' },
  { id: 'cuisinier', label: 'Cuisinier·ère', service: 'loisirs', building: 'bar' },
  { id: 'serveur', label: 'Serveur·se', service: 'loisirs', building: 'bar' },
  { id: 'libraire', label: 'Libraire', service: 'loisirs', building: 'commerce' },
  { id: 'coiffeur', label: 'Coiffeur·se', service: 'loisirs', building: 'commerce' },
  { id: 'ouvrier', label: 'Ouvrier·ère', service: 'artisanat', building: 'usine' },
  { id: 'electricien', label: 'Électricien·ne', service: 'artisanat', building: 'usine' },
  { id: 'plombier', label: 'Plombier·ère', service: 'artisanat', building: 'usine' },
  { id: 'chauffeur', label: 'Chauffeur·se de bus', service: 'transport', building: null },
  { id: 'enseignant', label: 'Enseignant·e', service: 'ecole', building: 'ecole' },
  { id: 'facteur', label: 'Facteur·rice', service: 'transport', building: null },
  { id: 'jardinier', label: 'Jardinier·ère', service: 'loisirs', building: null },
  { id: 'pompier', label: 'Pompier·ère', service: 'sante', building: 'hopital' },
  { id: 'agent-entretien', label: 'Agent d’entretien', service: 'nourriture', building: 'commerce' },
  { id: 'livreur', label: 'Livreur·se', service: 'nourriture', building: null },
  { id: 'comptable', label: 'Comptable', service: 'artisanat', building: 'usine' },
];

export const CONTRACT_HOPITAL = {
  id: 'hopital-nuit',
  title: 'Hôpital de nuit',
  objective: '8 soignants sur le bloc 0 h – 6 h, fiabilité du quartier +10 %, 14 jours, 12 000 €',
  caregivers: 8,
  block: 'nuit',
  reliabilityTarget: 10,
  days: 14,
  budget: 12_000,
  baselineCaregivers: 2,
};

export const DECREES = {
  logement: { id: 'logement', label: 'Décret logement', glyph: '🛏', desc: 'Ouvre 6 lits d’urgence dans les logements.', max: 2, rechargeHours: 6 },
  primeNuit: { id: 'primeNuit', label: 'Prime de nuit', glyph: '🌙', desc: 'Renfort de 2 soignants les 2 prochaines nuits.', max: 2, rechargeHours: 6 },
};

export const SPEED_DAY = 1;
export const POP_RING = 12; // habitants requis par niveau de croissance
