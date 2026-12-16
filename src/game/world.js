/**
 * Construction de la ville à partir du relevé réel (releve.json) et d'une graine.
 * Aucun nom d'agent, aucune mission réelle, aucun chiffre de relevé n'est écrit
 * ici : tout est lu dans le relevé ou produit par le générateur à graine.
 */
import { BLOCKS, BUILDING_TYPES, COMMERCE_KINDS, CONTRACT_HOPITAL, HOUSING_KINDS, INITIAL_BUILDINGS, PNJ_JOBS } from './constants.js';
import { generateName, generatePortrait, makeRng } from './rng.js';
import { logJournal, pushFeed, remember } from './mind.js';

export const SAVE_VERSION = 3;

/** Découpe la grille 12×12 : routes aux colonnes/lignes 3 et 7, neuf îlots. */
export function cityBlocks() {
  const edges = [0, 4, 8, 12];
  const sizes = [3, 3, 4];
  const blocks = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      blocks.push({ id: `b${row}${col}`, x: edges[col], y: edges[row], w: sizes[col], h: sizes[row], row, col });
    }
  }
  return blocks;
}

function slotsOfBlock(block) {
  const { x, y, w, h } = block;
  const slots = [];
  const largeW = 2.1;
  const small = 1.45;
  const wide = w >= 4;
  if (wide) {
    slots.push({ kind: 'large', x: x + 0.2, y: y + (h - largeW) / 2, w: largeW, h: largeW, blockId: block.id });
    slots.push({ kind: 'small', x: x + 2.5, y: y + (h - small) / 2, w: small, h: small, blockId: block.id });
  } else {
    slots.push({ kind: 'large', x: x + (w - largeW) / 2, y: y + (h - largeW) / 2, w: largeW, h: largeW, blockId: block.id });
    const compact = 1.32;
    slots.push({ kind: 'small', x: x + (w - compact) / 2, y: y + 0.1, w: compact, h: compact, blockId: block.id, stack: 0 });
    slots.push({ kind: 'small', x: x + (w - compact) / 2, y: y + 1.58, w: compact, h: compact, blockId: block.id, stack: 1 });
  }
  return slots;
}

/** Place les bâtiments initiaux (10 de la spec) et calcule les emplacements libres. */
export function layoutCity(seed) {
  const rng = makeRng(seed, 'layout');
  const blocks = cityBlocks();
  const slotMap = new Map(blocks.map((block) => [block.id, slotsOfBlock(block)]));
  const wideBlocks = blocks.filter((b) => b.w >= 4);
  const narrowBlocks = blocks.filter((b) => b.w < 4);
  const order = [...rng.shuffle(wideBlocks), ...rng.shuffle(narrowBlocks)];

  const larges = rng.shuffle(INITIAL_BUILDINGS.filter((b) => (BUILDING_TYPES[b.type].size === 'large')));
  const smalls = rng.shuffle(INITIAL_BUILDINGS.filter((b) => (BUILDING_TYPES[b.type].size === 'small')));
  const placed = [];
  let cursor = 0;
  for (const spec of larges) {
    const block = order[cursor];
    cursor += 1;
    const slot = slotMap.get(block.id).find((s) => s.kind === 'large');
    placed.push({ ...spec, slot, blockId: block.id, compact: false });
  }
  for (let i = 0; i < smalls.length; i += 1) {
    const spec = smalls[i];
    if (i === smalls.length - 1 && i >= 4) {
      // Cinquième petit bâtiment : partage un îlot étroit avec un autre petit (deux créneaux empilés).
      const trick = order.find((block) => block.w < 4 && placed.filter((p) => p.blockId === block.id).length === 0);
      const block = trick || order.find((b) => b.w < 4);
      const slots = slotMap.get(block.id).filter((s) => s.kind === 'small');
      placed.push({ ...spec, slot: slots[0], blockId: block.id, compact: true });
      continue;
    }
    const block = order[cursor];
    cursor += 1;
    const slot = slotMap.get(block.id).find((s) => s.kind === 'small');
    placed.push({ ...spec, slot, blockId: block.id, compact: false });
  }
  // Un deuxième petit sur le même îlot pour le cinquième, s'il reste un créneau libre à côté.
  const used = placed.map((p) => `${p.slot.blockId}:${p.slot.x}:${p.slot.y}`);
  const freeSlots = [];
  for (const block of blocks) {
    const slots = slotMap.get(block.id);
    const blockPlaced = placed.filter((p) => p.blockId === block.id);
    for (const slot of slots) {
      if (blockPlaced.some((p) => p.slot === slot)) continue;
      if (slot.kind === 'large' && blockPlaced.length > 0) continue;
      if (slot.kind === 'small' && blockPlaced.some((p) => p.slot.kind === 'large')) {
        if (!slots.some((s) => s.kind === 'large' && s.x === slot.x)) continue;
      }
      const key = `${slot.blockId}:${slot.x}:${slot.y}`;
      if (used.includes(key)) continue;
      freeSlots.push(slot);
    }
  }
  // Un créneau large libre est déjà pris en compte ; on garde les petits créneaux restants.
  const usableFree = freeSlots.filter((slot) => {
    if (slot.kind === 'small') return true;
    return !placed.some((p) => p.blockId === slot.blockId);
  });
  return { placed, freeSlots: usableFree, blocks, rng };
}

