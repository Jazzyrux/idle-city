// StarNet — portage direct des lectures du service `starnet` de Jazzyrux/sextant.
// Les modules core, runtime et agents viennent de services/starnet (copie réelle).
// Aucune valeur n'est inventée : les fichiers absents restent des bloqueurs.

let starNetCache = null;
let starNetCacheAt = 0;
const starnetHeaders = {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'};
const starnetReply = (body, status = 200, extra = null) => new Response(JSON.stringify(body), {
  status,
  headers: {...starnetHeaders, ...(extra || {})},
});

async function starnetRootPath() {
  if (!globalThis.__starnetNodeUrl) globalThis.__starnetNodeUrl = await import('node:url');
  return globalThis.__starnetNodeUrl.fileURLToPath(new URL('../../', import.meta.url));
}

async function cachedStarNetStatus() {
  if (starNetCache && Date.now() - starNetCacheAt < 30000) return starNetCache;
  const { starNetStatus } = await import(new URL('../../services/starnet/core/index.js', import.meta.url).href);
  starNetCache = await starNetStatus({ root: await starnetRootPath(), env: globalThis.process?.env || {} });
  starNetCacheAt = Date.now();
  return starNetCache;
}

async function starnetProduce(req) {
  const { produceCell, ProduceInvalidAgent, ProduceInvalidModel, ProduceConflict, ProduceRosterUnreadable, ProduceUnknownAgent, ProduceFailed } =
    await import(new URL('../../services/starnet/api/services/produce.mjs', import.meta.url).href);
  const { tail } = await import(new URL('../../services/starnet/api/util/text.mjs', import.meta.url).href);
  let body;
  try {
    const text = await req.text();
    if (text.length > 16384) throw Error('corps trop grand');
    body = JSON.parse(text || '{}');
  } catch (error) {
    return starnetReply({ error: `Corps JSON illisible : ${error?.message || error}` }, 400);
  }
  const agentId = String(body?.agentId || '').trim();
  try {
    const result = await produceCell(body);
    return starnetReply({
      ok: true, agentId: result.agentId, name: result.name, model: result.model, produced: true,
      deliverable: result.deliverable, run: result.run,
      stdout: tail(result.stdout, 2000), stderr: tail(result.stderr, 1000),
    });
  } catch (error) {
    if (error instanceof ProduceInvalidAgent || error instanceof ProduceInvalidModel) return starnetReply({ error: error.message }, 400);
    if (error instanceof ProduceConflict) return starnetReply({ error: error.message, agentId: error.agentId }, 409);
    if (error instanceof ProduceRosterUnreadable) return starnetReply({ error: error.message }, 503);
    if (error instanceof ProduceUnknownAgent) return starnetReply({ error: error.message }, 404);
    if (error instanceof ProduceFailed) {
      const { result } = error;
      return starnetReply({
        ok: false, agentId, model: result.model, produced: false,
        error: result.timedOut ? 'Le run a dépassé le temps de production (240 s).' : 'Le run est terminé sans nouveau livrable tracé.',
        run: { code: result.code ?? null, ms: result.ms }, stdout: tail(result.stdout), stderr: tail(result.stderr),
      }, 502);
    }
    return starnetReply({ ok: false, agentId, error: String(error?.message || error).slice(0, 500) }, 500);
  }
}

async function starnetRate(req) {
  const { rateDeliverable, RatingInputError, HarnessUnavailable } =
    await import(new URL('../../services/starnet/api/services/ratings.mjs', import.meta.url).href);
  let body;
  try {
    body = JSON.parse((await req.text()) || '{}');
  } catch {
    return starnetReply({ error: 'Corps JSON illisible.' }, 400);
  }
  try {
    const result = await rateDeliverable(body);
    return starnetReply(result.body, result.status);
  } catch (error) {
    if (error instanceof RatingInputError) return starnetReply({ error: error.message }, 400);
    if (error instanceof HarnessUnavailable) return starnetReply({ error: error.message, detail: error.detail }, 503);
    return starnetReply({ error: 'StarNet a échoué sur cette route.', detail: String(error?.message || error).slice(0, 300) }, 500);
  }
}

async function starnetRead(pathname, url) {
  const root = await starnetRootPath();
  const starNetCache = () => cachedStarNetStatus();
  if (pathname === '/' || pathname === '/status') return starNetCache();
  if (pathname === '/world' || pathname === '/goal' || pathname === '/offices') {
    const status = await starNetCache();
    return pathname === '/world' ? status.world : pathname === '/goal' ? status.goal : status.offices;
  }
  if (pathname === '/runtime') {
    const { runtimeStatus } = await import(new URL('../../services/starnet/runtime/status.mjs', import.meta.url).href);
    return runtimeStatus({ root });
  }
  if (pathname === '/factions') {
    const { factionRoster } = await import(new URL('../../services/starnet/core/registry.js', import.meta.url).href);
    return factionRoster({ root, query: url.searchParams.get('q') || '', limit: url.searchParams.get('limit') });
  }
  if (pathname === '/armies') {
    const { armyRoster } = await import(new URL('../../services/starnet/core/registry.js', import.meta.url).href);
    return armyRoster({ root });
  }
  if (pathname === '/map') {
    const { mapPoints } = await import(new URL('../../services/starnet/core/mapPoints.js', import.meta.url).href);
    return mapPoints({ root });
  }
  if (pathname === '/systems') {
    const { systemInventory } = await import(new URL('../../services/starnet/core/registry.js', import.meta.url).href);
    return systemInventory({ root });
  }
  if (pathname === '/crew') {
    const { crewRoster } = await import(new URL('../../services/starnet/core/crew.js', import.meta.url).href);
    return crewRoster({ root });
  }
  if (pathname === '/chantier') {
    const { chantierInventory } = await import(new URL('../../services/starnet/core/chantier.js', import.meta.url).href);
    return chantierInventory({ root });
  }
  if (pathname === '/production') {
    const { productionDashboard } = await import(new URL('../../services/starnet/core/production.js', import.meta.url).href);
    return productionDashboard({ root });
  }
  if (pathname === '/city') {
    const { citySnapshot } = await import(new URL('../../services/starnet/core/city.js', import.meta.url).href);
    return citySnapshot({ root });
  }
  if (pathname === '/city/ask') {
    const { answerCity, citySnapshot } = await import(new URL('../../services/starnet/core/city.js', import.meta.url).href);
    const city = citySnapshot({ root });
    const q = url.searchParams.get('q') || '';
    return { question: q, asOf: city.asOf, ...answerCity(q, city) };
  }
  if (pathname === '/atlas/cockpit') {
    const { atlasCockpitSnapshot } = await import(new URL('../../services/starnet/core/atlasCockpit.js', import.meta.url).href);
    return atlasCockpitSnapshot({ root });
  }
  if (pathname === '/roadmap') {
    const { readRoadmap } = await import(new URL('../../services/starnet/api/repositories/roadmap.mjs', import.meta.url).href);
    let roadmap;
    try {
      ({ roadmap } = readRoadmap(root));
    } catch (error) {
      throw Object.assign(Error('La feuille de route ATLAS / StarNet est absente ou illisible.'), {starnetStatus: 503, detail: String(error?.message || error).slice(0, 240)});
    }
    const path = await import('node:path');
    return {
      ...roadmap,
      servedAt: new Date().toISOString(),
      source: {...(roadmap.source || {}), textFile: path.join(root, 'docs', 'ATLAS-STARNET-DOSSIER.txt')},
    };
  }
  if (pathname === '/ask') {
    const status = await starNetCache();
    const question = url.searchParams.get('q') || 'Où en est l’objectif ?';
    const { answerWorld } = await import(new URL('../../services/starnet/core/world.js', import.meta.url).href);
    return { question, asOf: status.asOf, ...answerWorld(question, status.world) };
  }
  // Routes API complémentaires du service starnet (fonctions / agents / registres).
  if (pathname === '/agents') {
    const { crewRoster } = await import(new URL('../../services/starnet/core/crew.js', import.meta.url).href);
    return crewRoster({ root });
  }
  if (pathname === '/intel') {
    const { CITY_REFERENCE } = await import(new URL('../../services/starnet/intel/reference.js', import.meta.url).href);
    const map = await starnetRead('/map', url);
    const items = Object.entries(CITY_REFERENCE || {}).map(([name, row]) => ({name, ...row}));
    return {
      version: 1,
      available: items.length > 0,
      source: 'services/starnet/intel/reference.js',
      cities: items.length,
      items,
      intelPoints: map.categories?.intel || null,
    };
  }
  if (pathname === '/platform') {
    const { systemInventory } = await import(new URL('../../services/starnet/core/registry.js', import.meta.url).href);
    const systems = systemInventory({ root });
    const { WORLD_REGISTERS } = await import(new URL('../../services/starnet/agents/worldRegisters.js', import.meta.url).href);
    return {
      version: 1,
      available: systems.available,
      source: 'services/starnet',
      modules: systems.modules,
      tests: systems.tests,
      areas: systems.areas,
      models: systems.models,
      registers: WORLD_REGISTERS.length,
    };
  }
  throw Object.assign(Error('Unknown StarNet route'), {starnetStatus: 404});
}

async function starnetApi(req, env, url) {
  if (env?.DB) await syncWorkspaceState(env.DB)
  const pathname = url.pathname.replace(/^\/api\/starnet/, '').replace(/\/+$/, '') || '/';
  if (pathname === '/produce') {
    if (req.method !== 'POST') return starnetReply({ error: 'POST attendu.' }, 405);
    return starnetProduce(req);
  }
  if (pathname === '/city/rate') {
    if (req.method !== 'POST') return starnetReply({ error: 'POST attendu.' }, 405);
    return starnetRate(req);
  }
  if (pathname === '/mandate') {
    if (req.method !== 'POST') return starnetReply({ error: 'POST attendu.' }, 405);
    const token = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') || '')?.[1];
    let identities = {};
    try {
      identities = JSON.parse(globalThis.process?.env?.ATLAS_IDENTITIES || '{}');
    } catch {
      return starnetReply({ error: 'Identités indisponibles.' }, 503);
    }
    const digest = token ? (await import('node:crypto')).createHash('sha256').update(token).digest('hex') : '';
    const identity = token ? identities[digest] : null;
    if (!identity?.id || identity.role !== 'owner') return starnetReply({ error: 'Mandant authentifié requis.' }, 403);
    return starnetReply({ error: 'Exécution non confirmée. Vérifier le journal avant toute nouvelle demande.' }, 503);
  }
  if (req.method !== 'GET') {
    return starnetReply({ error: 'StarNet expose des lectures ; les commandes passent par les routes agents.' }, 405);
  }
  try {
    const body = await starnetRead(pathname, url);
    return starnetReply(body);
  } catch (error) {
    if (error?.starnetStatus === 404) return starnetReply({ error: 'Unknown StarNet route' }, 404);
    if (error?.starnetStatus === 503) return starnetReply({ error: error.message, detail: error.detail, file: 'data/starnet/roadmap.json' }, 503);
    console.error('[starnet] route failed:', error?.stack || error);
    return starnetReply({ error: 'StarNet a échoué sur cette route.', detail: String(error?.message || error).slice(0, 300) }, 500);
  }
}
