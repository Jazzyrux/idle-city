/**
 * Journal, souvenirs et conscience relative des agents.
 *
 * La conscience n'est jamais écrite en dur : elle est recalculée à partir des
 * souvenirs datés que l'agent a réellement vécus dans la simulation (travail,
 * logement, trajets, relations, joies et galères, ce qu'il voit du maire et
 * des habitants). C'est une conscience simulée : elle ne prétend pas qu'un
 * agent pense pour de vrai.
 */
export const MEMORY_KINDS = ['work', 'patron', 'mayor', 'city', 'fatigue', 'life', 'relation'];
const MAX_MEMORY = 28;
const MAX_JOURNAL = 400;
const MAX_FEED = 40;

export function clockLabel(state) {
  const hour = Math.floor(state.time) % 24;
  const minute = Math.floor((state.time - Math.floor(state.time)) * 60);
  return `J${state.day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function logJournal(state, actor, text, extra = {}) {
  const entry = {
    id: `j${state.counters.journal + 1}`,
    day: state.day,
    hour: Math.floor(state.time) % 24,
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role || actor.kind || '',
    text,
    tone: extra.tone || 'info',
    proof: extra.proof || null,
    source: extra.source || null,
  };
  state.counters.journal += 1;
  state.journal.push(entry);
  if (state.journal.length > MAX_JOURNAL) state.journal.splice(0, state.journal.length - MAX_JOURNAL);
  return entry;
}

export function pushFeed(state, event) {
  const entry = {
    id: `f${state.counters.feed + 1}`,
    day: state.day,
    hour: Math.floor(state.time) % 24,
    kind: event.kind || 'info',
    text: event.text,
    buildingId: event.buildingId || null,
    valence: event.valence ?? 0,
  };
  state.counters.feed += 1;
  state.feed.push(entry);
  if (state.feed.length > MAX_FEED) state.feed.splice(0, state.feed.length - MAX_FEED);
  return entry;
}

export function findAgent(state, id) {
  return state.agents.find((agent) => agent.id === id) || null;
}

/** Ajoute un souvenir daté et met à jour les relations citées. */
export function remember(state, agentId, memory) {
  const agent = findAgent(state, agentId);
  if (!agent) return null;
  const entry = {
    day: state.day,
    hour: Math.floor(state.time) % 24,
    kind: memory.kind || 'life',
    text: memory.text,
    valence: Math.max(-1, Math.min(1, memory.valence ?? 0)),
    with: Array.isArray(memory.with) ? memory.with.slice(0, 3) : [],
  };
  agent.memories.push(entry);
  if (agent.memories.length > MAX_MEMORY) agent.memories.shift();
  for (const other of entry.with) {
    if (!other || other === agentId) continue;
    agent.relations[other] = (agent.relations[other] || 0) + (entry.valence >= 0 ? 1 : -1);
    const peer = findAgent(state, other);
    if (peer) peer.relations[agentId] = (peer.relations[agentId] || 0) + (entry.valence >= 0 ? 1 : -1);
  }
  return entry;
}

/** Souvenir partagé par toute une équipe de bureau (même fait vécu). */
export function rememberTeam(state, officeId, memory, { includePatron = true, withIds = [] } = {}) {
  for (const agent of state.agents) {
    if (agent.officeId !== officeId) continue;
    if (!includePatron && agent.kind === 'patron') continue;
    remember(state, agent.id, withIds.length ? { ...memory, with: withIds } : memory);
  }
}

const pct = (value) => Math.round(value * 100);

/**
 * Conscience relative dérivée des souvenirs :
 *  - opinions chiffrées (-100..100) sur le maire, le patron, la ville ;
 *  - traits émergeant des motifs vécus ;
 *  - récit construit avec les souvenirs les plus marquants.
 */
export function deriveConsciousness(agent) {
  const memories = agent.memories || [];
  const by = (kind) => memories.filter((m) => m.kind === kind);
  const avg = (list, fallback = 0) =>
    list.length ? list.reduce((sum, m) => sum + m.valence, 0) / list.length : fallback;

  const work = by('work');
  const fatigue = by('fatigue');
  const mayor = by('mayor');
  const patron = by('patron');
  const city = by('city');
  const life = by('life');
  const relation = by('relation');

  const patronScore = Math.round(
    (agent.mood - 55) * 0.9 + avg(patron) * 45 + (agent.fatigue > 70 ? -18 : 0) + (life.length ? avg(life) * 10 : 0),
  );
  const mayorScore = Math.round(
    (avg(mayor) || 0) * 55 + (city.length ? avg(city) * 25 : 0) + (agent.fatigue > 80 ? -14 : 0) + (life.length ? avg(life) * 8 : 0),
  );
  const cityScore = Math.round(
    (avg(city) || 0) * 50 + (avg(life) || 0) * 20 + (agent.mood - 55) * 0.8 + relation.length * 2,
  );
  const clamp = (n) => Math.max(-100, Math.min(100, n));

  const traits = [];
  if (work.length >= 2 && avg(work) > 0.15) traits.push('Fier de son bureau');
  if (work.length >= 2 && avg(work) <= 0.15) traits.push('Doute de sa charge');
  if (fatigue.length >= 2 || agent.fatigue > 70) traits.push('Épuisé, réclame du repos');
  if (patron.length >= 2) traits.push(avg(patron) >= 0 ? 'Fait confiance à son patron' : 'Juge son patron sévère');
  if (mayor.length >= 2) traits.push(avg(mayor) >= 0 ? 'Voit le maire agir' : 'Trouve le maire sourd');
  if (life.length >= 1 && avg(life) > 0.2) traits.push('Attaché à la ville');
  if (life.length >= 1 && avg(life) < -0.2) traits.push('Pense à partir');
  if (relation.length >= 1 && avg(relation) > 0.2) traits.push('Tisse des liens');
  if (!traits.length) traits.push(agent.memories.length ? 'Observateur discret' : 'Nouveau venu');

  const notable = [...memories]
    .sort((a, b) => Math.abs(b.valence) - Math.abs(a.valence) || b.day - a.day)
    .slice(0, 4);
  const narrative = notable.map((m) => ({
    when: `J${m.day} ${String(m.hour).padStart(2, '0')} h`,
    text: m.text,
    valence: m.valence,
  }));

  let label = 'Regard neuf sur la ville';
  if (mayorScore > 30 && patronScore > 20) label = 'Confiant dans l’élan de la ville';
  else if (mayorScore < -25) label = 'Critique envers le maire';
  else if (patronScore < -25) label = 'En tension avec son patron';
  else if (agent.fatigue > 75) label = 'Épuisé par le rythme';
  else if (memories.length >= 4) label = 'Suppose que la ville peut mieux faire';
  else if (memories.length >= 1) label = 'Commence à se faire une idée';

  return {
    mayor: clamp(mayorScore),
    patron: clamp(patronScore),
    city: clamp(cityScore),
    work: clamp(Math.round(avg(work) * 70 + (work.length ? 10 : 0) - 10)),
    traits,
    label,
    narrative,
    memoryCount: memories.length,
    simulated: true,
  };
}

/** Productivité d'un agent : dépend de son humeur, sa fatigue et sa conscience. */
export function productivityOf(agent) {
  const mind = deriveConsciousness(agent);
  const base = 0.75 + agent.mood / 220 - agent.fatigue / 260 + mind.patron / 420 + mind.city / 700;
  return Math.max(0.35, Math.min(1.45, base));
}