function buildingName(type, rng, kindLabel) {
  const base = kindLabel || BUILDING_TYPES[type].label;
  const place = generateName(`lieu-${rng.int(0, 99999)}-${type}`, 'place');
  const styles = [`${base} ${place}`, `${base} du ${place}`, `${base} ${place}`, `${base} Saint-${place}`];
  return rng.pick(styles).slice(0, 30);
}

function makeBuilding(state, spec, slot, rng, { day = 1, compact = false } = {}) {
  const config = BUILDING_TYPES[spec.type];
  const id = `bld-${state.counters.building + 1}`;
  state.counters.building += 1;
  const building = {
    id,
    type: spec.type,
    kind: spec.kind || null,
    name: '',
    glyph: config.glyph,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    compact: Boolean(compact),
    openedDay: day,
    closed: false,
    capacity: config.base,
    beds: 0,
    comfort: 0.6,
    fatigueRate: 0.05,
    rent: 1,
    overflow: 0,
    overflowTotal: 0,
    boost: 0,
    clientsServed: 0,
    clientsLost: 0,
    occupants: [],
    workers: [],
    revenueToday: 0,
    lastClosedDay: null,
  };
  if (spec.type === 'logement') {
    const kind = HOUSING_KINDS[spec.kind] || HOUSING_KINDS.chambre;
    building.kind = spec.kind;
    building.beds = compact ? Math.max(6, Math.round(kind.beds * 0.55)) : kind.beds;
    building.comfort = kind.comfort;
    building.fatigueRate = kind.fatigue;
    building.rent = kind.rent;
    building.glyph = kind.glyph;
    building.name = buildingName('logement', rng, kind.short);
  } else if (spec.type === 'commerce') {
    const kind = spec.kind ? COMMERCE_KINDS.find((k) => k.id === spec.kind) : rng.pick(COMMERCE_KINDS);
    building.kind = kind.id;
    building.glyph = kind.glyph;
    building.service = kind.service;
    building.capacity = compact ? Math.round(config.base * 0.7) : config.base;
    building.name = buildingName('commerce', rng, kind.label);
  } else if (spec.type === 'bureau') {
    building.capacity = 30;
    building.name = buildingName('bureau', rng, 'Tour des bureaux');
  } else if (spec.type === 'hopital') {
    building.capacity = 8;
    building.name = buildingName('hopital', rng, 'Hôpital');
  } else if (spec.type === 'usine') {
    building.capacity = compact ? 3 : 4;
    building.name = buildingName('usine', rng, 'Usine');
  } else if (spec.type === 'bar') {
    building.capacity = compact ? 10 : 14;
    building.name = buildingName('bar', rng, 'Bar');
  } else {
    building.capacity = compact ? Math.round(config.base * 0.7) : config.base;
    building.name = buildingName(spec.type, rng, config.label);
  }
  state.buildings.push(building);
  return building;
}

/** Construit un bâtiment hors placement initial (croissance de la ville). */
export function makeBuildingPublic(state, spec, slot, rng, options = {}) {
  newPersonCounters(state);
  return makeBuilding(state, spec, slot, rng, options);
}

function newPersonCounters(state) {
  if (!state.counters) state.counters = { journal: 0, feed: 0, building: 0, pnj: 0, conflict: 0, report: 0 };
}

function pickHome(state) {
  const homes = state.buildings.filter((b) => b.type === 'logement' && !b.closed);
  let best = null;
  let bestScore = -Infinity;
  for (const home of homes) {
    const spare = home.beds + (home.bonusBeds || 0) - home.occupants.length;
    if (spare <= 0) continue;
    if (home.comfort > bestScore) {
      best = home;
      bestScore = home.comfort;
    }
  }
  if (best) return best.id;
  return homes.sort((a, b) => a.occupants.length - b.occupants.length)[0]?.id || null;
}

