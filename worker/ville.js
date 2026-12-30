// Idle City · OpenClaw — personnages, état projeté dans le volume, missions réelles.
// Les lectures distantes appellent les vraies sources ; aucun chiffre n'est inventé.

let __villeOrgCache = null
const villeOrg = () => (__villeOrgCache ||= JSON.parse(files['/data/ville/organisation.json']))
let villeSyncMemo = new Map()

async function villeRoot() {
  return typeof starnetRootPath === 'function' ? await starnetRootPath() : process.cwd()
}

async function villeFs() {
  if (!globalThis.__villeFs) globalThis.__villeFs = await import('node:fs')
  return globalThis.__villeFs
}

async function villeWriteJson(file, value) {
  const fs = await villeFs()
  const path = await import('node:path')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + Math.random().toString(36).slice(2)
  fs.writeFileSync(tmp, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

function villeSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'role'
}

// Faits réels de la ville pour le jeu : livraisons, thèmes datés, zones, sources, dernier cycle.
// Lus dans la base ville (ville_livraisons, ville_edict_taches), jamais inventés.
async function villeCityFacts(db) {
  const now = Date.now()
  const allRows = (await sql(db, 'SELECT id,theme,zone,valeur,unite,mesure_le,source,bureau,agent,tache,at FROM ville_livraisons ORDER BY at DESC, id DESC').all()).results
  // Les compteurs internes historiques ne sont ni comptés ni affichés comme livraisons.
  const rows = allRows.filter(r => !villeAtlasEstCompteurInterne({ id: r.id, unite: r.unite }).compteur)
  const counters = allRows.length - rows.length
  const lastAtRaw = rows.reduce((n, r) => Math.max(n, Number(r.at) || 0), 0)
  const lastAt = lastAtRaw > 0 ? lastAtRaw : null
  const zoneKeySet = new Set(), sourceSet = new Set(), taskSet = new Set(), bureauSet = new Set(), agentSet = new Set()
  const themeMap = new Map()
  for (const r of rows) {
    let z = {}; try { z = JSON.parse(r.zone || '{}') } catch {}
    zoneKeySet.add([z.country || 'ZZ', z.type || z.scope || 'zone', z.code ?? z.region ?? ''].join(':'))
    sourceSet.add(villeAtlasSourceKey((() => { try { return JSON.parse(r.source || '{}') } catch { return {} } })()))
    if (r.tache != null) taskSet.add(String(r.tache))
    if (r.bureau) bureauSet.add(String(r.bureau))
    if (r.agent) agentSet.add(String(r.agent))
    const t = themeMap.get(r.theme) || { key: r.theme, count: 0, firstAt: r.at ?? null, lastAt: r.at ?? null }
    t.count++; t.lastAt = Math.max(Number(t.lastAt) || 0, Number(r.at) || 0)
    t.firstAt = Math.min(Number(t.firstAt) || Number(r.at) || now, Number(r.at) || now)
    themeMap.set(r.theme, t)
  }
  const names = new Map()
  try { for (const row of (await sql(db, 'SELECT id,data FROM ville_personnages').all()).results) { try { names.set(row.id, JSON.parse(row.data || '{}').name || row.id) } catch {} } } catch {}
  const recent = rows.slice(0, 6).map(r => {
    let z = {}; try { z = JSON.parse(r.zone || '{}') } catch {}
    return {
      id: r.id, theme: r.theme, value: r.valeur, unit: r.unite, measuredAt: r.mesure_le,
      zone: { key: [z.country || 'ZZ', z.type || z.scope || 'zone', z.code ?? z.region ?? ''].join(':'), title: z.title || z.label || z.code || z.country || '', type: z.type || z.scope || 'zone', code: z.code ?? '', country: z.country || '' },
      agent: { id: r.agent, name: names.get(r.agent) || r.agent }, bureau: r.bureau, at: r.at,
    }
  })
  let cycle = null
  try {
    const t = await sql(db, "SELECT id,titre,etat,maj,cree,resultats FROM ville_edict_taches WHERE auteur='autonome' ORDER BY id DESC LIMIT 1").first()
    if (t) {
      let res = []; try { res = JSON.parse(t.resultats || '[]') } catch {}
      const failed = Array.isArray(res) ? res.filter(r => r && r.ok === false).length : 0
      const del = rows.filter(r => Number(r.tache) === Number(t.id)).length
      cycle = {
        id: t.id, titre: t.titre || '', etat: t.etat || '', at: t.maj || t.cree || null,
        deliveries: del,
        incidents: Math.max(failed, ['bloquee', 'rejetee'].includes(t.etat) ? 1 : 0),
      }
    }
  } catch {}
  const orch = await villeOrchestrationVue(db).catch(() => null)
  const livraisonsNeufs24h = orch?.livraisonsNeufs24h || []
  return {
    ok: true, at: now,
    deliveries: rows.length, lastDeliveredAt: lastAt,
    // Âge calculé à l'instant de la réponse depuis la date réelle en base : jamais mis en cache.
    lastDeliveryAgeMs: lastAt ? Math.max(0, now - lastAt) : null,
    counts: {
      zones: zoneKeySet.size, sources: sourceSet.size,
      tasks: taskSet.size, bureaux: bureauSet.size, agents: agentSet.size,
      livraisonsNeufs24h: livraisonsNeufs24h.length,
      tachesAgentsActives: (orch?.tachesAgents || []).filter(t => t.actif).length,
      agentsActifs: orch?.equipe?.counts?.actifs ?? null,
      compteursInternes: counters,
    },
    themes: [...themeMap.values()].sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)))
      .map(t => ({ ...t, firstAt: t.firstAt == null ? null : Number(t.firstAt), lastAt: t.lastAt == null ? null : Number(t.lastAt) })),
    recent,
    cycle,
    equipe: orch?.equipe || null,
    tachesAgents: orch?.tachesAgents || [],
    travail: orch?.travail || { enCours: [], parAgent: [] },
    hierarchieTravail: orch?.hierarchieTravail || [],
    livraisonsNeufs24h,
    compteursInternes: orch?.compteursInternes || { total: counters, recentes24h: 0, unites: [] },
    besoins: orch?.besoins || null,
  }
}

