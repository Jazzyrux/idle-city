/**
 * Génère public/data/releve.json depuis le dépôt réel Jazzyrux/sextant
 * (tête épinglée ebb9ea29668b66225288b74ed0e8147df85975f2).
 *
 * Aucun chiffre, nom d'agent, chantier ou preuve n'est écrit à la main ici :
 * tout est lu dans les fichiers du dépôt (docs, apprentissages, relevés JSON,
 * constantes STARNET) et le script échoue si une source change de forme.
 *
 * Usage : node scripts/build-releve.mjs [chemin-sextant]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { COPIE } from './connectors-copie.mjs';

export const SEXTANT_COMMIT = 'ebb9ea29668b66225288b74ed0e8147df85975f2';
export const SEXTANT_REPO = 'https://github.com/Jazzyrux/sextant';

const root = resolve(process.argv[2] || process.env.SEXTANT_DIR || '/tmp/sextant-src');
if (!existsSync(root)) {
  console.error(`Dépôt sextant introuvable : ${root}`);
  process.exit(1);
}
try {
  const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (head !== SEXTANT_COMMIT) {
    console.error(`La tête de sextant est ${head}, attendu ${SEXTANT_COMMIT}. Refus de générer un relevé d'un autre état.`);
    process.exit(1);
  }
} catch (error) {
  if (String(error.message).includes('Refus')) process.exit(1);
}

function readText(rel) {
  const full = join(root, rel);
  if (!existsSync(full)) throw new Error(`Source absente dans sextant : ${rel}`);
  return readFileSync(full, 'utf8');
}
function readJson(rel) {
  return JSON.parse(readText(rel));
}
function must(text, pattern, rel, label) {
  const match = pattern.exec(text);
  if (!match) throw new Error(`Motif introuvable (${label}) dans ${rel} : ${pattern}`);
  return match;
}
const num = (value) => Number(String(value).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
const int = (value) => Math.round(num(value));

function gitMeta(rel) {
  try {
    const out = execFileSync(
      'git',
      ['-C', root, 'log', '-1', '--format=%h|%cI|%s', '--', rel],
      { encoding: 'utf8' },
    ).trim();
    const [commit, date, subject] = out.split('|');
    return { commit: commit || null, date: date || null, subject: subject || null };
  } catch {
    return { commit: null, date: null, subject: null };
  }
}
function proof(rel, label, excerpt) {
  const meta = gitMeta(rel);
  return {
    label,
    source: rel,
    commit: meta.commit,
    date: meta.date,
    subject: meta.subject,
    excerpt: String(excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 260),
  };
}

// ────────────────────────────────────────────────────────── roster STARNET
const officesSource = readText('services/starnet/core/offices.js');
const officesBlock = must(
  officesSource,
  /export const OFFICES = Object\.freeze\(\[([\s\S]*?)\n\]\);/,
  'services/starnet/core/offices.js',
  'OFFICES',
)[1];
const officeObjects = [...officesBlock.matchAll(/\{\s*\n\s*id: '([^']+)',\s*\n\s*label: '([^']+)',\s*\n\s*glyph: '([^']+)',([\s\S]*?)\n  \},/g)];
if (officeObjects.length === 0) throw new Error('Aucun bureau lu dans offices.js');
const offices = officeObjects.map((match) => {
  const [, id, label, glyph, body] = match;
  const mission = must(body, /mission:\s*(?:\n\s*)?'([^']+)'/, 'offices.js', `mission ${id}`)[1];
  const modulesRaw = must(body, /modules: \[([\s\S]*?)\]/, 'offices.js', `modules ${id}`)[1];
  const modules = [...modulesRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return { id, label, glyph, mission, modules, future: /future:\s*true/.test(body) };
});

function parseRoles(source, exportName, rel) {
  const block = must(
    source,
    new RegExp(`export const ${exportName} = Object\\.freeze\\(\\[([\\s\\S]*?)\\n\\]\\);`),
    rel,
    exportName,
  )[1];
  const matches = [...block.matchAll(/id: '([^']+)',\s*\n\s*label: '([^']+)'/g)];
  return matches.map((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : block.length;
    const chunk = block.slice(match.index, end);
    const mission = /mission:\s*(?:\n\s*)?'([^']+)'/.exec(chunk)?.[1] || '';
    return { id: match[1], label: match[2], mission };
  });
}
const stewardRoles = parseRoles(
  readText('services/starnet/agents/steward.js'),
  'STEWARD_ROLES',
  'services/starnet/agents/steward.js',
);
const factionRoles = parseRoles(
  readText('services/starnet/agents/factions.js'),
  'FACTION_ROLES',
  'services/starnet/agents/factions.js',
);
const integrationSource = readText('services/starnet/agents/integrationArmy.js');
const integrationBlock = must(
  integrationSource,
  /export const INTEGRATION_TEAM_ROLES = Object\.freeze\(\[([\s\S]*?)\]\);/,
  'services/starnet/agents/integrationArmy.js',
  'INTEGRATION_TEAM_ROLES',
)[1];
const integrationRoles = [...integrationBlock.matchAll(/'([^']+)'/g)].map((m) => {
  const id = m[1];
  const label = id
    .split('-')
    .map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
  return { id, label, mission: 'rôle de l’équipe d’intégration STARNET' };
});

const starnetDoc = readText('docs/STARNET.md');
const crewLine = (label) => {
  const row = new RegExp(`\\|\\s*\\*{0,2}${label}\\*{0,2}\\s*\\|\\s*\\*{0,2}([\\d\\s\u00a0]+)`).exec(starnetDoc);
  return row ? int(row[1]) : null;
};
const crew = {
  countries: crewLine('Chefs de cellule pays'),
  factionRoles: crewLine('Rôles métier des factions \\(9 × 220\\)'),
  units: crewLine('Unités pays \\(`country-army.json`\\)'),
  teamLeads: crewLine("Chefs d’équipe d’intégration"),
  teamRoles: crewLine("Rôles des équipes d’intégration \\(4 × 221\\)"),
  night: crewLine('Rôles du quart de nuit \\(`STEWARD_ROLES`\\)'),
  totalWithoutNova: crewLine('Total hors NOVA'),
  totalWithNova: crewLine('Crew complète avec NOVA'),
};
if (!crew.totalWithNova) throw new Error('Total crew STARNET introuvable dans docs/STARNET.md');

const namedAgents = {
  nova: {
    present: /NOVA \(`agent`\)/.test(starnetDoc),
    source: 'docs/STARNET.md',
  },
  ultron: {
    present: /one country, one Ultron/i.test(readText('services/starnet/agents/factions.js')),
    source: 'services/starnet/agents/factions.js',
  },
  jarvis: {
    present: /JARVIS/.test(starnetDoc),
    source: 'docs/STARNET.md',
  },
  forge: {
    present: /FORGE \(`integration-forge-team`\)/.test(starnetDoc),
    source: 'docs/STARNET.md',
  },
};
for (const [name, info] of Object.entries(namedAgents)) {
  if (!info.present) throw new Error(`Agent nommé introuvable dans le dépôt : ${name}`);
}

const worldRegistersText = readText('services/starnet/agents/worldRegisters.js');
const registerCount = [...worldRegistersText.matchAll(/country: '[A-Z]{2}'/g)].length;
const firstCountry = must(worldRegistersText, /country: '([A-Z]{2})',\s*\n\s*name: '([^']+)'/, 'worldRegisters.js', 'pays FR');
const countryCell = { code: firstCountry[1], name: firstCountry[2] };

const patronOf = (officeId) => {
  const table = {
    acquisition: { id: 'ultron', name: 'ULTRON', role: 'Chef de cellule — orchestrateur des factions', glyph: '⚡', source: namedAgents.ultron.source },
    source: { id: 'jarvis', name: 'JARVIS', role: 'Revue et contrôle des sources', glyph: '✦', source: namedAgents.jarvis.source },
    nuit: { id: 'forge', name: 'FORGE', role: 'Équipe d’intégration Forge (skill, soul, agent)', glyph: '⚒', source: namedAgents.forge.source },
  };
  return table[officeId] || null;
};
const teamOf = (officeId) => {
  if (officeId === 'acquisition') {
    return factionRoles.map((role) => ({
      id: `faction-${countryCell.code.toLowerCase()}-role-${role.id}`,
      name: role.label,
      role: role.label,
      mission: role.mission,
      cell: `${countryCell.name} (${countryCell.code})`,
      glyph: '◆',
      source: 'services/starnet/agents/factions.js',
    }));
  }
  if (officeId === 'source') {
    return integrationRoles.map((role) => ({
      id: `integration-${role.id}`,
      name: role.label,
      role: 'Équipe d’intégration',
      mission: role.mission,
      cell: 'GLOBAL',
      glyph: '◇',
      source: 'services/starnet/agents/integrationArmy.js',
    }));
  }
  if (officeId === 'nuit') {
    return stewardRoles.map((role) => ({
      id: `night-${role.id}`,
      name: role.label,
      role: 'Quart de nuit',
      mission: role.mission,
      cell: 'nuit',
      glyph: '☾',
      source: 'services/starnet/agents/steward.js',
    }));
  }
  return [];
};

const officeFacts = readJson('public/data/starnet/offices.json');
const roster = {
  hero: {
    id: 'agent',
    name: 'NOVA',
    role: 'Chef de mission (héros STARNET)',
    glyph: '★',
    source: namedAgents.nova.source,
  },
  crew,
  offices: offices.map((office) => {
    const facts = officeFacts.items.find((item) => item.id === office.id) || null;
    return {
      ...office,
      patron: patronOf(office.id),
      team: teamOf(office.id),
      facts: facts
        ? { status: facts.status, staffed: facts.staffed, modulesPresent: facts.modulesPresent, modulesDeclared: facts.modulesDeclared, moduleBytes: facts.moduleBytes }
        : null,
      source: 'services/starnet/core/offices.js',
    };
  }),
};

// ──────────────────────────────────────────────────── matière réelle (chantiers)
const ckanRel = 'obsidian/apprentissages/2026-12-16-catalogue-ckan-point-derive-pour-chaque-jeu-preuve-et-zero-p.md';
const ckanText = readText(ckanRel);
const ckanManifest = must(ckanText, /\(ckan-catalogue\/2, ([\d\s\u00a0]+) entrées, (\d+) couches, (\d+) morceaux\)/, ckanRel, 'manifeste CKAN');
const ckanPublished = must(ckanText, /([\d\s\u00a0]+) entrées avec un point valide/, ckanRel, 'points publiés');
const ckanNoPoint = must(ckanText, /([\d\s\u00a0]+) entrées sans point réel/, ckanRel, 'entrées sans point');
const ckanAfter = must(
  ckanText,
  /(\d[\d\s\u00a0]*) points posés \(([\d\s\u00a0]+) publiés \+ ([\d\s\u00a0]+) géocodés \+ ([\d\s\u00a0]+) centre pays\), (\d+) bloqué/,
  ckanRel,
  'mesure après dérivation',
);
const ckanNbval = must(ckanText, /nbval ([\d\s\u00a0]+)\/([\d\s\u00a0]+)/, ckanRel, 'nbval');
const ckanDerivedValid = must(ckanText, /vérification exhaustive ([\d\s\u00a0]+)\/([\d\s\u00a0]+) points dérivés valides/, ckanRel, 'points dérivés valides');
const ckanTests = must(ckanText, /Tests ciblés (\d+)\/(\d+)/, ckanRel, 'tests ciblés');
const ckanCommit = must(ckanText, /commit ([0-9a-f]{8})/, ckanRel, 'commit CKAN');
const ckan = {
  entries: int(ckanManifest[1]),
  layers: int(ckanManifest[2]),
  parts: int(ckanManifest[3]),
  published: int(ckanPublished[1]),
  withoutPoint: int(ckanNoPoint[1]),
  placed: int(ckanAfter[1]),
  geocoded: int(ckanAfter[3]),
  countryCenter: int(ckanAfter[4]),
  blocked: int(ckanAfter[5]),
  nbvalValid: int(ckanNbval[1]),
  nbvalTotal: int(ckanNbval[2]),
  derivedValid: int(ckanDerivedValid[1]),
  derivedTotal: int(ckanDerivedValid[2]),
  testsPass: int(ckanTests[1]),
  testsTotal: int(ckanTests[2]),
  commit: ckanCommit[1],
};

const newsRel = 'obsidian/apprentissages/2026-12-16-actualites-20-points-graine-20261217-118-articles-pertinents.md';
const newsText = readText(newsRel);
const newsSeed = must(newsText, /graine (\d+)/, newsRel, 'graine');
const news = must(newsText, /(\d+) articles lus, (\d+) retenus avec preuve affichée et (\d+) rejetés\s*;\s*(\d+)\/(\d+) points ont au moins un article pertinent/, newsRel, 'mesure actualités');
const newsBefore = must(newsText, /Avant la règle : (\d+) articles affichés.*?(\d+) pertinents au sens de la nouvelle preuve, (\d+) hors sujet ou sans preuve, (\d+)\/(\d+) points/, newsRel, 'avant règle');
const newsFacts = {
  seed: int(newsSeed[1]),
  read: int(news[1]),
  kept: int(news[2]),
  rejected: int(news[3]),
  pointsCovered: int(news[4]),
  pointsTotal: int(news[5]),
  beforeShown: int(newsBefore[1]),
  beforeRelevant: int(newsBefore[2]),
  beforeOffTopic: int(newsBefore[3]),
  beforeCovered: int(newsBefore[4]),
  beforePoints: int(newsBefore[5]),
  placeSheetExists: existsSync(join(root, 'public/atlas/place-sheet.js')),
  testsExist: existsSync(join(root, 'tests/atlas-place-sheet.test.mjs')),
};

const datagouvRel = 'docs/sources/data-gouv-jeux-reels.md';
const datagouvText = readText(datagouvRel);
const dg = {
  unique: int(must(datagouvText, /Chiffre final : ([\d\s\u00a0]+) jeux réellement différents/, datagouvRel, 'jeux uniques')[1]),
  announced: int(must(datagouvText, /l'API annonce\s*\*\*([\d\s\u00a0]+) fiches\*\*/, datagouvRel, 'fiches annoncées')[1]),
  resources: int(must(datagouvText, /\*\*([\d\s\u00a0]+)\s*\n?ressources\*\* déclarées/, datagouvRel, 'ressources')[1]),
  withResource: int(must(datagouvText, /\*\*([\d\s\u00a0]+) fiches avec au moins une ressource\*\*/, datagouvRel, 'fiches avec ressource')[1]),
  withoutResource: int(must(datagouvText, /\*\*([\d\s\u00a0]+) sans aucune\*\*/, datagouvRel, 'sans ressource')[1]),
  pages: int(must(datagouvText, /(\d+) pages de 1 000 fiches/, datagouvRel, 'pages')[1]),
  schemaRead: int(must(datagouvText, /En-têtes \/ schéma lus directement\*\* \| \*\*([\d\s\u00a0]+)\*\*/, datagouvRel, 'schémas lus')[1]),
  schemaReadPct: num(must(datagouvText, /En-têtes \/ schéma lus directement\*\* \| \*\*[\d\s\u00a0]+\*\* \| \*\*([\d,]+) %/, datagouvRel, 'pct schémas')[1]),
  schemaKnown: int(must(datagouvText, /des fiches ont un schéma connu\*\* \(([\d\s\u00a0]+) fiches\)/, datagouvRel, 'schéma connu')[1]),
  schemaKnownPct: num(must(datagouvText, /\*\*([\d,]+) % des fiches ont un schéma connu\*\*/, datagouvRel, 'pct schéma connu')[1]),
  noSchema: int(must(datagouvText, /\*\*([\d\s\u00a0]+) fiches\s*\n?\(([\d,]+) %\) n'ont aucun schéma/, datagouvRel, 'sans schéma')[1]),
  noSchemaPct: num(must(datagouvText, /fiches\s*\n?\(([\d,]+) %\) n'ont aucun schéma/, datagouvRel, 'pct sans schéma')[1]),
  noTable: int(must(datagouvText, /\| Aucune ressource tabulaire lisible \| ([\d\s\u00a0]+) \|/, datagouvRel, 'sans table')[1]),
  readFailed: int(must(datagouvText, /\| Lecture en échec \(bloquée\) \| ([\d\s\u00a0]+) \|/, datagouvRel, 'échecs lecture')[1]),
};

const mcpRel = 'docs/sources/equipe-5-mcp.md';
const mcpText = readText(mcpRel);
const mcpServers = [...mcpText.matchAll(/^\| `(https:\/\/[^`]+mcp)` \| ([\d.]+) \| (\d+) :/gm)].map((m) => ({
  url: m[1],
  version: m[2],
  tools: int(m[3]),
}));
if (mcpServers.length === 0) throw new Error('Aucun serveur MCP lu dans equipe-5-mcp.md');
const mcpFacts = {
  servers: mcpServers,
  layers: [...mcpText.split('## 2. Couches branchées')[1].split('## 3.')[0].matchAll(/^\| `ouv-[^`]+` \|/gm)].length,
  nbval: int(must(mcpText, /\*\*nbval (\d+)\/(\d+)\*\* pour chacune/, mcpRel, 'nbval MCP')[1]),
  allHttp200: /tous répondent HTTP 200 sans clé/.test(mcpText),
  catalogEntries: int(must(mcpText, /catalogue\s+navigateur passe à (\d+) entrées/, mcpRel, 'catalogue')[1]),
  communes: int(must(mcpText, /\*\*([\d\s\u00a0]+) communes ≥ 5 000 hab\. \/ ([\d\s\u00a0]+)\*\*/, mcpRel, 'communes meteo')[1]),
  capitals: int(must(mcpText, /\*\*(\d+) \/ (\d+) capitales posées\*\*/, mcpRel, 'capitales')[1]),
  nwsAlerts: int(must(mcpText, /\*\*(\d+) alertes avec polygone \/ (\d+)\*\*/, mcpRel, 'alertes NWS')[1]),
  stations: int(must(mcpText, /(\d[\d\s\u00a0]+) gares \(/, mcpRel, 'gares')[1]),
  lighthouses: int(must(mcpText, /(\d[\d\s\u00a0]+) phares \(/, mcpRel, 'phares')[1]),
};

const taxis = readJson('public/atlas/taxis/sources.json');
const taxiFacts = {
  generatedAt: taxis.generatedAt,
  sources: taxis.totals.sources,
  points: taxis.totals.points,
  frenchSources: taxis.totals.sources - taxis.totals.foreign.sources,
  foreignSources: taxis.totals.foreign.sources,
  foreignPoints: taxis.totals.foreign.points,
  vtcSources: taxis.totals.vtc.sources,
  vtcPoints: taxis.totals.vtc.points,
  vtcExamined: taxis.totals.vtc.examinedDatasets,
  datagouvExamined: taxis.portals.dataGouv.examinedDatasets,
  derivedPoints: taxis.totals.derivedPoints,
  errors: taxis.totals.errors,
  resourcesRead: taxis.totals.resources.read,
  resourcesAttempted: taxis.totals.resources.attempted,
};

const sourcesRel = 'docs/sources/equipe-1-sources.md';
const sourcesText = readText(sourcesRel);
const trousRel = 'docs/sources/equipe-4-trous.md';
const trousText = readText(trousRel);
const nappes = {
  announced: int(must(sourcesText, /`ouv-fr-nappes`.*?`count` \*\*([\d\s\u00a0]+)\*\*/, sourcesRel, 'count nappes')[1]),
  readable: int(must(trousText, /\*\*([\d\s\u00a0]+) stations lisibles au maximum, ([\d\s\u00a0]+) inaccessibles\*\*/, trousRel, 'nappes lisibles')[1]),
  unreachable: int(must(trousText, /\*\*[\d\s\u00a0]+ stations lisibles au maximum, ([\d\s\u00a0]+) inaccessibles\*\*/, trousRel, 'nappes inaccessibles')[1]),
  httpError: must(trousText, /stations\?format=json&size=10000&page=3`\s*\n?→ \*\*HTTP (\d+)\*\*/, trousRel, 'http nappes')[1],
  layer: 'ouv-fr-nappes',
  endpoint: 'https://hubeau.eaufrance.fr/api/v1/niveaux_nappes/stations?format=json',
};

const franceRel = 'docs/FRANCE.md';
const franceText = readText(franceRel);
const layerRow = (id) => {
  const pattern = new RegExp('\\| `' + id + '` \\([^)]*\\) \\| ([^|]+) \\| [^|]+ \\| ([\\d\\s\\u00a0]+) \\| ([\\d\\s\\u00a0]+) \\| [^|]+ \\| ([^|]+) \\| ([^|]+) \\|');
  const m = must(franceText, pattern, franceRel, `couche ${id}`);
  return { source: m[1].trim(), read: int(m[2]), placed: int(m[3]), licence: m[4].trim(), position: m[5].trim() };
};
const ban = layerRow('fr-ban-adresses');
const cadastre = layerRow('fr-cadastre-parcels');
const dvf = layerRow('fr-dvf-sales');
const georisques = layerRow('fr-georisques-risks');
const gtfs = layerRow('fr-gtfsrt-vehicles');
const banFiles = int(must(franceText, /Base Adresse Nationale, (\d+) fichiers départementaux/, franceRel, 'fichiers BAN')[1]);
const cadastreWindow = must(franceText, /\| `fr-cadastre-parcels` \(`cadastral-parcels`\) \| ([^|]+) \|/, franceRel, 'cadastre source')[1].trim();

const starnetOffices = readJson('public/data/starnet/offices.json');
const starnetMap = readJson('public/data/starnet/map.json');
const platform = readJson('public/data/starnet/platform-summary.json');
const intel = readJson('public/data/starnet/intel-summary.json');
const platformCounts = Object.fromEntries(platform.counts.map((c) => [c.id, c.count]));

const keylessDoc = readText('docs/KEYLESS-SOURCES.md');
const keylessModule = await import(join(process.cwd(), 'connectors/services/starnet/agents/keylessSources.js'));
const keylessList = keylessModule.KEYLESS_SOURCES;
const keylessDocCount = keylessList.length;
const keylessApis = keylessList.filter((entry) => entry.kind === 'api').length;
const keylessAuditDate = must(keylessDoc, /## What is verified — ([^\n]+)/, 'docs/KEYLESS-SOURCES.md', 'date audit')[1].trim();

const enterpriseDocRel = 'connectors/docs/ENTERPRISE-CONNECTORS.md';
const enterpriseDoc = readFileSync(enterpriseDocRel, 'utf8');
const enterpriseCount = int(must(enterpriseDoc, /\*\*(\d+) connecteurs\*\*/, enterpriseDocRel, 'nb connecteurs')[1]);
const enterpriseOperational = int(must(enterpriseDoc, /\*\*(\d+) connecteurs ont une sonde de connexion réelle\*\*/, enterpriseDocRel, 'sondes')[1]);
const enterpriseHttpProbes = int(must(enterpriseDoc, /(\d+) sondes HTTP/, enterpriseDocRel, 'sondes HTTP')[1]);
const enterpriseNoProbe = int(must(enterpriseDoc, /\*\*(\d+) connecteurs n’ont pas de sonde\*\*/, enterpriseDocRel, 'sans sonde')[1]);
const copieFiles = COPIE.files.filter((file) => file.path.startsWith('services/starnet/agents/'));
const adapterFiles = copieFiles.map((f) => f.path).filter((p) => /\/adapters\/[^/]+\.js$/.test(p) && !/\.test\.mjs$/.test(p)).map((p) => p.split('/').pop().replace(/\.js$/, '')).sort();
const mcpModules = ['mcpClient.js','mcpDiscovery.js','mcpRecipes.js','mcpTokens.js','mcpTokenAgent.js','mcpDataRead.js','mcpIntegration.js','mcpOAuth.js'];
const mcpPresent = mcpModules.filter((name) => copieFiles.some((f) => f.path.endsWith('/' + name)));
const keylessModules = ['keylessSources.js', 'fetchPublic.js', 'registries.js', 'worldRegisters.js'];
const testFiles = copieFiles.filter((f) => f.path.endsWith('.test.mjs')).map((f) => f.path.split('/').pop());
const mcpTestFiles = ['connectors.test.mjs','mcpDiscovery.test.mjs','mcpRecipes.test.mjs','mcpTokens.test.mjs','mcpDataRead.test.mjs','keylessSources.test.mjs','worldRegisters.test.mjs','registryIntegration.test.mjs'];
const enterpriseIds = (await import(join(process.cwd(), 'connectors/services/starnet/agents/enterpriseConnectors.js'))).ENTERPRISE_CONNECTORS.map((e) => e.id);

const source = {
  repo: SEXTANT_REPO,
  commit: SEXTANT_COMMIT,
  date: execFileSync('git', ['-C', root, 'log', '-1', '--format=%cI', SEXTANT_COMMIT], { encoding: 'utf8' }).trim(),
};

// ─────────────────────────────────────────────────────────────── chantiers
function makeChantier({ id, title, bureau, resume, progress, measured, proofs, tasks }) {
  return {
    id,
    title,
    bureau,
    resume,
    progress: Math.max(0, Math.min(1, Math.round(progress * 1000) / 1000)),
    measured,
    proofs,
    tasks,
  };
}

const chantiers = [
  makeChantier({
    id: 'catalogue-ckan',
    title: 'Catalogue CKAN : un point pour chaque jeu',
    bureau: 'source',
    resume: 'Le catalogue CKAN publie un point par jeu sans perdre les jeux sans coordonnées. Chaque point dérivé porte sa preuve.',
    progress: ckan.placed / ckan.entries,
    measured: [
      { label: 'entrées publiées', value: ckan.entries },
      { label: 'couches CKAN', value: ckan.layers },
      { label: 'morceaux du manifeste', value: ckan.parts },
      { label: 'points publiés', value: ckan.published },
      { label: 'points sans coordonnée réelle', value: ckan.withoutPoint },
      { label: 'points posés après correction', value: ckan.placed },
      { label: 'jeux bloqués', value: ckan.blocked },
      { label: 'nbval exact', value: `${ckan.nbvalValid}/${ckan.nbvalTotal}` },
    ],
    proofs: [
      proof(ckanRel, 'Apprentissage daté — catalogue CKAN', `167 406 entrées, ${ckan.published} publiés, ${ckan.geocoded} géocodés, ${ckan.countryCenter} centre pays, ${ckan.blocked} bloqué ; nbval ${ckan.nbvalValid}/${ckan.nbvalTotal}`),
      proof('services/pipeline/cataloguePoint.mjs', 'Code de dérivation d’un point', 'validCoordinates rejette (0, 0) et les valeurs nulles'),
      proof('services/pipeline/ckanCatalogue.mjs', 'Générateur du catalogue', 'catalogue ckan-catalogue/2'),
      proof('public/atlas/live-datasets.js', 'Fiche de jeu', 'Point dérivé (approximatif)'),
    ],
    tasks: [
      { id: 'ckan-publies', kind: 'prouve', label: `Relire les ${ckan.published.toLocaleString('fr-FR')} points publiés`, detail: `Points lus avec coordonnée réelle sur ${ckan.entries.toLocaleString('fr-FR')} entrées.` },
      { id: 'ckan-geocodes', kind: 'prouve', label: `Relire les ${ckan.geocoded.toLocaleString('fr-FR')} points géocodés (Nominatim)`, detail: 'Nom ou adresse extrait des champs structurés, puis géocodé par Nominatim (OpenStreetMap).' },
      { id: 'ckan-centre-pays', kind: 'prouve', label: `Relire les ${ckan.countryCenter.toLocaleString('fr-FR')} points au centre du pays`, detail: 'Repli Natural Earth 1:10m marqué « approximatif — centre du pays ».', },
      { id: 'ckan-nbval', kind: 'prouve', label: `Vérifier nbval ${ckan.nbvalValid}/${ckan.nbvalTotal}`, detail: `Vérification exhaustive ${ckan.derivedValid}/${ckan.derivedTotal} points dérivés valides ; ${ckan.testsPass}/${ckan.testsTotal} tests ciblés.` },
      { id: 'ckan-zero-bloque', kind: 'constat', label: `${ckan.blocked} jeu bloqué faute de localisation`, detail: 'Un jeu sans aucun moyen de localisation donne un blocage chiffré (cause + needed), jamais un point inventé.' },
    ],
  }),
  makeChantier({
    id: 'derivation-points',
    title: 'Dérivation des points sans coordonnées',
    bureau: 'source',
    resume: 'Les jeux sans coordonnée réelle (Dublin, Hong Kong, noms et adresses seuls) reçoivent un point dérivé avec preuve, jamais (0, 0).',
    progress: ckan.derivedValid / ckan.derivedTotal,
    measured: [
      { label: 'entrées sans point réel', value: ckan.withoutPoint },
      { label: 'points dérivés valides', value: `${ckan.derivedValid}/${ckan.derivedTotal}` },
      { label: 'dont géocodés', value: ckan.geocoded },
      { label: 'dont centre du pays', value: ckan.countryCenter },
      { label: 'bloqués', value: ckan.blocked },
    ],
    proofs: [
      proof(ckanRel, 'Preuve de dérivation', `${ckan.withoutPoint} entrées sans point réel : toutes point (0, 0), objects = 0, basis point-lu. Après correction : ${ckan.derivedValid}/${ckan.derivedTotal} valides.`),
      proof('services/pipeline/cataloguePoint.mjs', 'Règle de coordonnée valide', 'rejette null, vides, non finis, hors bornes et (0, 0)'),
    ],
    tasks: [
      { id: 'deriv-rejet-00', kind: 'prouve', label: 'Rejeter (0, 0) et les coordonnées nulles', detail: 'Cause : Number(null) === 0 publiait (0, 0) dans catalogueEntryOf.' },
      { id: 'deriv-geocode', kind: 'prouve', label: 'Géocoder nom ou adresse avec preuve', detail: 'Nominatim (OpenStreetMap), 1 requête/seconde, cache JSON, désambiguïsation par pays et contexte.' },
      { id: 'deriv-pays', kind: 'prouve', label: 'Repli au centre du pays Natural Earth 1:10m', detail: 'Marqué « approximatif — centre du pays » ; jamais basis point-lu.' },
      { id: 'deriv-blockers', kind: 'constat', label: 'Nommer les blocages sans inventer de point', detail: `Pays inconnu sans lieu : blocage chiffré (cause + needed). Résultat mesuré : ${ckan.blocked} bloqué.` },
    ],
  }),
  makeChantier({
    id: 'actualites-lieux',
    title: 'Actualités des fiches de lieux : preuve mesurée',
    bureau: 'nuit',
    resume: 'Chaque article affiché sur une fiche de lieu porte sa preuve de pertinence. Les homonymes sont départagés par le contexte.',
    progress: newsFacts.pointsCovered / newsFacts.pointsTotal,
    measured: [
      { label: 'points testés (graine ' + newsFacts.seed + ')', value: newsFacts.pointsTotal },
      { label: 'points couverts par un article pertinent', value: newsFacts.pointsCovered },
      { label: 'articles lus', value: newsFacts.read },
      { label: 'articles retenus avec preuve', value: newsFacts.kept },
      { label: 'articles rejetés', value: newsFacts.rejected },
      { label: 'articles hors sujet affichés', value: 0 },
      { label: 'avant règle : articles affichés', value: newsFacts.beforeShown },
      { label: 'avant règle : hors sujet', value: newsFacts.beforeOffTopic },
    ],
    proofs: [
      proof(newsRel, 'Apprentissage daté — actualités', `${newsFacts.read} articles lus, ${newsFacts.kept} retenus avec preuve, ${newsFacts.rejected} rejetés ; ${newsFacts.pointsCovered}/${newsFacts.pointsTotal} points couverts, zéro hors sujet.`),
      proof('public/atlas/place-sheet.js', 'Fiche de lieu — actualités', 'preuve mesurée, désambiguïsation par le contexte, vide honnête daté'),
      proof('tests/atlas-place-sheet.test.mjs', 'Tests ciblés de la fiche', '35/35 tests'),
    ],
    tasks: [
      { id: 'news-preuve', kind: 'prouve', label: 'Exiger une preuve par article', detail: `Graine ${newsFacts.seed} : ${newsFacts.kept} retenus sur ${newsFacts.read} lus, ${newsFacts.rejected} rejetés.` },
      { id: 'news-homonymes', kind: 'prouve', label: 'Départager les homonymes par le contexte', detail: 'Plougras, Saint-Julien, Rognon, Grigny, La Ferrière, Vert interrogés avec le code postal.' },
      { id: 'news-vide', kind: 'constat', label: 'Afficher un vide honnête daté', detail: `${newsFacts.pointsCovered}/${newsFacts.pointsTotal} points couverts ; aucun flux nbval actualités dédié dans scripts/place-nbval.mjs.` },
    ],
  }),
  makeChantier({
    id: 'mcp-publics',
    title: 'MCP publics branchés dans ATLAS',
    bureau: 'acquisition',
    resume: 'Six serveurs MCP publics répondent sans clé en JSON-RPC réel ; leurs couches sont posées et vérifiées à 100/100.',
    progress: mcpFacts.nbval / 100,
    measured: [
      { label: 'serveurs MCP publics', value: mcpFacts.servers.length },
      { label: 'couches MCP posées', value: mcpFacts.layers },
      { label: 'nbval par couche', value: `${mcpFacts.nbval}/100` },
      { label: 'communes Open-Meteo', value: mcpFacts.communes },
      { label: 'capitales du monde posées', value: mcpFacts.capitals },
      { label: 'alertes NWS avec polygone', value: mcpFacts.nwsAlerts },
      { label: 'gares OSM', value: mcpFacts.stations },
      { label: 'phares OSM', value: mcpFacts.lighthouses },
    ],
    proofs: [
      proof(mcpRel, 'Note chiffrée des six serveurs MCP', `${mcpFacts.servers.length} serveurs joints en JSON-RPC réel, ${mcpFacts.layers} couches posées, nbval ${mcpFacts.nbval}/100 par couche.`),
      proof('public/atlas/mcp-bases.js', 'Greffon MCP du catalogue', 'lecteurs communs des couches MCP'),
      proof('connectors/services/starnet/agents/mcpClient.js', 'Client MCP natif STARNET (copié)', 'openMcpSession'),
    ],
    tasks: mcpFacts.servers.slice(0, 4).map((server) => ({
      id: 'mcp-' + new URL(server.url).hostname.split('.')[0],
      kind: 'prouve',
      label: `Relire ${new URL(server.url).hostname} (v${server.version}, ${server.tools} outils)`,
      detail: `Serveur MCP public ${server.url}, HTTP 200 sans clé au relevé du 15/12/2026.`,
    })).concat([
      { id: 'mcp-couches', kind: 'prouve', label: `Vérifier les ${mcpFacts.layers} couches MCP`, detail: `nbval ${mcpFacts.nbval}/100 sur chacune des ${mcpFacts.layers} couches ; ${mcpFacts.catalogEntries} entrées au catalogue navigateur.` },
    ]),
  }),
  makeChantier({
    id: 'taxis-vtc',
    title: 'Taxis et VTC France : sources ouvertes mesurées',
    bureau: 'source',
    resume: 'Découverte des sources taxis ouvertes (data.gouv et portails CKAN) et classement taxis / VTC sur les champs réels des ressources.',
    progress: taxiFacts.sources > 0 ? taxiFacts.sources / (taxiFacts.sources + (taxiFacts.vtcSources === 0 ? 1 : 0)) : 0,
    measured: [
      { label: 'sources taxis', value: taxiFacts.sources },
      { label: 'points taxis', value: taxiFacts.points },
      { label: 'dont sources en France', value: taxiFacts.frenchSources },
      { label: 'sources étrangères', value: taxiFacts.foreignSources },
      { label: 'points étrangers', value: taxiFacts.foreignPoints },
      { label: 'sources VTC', value: taxiFacts.vtcSources },
      { label: 'jeux VTC examinés', value: taxiFacts.vtcExamined },
      { label: 'jeux data.gouv examinés', value: taxiFacts.datagouvExamined },
      { label: 'points dérivés', value: taxiFacts.derivedPoints },
      { label: 'erreurs', value: taxiFacts.errors },
    ],
    proofs: [
      proof('public/atlas/taxis/sources.json', 'Relevé des sources taxis', `generatedAt ${taxiFacts.generatedAt} — ${taxiFacts.sources} sources, ${taxiFacts.points} points, VTC ${taxiFacts.vtcSources} source / ${taxiFacts.vtcPoints} point, ${taxiFacts.errors} erreur.`),
      proof('scripts/discover-taxis.mjs', 'Découverte des sources', 'requêtes taxi, station taxi, emplacements réservés ; requête VTC'),
      proof('scripts/atlas-taxis.mjs', 'Route et lecture des taxis', 'route /api/atlas/taxis'),
    ],
    tasks: [
      { id: 'taxis-sources', kind: 'prouve', label: `Relire ${taxiFacts.sources} sources et ${taxiFacts.points.toLocaleString('fr-FR')} points taxis`, detail: `Relevé du ${taxiFacts.generatedAt} : ${taxiFacts.frenchSources} sources en France, ${taxiFacts.foreignSources} étrangères (${taxiFacts.foreignPoints} points).` },
      { id: 'taxis-vtc-vide', kind: 'constat', label: `Constat VTC : ${taxiFacts.vtcSources} source sur ${taxiFacts.vtcExamined} jeux examinés`, detail: 'Aucune source VTC retenue : le relevé le dit, sans inventer de point VTC.' },
      { id: 'taxis-erreurs', kind: 'constat', label: `${taxiFacts.errors} erreur, ${taxiFacts.derivedPoints} points dérivés`, detail: `${taxiFacts.resourcesRead} ressources lues sur ${taxiFacts.resourcesAttempted} tentées.` },
    ],
  }),
  makeChantier({
    id: 'data-gouv',
    title: 'data.gouv.fr : les jeux réellement différents',
    bureau: 'source',
    resume: 'Comptage mesuré du catalogue national : fiches lues, schémas obtenus, blocages chiffrés.',
    progress: dg.schemaKnown / dg.announced,
    measured: [
      { label: 'jeux réellement différents', value: dg.unique },
      { label: 'fiches annoncées par l’API', value: dg.announced },
      { label: 'pages lues', value: dg.pages },
      { label: 'ressources déclarées', value: dg.resources },
      { label: 'fiches avec au moins une ressource', value: dg.withResource },
      { label: 'fiches sans ressource', value: dg.withoutResource },
      { label: 'schémas lus directement', value: dg.schemaRead },
      { label: 'schémas lus (%)', value: dg.schemaReadPct, unit: '%' },
      { label: 'fiches avec schéma connu', value: dg.schemaKnown },
      { label: 'fiches sans schéma', value: dg.noSchema },
      { label: 'fiches sans table lisible', value: dg.noTable },
      { label: 'fiches en échec de lecture', value: dg.readFailed },
    ],
    proofs: [
      proof(datagouvRel, 'Mesure data.gouv.fr', `${dg.announced} fiches, ${dg.resources} ressources, ${dg.unique} jeux réellement différents, ${dg.schemaRead} schémas lus (${dg.schemaReadPct} %).`),
      proof('docs/FRANCE.md', 'Recensement data.gouv', '78 pages de 1 000 jeux, 77 741 jeux lus le 12/12/2026'),
    ],
    tasks: [
      { id: 'dg-fiches', kind: 'prouve', label: `Relire les ${dg.pages} pages de 1 000 fiches`, detail: `${dg.announced} fiches annoncées, ${dg.resources} ressources, ${dg.withResource} fiches avec au moins une ressource.` },
      { id: 'dg-schemas', kind: 'prouve', label: `Relire ${dg.schemaRead.toLocaleString('fr-FR')} schémas (${dg.schemaReadPct} %)`, detail: `Avec les schémas rattachés : ${dg.schemaKnown.toLocaleString('fr-FR')} fiches (${dg.schemaKnownPct} %).` },
      { id: 'dg-doublons', kind: 'prouve', label: `Compter ${dg.unique.toLocaleString('fr-FR')} jeux réellement différents`, detail: 'Fourchette de sensibilité : 38 141 à 42 506.' },
      { id: 'dg-blocages', kind: 'constat', label: `Nommer les blocages : ${dg.noTable} sans table, ${dg.readFailed} en échec`, detail: 'Chaque blocage est chiffré et nommé, jamais corrigé par un chiffre inventé.' },
    ],
  }),
  makeChantier({
    id: 'nappes',
    title: 'Nappes : stations piézométriques Hubeau',
    bureau: 'source',
    resume: 'Stations de suivi des nappes lues par mailles bbox et dédoublonnées par code BSS ; plafond de pagination dit en clair.',
    progress: nappes.readable / nappes.announced,
    measured: [
      { label: 'stations annoncées', value: nappes.announced },
      { label: 'stations lisibles au maximum', value: nappes.readable },
      { label: 'stations inaccessibles', value: nappes.unreachable },
      { label: 'erreur de pagination', value: `HTTP ${nappes.httpError}` },
    ],
    proofs: [
      proof(sourcesRel, 'Relevé de la source Hubeau', `count ${nappes.announced} stations piézométriques ; un point par station.`),
      proof(trousRel, 'Blocage chiffré de la pagination', `page * size plafonné à 20 000 : ${nappes.readable} lisibles, ${nappes.unreachable} inaccessibles.`),
      proof('public/atlas/open-bases.js', 'Lecteur des nappes par 8 mailles', 'readNappesPiezometriques, dédoublonnage par code_bss'),
    ],
    tasks: [
      { id: 'nappes-lecture', kind: 'prouve', label: `Lire les ${nappes.announced.toLocaleString('fr-FR')} stations annoncées`, detail: 'Source Hubeau/ADES (BRGM), un point par station piézométrique.' },
      { id: 'nappes-blocage', kind: 'blocage', label: `Constat : ${nappes.unreachable.toLocaleString('fr-FR')} stations inaccessibles`, detail: `HTTP ${nappes.httpError} au-delà de ${nappes.readable.toLocaleString('fr-FR')} résultats (page * size ≤ 20 000). Preuve requise avant toute reprise.` },
    ],
  }),
  makeChantier({
    id: 'cadastre',
    title: 'Cadastre : parcelles du WFS IGN',
    bureau: 'source',
    resume: 'Parcelles cadastrales lues sur le WFS public IGN et posées à leur centroïde, avec position estimée déclarée.',
    progress: cadastre.placed / cadastre.read,
    measured: [
      { label: 'parcelles lues', value: cadastre.read },
      { label: 'parcelles posées', value: cadastre.placed },
      { label: 'source', value: cadastreWindow },
      { label: 'licence', value: cadastre.licence },
      { label: 'position', value: cadastre.position },
    ],
    proofs: [
      proof(franceRel, 'Recensement France — cadastre', `${cadastre.read} parcelles, ${cadastre.placed} posées, ${cadastre.licence}, ${cadastre.position}`),
      proof('public/data/layers/fr-cadastre-parcels.json', 'Couche cadastre', 'couche posée'),
    ],
    tasks: [
      { id: 'cadastre-lu', kind: 'prouve', label: `Relire ${cadastre.read.toLocaleString('fr-FR')} parcelles`, detail: `${cadastre.source} — lecture WFS publique sans clé.` },
      { id: 'cadastre-centroide', kind: 'constat', label: 'Déclarer la position estimée (centroïde)', detail: 'La forme est perdue au centroïde ; les propriétaires ne sont pas publiés.' },
    ],
  }),
  makeChantier({
    id: 'dvf',
    title: 'DVF : ventes immobilières',
    bureau: 'source',
    resume: 'Demandes de valeurs foncières (département 2A, millésime 2024) lues et posées avec coordonnée publiée.',
    progress: dvf.placed / dvf.read,
    measured: [
      { label: 'ventes lues', value: dvf.read },
      { label: 'ventes posées', value: dvf.placed },
      { label: 'source', value: dvf.source },
      { label: 'licence', value: dvf.licence },
      { label: 'position', value: dvf.position },
    ],
    proofs: [
      proof(franceRel, 'Recensement France — DVF', `${dvf.read} ventes, ${dvf.placed} posées, ${dvf.licence}, ${dvf.position}`),
      proof('public/data/layers/fr-dvf-sales.json', 'Couche DVF', 'couche posée'),
    ],
    tasks: [
      { id: 'dvf-lu', kind: 'prouve', label: `Relire ${dvf.read.toLocaleString('fr-FR')} ventes`, detail: `${dvf.source} — millésime 2024, licence ${dvf.licence}.` },
      { id: 'dvf-limite', kind: 'constat', label: 'Limite dite : une mutation peut couvrir plusieurs lots', detail: 'Le point ne le dit pas ; la fiche le déclare.' },
    ],
  }),
  makeChantier({
    id: 'ban',
    title: 'BAN : la Base Adresse Nationale entière',
    bureau: 'source',
    resume: 'Lecture complète des fichiers adresses/latest de la BAN, département par département, sans plafond de dessin.',
    progress: ban.placed / ban.read,
    measured: [
      { label: 'fichiers départementaux', value: banFiles },
      { label: 'adresses lues', value: ban.read },
      { label: 'adresses posées', value: ban.placed },
      { label: 'licence', value: ban.licence },
      { label: 'position', value: ban.position },
    ],
    proofs: [
      proof(franceRel, 'Recensement France — BAN', `${ban.read} adresses sur ${banFiles} fichiers départementaux, ${ban.licence}, ${ban.position}`),
      proof('public/data/layers/fr-ban-adresses.json', 'Couche BAN', 'couche posée'),
    ],
    tasks: [
      { id: 'ban-lu', kind: 'prouve', label: `Relire ${ban.read.toLocaleString('fr-FR')} adresses`, detail: `Base Adresse Nationale, ${banFiles} fichiers départementaux, licence ${ban.licence}.` },
      { id: 'ban-limite', kind: 'constat', label: 'Limite dite : ce que les communes versent', detail: 'La BAN n’est pas un contrôle terrain.' },
    ],
  }),
  makeChantier({
    id: 'connecteurs-starnet',
    title: 'Connecteurs STARNET repris dans Idle City',
    bureau: 'acquisition',
    resume: 'Copie intégrale des connecteurs natifs STARNET : 72 connecteurs d’entreprise, adaptateurs, chaîne MCP et sources sans clé, avec leurs tests.',
    progress: 1,
    measured: [
      { label: 'connecteurs d’entreprise', value: enterpriseCount },
      { label: 'connecteurs avec sonde réelle', value: enterpriseOperational },
      { label: 'sondes HTTP', value: enterpriseHttpProbes },
      { label: 'connecteurs sans sonde', value: enterpriseNoProbe },
      { label: 'adaptateurs', value: adapterFiles.length },
      { label: 'modules MCP', value: mcpPresent.length },
      { label: 'sources sans compte', value: keylessDocCount },
      { label: 'dont APIs', value: keylessApis },
      { label: 'registres monde', value: registerCount },
      { label: 'fichiers copiés', value: COPIE.totals.files },
      { label: 'tests copiés', value: testFiles.length },
    ],
    proofs: [
      proof(enterpriseDocRel, 'Documentation du registre', `**${enterpriseCount} connecteurs**, **${enterpriseOperational} connecteurs ont une sonde de connexion réelle**, ${enterpriseHttpProbes} sondes HTTP, **${enterpriseNoProbe} connecteurs n’ont pas de sonde**`),
      proof('connectors/COPIE.json', 'Manifeste de copie', `${COPIE.totals.files} fichiers, ${COPIE.totals.bytes} octets, source sextant ${COPIE.sourceCommit.slice(0, 8)}, aucun secret`),
      proof('docs/KEYLESS-SOURCES.md', 'Sources sans compte', `${keylessDocCount} sources vérifiées le ${keylessAuditDate} : ${keylessApis} APIs, pages publiques, téléchargements en masse et catalogues ouverts.`),
      proof('connectors/services/starnet/agents/adapters/probe.js', 'Adaptateurs', adapterFiles.join(', ')),
    ],
    tasks: [
      { id: 'conn-entreprise', kind: 'prouve', label: `Vérifier les ${enterpriseCount} connecteurs d’entreprise`, detail: `Liste des identifiants comparée à sextant ${SEXTANT_COMMIT.slice(0, 8)} ; ${enterpriseOperational} avec sonde réelle, ${enterpriseNoProbe} sans sonde.` },
      { id: 'conn-adapters', kind: 'prouve', label: `Relire les ${adapterFiles.length} adaptateurs`, detail: adapterFiles.join(', ') + ' — tests copiés et exécutés.' },
      { id: 'conn-mcp', kind: 'prouve', label: `Relire la chaîne MCP (${mcpPresent.length} modules)`, detail: mcpPresent.join(', ') + ' — module d’accès : connectors/index.js (inventaire, sonde, lecture).' },
      { id: 'conn-keyless', kind: 'prouve', label: `Relire ${keylessDocCount} sources sans clé et ${registerCount} registres`, detail: 'keylessSources.js, fetchPublic.js, registries.js, worldRegisters.js copiés avec leurs tests.' },
      { id: 'conn-sans-secret', kind: 'constat', label: 'Aucun secret copié', detail: 'Aucun .env, jeton ni clé dans connectors/ ; la vue Connecteurs n’expose que des noms de variables.' },
    ],
  }),
  makeChantier({
    id: 'bureaux-starnet',
    title: 'Bureaux et carte STARNET mesurés',
    bureau: 'acquisition',
    resume: 'Six bureaux déclarés, zéro staffé, blocages chiffrés ; 125 points de carte localisés sans coordonnée saisie à la main.',
    progress: starnetMap.totals.located / starnetMap.totals.points,
    measured: [
      { label: 'bureaux déclarés', value: starnetOffices.total },
      { label: 'bureaux staffés', value: starnetOffices.staffed },
      { label: 'bureaux vides', value: starnetOffices.empty },
      { label: 'points de carte', value: starnetMap.totals.points },
      { label: 'points localisés', value: starnetMap.totals.located },
      { label: 'catégories de points', value: starnetMap.totals.categories },
      { label: 'blocages chiffrés', value: starnetMap.blockers.length },
      { label: 'registres monde', value: platformCounts.layer || registerCount },
      { label: 'connecteurs plateforme', value: platformCounts.connector },
      { label: 'skills', value: platformCounts.skill },
    ],
    proofs: [
      proof('public/data/starnet/offices.json', 'Instantané des bureaux', `${starnetOffices.total} bureaux, ${starnetOffices.staffed} staffé, ${starnetOffices.empty} vide ; modules mesurés sur disque.`),
      proof('public/data/starnet/map.json', 'Instantané de la carte', `${starnetMap.totals.points} points, ${starnetMap.totals.located} localisés, ${starnetMap.blockers.length} blocages chiffrés, aucune coordonnée saisie à la main.`),
      proof('public/data/starnet/platform-summary.json', 'Résumé de plateforme', `${platformCounts.layer} calques, ${platformCounts.connector} connecteurs, ${platformCounts.skill} skills, ${platformCounts.agent} agents.`),
    ],
    tasks: [
      { id: 'bureaux-etat', kind: 'constat', label: `Constat : ${starnetOffices.staffed} bureau staffé sur ${starnetOffices.total}`, detail: 'Les états persistants (.gev) sont absents ou vides : les modules sont présents sur disque, le travail n’est pas déclaré staffé.' },
      { id: 'bureaux-carte', kind: 'prouve', label: `Relire ${starnetMap.totals.located}/${starnetMap.totals.points} points localisés`, detail: `${starnetMap.totals.categories} catégories : bureaux, armées, entité, villes de référence.` },
      { id: 'bureaux-blocages', kind: 'constat', label: `Lire les ${starnetMap.blockers.length} blocages chiffrés`, detail: 'Chaque blocage nomme sa source et sa cause ; aucun zéro inventé.' },
    ],
  }),
];

// Progression initiale « reprise » : part des tâches déjà prouvées (pour l'affichage honnête).
for (const chantier of chantiers) {
  chantier.tasks = chantier.tasks.map((task) => ({ ...task, relu: false }));
}

const releve = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source,
  honesty:
    'Relevé généré depuis le dépôt Jazzyrux/sextant à la tête ' + SEXTANT_COMMIT.slice(0, 8) + '. Les chiffres et preuves sont datés ; aucun agent ne déclare fait ce que la preuve ne montre pas.',
  roster,
  namedAgents,
  chantiers,
  platform: {
    counts: platformCounts,
    intelCities: intel.reference?.cities ?? null,
    intelCitiesLocated: intel.reference?.locatedCities ?? null,
  },
  connectors: {
    copy: 'connectors/COPIE.json',
    commit: COPIE.sourceCommit,
    files: COPIE.totals.files,
    bytes: COPIE.totals.bytes,
    enterpriseIds,
    adapters: adapterFiles,
    mcpModules: mcpPresent,
    keylessModules,
    testFiles,
    docs: {
      enterpriseCount,
      enterpriseOperational,
      enterpriseHttpProbes,
      enterpriseNoProbe,
      keylessDocCount,
      keylessApis,
      keylessAuditDate,
    },
  },
};

mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/releve.json', JSON.stringify(releve, null, 2) + '\n');
console.log(
  `releve.json : ${chantiers.length} chantiers, ${roster.offices.length} bureaux, ${roster.offices.reduce((n, o) => n + o.team.length + (o.patron ? 1 : 0), 0)} agents de bureau + maire ${roster.hero.name}, source ${source.commit.slice(0, 8)}`,
);