function placeWorker(state, pnj) {
  const wantedType = PNJ_JOBS.find((job) => job.id === pnj.job)?.building;
  if (!wantedType) return null;
  let candidates = state.buildings.filter((b) => b.type === wantedType && !b.closed);
  if (wantedType === 'commerce') {
    const exact = candidates.find((b) => b.service === pnj.service);
    if (exact) candidates = [exact];
  }
  if (!candidates.length) return null;
  // Répartir la charge : le bâtiment avec le moins de travailleurs du service.
  candidates.sort((a, b) => a.workers.length - b.workers.length);
  return candidates[0].id;
}

export function createPnj(state, rng, options = {}) {
  newPersonCounters(state);
  state.counters.pnj += 1;
  const index = state.counters.pnj;
  const name = generateName(`${state.seed}-pnj-${index}`, 'pnj');
  const job = options.job || rng.pick(PNJ_JOBS);
  const age = rng.int(19, 68);
  const children = options.children ?? (rng.chance(0.45) ? rng.int(1, 3) : 0);
  const pnj = {
    id: `pnj-${index}`,
    name,
    age,
    job: job.id,
    jobLabel: job.label,
    service: job.service,
    children,
    income: rng.int(1350, 2700),
    mood: rng.int(54, 82),
    fatigue: rng.int(8, 24),
    homeId: null,
    workId: null,
    portrait: generatePortrait(`${state.seed}-pnj-${index}`, { hueShift: index * 17 }),
    arrivedDay: state.day || 1,
    shiftBlocks: [],
    left: false,
    lastMood: 60,
    lifeEvent: null,
    color: `hsl(${(index * 47) % 360} 62% 62%)`,
  };
  pnj.homeId = pickHome(state);
  if (pnj.homeId) state.buildings.find((b) => b.id === pnj.homeId).occupants.push(pnj.id);
  pnj.workId = options.forceService === 'sante' ? placeWorker(state, { ...pnj, job: 'soignant', service: 'sante' }) : placeWorker(state, pnj);
  if (pnj.workId) state.buildings.find((b) => b.id === pnj.workId).workers.push(pnj.id);
  state.pnj.push(pnj);
  return pnj;
}