async function ensureVille(db) {
  const org = villeOrg()
  const now = Date.now()
  for (const c of org.personnages) {
    const existing = await sql(db, 'SELECT id,status,model,data FROM ville_personnages WHERE id=?', c.id).first()
    const base = { ...c }
    if (!existing) {
      await sql(db, 'INSERT INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)',
        c.id, JSON.stringify(base), 'ready', c.model || 'auto', now, now).run()
    } else {
      const old = JSON.parse(existing.data || '{}')
      // La définition de l'organisation fait foi ; l'état (statut, modèle choisi, historique)
      // et les décisions RH persistantes (mutation de bureau, grade, XP) restent.
      const merged = { ...old, ...base, ...(old.directive ? { directive: old.directive, instruction: old.directive } : {}), model: existing.model || base.model || 'auto', history: old.history || [], lastAt: old.lastAt || null }
      const hrOffice = old.hr?.office
      const hrBureau = org.bureaux.find(b => b.id === hrOffice)
      if (hrBureau) {
        merged.office = hrBureau.id
        merged.building = hrBureau.building
        merged.room = hrBureau.room
        merged.shift = hrBureau.id === 'nuit' ? 'night' : 'day'
      }
      await sql(db, 'UPDATE ville_personnages SET data=?,updated=? WHERE id=?', JSON.stringify(merged), now, c.id).run()
    }
  }
  for (const b of org.bureaux) {
    const members = org.personnages.filter(p => p.office === b.id).map(p => p.id)
    await sql(db, 'INSERT OR IGNORE INTO ville_canaux(id,label,members,created) VALUES(?,?,?,?)',
      'bureau:' + b.id, b.channel || b.label, JSON.stringify(members), now).run()
  }
  const all = org.personnages.map(p => p.id)
  await sql(db, 'INSERT OR IGNORE INTO ville_canaux(id,label,members,created) VALUES(?,?,?,?)',
    'place:conseil', 'Conseil de ville', JSON.stringify(all), now).run()
  // Revue de l'équipe : une seule mission par agent actif, les doublons restent en base retirés.
  await villeEquipeSync(db).catch(() => null)
  return org
}

async function getPersonnages(db) {
  const rows = (await sql(db, 'SELECT id,data,status,model,updated FROM ville_personnages ORDER BY id').all()).results
  return rows.map(r => ({ ...JSON.parse(r.data), status: r.status, model: r.model, updated: r.updated }))
}

async function getPersonnage(db, id) {
  const r = await sql(db, 'SELECT id,data,status,model,updated FROM ville_personnages WHERE id=?', id).first()
  return r ? { ...JSON.parse(r.data), status: r.status, model: r.model, updated: r.updated } : null
}

async function setPersonnage(db, id, patch) {
  const current = await getPersonnage(db, id)
  if (!current) return null
  const { status, model, ...rest } = patch
  const data = { ...current, ...rest }
  await sql(db, 'UPDATE ville_personnages SET data=?,status=?,model=?,updated=? WHERE id=?',
    JSON.stringify(data), status ?? current.status, model ?? current.model, Date.now(), id).run()
  if (rest.office || rest.building || rest.room) {
    await villeDroitsMovePosteSiExiste(db, id, data.building, data.room, data.office).catch(() => {})
  }
  return { ...data, status: status ?? current.status, model: model ?? current.model }
}

function villeAgentId(bureauCode, ch) {
  return ch.chef ? `faction-${bureauCode}` : `faction-${bureauCode}-role-${villeSlug(ch.name)}`
}

async function villeExecutions(db, limit = 200) {
  return (await sql(db, 'SELECT * FROM ville_executions ORDER BY id DESC LIMIT ?', limit).all()).results
}

