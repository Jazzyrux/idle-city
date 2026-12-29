// Idle City · OpenClaw — routines, battements de cœur et réveils programmés.
// Schéma repris du dépôt OpenClaw (docs/automation/cron-jobs) : genres every / cron quotidien /
// heartbeat ; chaque réveil exécute la vraie boucle d'agent avec les outils réels et laisse
// une trace datée (début, outils, résultat, coût) en base et dans le fil de l'agent.

const VILLE_ROUTINE_TZ_MS = 11 * 3600 * 1000

async function villeRoutinesEnsure(db) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_routines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, titre TEXT NOT NULL, prompt TEXT NOT NULL,
    genre TEXT NOT NULL DEFAULT 'intervalle', every_minutes INTEGER NOT NULL DEFAULT 5, heure TEXT,
    tz TEXT NOT NULL DEFAULT 'UTC+11', statut TEXT NOT NULL DEFAULT 'active',
    prochain_at INTEGER, dernier_at INTEGER, dernier_statut TEXT, dernier_texte TEXT,
    nb_executions INTEGER NOT NULL DEFAULT 0, cout_total REAL NOT NULL DEFAULT 0,
    at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_routines_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, routine_id INTEGER NOT NULL, agent TEXT NOT NULL, titre TEXT,
    declencheur TEXT NOT NULL, session TEXT, debut INTEGER NOT NULL, fin INTEGER, ms INTEGER,
    ok INTEGER NOT NULL, outils TEXT, texte TEXT, erreur TEXT, cout REAL NOT NULL DEFAULT 0,
    execution_id INTEGER, at INTEGER NOT NULL)`).run()
}

function villeRoutineHeureValide(heure) {
  const m = /^(\d{1,2})[:h](\d{0,2})$/i.exec(String(heure || '').trim())
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2] || 0)
  if (!Number.isInteger(h) || !Number.isInteger(mi) || h < 0 || h > 23 || mi < 0 || mi > 59) return null
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0')
}

// Prochaine occurrence d'une heure locale UTC+11 (le fuseau de l'écran), en millisecondes UTC.
function villeRoutineHeureSuivante(heure, now = Date.now()) {
  const hhmm = villeRoutineHeureValide(heure)
  if (!hhmm) return null
  const [h, mi] = hhmm.split(':').map(Number)
  const local = new Date(now + VILLE_ROUTINE_TZ_MS)
  let cible = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, mi, 0, 0) - VILLE_ROUTINE_TZ_MS
  if (cible <= now) cible += 86400000
  return cible
}

function villeRoutineProchain(r, apres = Date.now()) {
  if (!r) return null
  if (r.genre === 'quotidien') return villeRoutineHeureSuivante(r.heure, apres) || (apres + 86400000)
  const every = Math.max(1, Number(r.every_minutes) || 5)
  return apres + every * 60000
}

function villeRoutineHeureLisible(ms) {
  if (!ms) return '—'
  const d = new Date(Number(ms) + VILLE_ROUTINE_TZ_MS)
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC+11'
}

function villeRoutinePlanifTexte(r) {
  if (r.genre === 'quotidien') return `tous les jours à ${r.heure} (UTC+11)`
  if (r.genre === 'heartbeat') return `battement de cœur toutes les ${r.every_minutes} min (premier battement immédiat)`
  return `toutes les ${r.every_minutes} min`
}

// Analyse une demande tapée dans le chat : créer, voir, mettre en pause, reprendre,
// lancer ou supprimer une routine. Retourne null quand le message n'est pas une routine.
function villeRoutineDepuisTexte(raw) {
  const texte = String(raw || '').trim()
  if (!texte || texte.length > 1500) return null
  const bas = texte.toLowerCase()
  const num = m => (m ? Number(m[1]) : null)

  // Commandes explicites : /routine <action> ...
  const slash = /^\/routines?\b\s*(.*)$/i.exec(texte)
  if (slash) {
    const reste = slash[1].trim()
    const sub = /^(liste|voir|afficher|pause|reprendre|supprimer|effacer|lancer|creer|créer)\b\s*(.*)$/i.exec(reste)
    const verbe = sub ? sub[1].toLowerCase() : ''
    const apres = sub ? sub[2].trim() : reste
    if (!verbe || ['liste', 'voir', 'afficher'].includes(verbe)) return { action: 'liste' }
    if (['pause', 'reprendre', 'supprimer', 'effacer', 'lancer'].includes(verbe)) {
      const id = Number((/^#?(\d+)/.exec(apres) || [])[1])
      if (!Number.isSafeInteger(id) || id <= 0) return { action: 'aide' }
      return { action: verbe === 'effacer' ? 'supprimer' : verbe, id }
    }
    const cree = villeRoutineParsePlan(apres || reste)
    return cree ? { action: 'creer', ...cree } : { action: 'aide' }
  }

  if (/^(?:mes|voir|liste(?:r)?|affiche(?:-moi)?|montre(?:-moi)?)\s+(?:les\s+|mes\s+)?routines?\b/i.test(bas) || /^routines?\s*\??$/.test(bas)) return { action: 'liste' }

  const pause = /\b(?:pause|mets?\s+en\s+pause|suspend[s]?|arrête|arrete)\s+(?:la\s+)?routine\s*#?(\d+)\b/i.exec(texte)
    || /\broutine\s*#?(\d+)\s*(?:en\s+pause|pause)\b/i.exec(texte)
  if (pause) return { action: 'pause', id: Number(pause[1]) }
  const reprend = /\b(?:reprends?|relance|réactive|reactive)\s+(?:la\s+)?routine\s*#?(\d+)\b/i.exec(texte)
    || /\broutine\s*#?(\d+)\s*(?:reprend|reprise|active)\b/i.exec(texte)
  if (reprend) return { action: 'reprendre', id: Number(reprend[1]) }
  const suppr = /\b(?:supprime|efface|retire|enlève|enleve|supprimer)\s+(?:la\s+)?routine\s*#?(\d+)\b/i.exec(texte)
  if (suppr) return { action: 'supprimer', id: Number(suppr[1]) }
  const lance = /\b(?:lance|exécute|execute|déclenche|declenche)\s+(?:maintenant\s+)?(?:la\s+)?routine\s*#?(\d+)\b/i.exec(texte)
  if (lance) return { action: 'lancer', id: Number(lance[1]) }

  const plan = villeRoutineParsePlan(texte)
  if (plan) return { action: 'creer', ...plan }
  // Un message qui parle de routine sans plan ni verbe reconnu reste une question ordinaire.
  if (/\broutines?\b/i.test(bas) && /\b(?:crée|cree|créer|creer|ajoute|programme|planifie)\b/i.test(bas)) return { action: 'aide' }
  return null
}

function villeRoutineParsePlan(texte) {
  const brut = String(texte || '').trim()
  if (!brut) return null
  const bas = brut.toLowerCase()
  let genre = null, every = null, heure = null
  let reste = brut

  const hb = /\b(?:heartbeat|battements?\s+de\s+c(?:œ|oe)ur)\b/i.exec(brut)
  const interv = /\btoutes?\s+les\s+(\d+)\s*(minutes?|mins?|min|heures?|heures|h)\b/i.exec(brut)
  const matin = /\b(?:tous\s+les\s+matins?|chaque\s+matin)\b/i.exec(brut)
  const soir = /\b(?:tous\s+les\s+soirs?|chaque\s+soir)\b/i.exec(brut)
  const jour = /\b(?:tous\s+les\s+jours|chaque\s+jour)\b/i.exec(brut)
  const heureTxt = /\b(\d{1,2})\s*h\s*(\d{2})?\b/i.exec(brut) || /\b(\d{1,2}):(\d{2})\b/.exec(brut)
  const heureNorm = heureTxt ? villeRoutineHeureValide(heureTxt[2] ? `${heureTxt[1]}h${heureTxt[2]}` : `${heureTxt[1]}h`) : null

  const enlever = (s, motif) => motif ? s.replace(motif, ' ') : s
  if (hb) {
    genre = 'heartbeat'
    every = interv ? (Number(interv[1]) * (/heure|^h$/i.test(interv[2]) ? 60 : 1)) : 5
    reste = enlever(enlever(brut, hb[0]), interv ? interv[0] : null).trim()
  } else if ((matin || soir || jour) && ((matin || soir) || heureNorm)) {
    genre = 'quotidien'
    heure = heureNorm || (matin ? '08:00' : '20:00')
    reste = enlever(enlever(brut, (matin || soir || jour)[0]), heureTxt ? heureTxt[0] : null).trim()
  } else if (interv) {
    const n = Number(interv[1])
    if (!Number.isFinite(n) || n < 1) return null
    genre = 'intervalle'
    every = (/heure|^h$/i.test(interv[2])) ? n * 60 : n
    reste = brut.replace(new RegExp('^\\s*(?:toutes?\\s+les\\s+)?' + interv[1] + '\\s*(?:minutes?|mins?|min|heures?|h)\\b\\s*', 'i'), '').trim()
  } else return null

  every = every == null ? null : Math.max(1, Math.min(1440, Math.round(every)))
  reste = reste.replace(/^[\s,;:–—\-]+/, '').replace(/^(?:à|a|vers|pour)\s+/i, '').replace(/^[\s,;:–—\-]+/, '').replace(/^et\s+/i, '').replace(/\s{2,}/g, ' ').trim()
  const prompt = (reste || brut).slice(0, 1200)
  const titre = prompt.replace(/\s+/g, ' ').slice(0, 80)
  return { genre, every_minutes: every, heure, prompt, titre }
}

async function villeOpenClawRoutineCreer(db, data = {}) {
  await villeRoutinesEnsure(db)
  const agent = String(data.agent || '').trim()
  if (!agent) return { ok: false, status: 400, error: 'Agent manquant pour la routine.' }
  const ch = await getPersonnage(db, agent)
  if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + agent }
  const genre = ['intervalle', 'quotidien', 'heartbeat'].includes(data.genre) ? data.genre : 'intervalle'
  const prompt = String(data.prompt || data.message || '').trim().slice(0, 1200)
  if (!prompt) return { ok: false, status: 400, error: 'Demande de routine vide (ce que l’agent doit faire).' }
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  let heure = null, every = null
  if (genre === 'quotidien') {
    heure = villeRoutineHeureValide(data.heure) || '08:00'
  } else {
    every = Math.max(1, Math.min(1440, Math.round(Number(data.every_minutes ?? data.everyMinutes) || (genre === 'heartbeat' ? 5 : 60))))
  }
  const titre = String(data.titre || prompt).replace(/\s+/g, ' ').slice(0, 80) || 'Routine'
  const prochain = genre === 'heartbeat' ? at : villeRoutineProchain({ genre, heure, every_minutes: every }, at)
  const ins = await sql(db, `INSERT INTO ville_openclaw_routines(agent,titre,prompt,genre,every_minutes,heure,tz,statut,prochain_at,at,maj)
    VALUES(?,?,?,?,?,?,'UTC+11','active',?,?,?)`,
    agent, titre, prompt, genre, every || 0, heure, prochain, at, at).run()
  const row = await sql(db, 'SELECT * FROM ville_openclaw_routines WHERE id=?', ins.meta.last_row_id).first()
  return { ok: true, routine: row, agent: agent, agent_nom: ch.name || agent }
}

async function villeOpenClawRoutineLigne(db, id) {
  await villeRoutinesEnsure(db)
  return await sql(db, 'SELECT * FROM ville_openclaw_routines WHERE id=?', Number(id)).first() || null
}

async function villeOpenClawRoutineLister(db, { agent = '', limit = 40 } = {}) {
  await villeRoutinesEnsure(db)
  const max = Math.max(1, Math.min(200, Number(limit) || 40))
  const rows = agent
    ? (await sql(db, 'SELECT * FROM ville_openclaw_routines WHERE agent=? ORDER BY id DESC LIMIT ?', String(agent), max).all()).results || []
    : (await sql(db, 'SELECT * FROM ville_openclaw_routines ORDER BY id DESC LIMIT ?', max).all()).results || []
  return rows.map(r => ({ ...r, planif: villeRoutinePlanifTexte(r) }))
}

async function villeOpenClawRoutinesVue(db, { agent = '', runs = 20 } = {}) {
  const routines = await villeOpenClawRoutineLister(db, { agent, limit: 80 })
  const rows = (await sql(db, 'SELECT * FROM ville_openclaw_routines_runs ORDER BY id DESC LIMIT ?', Math.max(1, Math.min(100, Number(runs) || 20))).all()).results || []
  const runsOut = rows.map(r => ({ ...r, outils: villeOpenClawParse ? villeOpenClawParse(r.outils, []) : (() => { try { return JSON.parse(r.outils || '[]') } catch { return [] } })() }))
  const totalRuns = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_routines_runs').first())?.n || 0)
  return { ok: true, at: Date.now(), total: routines.length, routines, runs: runsOut, runs_total: totalRuns }
}

async function villeOpenClawRoutineModifier(db, { id, action, at = Date.now() } = {}) {
  await villeRoutinesEnsure(db)
  const row = await villeOpenClawRoutineLigne(db, id)
  if (!row) return { ok: false, status: 404, error: 'Routine introuvable : n°' + (Number.isFinite(Number(id)) ? Number(id) : '—') }
  if (action === 'pause') {
    await sql(db, "UPDATE ville_openclaw_routines SET statut='pause',maj=? WHERE id=?", at, row.id).run()
    return { ok: true, action: 'pause', avant: { statut: row.statut, prochain_at: row.prochain_at }, routine: await villeOpenClawRoutineLigne(db, row.id) }
  }
  if (action === 'reprendre') {
    const prochain = row.genre === 'heartbeat' ? at : villeRoutineProchain(row, at)
    await sql(db, "UPDATE ville_openclaw_routines SET statut='active',prochain_at=?,maj=? WHERE id=?", prochain, at, row.id).run()
    return { ok: true, action: 'reprendre', avant: { statut: row.statut, prochain_at: row.prochain_at }, routine: await villeOpenClawRoutineLigne(db, row.id) }
  }
  if (action === 'supprimer' || action === 'supprimer_routine') {
    await sql(db, 'DELETE FROM ville_openclaw_routines WHERE id=?', row.id).run()
    return { ok: true, action: 'supprimer', supprime: row }
  }
  return { ok: false, status: 400, error: 'Action de routine inconnue : ' + (action || '—') }
}

function villeRoutineOutilsResume(tools) {
  return (tools || []).map(t => ({ outil: t.outil, ok: Boolean(t.ok), resume: String(t.resume || '').slice(0, 240), ms: t.ms ?? null, execution_id: t.execution_id ?? null, etape_id: t.etape_id ?? null, args: t.args || null }))
}

// Réveil réel : la boucle d'agent (modèle + outils réels) tourne, puis la trace datée est
// écrite en base (runs + message dans le fil avec les outils appelés) et le coût cumulé.
async function villeOpenClawRoutineLancer(db, env, routineOuId, { declencheur = 'planifie', at = Date.now(), trace = true } = {}) {
  await villeRoutinesEnsure(db)
  const r = typeof routineOuId === 'object' && routineOuId ? routineOuId : await villeOpenClawRoutineLigne(db, routineOuId)
  if (!r) return { ok: false, status: 404, error: 'Routine introuvable.' }
  const ch = await getPersonnage(db, r.agent)
  const debut = Date.now()
  const session = `routine-${r.id}-${at}`.slice(0, 120)
  let run = { ok: false, texte: '', outils: [], erreur: null, modele: null, ms: 0, cout: 0, execution_id: null, session }
  const executer = async () => {
    if (!ch) return { ok: false, status: 404, error: 'Agent inconnu : ' + r.agent, tools: [] }
    if (typeof villeOcAgentBoucle !== 'function') return { ok: false, status: 503, error: 'Moteur d’agent indisponible.', tools: [] }
    const question = r.genre === 'heartbeat'
      ? `Battement de cœur (routine n°${r.id} · ${r.titre}) : ${r.prompt}\nRegarde ce qu’il y a réellement à faire maintenant (tâches dues, messages récents, mémoire, fichiers du projet) et exécute ce qui est utile avec tes outils réels. Si rien ne presse, dis-le simplement et cite ce que tu as vérifié.`
      : r.prompt
    return await villeOcAgentBoucle(db, env, ch, { question, history: [], channel: 'routine:' + r.id, session, maxEtapes: 8 })
  }
  try {
    const boucle = await (typeof villeOcEnFile === 'function' ? villeOcEnFile('agent:' + r.agent, executer) : executer())
    const finBoucle = Date.now()
    run.session = boucle.session || session
    run.outils = villeRoutineOutilsResume(boucle.tools)
    run.modele = boucle.model || ch?.model || null
    run.ok = Boolean(boucle.ok)
    run.texte = String(boucle.text || '')
    run.erreur = boucle.ok ? null : String(boucle.error || 'échec du moteur')
    const ids = (boucle.tools || []).map(t => t.execution_id).filter(Boolean)
    let coutOutils = 0
    if (ids.length) {
      try { coutOutils = Number((await sql(db, `SELECT COALESCE(SUM(cout),0) c FROM ville_executions WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).first())?.c || 0) } catch {}
    }
    let exModele = null
    if (ch) {
      exModele = await villeBudgetEnregistrerExecution(db, {
        personnage: ch.id, kind: 'modele', tool: run.modele || 'auto',
        input: { routine: r.id, session: run.session, declencheur },
        output: String(run.ok ? run.texte : run.erreur || '').slice(0, 900), ok: run.ok, at: debut, ms: Math.max(0, finBoucle - debut),
        bureau: ch.office || null, facturer: run.ok, detail: `réveil routine n°${r.id} (${declencheur})`,
      }).catch(() => null)
    }
    run.cout = Math.round((coutOutils + Number(exModele?.cout || 0)) * 10000) / 10000
    run.execution_id = exModele?.id ?? null
  } catch (e) {
    run.ok = false
    run.erreur = String(e?.message || e).slice(0, 400)
  }
  const fin = Date.now()
  run.ms = Math.max(0, fin - debut)
  const prochain = r.genre === 'heartbeat' ? (Math.max(fin, at) + Math.max(1, Number(r.every_minutes) || 5) * 60000) : villeRoutineProchain(r, Math.max(fin, at))
  let runId = null
  try {
    const ins = await sql(db, `INSERT INTO ville_openclaw_routines_runs(routine_id,agent,titre,declencheur,session,debut,fin,ms,ok,outils,texte,erreur,cout,execution_id,at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      r.id, r.agent, r.titre, String(declencheur || 'planifie').slice(0, 40), run.session, debut, fin, run.ms, run.ok ? 1 : 0,
      JSON.stringify(run.outils).slice(0, 4000), String(run.ok ? run.texte : run.erreur || '').slice(0, 2000), run.erreur ? String(run.erreur).slice(0, 400) : null,
      run.cout, run.execution_id, debut).run()
    runId = ins.meta.last_row_id
  } catch {}
  try {
    await sql(db, `UPDATE ville_openclaw_routines SET dernier_at=?,dernier_statut=?,dernier_texte=?,nb_executions=nb_executions+1,
      cout_total=ROUND(cout_total+?,4),prochain_at=?,maj=? WHERE id=?`,
      fin, run.ok ? 'ok' : 'echec', String(run.ok ? run.texte : run.erreur || '').slice(0, 500), run.cout, prochain, fin, r.id).run()
  } catch {}
  let messageId = null
  if (trace && ch) {
    try {
      const corps = run.ok
        ? `Réveil routine n°${r.id} · ${r.titre} (${declencheur}) : ${String(run.texte || '').slice(0, 1400) || 'terminé sans texte.'}`
        : `Réveil routine n°${r.id} · ${r.titre} (${declencheur}) en échec : ${String(run.erreur || 'erreur inconnue').slice(0, 400)}`
      const msg = await villeAddMessage(db, {
        channel: 'person:' + ch.id, personnage: ch.id, sender: ch.id, role: 'assistant', body: corps, kind: 'routine', model: run.modele,
        meta: {
          routine: {
            id: r.id, titre: r.titre, genre: r.genre, declencheur, debut, fin, ms: run.ms, ok: run.ok,
            cout: run.cout, run_id: runId, session: run.session, prochaine_at: prochain, nb_executions: r.nb_executions + 1,
          },
          tools: (boucleToolsPourMeta(run.outils)), session: run.session,
        },
      }).catch(() => null)
      messageId = msg?.id ?? null
      if (typeof villeMarkActivity === 'function') {
        await villeMarkActivity(db, ch.id, {
          status: run.ok ? 'done' : 'blocked', action: `Routine n°${r.id} · ${r.titre}`.slice(0, 120),
          detail: String(run.ok ? run.texte : run.erreur).slice(0, 240), ok: run.ok, kind: 'routine', extra: { routine: r.id, run_id: runId },
        }).catch(() => null)
      }
    } catch {}
  }
  return {
    ok: run.ok, status: run.ok ? 200 : (ch ? 502 : 404), error: run.ok ? undefined : (run.erreur || 'échec'),
    routine_id: r.id, titre: r.titre, agent: r.agent, run_id: runId, session: run.session, declencheur,
    debut, fin, ms: run.ms, cout: run.cout, ok_outils: run.outils.filter(t => t.ok).length,
    outils: (typeof villeRoutineOutilsTrace === 'function' ? villeRoutineOutilsTrace(run.outils) : run.outils),
    texte: run.texte, erreur: run.erreur, prochain_at: prochain, prochain_lisible: villeRoutineHeureLisible(prochain),
    execution_id: run.execution_id, message_id: messageId, modele: run.modele,
  }
}

function boucleToolsPourMeta(outils) {
  return (outils || []).map(t => ({ outil: t.outil, args: t.args, ok: t.ok, resume: t.resume, ms: t.ms, execution_id: t.execution_id, etape_id: t.etape_id }))
}
function villeRoutineOutilsTrace(outils) { return boucleToolsPourMeta(outils) }

async function villeOpenClawRoutinesTick(db, env = {}, { at = Date.now(), max = 3 } = {}) {
  await villeRoutinesEnsure(db)
  const limite = Math.max(1, Math.min(10, Number(max) || 3))
  const dues = (await sql(db, "SELECT * FROM ville_openclaw_routines WHERE statut='active' AND prochain_at IS NOT NULL AND prochain_at<=? ORDER BY prochain_at,id LIMIT ?", at, limite).all()).results || []
  const executes = []
  for (const r of dues) {
    try {
      const out = await villeOpenClawRoutineLancer(db, env, r, { declencheur: 'planifie', at })
      executes.push({ id: r.id, agent: r.agent, titre: r.titre, ok: out.ok, run_id: out.run_id, session: out.session, ms: out.ms, cout: out.cout, outils: out.outils?.length || 0, prochain_at: out.prochain_at, erreur: out.erreur || null })
    } catch (e) {
      executes.push({ id: r.id, agent: r.agent, titre: r.titre, ok: false, erreur: String(e?.message || e).slice(0, 240) })
    }
  }
  return { ok: true, at, dues: dues.length, executes }
}

// Réponse dans le fil pour une demande de routine tapée dans le chat.
async function villeRoutineChat(db, env, ch, channel, text, action) {
  await villeRoutinesEnsure(db)
  const at = Date.now()
  const dire = async (corps, meta = {}) => {
    const msg = await villeAddMessage(db, { channel, personnage: ch.id, sender: ch.id, role: 'assistant', body: corps, kind: 'routine', model: null, meta: { routineChat: action.action, ...meta } })
    return { status: 200, body: { ok: true, message: msg, messages: await villeHistory(db, channel, 6), ...(meta.routine ? { routine: meta.routine } : {}), ...(meta.routines ? { routines: meta.routines } : {}) } }
  }
  if (action.action === 'aide') return dire('Pour une routine, écrivez par exemple : « Tous les matins à 8 h, résume-moi les dernières actus », « Toutes les 30 minutes, vérifie l’état du projet », « Heartbeat toutes les 5 minutes : regarde s’il y a quelque chose à faire ». Gérez-les avec « mes routines », « pause la routine 3 », « reprends la routine 3 », « supprime la routine 3 ».')
  if (action.action === 'creer') {
    const r = await villeOpenClawRoutineCreer(db, { ...action, agent: ch.id, at })
    if (!r.ok) return dire('Routine non créée : ' + r.error)
    const ligne = r.routine
    const texte = `Routine n°${ligne.id} créée pour ${ch.name} : « ${ligne.titre} » ${villeRoutinePlanifTexte(ligne)}. Prochain réveil : ${villeRoutineHeureLisible(ligne.prochain_at)}. Elle tourne seule, exécute la vraie boucle d’outils et laisse sa trace dans ce fil.`
    return dire(texte, { routine: { ...ligne, planif: villeRoutinePlanifTexte(ligne) } })
  }
  if (action.action === 'liste') {
    const lignes = await villeOpenClawRoutineLister(db, { agent: ch.id })
    const texte = lignes.length
      ? `Routines de ${ch.name} (${lignes.length}) : ` + lignes.map(r => `n°${r.id} · ${r.statut === 'active' ? 'active' : 'en pause'} · ${r.titre} · ${r.planif} · prochain réveil ${villeRoutineHeureLisible(r.prochain_at)}${r.nb_executions ? ` · ${r.nb_executions} réveil(s)` : ''}`).join(' | ')
      : `Aucune routine pour ${ch.name}. Écrivez par exemple : « Tous les matins à 8 h, résume-moi les dernières actus ».`
    return dire(texte, { routines: lignes })
  }
  const id = Number(action.id)
  if (!Number.isSafeInteger(id) || id <= 0) return dire('Numéro de routine invalide.')
  if (action.action === 'lancer') {
    const r = await villeOpenClawRoutineLigne(db, id)
    if (!r) return dire(`Routine n°${id} introuvable.`)
    if (r.agent !== ch.id) return dire(`La routine n°${id} appartient à ${r.agent} : demandez-lui, ou créez-en une pour ${ch.name}.`)
    const run = await villeOpenClawRoutineLancer(db, env, r, { declencheur: 'chat', at, trace: false })
    const corps = run.ok ? `Routine n°${id} lancée maintenant : ${run.texte || 'terminé.'}` : `Routine n°${id} lancée mais en échec : ${run.erreur || 'erreur inconnue'}`
    return dire(corps, { tools: run.outils || [], planif: { routine: r.id, run_id: run.run_id, debut: run.debut, fin: run.fin, ms: run.ms, cout: run.cout, ok: run.ok, session: run.session, prochaine_at: run.prochain_at }, routine: { ...r, dernier_at: run.fin, dernier_statut: run.ok ? 'ok' : 'echec', nb_executions: (r.nb_executions || 0) + 1 } })
  }
  if (['pause', 'reprendre', 'supprimer'].includes(action.action)) {
    const r = await villeOpenClawRoutineLigne(db, id)
    if (!r) return dire(`Routine n°${id} introuvable.`)
    if (r.agent !== ch.id) return dire(`La routine n°${id} appartient à ${r.agent} : demandez-lui.`)
    const out = await villeOpenClawRoutineModifier(db, { id, action: action.action, at })
    if (!out.ok) return dire('Routine non modifiée : ' + out.error)
    if (action.action === 'pause') return dire(`Routine n°${id} mise en pause : « ${r.titre} ». Reprenez-la avec « reprends la routine ${id} ».`, { routine: out.routine })
    if (action.action === 'reprendre') return dire(`Routine n°${id} reprise : « ${r.titre} », ${villeRoutinePlanifTexte(out.routine)}. Prochain réveil : ${villeRoutineHeureLisible(out.routine.prochain_at)}.`, { routine: out.routine })
    return dire(`Routine n°${id} supprimée : « ${r.titre} ». Ses ${r.nb_executions || 0} réveil(s) restent tracés en base.`, { routine: null })
  }
  return dire('Action de routine inconnue.')
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeRoutinesTestHooks = {
    villeRoutinesEnsure, villeOpenClawRoutineCreer, villeOpenClawRoutineLister, villeOpenClawRoutinesVue,
    villeOpenClawRoutineModifier, villeOpenClawRoutineLancer, villeOpenClawRoutinesTick, villeRoutineDepuisTexte,
    villeRoutineHeureSuivante, villeRoutineProchain, villeRoutineChat,
  }
}