/** Crée une nouvelle ville à partir du relevé réel et de la graine. */
export function createWorld(releve, seed = 'idle-city') {
  const rng = makeRng(seed, 'world');
  const state = {
    version: SAVE_VERSION,
    seed,
    createdAt: Date.now(),
    savedAt: Date.now(),
    lastTick: Date.now(),
    day: 1,
    time: 8, // 8 h, bloc Aube
    speed: 1,
    nightBoost: false,
    treasury: 24_000,
    popularity: 62,
    reliability: 50,
    housingBonus: 0,
    nightBonusNights: 0,
    buildings: [],
    agents: [],
    pnj: [],
    mayor: null,
    journal: [],
    feed: [],
    conflicts: [],
    reports: [],
    stats: {
      tasksDone: 0,
      tasksTotal: releve.chantiers.reduce((n, c) => n + c.tasks.length, 0),
      clientsLost: 0,
      births: 0,
      arrivals: 0,
      left: 0,
      opened: 0,
      closed: 0,
      coupsDeMain: 0,
      bestCombo: 0,
      conflictsResolved: 0,
      missionDoneAt: null,
    },
    counters: { journal: 0, feed: 0, building: 0, pnj: 0, conflict: 0, report: 0 },
    missions: {
      flambeau: { assigned: false, completed: false, completedDay: null, taskWork: {}, taskBy: {} },
      hopital: { assigned: false, completed: false, spent: 0, nightsCovered: 0, nightsTotal: CONTRACT_HOPITAL.days, startedDay: null, deadlineDay: null, reliabilityStart: null, progress: 0 },
    },
    decrees: {
      logement: { charges: 2, recharge: 0 },
      primeNuit: { charges: 2, recharge: 0 },
    },
    plan: { day: 0, offices: {}, pnj: {}, needs: {} },
    services: {},
    housing: {},
    flags: { onboarded: false, tutorialSeen: false, firstConflict: false },
    seedCursor: 0,
    absence: null,
  };
  newPersonCounters(state);
  const { placed, freeSlots } = layoutCity(seed);
  state.freeSlots = freeSlots;
  // Les 3 commerces de départ couvrent les besoins essentiels : nourriture ×2 et loisirs.
  const initialCommerceKinds = ['boulangerie', 'superette', 'librairie'];
  let commerceSeen = 0;
  for (const item of placed) {
    let spec = item;
    if (item.type === 'commerce' && !item.kind) {
      spec = { ...item, kind: initialCommerceKinds[commerceSeen % initialCommerceKinds.length] };
      commerceSeen += 1;
    }
    makeBuilding(state, spec, item.slot, rng, { day: 1, compact: Boolean(item.compact) });
  }
  const bureau = state.buildings.find((b) => b.type === 'bureau');

  // ── Agents = travailleurs des bureaux (roster réel STARNET)
  const addAgent = (data) => {
    const agent = {
      id: data.id,
      name: data.name,
      kind: data.kind,
      officeId: data.officeId || null,
      role: data.role || '',
      mission: data.mission || '',
      cell: data.cell || '',
      glyph: data.glyph || '•',
      source: data.source || '',
      homeId: pickHome(state),
      workId: bureau ? bureau.id : null,
      mood: data.mood,
      fatigue: data.fatigue,
      salary: data.salary,
      shiftBlocks: [],
      memories: [],
      relations: {},
      portrait: generatePortrait(`${seed}-agent-${data.id}`, { hueShift: data.hue || 0 }),
      hiredDay: 1,
      lastProductivity: 1,
    };
    if (agent.homeId) state.buildings.find((b) => b.id === agent.homeId).occupants.push(agent.id);
    state.agents.push(agent);
    return agent;
  };

  const { hero, offices } = releve.roster;
  const mayor = addAgent({
    id: 'maire',
    name: hero.name,
    kind: 'maire',
    role: hero.role,
    glyph: hero.glyph,
    source: hero.source,
    mood: 72,
    fatigue: 10,
    salary: 0,
    hue: 40,
  });
  state.mayor = mayor;

  for (const office of offices) {
    if (office.future || !office.patron) continue;
    addAgent({
      id: `patron-${office.id}`,
      name: office.patron.name,
      kind: 'patron',
      officeId: office.id,
      role: office.patron.role,
      glyph: office.patron.glyph,
      source: office.patron.source,
      mood: 70,
      fatigue: 12,
      salary: 0,
      hue: 120,
    });
    office.team.forEach((member, index) => {
      addAgent({
        id: `${office.id}-${member.id}`,
        name: member.name,
        kind: 'agent',
        officeId: office.id,
        role: member.role || 'Agent de bureau',
        mission: member.mission || '',
        cell: member.cell || '',
        glyph: member.glyph,
        source: member.source,
        mood: rng.int(58, 80),
        fatigue: rng.int(8, 26),
        salary: 0,
        hue: index * 23,
      });
    });
  }

  // ── PNJ = habitants, producteurs des services du quotidien
  const healthJobs = ['soignant', 'aide-soignant', 'medecin', 'pharmacien'];
  for (let i = 0; i < 20; i += 1) {
    const pnjRng = makeRng(seed, `pnj-init-${i}`);
    const isHealth = i < 4;
    const job = isHealth
      ? PNJ_JOBS.find((j) => j.id === healthJobs[i % healthJobs.length])
      : pnjRng.pick(PNJ_JOBS.filter((j) => !healthJobs.includes(j.id)));
    createPnj(state, pnjRng, { job, forceService: isHealth ? 'sante' : undefined });
  }

  // Occupation des logements : les agents restants prennent les lits libres.
  for (const agent of state.agents) {
    if (agent.homeId) continue;
    agent.homeId = pickHome(state);
    if (agent.homeId) state.buildings.find((b) => b.id === agent.homeId).occupants.push(agent.id);
  }

  buildPlan(state, rng);
  logJournal(state, mayor, `La ville s’éveille. ${state.buildings.length} bâtiments, ${state.agents.length} agents de bureau, ${state.pnj.length} habitants. Relevé réel du ${releve.source.commit.slice(0, 8)} chargé.`, { tone: 'good', source: releve.source.repo });
  pushFeed(state, { kind: 'city', text: `Jour 1 — la ville tourne sans toi`, valence: 0.2 });
  state.initial = {
    chantiers: releve.chantiers.length,
    tasks: state.stats.tasksTotal,
    agents: state.agents.length,
    pnj: state.pnj.length,
  };
  return state;
}