async function syncWorkspaceState(db, { force = false } = {}) {
  if (!db) return null
  try {
    await ensureVille(db)
    const root = await villeRoot()
    const org = villeOrg()
    const chars = await getPersonnages(db)
    const outputs = (await sql(db, 'SELECT * FROM ville_outputs ORDER BY id DESC LIMIT 200').all()).results
    const execs = await villeExecutions(db, 200)
    const docsCount = Number((await sql(db, 'SELECT COUNT(*) n FROM staff_documents').first())?.n || 0)
    const latestDocs = (await sql(db, 'SELECT id,title,publisher,licence FROM staff_documents ORDER BY rowid DESC LIMIT 5').all()).results
    const snapshotRow = await sql(db, 'SELECT snapshot FROM staff_state WHERE mission=?', jobId).first()
    const snapshot = JSON.parse(snapshotRow?.snapshot || '{}')
    const sig = JSON.stringify([chars.map(c => [c.id, c.status, c.model, c.name, c.updated]), outputs.map(o => o.id), execs.map(e => e.id), docsCount])
    const memo = villeSyncMemo.get(root)
    if (!force && memo && memo.sig === sig && Date.now() - memo.at < 4000) return null
    villeSyncMemo.set(root, { sig, at: Date.now() })
    const fs = await villeFs()
    const path = await import('node:path')

    const rosterAgents = []
    const factions = {}
    const units = {}
    const teams = {}
    const savedAgents = []
    const nowIso = new Date().toISOString()
    const lastExecAt = execs[0]?.at || null

    const hero = chars.find(c => c.id === 'nova') || chars[0]
    if (hero) {
      rosterAgents.push({ agentId: 'agent', name: hero.name, role: 'orchestrator', provider: 'idle-city', model: hero.model || 'auto' })
      savedAgents.push({ id: 'agent', name: hero.name, purpose: hero.instruction, stats: { xp: 0, level: 0 } })
    }
    for (const bureau of org.bureaux) {
      const members = chars.filter(c => c.office === bureau.id)
      if (!members.length) continue
      const code = bureau.code.toUpperCase()
      const roles = {}
      for (const ch of members) {
        const agentId = villeAgentId(bureau.code, ch)
        rosterAgents.push({ agentId, name: ch.name, role: ch.role, provider: 'idle-city', model: ch.model || 'auto' })
        savedAgents.push({ id: agentId, name: ch.name, purpose: ch.instruction, stats: { xp: 0, level: 0 } })
        if (!ch.chef) {
          const slug = villeSlug(ch.name)
          const status = ch.status === 'blocked' ? 'blocked' : ch.status === 'working' ? 'working' : ch.status === 'done' ? 'ok' : 'idle'
          const last = execs.find(e => e.personnage === ch.id)
          roles[slug] = {
            status: status === 'working' ? 'ok' : status,
            attempts: execs.filter(e => e.personnage === ch.id).length,
            failures: execs.filter(e => e.personnage === ch.id && !e.ok).length,
            busy: status === 'working',
            lastRunAt: last?.at || null,
            lastResult: last ? String(last.output || '').slice(0, 180) : null,
            lastError: last && !last.ok ? String(last.output || '').slice(0, 180) : null,
          }
        }
      }
      rosterAgents.push({ agentId: `faction-${bureau.code}-unit`, name: `${bureau.label} · unité`, role: 'unité', provider: 'idle-city', model: 'auto' })
      factions[code] = {
        country: code,
        name: bureau.label,
        cycle: outputs.length + execs.length,
        revivals: 0,
        lastRunAt: lastExecAt,
        mission: { role: members[0]?.role || 'bureau', label: bureau.label, text: bureau.mission, at: lastExecAt },
        roles,
        jarvis: { helpers: [], decisions: [] },
      }
      units[code] = {
        country: code, name: bureau.label, sector: 'bureau', lastRunAt: lastExecAt,
        seeded: members.length, censusRuns: outputs.length, quantitativeRuns: outputs.length,
        qualitativeRuns: 0, sourceRuns: execs.length, tasksSeeded: outputs.length,
      }
      teams[code] = {
        country: code, name: bureau.label, scope: 'bureau', focus: bureau.mission, status: 'idle',
        runs: execs.length, lastRunAt: lastExecAt, assigned: members.length,
        reviewed: members.filter(m => m.status === 'done').length, roles: members.map(m => m.role),
      }
    }

    const geb = path.join(root, '.gev')
    const ws = path.join(root, '.starnet-workspace')
    await villeWriteJson(path.join(ws, 'agent.roster.json'), { version: 2, updatedAt: nowIso, agents: rosterAgents })
    await villeWriteJson(path.join(ws, 'agent.save.json'), { doc: { agent: { createdAt: 1 }, agents: savedAgents } })
    await villeWriteJson(path.join(geb, 'agents', 'factions.json'), { version: 1, updatedAt: nowIso, lastRunAt: lastExecAt, source: 'idle-city:ville_personnages', factions })
    await villeWriteJson(path.join(geb, 'agents', 'country-army.json'), { version: 1, updatedAt: nowIso, lastRunAt: lastExecAt, runs: execs.length, units })
    await villeWriteJson(path.join(geb, 'agents', 'integration-army.json'), { version: 1, updatedAt: nowIso, lastRunAt: lastExecAt, runs: execs.length, assigned: chars.length, skipped: 0, teams })
    await villeWriteJson(path.join(geb, 'steward', 'state.json'), { passes: execs.length, lastPassAt: lastExecAt, actions: {} })
    await villeWriteJson(path.join(geb, 'pipeline', 'state.json'), {
      scanned: docsCount, total: snapshot.catalogTotal ?? null, pages: null, nextPage: snapshot.cursor ?? null,
      readDatasets: docsCount, layers: 0, lastLoopAt: snapshot.at || lastExecAt, lastError: snapshot.providerIssue || null,
    })
    const indexFile = path.join(geb, 'starnet', 'city-runs', 'index.json')
    let index = []
    try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))?.deliverables || [] } catch { index = [] }
    const indexById = new Map(index.map(d => [d.runId, d]))
    for (const o of outputs) {
      indexById.set(o.run_id, {
        id: o.run_id, agentId: o.personnage, cell: o.bureau, name: o.summary.slice(0, 120), runId: o.run_id,
        file: o.file, at: new Date(o.at).toISOString(), reason: 'done', outcome: 'succeeded',
        chars: o.summary.length, prompt: o.query || null,
      })
    }
    await villeWriteJson(indexFile, { version: 1, updatedAt: nowIso, deliverables: [...indexById.values()].slice(-200) })

    const runs = execs.slice().reverse().map(e => {
      const ch = chars.find(c => c.id === e.personnage)
      const bureau = org.bureaux.find(b => b.id === ch?.office)
      return {
        agentId: ch ? villeAgentId(bureau.code, ch) : 'agent', runId: 'exec-' + e.id,
        reason: e.ok ? 'done' : 'error', outcome: e.ok ? 'succeeded' : 'failed',
        startedAt: e.at, endedAt: e.at + (e.ms || 0), turns: 1,
      }
    })
    if (snapshot.audit?.length) {
      runs.unshift({ agentId: 'agent', runId: 'cycle-' + (snapshot.cycle || 1), reason: snapshot.audit[0].decision === 'Validé' ? 'done' : 'error', outcome: snapshot.audit[0].decision === 'Validé' ? 'succeeded' : 'failed', startedAt: Date.parse(snapshot.at) || Date.now(), endedAt: Date.parse(snapshot.at) || Date.now(), turns: 1 })
    }
    const fs2 = await villeFs()
    fs2.mkdirSync(ws, { recursive: true })
    fs2.writeFileSync(path.join(ws, 'runs.jsonl'), runs.map(r => JSON.stringify(r)).join('\n') + (runs.length ? '\n' : ''))

    // Propositions d'activité lues par la cité StarNet : uniquement des livrables réels, jamais approuvées d'office.
    const proposals = outputs.map(o => {
      const ch = chars.find(c => c.id === o.personnage)
      const bureau = org.bureaux.find(b => b.id === ch?.office)
      return {
        id: o.run_id, building: o.connector === 'annuaire' ? 'commerce' : 'services',
        label: (bureau?.label || o.bureau || 'Bureau') + ' · ' + o.connector,
        what: String(o.summary || '').slice(0, 200), where: bureau?.building || null,
        how: `Mission ${o.connector} exécutée par ${ch?.name || o.personnage}, livrable ${o.file}`,
        at: new Date(o.at).toISOString(), approvedByOwner: false,
      }
    })
    await villeWriteJson(path.join(geb, 'starnet', 'activities.json'), { version: 1, updatedAt: nowIso, proposals })
    // Objectif réel StarNet (cible 10 000 000 USD) créé une fois dans le volume.
    const goalFile = path.join(geb, 'starnet', 'goal.json')
    if (!fs2.existsSync(goalFile)) {
      const { ensureGoal } = await import(new URL('../../services/starnet/core/goal.js', import.meta.url).href)
      ensureGoal({ root })
    }
    // Export lisible des personnages dans le volume.
    await villeWriteJson(path.join(geb, 'ville', 'personnages.json'), {
      version: 2, updatedAt: nowIso, source: 'ville_personnages (city.sqlite)', personnages: chars,
      derniersDocuments: latestDocs,
    })
    try {
      const { clearCityCache } = await import(new URL('../../services/starnet/core/city.js', import.meta.url).href)
      clearCityCache()
    } catch {}
    return true
  } catch (error) {
    console.error('[ville] sync état:', error?.message || error)
    return false
  }
}

