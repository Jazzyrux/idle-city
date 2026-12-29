// Idle City · OpenClaw : compétences du catalogue invoquées comme outils réels, workflows
// simples (sous-outils réels tracés) et hooks (apres_outil / apres_reponse → journal,
// memoire, fichier). Tout est tracé en base et visible dans le panneau OpenClaw.

function villeOcCatalogueJson(chemin, cle) {
  try {
    const raw = typeof files !== 'undefined' ? files[chemin] : null
    if (raw) return JSON.parse(raw)[cle] || []
  } catch {}
  try {
    const fs = villeOcBuiltin('node:fs'), p = villeOcBuiltin('node:path')
    if (fs && p) {
      const f = p.join(villeOcRacine(), 'public', chemin.replace(/^\//, ''))
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'))[cle] || []
    }
  } catch {}
  return []
}
function villeOcCompetencesCatalogue() {
  const l = villeOcCatalogueJson('/data/openclaw/competences.json', 'competences')
  return Array.isArray(l) ? l : []
}
function villeOcWorkflowsDef() {
  const l = villeOcCatalogueJson('/data/openclaw/workflows.json', 'workflows')
  return (Array.isArray(l) ? l : []).filter(w => w && w.code && Array.isArray(w.etapes) && w.etapes.length)
}
function villeOcWorkflowTrouver(code) {
  const c = String(code || '').trim().toLowerCase()
  return villeOcWorkflowsDef().find(w => String(w.code).toLowerCase() === c) || null
}
function villeOcModeleGabarit(valeur, vars) {
  if (typeof valeur === 'string') return valeur.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
  if (Array.isArray(valeur)) return valeur.map(v => villeOcModeleGabarit(v, vars))
  if (valeur && typeof valeur === 'object') {
    const o = {}
    for (const [k, v] of Object.entries(valeur)) o[k] = villeOcModeleGabarit(v, vars)
    return o
  }
  return valeur
}

// Compétence du catalogue invoquée comme outil réel : rend son instruction réelle et ses outils.
async function villeOcExecuterCompetence(db, env, ch, code) {
  const c = String(code || '').trim().toLowerCase().replace(/^competence_/, '')
  const cat = villeOcCompetencesCatalogue()
  if (!cat.length) throw Error('Catalogue des compétences vide ou illisible.')
  const skill = cat.find(s => String(s.code || '').toLowerCase() === c)
  if (!skill) throw Error('Compétence inconnue : ' + (c || '—') + ' (catalogue : ' + cat.map(s => s.code).join(', ') + ').')
  return {
    ok: true,
    resume: `compétence ${skill.code} « ${skill.label} » invoquée`,
    sortie: `Compétence ${skill.code} — ${skill.label}\nInstruction réelle du catalogue : ${skill.instruction}\nOutils associés : ${(skill.outils || []).join(', ') || '—'}\nDéclencheurs : ${(skill.declencheurs || []).join(', ') || '—'}`,
  }
}

// Workflow simple : enchaîne de vrais sous-outils, chacun tracé (étape + exécution).
async function villeOcExecuterWorkflow(db, env, ch, code, ctx = {}) {
  const wf = villeOcWorkflowTrouver(code)
  if (!wf) throw Error('Workflow inconnu : ' + (code || '—') + ' (workflows : ' + villeOcWorkflowsDef().map(w => w.code).join(', ') + ').')
  if (ctx.workflow) throw Error('Workflow imbriqué refusé : ' + ctx.workflow + ' → ' + wf.code)
  const vars = { agent: ch.id, question: String(ctx.question || '').slice(0, 200), date: new Date().toISOString() }
  const sous = []
  for (const et of wf.etapes.slice(0, 8)) {
    const outil = String(et.outil || '').trim()
    if (!outil || outil === 'workflow' || outil === 'competence' || outil.startsWith('competence_')) {
      sous.push({ outil: outil || '—', args: {}, ok: false, resume: 'étape refusée dans un workflow', ms: 0, execution_id: null, etape_id: null })
      continue
    }
    const args = villeOcModeleGabarit(et.args && typeof et.args === 'object' ? et.args : {}, vars)
    const r = await villeOcAgentOutil(db, env, ch, outil, args, { ...ctx, workflow: wf.code, profondeur: (ctx.profondeur || 0) })
    sous.push({ outil, args: villeOcArgsTrace(args), ok: Boolean(r.ok), resume: r.resume, ms: r.ms, execution_id: r.execution_id ?? null, etape_id: r.etape_id ?? null })
  }
  const ok = sous.length > 0 && sous.every(x => x.ok)
  return {
    ok,
    resume: `workflow ${wf.code} · ${sous.filter(x => x.ok).length}/${sous.length} étape(s) réelle(s)`,
    sortie: `Workflow ${wf.code} — ${wf.label}\n` + sous.map((x, i) => `${i + 1}. ${x.outil} ${x.ok ? 'ok' : 'échec'} → ${x.resume}`).join('\n'),
    sous_outils: sous,
  }
}

// ── Hooks simples : événements apres_outil / apres_reponse → actions journal, memoire, fichier ──
const VILLE_OC_HOOKS_EVENEMENTS = ['apres_outil', 'apres_reponse']
const VILLE_OC_HOOKS_ACTIONS = ['journal', 'memoire', 'fichier']

async function villeOpenClawHooksEnsure(db, at = Date.now()) {
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_hooks (id INTEGER PRIMARY KEY AUTOINCREMENT, evenement TEXT NOT NULL, action TEXT NOT NULL, actif INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL, maj INTEGER NOT NULL)`).run()
  await sql(db, `CREATE TABLE IF NOT EXISTS ville_openclaw_hooks_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, hook_id INTEGER, evenement TEXT, action TEXT, agent TEXT, session TEXT, outil TEXT, ok INTEGER NOT NULL, detail TEXT, at INTEGER NOT NULL)`).run()
  const n = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_openclaw_hooks').first())?.n || 0)
  if (n === 0) await sql(db, 'INSERT INTO ville_openclaw_hooks(evenement,action,actif,at,maj) VALUES(?,?,1,?,?)', 'apres_outil', 'journal', at, at).run()
  return { ok: true }
}

async function villeOpenClawHooksVue(db) {
  await villeOpenClawHooksEnsure(db)
  const hooks = ((await sql(db, 'SELECT * FROM ville_openclaw_hooks ORDER BY id').all()).results || []).map(h => ({ ...h, actif: Number(h.actif) === 1 }))
  const runs = (await sql(db, 'SELECT * FROM ville_openclaw_hooks_runs ORDER BY id DESC LIMIT 20').all()).results || []
  return { ok: true, hooks, runs, evenements: VILLE_OC_HOOKS_EVENEMENTS, actions: VILLE_OC_HOOKS_ACTIONS }
}

async function villeOpenClawHookCreer(db, data = {}) {
  await villeOpenClawHooksEnsure(db)
  const evenement = String(data.evenement || '').trim()
  const action = String(data.action || '').trim()
  if (!VILLE_OC_HOOKS_EVENEMENTS.includes(evenement)) return { ok: false, status: 400, error: 'Événement inconnu (apres_outil, apres_reponse).' }
  if (!VILLE_OC_HOOKS_ACTIONS.includes(action)) return { ok: false, status: 400, error: 'Action inconnue (journal, memoire, fichier).' }
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const ins = await sql(db, 'INSERT INTO ville_openclaw_hooks(evenement,action,actif,at,maj) VALUES(?,?,1,?,?)', evenement, action, at, at).run()
  const hook = await sql(db, 'SELECT * FROM ville_openclaw_hooks WHERE id=?', ins.meta.last_row_id).first()
  return { ok: true, hook: { ...hook, actif: true } }
}

async function villeOpenClawHookStatut(db, data = {}) {
  await villeOpenClawHooksEnsure(db)
  const id = Number(data.id || 0)
  const actif = data.actif === true || data.actif === 1 || data.actif === '1' ? 1 : 0
  const h = await sql(db, 'SELECT * FROM ville_openclaw_hooks WHERE id=?', id).first()
  if (!h) return { ok: false, status: 404, error: 'Hook introuvable.' }
  await sql(db, 'UPDATE ville_openclaw_hooks SET actif=?,maj=? WHERE id=?', actif, Date.now(), id).run()
  const apres = await sql(db, 'SELECT * FROM ville_openclaw_hooks WHERE id=?', id).first()
  return { ok: true, hook: { ...apres, actif: Number(apres.actif) === 1 } }
}

// Exécute les hooks actifs d'un événement : chaque passage laisse une trace datée.
async function villeOpenClawHooksExecuter(db, ch, { evenement = 'apres_outil', outil = null, resume = '', session = null, texte = '' } = {}) {
  try { await villeOpenClawHooksEnsure(db) } catch { return [] }
  let hooks = []
  try { hooks = (await sql(db, 'SELECT * FROM ville_openclaw_hooks WHERE evenement=? AND actif=1 ORDER BY id', evenement).all()).results || [] } catch { return [] }
  if (!hooks.length) return []
  const fs = villeOcBuiltin('node:fs'), p = villeOcBuiltin('node:path')
  const out = []
  for (const h of hooks) {
    const at = Date.now()
    let ok = false, detail = ''
    const ligne = `${new Date(at).toISOString()} · ${evenement} · agent ${ch.id} · ${outil ? 'outil ' + outil + ' · ' : ''}${String(resume || texte || '').replace(/\s+/g, ' ').slice(0, 180)}`
    try {
      if (h.action === 'journal') {
        if (!fs || !p) throw Error('système de fichiers indisponible')
        const dossier = p.join(villeOcRacine(), '.starnet-workspace', 'openclaw')
        fs.mkdirSync(dossier, { recursive: true })
        fs.appendFileSync(p.join(dossier, 'hooks-journal.log'), ligne + '\n')
        ok = true
        detail = '.starnet-workspace/openclaw/hooks-journal.log · ligne ajoutée'
      } else if (h.action === 'fichier') {
        if (!fs || !p) throw Error('système de fichiers indisponible')
        const f = p.join(villeOcDossierAgent(ch), 'hooks.log')
        fs.appendFileSync(f, ligne + '\n')
        ok = true
        detail = 'dossier agent · hooks.log · ligne ajoutée'
      } else if (h.action === 'memoire') {
        const texteMemo = `Hook ${evenement}${outil ? ' (' + outil + ')' : ''} : ${String(resume || texte || '').slice(0, 200)}`
        await sql(db, 'INSERT INTO ville_openclaw_memoire(agent,session,execution_id,contenu,provenance,at) VALUES(?,?,?,?,?,?)',
          ch.id, session, null, texteMemo, 'hook:' + h.id, at).run()
        ok = true
        detail = `souvenir ajouté (${texteMemo.length} caractères)`
      } else {
        detail = 'action inconnue : ' + h.action
      }
    } catch (e) {
      ok = false
      detail = String(e?.message || e).slice(0, 200)
    }
    let runId = null
    try {
      const ins = await sql(db, 'INSERT INTO ville_openclaw_hooks_runs(hook_id,evenement,action,agent,session,outil,ok,detail,at) VALUES(?,?,?,?,?,?,?,?,?)',
        h.id, evenement, h.action, ch.id, session, outil, ok ? 1 : 0, detail, at).run()
      runId = ins.meta.last_row_id
    } catch {}
    out.push({ id: runId, hook_id: h.id, evenement, action: h.action, ok, detail })
  }
  return out
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeWorkflowsTestHooks = {
    villeOcCompetencesCatalogue, villeOcWorkflowsDef, villeOcWorkflowTrouver, villeOcExecuterCompetence, villeOcExecuterWorkflow,
    villeOpenClawHooksEnsure, villeOpenClawHooksVue, villeOpenClawHookCreer, villeOpenClawHookStatut, villeOpenClawHooksExecuter,
  }
}