/** Le patron de chaque bureau construit le planning : blocs travaillés + pause obligatoire. */
export function buildPlan(state, rng = makeRng(state.seed, `plan-${state.day}`)) {
  const plan = { day: state.day, offices: {}, pnj: {}, needs: {} };
  const officePriority = {
    acquisition: { primary: 'aube', secondary: 'jour' },
    source: { primary: 'jour', secondary: 'aube' },
    nuit: { primary: 'nuit', secondary: 'soir' },
  };
  const offices = [...new Set(state.agents.filter((a) => a.officeId).map((a) => a.officeId))];
  for (const officeId of offices) {
    const team = state.agents.filter((a) => a.officeId === officeId && a.kind === 'agent');
    const priority = officePriority[officeId] || { primary: 'jour', secondary: 'aube' };
    const patron = state.agents.find((a) => a.officeId === officeId && a.kind === 'patron');
    const sorted = [...team].sort((a, b) => a.fatigue - b.fatigue || rng() - 0.5);
    const half = Math.ceil(team.length / 2);
    plan.offices[officeId] = { shifts: {}, coverage: {} };
    sorted.forEach((agent, index) => {
      const needsRest = agent.fatigue > 62;
      let blocks;
      if (needsRest) blocks = index < half ? [priority.primary] : [priority.secondary];
      else if (index < half) blocks = [priority.primary, priority.secondary];
      else if (officeId === 'nuit') blocks = index < half + 2 ? [priority.primary, priority.secondary] : [priority.primary];
      else blocks = [priority.secondary, priority.primary];
      if (officeId === 'nuit' && agent.fatigue > 70) blocks = [priority.secondary];
      plan.offices[officeId].shifts[agent.id] = blocks;
      agent.shiftBlocks = blocks;
    });
    // Couverture par bloc : agents présents / besoin du bureau (moitié de l'équipe).
    const need = { nuit: 0, aube: 0, jour: 0, soir: 0 };
    const priorityNeed = Math.max(1, Math.ceil(team.length / 3));
    need[priority.primary] = priorityNeed;
    need[priority.secondary] = Math.max(1, Math.floor(team.length / 3));
    if (officeId === 'nuit') need.soir = Math.max(1, Math.ceil(team.length / 3));
    if (patron) patron.shiftBlocks = officeId === 'nuit' ? ['nuit', 'soir'] : ['jour', 'aube'];
    for (const block of BLOCKS) {
      const present = team.filter((a) => plan.offices[officeId].shifts[a.id]?.includes(block.id)).length;
      plan.offices[officeId].coverage[block.id] = { present, need: need[block.id], ok: present >= need[block.id] };
    }
  }
  // Planning de l'hôpital (soignants PNJ) : besoin 2 par bloc, 8 la Nuit si mission active.
  const pnjShifts = {};
  const hopitalMission = state.missions.hopital.assigned && !state.missions.hopital.completed;
  for (const pnj of state.pnj) {
    if (pnj.left) continue;
    const jobDef = PNJ_JOBS.find((j) => j.id === pnj.job);
    const blocks = [];
    if (pnj.service === 'sante') {
      blocks.push('nuit');
      if (jobDef?.building === 'hopital' && pnj.fatigue < 70) blocks.push('aube');
    } else if (jobDef?.building === 'bar') {
      blocks.push('soir');
      if (pnj.fatigue < 65) blocks.push('nuit');
    } else if (pnj.service === 'transport') {
      blocks.push('aube', 'jour');
    } else if (pnj.fatigue < 65) {
      blocks.push('aube', 'jour');
    } else {
      blocks.push('jour');
    }
    pnjShifts[pnj.id] = blocks;
    pnj.shiftBlocks = blocks;
  }
  plan.pnj = { shifts: pnjShifts, coverage: {} };
  const healthWorkers = state.pnj.filter((p) => !p.left && p.service === 'sante');
  for (const block of BLOCKS) {
    const present = state.pnj.filter((p) => !p.left && pnjShifts[p.id]?.includes(block.id) && ['sante', 'nourriture', 'loisirs', 'artisanat', 'ecole', 'transport'].includes(p.service)).length;
    let need = block.id === 'nuit' ? 2 : 4;
    if (block.id === 'nuit') need = hopitalMission ? CONTRACT_HOPITAL.caregivers : 2;
    const presentBlock = block.id === 'nuit'
      ? healthWorkers.filter((p) => pnjShifts[p.id]?.includes('nuit')).length + (state.nightBonusNights > 0 ? 2 : 0)
      : state.pnj.filter((p) => !p.left && pnjShifts[p.id]?.includes(block.id)).length;
    plan.pnj.coverage[block.id] = { present: presentBlock, totalPresent: present, need, ok: presentBlock >= need, health: block.id === 'nuit' };
  }
  state.plan = plan;
  return plan;
}