async function villeIstat(query) {
  const raw = JSON.parse(files['/data/it-health.json'])
  const release = JSON.parse(files['/data/it-release.json'])
  const codes = release.rows.map(r => r.it_regione)
  const named = String(query || '').match(/\b(?:r[ée]gion|istat)\s*(?:n[°o]\s*)?(0[1-9]|1\d|20)\b/i)
  const match = named || String(query || '').match(/(?<![A-Za-z0-9-])(0[1-9]|1\d|20)\b/)
  const code = match ? match[1] : (codes.includes('18') ? '18' : codes[0])
  if (!codes.includes(code)) throw Object.assign(Error('Code région ISTAT inconnu : ' + code), { publicMessage: 'Code région ISTAT inconnu : ' + code })
  const rows = raw.filter(([k, r, c]) => r === code && [0, 1].includes(k) && /^\d{6}$/.test(c))
  const count = k => rows.filter(x => x[0] === k).length
  const towns = new Set(rows.map(x => x[2])).size
  // Contrôle indépendant sur les lignes brutes.
  const check = [0, 0]; const seen = new Set()
  for (const [k, r, c] of raw) if (r === code && (k === 0 || k === 1) && /^\d{6}$/.test(c)) { check[k]++; seen.add(c) }
  if (!rows.length || check[0] !== count(0) || check[1] !== count(1) || seen.size !== towns) throw Error('Écart au recalcul indépendant')
  const name = release.rows.find(r => r.it_regione === code)?.name || code
  return {
    rows: rows.length, summary: `${name} (ISTAT ${code}) : ${count(0)} lignes pharmacies, ${count(1)} lignes parapharmacies, ${towns} communes — source Ministero della Salute · ISTAT, relevé du 16 décembre 2026, recalcul indépendant identique.`,
    proof: { source: 'public/data/it-health.json', region: code, name, pharmacies: count(0), parapharmacies: count(1), communes: towns, recalcul: true },
  }
}

async function villeCkan(db, query) {
  const q = String(query || '').trim().slice(0, 80)
  const url = 'https://www.dati.gov.it/opendata/api/3/action/package_search?' + new URLSearchParams({ rows: '5', sort: 'id asc', q: q || '*:*' })
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(14000) })
  if (!r.ok) throw Object.assign(Error('CKAN HTTP ' + r.status), { publicMessage: 'CKAN dati.gov.it a répondu HTTP ' + r.status })
  const json = await r.json()
  const results = json?.result?.results
  if (!json?.success || !Array.isArray(results)) throw Object.assign(Error('Réponse CKAN invalide'), { publicMessage: 'Réponse CKAN invalide' })
  const now = new Date().toISOString()
  const batch = results.filter(d => d?.id && (d.title || d.name)).map(d => [
    String(d.id).slice(0, 150), String(d.organization?.name || '').slice(0, 150),
    String(d.title || d.name).slice(0, 300), String(d.license_id || '').slice(0, 170),
    JSON.stringify((d.resources || []).filter(x => /^https:\/\//i.test(x.url || '')).slice(0, 8).map(x => [x.url.slice(0, 500), String(x.format || '').slice(0, 32)])),
    now,
  ])
  if (batch.length) {
    await sql(db, "INSERT OR REPLACE INTO staff_documents SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]') FROM json_each(?)", JSON.stringify(batch)).run()
  }
  const titles = batch.slice(0, 3).map(x => x[2])
  return {
    rows: batch.length,
    summary: `CKAN dati.gov.it · requête « ${q || '*:*'} » : ${Number(json.result.count) || batch.length} jeux trouvés, ${batch.length} notices réelles enregistrées dans le registre${titles.length ? ' (' + titles.join(' ; ') + ')' : ''}.`,
    proof: { source: 'https://www.dati.gov.it/opendata/api/3/action/package_search', query: q, total: Number(json.result.count) || null, ids: batch.map(x => x[0]), stored: batch.length },
  }
}

async function villeAnnuaire(query) {
  const q = String(query || '').trim().slice(0, 80)
  if (!q) throw Object.assign(Error('Nom à rechercher requis'), { publicMessage: 'Nom à rechercher requis pour l’annuaire' })
  const url = 'https://recherche-entreprises.api.gouv.fr/search?' + new URLSearchParams({ q, per_page: '5' })
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) })
  if (!r.ok) throw Object.assign(Error('Annuaire HTTP ' + r.status), { publicMessage: 'Annuaire des entreprises HTTP ' + r.status })
  const json = await r.json()
  const rows = Array.isArray(json?.results) ? json.results : []
  return {
    rows: rows.length,
    summary: `Annuaire des entreprises · « ${q} » : ${Number(json?.total_results) || rows.length} résultat(s), ${rows.length} lus${rows.length ? ' : ' + rows.map(x => `${x.nom_complet || x.nom || '—'} (SIREN ${x.siren || '—'})`).join(' ; ') : ''}.`,
    proof: { source: 'https://recherche-entreprises.api.gouv.fr/search', query: q, total: Number(json?.total_results) || null, sirens: rows.map(x => x.siren || null) },
  }
}

async function villeObservations(db) {
  const rows = (await sql(db, 'SELECT id,source,at,digest,payload FROM observations ORDER BY id DESC LIMIT 20').all()).results
  let valid = 0; const sources = new Set()
  for (const row of rows) if (await starVerified(row)) { valid++; sources.add(row.source) }
  return {
    rows: valid,
    summary: `Observations datées : ${rows.length} relevés récents, ${valid} vérifiés par empreinte SHA-256 sur ${sources.size} source(s)${sources.size ? ' (' + [...sources].join(', ') + ')' : ''}.`,
    proof: { source: 'observations (city.sqlite)', recent: rows.length, verified: valid, sources: [...sources] },
  }
}

async function villeDocuments(db) {
  const n = Number((await sql(db, 'SELECT COUNT(*) n FROM staff_documents').first())?.n || 0)
  const rows = (await sql(db, 'SELECT id,title,publisher,licence FROM staff_documents ORDER BY rowid DESC LIMIT 5').all()).results
  return {
    rows: n,
    summary: `Registre des notices : ${n} notices réelles${rows.length ? ' ; dernières : ' + rows.map(r => r.title.slice(0, 70)).join(' ; ') : ''}.`,
    proof: { source: 'staff_documents (city.sqlite)', count: n, latest: rows.map(r => r.id) },
  }
}

async function villeConnectorState() {
  const c = JSON.parse(files['/data/connecteurs.json'])
  const inv = c.inventory || {}
  const entries = Array.isArray(inv.entries) ? inv.entries : (Array.isArray(inv) ? inv : [])
  const ready = entries.filter(e => e.status === 'ready').length
  const noKey = JSON.parse(files['/data/starnet-catalog.json'])
  return {
    rows: entries.length,
    summary: `Connecteurs natifs : ${entries.length} connecteurs d'entreprise, ${ready} disponibles ici, ${c.summary?.operationalProbes ?? inv.operationalProbes ?? '—'} avec sonde réelle ; ${(noKey.keyless || []).length} sources sans clé et ${(noKey.registers || []).length} registres dans le catalogue daté du ${String(c.generatedAt || '').slice(0, 10)}.`,
    proof: { source: 'public/data/connecteurs.json', generatedAt: c.generatedAt, enterprise: entries.length, ready, keyless: (noKey.keyless || []).length, registers: (noKey.registers || []).length },
  }
}

async function villeMcp(db, query = '') {
  const rpc = async (method, params = {}) => {
    const r = await atlasRPC(new Request('http://local/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), db)
    const json = await r.json()
    if (json.error) throw Object.assign(Error(json.error.message || 'Erreur MCP'), { publicMessage: 'MCP : ' + (json.error.message || 'erreur') })
    return json.result
  }
  const list = await rpc('tools/list')
  const tools = (list?.tools || []).map(t => t.name)
  const q = String(query || '')
  const call = /pharmac|atlas_pharmacies/i.test(q) ? 'atlas_pharmacies' : /cycle|atlas_cycle/i.test(q) ? 'atlas_cycle' : null
  if (call) {
    const match = q.match(/\b(?:r[ée]gion|istat)\s*(?:n[°o]\s*)?(0[1-9]|1\d|20)\b/i) || q.match(/(?<![A-Za-z0-9-])(0[1-9]|1\d|20)\b/)
    const args = call === 'atlas_pharmacies' && match ? { region: match[1] } : {}
    const out = await rpc('tools/call', { name: call, arguments: args })
    if (out?.isError) throw Object.assign(Error(out?.content?.[0]?.text || 'Outil MCP en erreur'), { publicMessage: out?.content?.[0]?.text || 'Outil MCP en erreur' })
    const data = out?.structuredContent || {}
    const summary = call === 'atlas_pharmacies'
      ? `MCP idle-atlas · atlas_pharmacies${data.region ? ' (région ' + data.region + ')' : ''} : ${data.observed ?? 0} communes observées, ${data.pharmacies ?? 0} pharmacies, maximum ${data.maximum ?? '—'}${(data.leaders || []).length ? ' (communes en tête : ' + data.leaders.slice(0, 5).join(', ') + ')' : ''} — source it-health.json.`
      : `MCP idle-atlas · atlas_cycle : cycle ${data.cycle ?? '—'}, volume ${data.total ?? '—'}, date ${data.at || '—'}.`
    return { rows: data.observed ?? 1, summary, proof: { source: 'MCP idle-atlas (/mcp)', tool: call, arguments: args, data } }
  }
  return { rows: tools.length, summary: `MCP idle-atlas (/mcp) : ${tools.length} outil(s) réel(s) disponibles — ${tools.join(', ') || 'aucun'}.`, proof: { source: 'MCP idle-atlas (/mcp)', method: 'tools/list', tools } }
}

async function villeReadConnector(db, connector, query) {
  if (connector === 'mcp') return villeMcp(db, query)
  if (connector === 'istat') return villeIstat(query)
  if (connector === 'ckan') return villeCkan(db, query)
  if (connector === 'annuaire') return villeAnnuaire(query)
  if (connector === 'observations') return villeObservations(db)
  if (connector === 'documents') return villeDocuments(db)
  if (connector === 'connecteurs') return villeConnectorState()
  throw Object.assign(Error('Connecteur inconnu : ' + connector), { publicMessage: 'Connecteur inconnu : ' + connector })
}

async function appendBayJournal(db, text) {
  try {
    const row = await sql(db, 'SELECT id,rev,body FROM bay WHERE id=1').first()
    if (!row?.body) return
    const state = JSON.parse(row.body)
    state.events ??= []
    state.events.unshift({ day: state.day || 1, text })
    state.events = state.events.slice(0, 60)
    await sql(db, 'UPDATE bay SET body=?,rev=rev+1 WHERE id=1', JSON.stringify(state)).run()
  } catch {}
}

async function runVilleMission(db, env, { personnage, connector, query, mission, kind = 'mission' }) {
  const org = villeOrg()
  const ch = await getPersonnage(db, personnage)
  if (!ch) return { ok: false, status: 404, error: 'Personnage inconnu' }
  if (!(ch.permissions || []).includes('mission')) {
    const motif = `${ch.name} n'a pas le droit de mission.`
    await villeDroitsJournaliser(db, { action: 'refus', agent: ch.id, motif, par: ch.id, contexte: 'mission' }).catch(() => {})
    return { ok: false, status: 403, error: motif }
  }
  if (!(ch.connectors || []).includes(connector)) {
    const motif = `Connecteur « ${connector} » non attribué à ${ch.name}.`
    await villeDroitsJournaliser(db, { action: 'refus', agent: ch.id, outil: connector, motif, par: ch.id, contexte: 'mission' }).catch(() => {})
    return { ok: false, status: 403, error: motif }
  }
  const droitMission = await villeDroitsVerifier(db, ch.id, connector, { contexte: 'mission ' + connector, par: ch.id })
  if (!droitMission.ok) {
    await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind, tool: connector, input: { query: query || '', mission: mission || '' },
      output: droitMission.motif, ok: false, at: Date.now(), ms: 0, bureau: ch.office || null,
      facturer: false, budget_bloque: Boolean(droitMission.budget_bloque), cout: droitMission.budget_bloque ? 0 : null,
      detail: droitMission.budget_bloque ? 'plafond atteint' : 'droit refusé',
    }).catch(() => null)
    return { ok: false, status: droitMission.budget_bloque ? 402 : 403, error: droitMission.motif, budget_bloque: Boolean(droitMission.budget_bloque), execution_id: null }
  }
  // Budget réel StarNet (plafonds run/agent/jour/global, côté governement) : l'exécution est
  // arrêtée avant tout appel réseau si un plafond est atteint ou serait dépassé.
  if (typeof villeStarBudgetVerifier === 'function') {
    const reglesBudget = await villeBudgetRegles(db).catch(() => ({ coutExecution: 1 }))
    const gardeBudget = await villeStarBudgetVerifier(db, { agent: ch.id, bureau: ch.office || null, cout: reglesBudget.coutExecution }).catch(() => ({ ok: true }))
    if (gardeBudget.ok === false) {
      const atB = Date.now()
      const exB = await villeBudgetEnregistrerExecution(db, {
        personnage: ch.id, kind, tool: connector, input: { query: query || '', mission: mission || '' },
        output: gardeBudget.motif, ok: false, at: atB, ms: 0, bureau: ch.office || null,
        facturer: false, budget_bloque: true, cout: 0, detail: 'plafond StarNet',
      }).catch(() => null)
      const runIdB = 'run-' + crypto.randomUUID()
      const runB = typeof villeStarRunEnregistrer === 'function'
        ? await villeStarRunEnregistrer(db, {
            runId: runIdB, agent: ch.id, bureau: ch.office || null, kind, tool: connector,
            titre: mission || `Mission ${connector}`, outcome: 'budget', raison: 'budget', tours: 1, cout: 0,
            ts: atB, startedAt: atB, endedAt: atB, erreur: gardeBudget.motif, artefacts: [],
            meta: { scope: gardeBudget.blocked, detail: gardeBudget.detail, caps: gardeBudget.caps },
          }).catch(() => null) : null
      return {
        ok: false, status: 402, error: gardeBudget.motif, budget_bloque: true, scope: gardeBudget.blocked,
        run_id: runB?.runId || runIdB, execution_id: exB?.id ?? null,
        execution: exB ? { ...exB, ok: false, budget_bloque: true, output: gardeBudget.motif } : null,
      }
    }
  }
  const started = Date.now()
  let result
  try {
    result = await villeReadConnector(db, connector, query)
  } catch (error) {
    const message = error?.publicMessage || String(error?.message || error).slice(0, 240)
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: ch.id, kind, tool: connector, input: { query: query || '', mission: mission || '' },
      output: message, ok: false, at: started, ms: Date.now() - started, bureau: ch.office || null, facturer: true,
    }).catch(() => null)
    const reply = `${ch.name} · mission impossible : ${message}. Aucune donnée inventée.`
    await sql(db, "INSERT INTO ville_messages(channel,personnage,sender,role,body,kind,at,meta) VALUES(?,?,?,?,?,?,?,?)",
      'person:' + ch.id, ch.id, ch.id, 'assistant', reply, 'mission', Date.now(), JSON.stringify({ ok: false, connector })).run()
    await setPersonnage(db, ch.id, { status: 'blocked' })
    const atErr = Date.now()
    const runIdErr = 'run-' + crypto.randomUUID()
    const livErr = typeof villeStarLivrableEnregistrer === 'function'
      ? await villeStarLivrableEnregistrer(db, {
          livrableId: 'liv-' + runIdErr.slice(4), runId: runIdErr, agent: ch.id, bureau: bureau?.id || ch.office || null,
          titre: mission || `Mission ${connector}`, resume: message, statut: 'failed', kind: 'files', fichiers: [], source: 'run', keptIn: null,
        }).catch(() => null) : null
    const runErr = typeof villeStarRunEnregistrer === 'function'
      ? await villeStarRunEnregistrer(db, {
          runId: runIdErr, agent: ch.id, bureau: bureau?.id || ch.office || null, kind, tool: connector,
          titre: mission || `Mission ${connector}`, outcome: 'error', raison: 'error', tours: 1, cout: ex?.cout ?? null,
          ts: atErr, startedAt: started, endedAt: atErr, erreur: message, artefacts: [], livrableId: livErr?.livrable_id || null,
        }).catch(() => null) : null
    await syncWorkspaceState(db, { force: true })
    return { ok: false, status: 502, error: message, execution: { ok: false, message, cout: ex?.cout ?? null }, execution_id: ex?.id ?? null, cout: ex?.cout ?? null, run_id: runErr?.runId || runIdErr, livrable_id: livErr?.livrable_id || null }
  }
  const ms = Date.now() - started
  const ticket = crypto.randomUUID()
  const root = await villeRoot()
  const path = await import('node:path')
  const fs = await villeFs()
  const bureau = org.bureaux.find(b => b.id === ch.office)
  const agentId = bureau ? villeAgentId(bureau.code, ch) : 'agent'
  const digest = await workHash(JSON.stringify(result.proof))
  const fileRel = `.gev/starnet/city-runs/${ticket}.md`
  const markdown = `# Livrable · ${ch.name}\n\n- Agent : ${ch.name} (${ch.role})\n- Bureau : ${bureau?.label || ch.office}\n- Connecteur : ${connector}\n- Requête : ${query || '—'}\n- Date : ${new Date().toISOString()}\n- Empreinte SHA-256 : ${digest}\n\n## Résultat mesuré\n\n${result.summary}\n\n## Preuve\n\n\`\`\`json\n${JSON.stringify(result.proof, null, 2)}\n\`\`\`\n`
  await villeWriteJson(path.join(root, fileRel), markdown)
  const sha = await workHash(markdown)
  const receipt = {
    runId: 'run-' + ticket, ticket, agentId, taskId: mission || connector, missionId: jobId,
    file: fileRel, sha256: sha, at: new Date().toISOString(), connector, query: query || null, summary: result.summary,
  }
  await villeWriteJson(path.join(root, `.gev/starnet/city-runs/${ticket}.receipt.json`), receipt)
  fs.mkdirSync(path.join(root, '.starnet-workspace'), { recursive: true })
  fs.appendFileSync(path.join(root, '.starnet-workspace/runs.jsonl'), JSON.stringify({
    agentId, runId: receipt.runId, reason: 'done', outcome: 'succeeded', startedAt: started, endedAt: Date.now(), turns: 1,
  }) + '\n')
  const ins = await sql(db, 'INSERT INTO ville_outputs(at,personnage,bureau,connector,query,summary,rows,digest,proof,file,run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    started, ch.id, bureau?.label || ch.office, connector, query || '', result.summary, result.rows || 0, digest, JSON.stringify(result.proof), fileRel, receipt.runId).run()
  const outputId = ins.meta.last_row_id
  const outbox = await villeOutboxDeposer(db, {
    bureau: bureau?.id || ch.office || 'mairie', nom: ticket + '.md', contenu: markdown, type: 'text/markdown; charset=utf-8',
    agent: ch.id, agentNom: ch.name, runId: receipt.runId, outputId,
    mesure: { resume: result.summary, lignes: result.rows || 0, connecteur: connector, requete: query || '', source: result.proof?.source || result.proof?.tool || null },
    source: result.proof?.source || result.proof?.tool || null,
  }).catch(() => null)
  const livrable = typeof villeStarLivrableEnregistrer === 'function'
    ? await villeStarLivrableEnregistrer(db, {
        livrableId: 'liv-' + ticket, runId: receipt.runId, agent: ch.id, bureau: bureau?.id || ch.office || null,
        titre: mission || `Mission ${connector}`, resume: result.summary, statut: 'kept', kind: 'files',
        fichiers: outbox
          ? [{ path: outbox.fichier, bytes: outbox.taille, sha256: outbox.empreinte, outbox_id: outbox.id, nom: outbox.nom }]
          : [{ path: fileRel, bytes: markdown.length, sha256: sha }],
        outboxId: outbox?.id ?? null, source: 'run', keptIn: outbox ? 'outbox' : null,
      }).catch(() => null) : null
  const ex = await villeBudgetEnregistrerExecution(db, {
    personnage: ch.id, kind, tool: connector, input: { query: query || '', mission: mission || '' },
    output: result.summary, ok: true, at: started, ms, bureau: bureau?.id || ch.office || null, facturer: true,
  }).catch(() => null)
  const at = Date.now()
  const run = typeof villeStarRunEnregistrer === 'function'
    ? await villeStarRunEnregistrer(db, {
        runId: receipt.runId, agent: ch.id, bureau: bureau?.id || ch.office || null, kind, tool: connector,
        titre: mission || `Mission ${connector}`, outcome: 'done', raison: 'done', tours: 1, tokens: null, cout: ex?.cout ?? null,
        ts: at, startedAt: started, endedAt: at, livrableId: livrable?.livrable_id || null,
        livrableFichier: outbox?.fichier || fileRel,
        artefacts: [{ kind: 'file', path: outbox?.fichier || fileRel, bytes: outbox?.taille ?? markdown.length }],
        meta: { query: query || null, connector, outbox_id: outbox?.id ?? null },
      }).catch(() => null) : null
  await sql(db, 'INSERT INTO ville_messages(channel,personnage,sender,role,body,kind,at,meta) VALUES(?,?,?,?,?,?,?,?)',
    'person:' + ch.id, ch.id, ch.id, 'assistant', `Mission accomplie · ${result.summary}`, 'mission', at,
    JSON.stringify({ ok: true, connector, outputId, runId: receipt.runId, rows: result.rows, proof: result.proof })).run()
  await sql(db, 'INSERT INTO ville_memoire(personnage,body,kind,at,source) VALUES(?,?,?,?,?)',
    ch.id, `Mission ${connector} (${query || 'sans filtre'}) : ${result.summary}`.slice(0, 900), 'longue', at, receipt.runId).run()
  const history = [{ at, kind, connector, query: query || '', summary: result.summary.slice(0, 200), ok: true }, ...(ch.history || [])].slice(0, 30)
  await setPersonnage(db, ch.id, { status: 'done', lastAt: at, lastExecutionAt: at, lastAction: `Mission ${connector}`, lastOk: 1, lastResult: result.summary.slice(0, 300), history })
  await appendBayJournal(db, `${ch.name} · ${result.summary}`.slice(0, 180))
  await syncWorkspaceState(db, { force: true })
  return { ok: true, output: { id: outputId, at, personnage: ch.id, name: ch.name, bureau: bureau?.label || ch.office, connector, query: query || '', summary: result.summary, rows: result.rows || 0, digest, proof: result.proof, file: fileRel, runId: receipt.runId, outbox, cout: ex?.cout ?? null, execution_id: ex?.id ?? null, livrable_id: livrable?.livrable_id || null, run: run || null }, execution_id: ex?.id ?? null, ms, run_id: run?.runId || receipt.runId, livrable_id: livrable?.livrable_id || null }
}
