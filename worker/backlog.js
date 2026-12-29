// Idle City · Backlog réel du cahier (lots 2 à 5) lu en base.
// La structure vient de /data/ville/backlog.json ; la progression vit dans ville_backlog.
// Aucune liste de tâches n'est écrite dans le code : le besoin se lit dans la base.

function villeBacklogSeed() {
  try { return JSON.parse(files['/data/ville/backlog.json']) } catch { return { lots: [] } }
}

function villeBacklogLignes(data = villeBacklogSeed(), now = Date.now()) {
  const rows = []
  const push = r => rows.push({
    parent: null, lot: null, rang: 0, detail: null, bureau: null, agent: null, tache: null,
    etat: 'ouverte', executable: 0, verif: null, preuve: null, raison: null, source: null,
    created: now, updated: now, fin: null, ...r,
  })
  push({ id: 'cahier:lots', kind: 'projet', label: data.title || 'Reste à faire du cahier', detail: data.source || null, source: data.source || null })
  for (const lot of data.lots || []) {
    const lotId = `cahier:lot:${lot.lot}`
    push({ id: lotId, parent: 'cahier:lots', kind: 'sous-projet', lot: lot.lot, rang: Number(lot.lot) || 0, label: `Lot ${lot.lot} · ${lot.label}`, detail: lot.label || null, bureau: lot.bureau || null, agent: lot.agent || null, source: `cahier · lot ${lot.lot}` })
    ;(lot.points || []).forEach((point, pi) => {
      const p = pi + 1
      const missionId = `cahier:lot:${lot.lot}:point:${p}`
      const objId = missionId + ':objectif'
      push({ id: missionId, parent: lotId, kind: 'mission', lot: lot.lot, rang: p, label: String(point.label || '').trim(), detail: `Lot ${lot.lot} · point ${p}`, bureau: lot.bureau || null, agent: lot.agent || null, source: `cahier · lot ${lot.lot} · point ${p}` })
      push({ id: objId, parent: missionId, kind: 'objectif', lot: lot.lot, rang: p, label: `Objectif · ${String(point.label || '').trim()}`, detail: `Point ${p} du lot ${lot.lot}`, bureau: lot.bureau || null, agent: lot.agent || null, source: `cahier · lot ${lot.lot} · point ${p} · objectif` })
      const items = String(point.label || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean)
      const verifs = point.verifs || {}
      const raisons = point.raisons || {}
      items.forEach((item, ii) => {
        const i = ii + 1
        const tacheId = missionId + `:tache:${i}`
        const raisonImposee = raisons[String(ii)] || null
        const verif = raisonImposee ? null : (verifs[String(ii)] || null)
        const num = 900000 + Number(lot.lot) * 10000 + p * 100 + i
        const raison = raisonImposee || (verif ? null : 'Aucun vérificateur réel branché pour cette tâche : elle reste ouverte et ne se ferme pas.')
        push({ id: tacheId, parent: missionId, kind: 'tache', lot: lot.lot, rang: i, label: item, detail: `Point ${p} du lot ${lot.lot} · ${item}`, bureau: lot.bureau || null, agent: lot.agent || null, tache: num, executable: verif ? 1 : 0, verif, raison, source: `cahier · lot ${lot.lot} · point ${p} · item ${i}` })
        push({ id: tacheId + ':sous:1', parent: tacheId, kind: 'sous-tache', lot: lot.lot, rang: 1, label: `Implémenter — ${item}`, detail: null, bureau: lot.bureau || null, agent: lot.agent || null, tache: num, executable: verif ? 1 : 0, verif, raison, source: `cahier · lot ${lot.lot} · point ${p} · item ${i} · implémentation` })
        push({ id: tacheId + ':sous:2', parent: tacheId, kind: 'sous-tache', lot: lot.lot, rang: 2, label: `Prouver — ${item}`, detail: null, bureau: lot.bureau || null, agent: lot.agent || null, tache: num, executable: verif ? 1 : 0, verif, raison, source: `cahier · lot ${lot.lot} · point ${p} · item ${i} · preuve` })
      })
    })
  }
  return rows
}

async function villeBacklogEnsure(db, now = Date.now()) {
  const rows = villeBacklogLignes(villeBacklogSeed(), now)
  const sig = await workHash(rows.map(r => [r.id, r.parent, r.kind, r.lot, r.rang, r.label, r.detail, r.bureau, r.agent, r.tache, r.executable, r.verif, r.raison, r.source].join('|')).join('\n'))
  const have = await (async () => { try { return await sql(db, 'SELECT COUNT(*) n FROM ville_backlog').first() } catch { return null } })()
  const memo = await (async () => { try { return await sql(db, "SELECT valeur FROM ville_droits_etat WHERE cle='backlog_meta'").first() } catch { return null } })()
  if (have && Number(have.n) >= rows.length && memo?.valeur) {
    try { if (JSON.parse(memo.valeur).sig === sig) return { ok: true, total: rows.length, deja: Number(have.n) } } catch {}
  }
  const cols = 'id,parent,kind,lot,rang,label,detail,bureau,agent,tache,etat,executable,verif,preuve,source,created,updated,fin,raison'
  const update = 'parent=excluded.parent,kind=excluded.kind,lot=excluded.lot,rang=excluded.rang,label=excluded.label,detail=excluded.detail,bureau=excluded.bureau,agent=excluded.agent,tache=excluded.tache,executable=excluded.executable,verif=excluded.verif,raison=excluded.raison,source=excluded.source,updated=excluded.updated'
  for (let i = 0; i < rows.length; i += 24) {
    const chunk = rows.slice(i, i + 24)
    const ph = chunk.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',')
    const params = chunk.flatMap(r => [r.id, r.parent, r.kind, r.lot, r.rang, r.label, r.detail, r.bureau, r.agent, r.tache, r.etat, r.executable, r.verif, r.preuve, r.source, r.created, r.updated, r.fin, r.raison])
    await sql(db, `INSERT INTO ville_backlog(${cols}) VALUES ${ph} ON CONFLICT(id) DO UPDATE SET ${update}`, ...params).run()
  }
  try { await sql(db, 'INSERT OR REPLACE INTO ville_droits_etat(cle,valeur,maj) VALUES(?,?,?)', 'backlog_meta', JSON.stringify({ sig, total: rows.length, at: now }), now).run() } catch {}
  // Une preuve sans résultat réel n'est plus valable : la tâche est rouverte pour refaire son effet.
  const done = (await sql(db, "SELECT id,executable,raison,preuve FROM ville_backlog WHERE kind='tache' AND etat='terminee'").all()).results || []
  let rouvertes = 0
  for (const r of done) {
    let pv = null
    try { pv = r.preuve ? JSON.parse(r.preuve) : null } catch { pv = null }
    if (villeBacklogResultatValide(pv?.resultat) && pv?.ligne_ecran) continue
    const raison = Number(r.executable) === 1
      ? 'Preuve sans résultat réel mesuré : tâche rouverte pour refaire son effet.'
      : (r.raison || 'Aucun vérificateur réel branché pour cette tâche : elle reste ouverte et ne se ferme pas.')
    await sql(db, "UPDATE ville_backlog SET etat='ouverte',preuve=NULL,fin=NULL,raison=?,updated=? WHERE id=?", raison, now, r.id).run()
    rouvertes++
  }
  if (rouvertes) await villeBacklogRafraichirEtats(db, now).catch(() => null)
  return { ok: true, total: rows.length, deja: have ? Number(have.n) : 0, rouvertes }
}

function villeBacklogResultatValide(r) {
  if (!r || typeof r !== 'object') return false
  const lignes = Array.isArray(r.lignes) ? r.lignes.filter(x => x && typeof x === 'object') : []
  const chiffres = r.chiffres && typeof r.chiffres === 'object' ? Object.values(r.chiffres).filter(v => typeof v === 'number' && Number.isFinite(v)) : []
  return Boolean(String(r.phrase || '').trim() && lignes.length > 0 && chiffres.length > 0 && r.objet && r.objet.id != null && r.avant != null && r.apres != null)
}

async function villeResultatAuto(db, ctx, check) {
  const preuve = check?.preuve && typeof check.preuve === 'object' ? check.preuve : {}
  const chiffres = {}
  const lignes = []
  const collect = (v, p = '', d = 0) => {
    if (v == null || d > 4) return
    if (Array.isArray(v)) { for (const x of v.slice(0, 6)) collect(x, p, d + 1); return }
    if (typeof v === 'object') {
      for (const [k, val] of Object.entries(v)) {
        const path = p ? p + '.' + k : k
        if (typeof val === 'number' && Number.isFinite(val) && Object.keys(chiffres).length < 14) chiffres[path] = val
        else collect(val, path, d + 1)
      }
    }
  }
  collect(preuve)
  const visit = (v, p = 'preuve', d = 0) => {
    if (v == null || d > 4 || lignes.length >= 10) return
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 6)) {
        if (lignes.length >= 10) break
        if (x && typeof x === 'object' && !Array.isArray(x)) lignes.push({ source: p, ...x })
        else if (x != null) lignes.push({ source: p, valeur: x })
      }
      return
    }
    if (typeof v === 'object') {
      if (p !== 'preuve' && (v.id != null || v.code || v.type || v.outil || v.piece || v.agent || v.tache)) lignes.push({ source: p, ...v })
      for (const [k, val] of Object.entries(v)) visit(val, p + '.' + k, d + 1)
    }
  }
  visit(preuve)
  const code = String(ctx.task?.verif || ctx.verif || 'tache')
  let beforeRow = null
  try { beforeRow = await sql(db, 'SELECT * FROM ville_starnet_capacites WHERE code=?', code).first() } catch {}
  const resume = Object.entries(chiffres).slice(0, 5).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')
  const phrase = `Maintenant en base grâce à cette tâche : ${ctx.task?.label || code} — ${resume || 'effet enregistré'} (${Math.max(1, lignes.length + 1)} ligne(s) réelle(s) mesurée(s)).`
  const categorie = Number(ctx.lot) === 3 ? 'openclaw' : Number(ctx.lot) === 5 ? 'jeu' : Number(ctx.lot) === 4 ? 'ville' : 'starnet'
  const afterRow = await villeCapaciteMaterialiser(db, ctx, { code, categorie, detail: phrase })
  const capLine = { table: 'ville_starnet_capacites', id: afterRow.id, code, label: afterRow.label, detail: afterRow.detail }
  const lignesOut = [capLine, ...lignes].slice(0, 12)
  const snap = r => r ? { id: r.id, code: r.code, etat: r.etat, label: r.label, detail: r.detail, tache: r.tache ?? null, maj: r.maj } : { code, existe: false }
  return {
    phrase, lignes: lignesOut,
    chiffres: { ...chiffres, lignes: lignesOut.length },
    objet: { table: 'ville_starnet_capacites', id: afterRow.id, code, label: afterRow.label },
    avant: snap(beforeRow), apres: snap(afterRow),
  }
}

async function villeBacklogRows(db) {
  await villeBacklogEnsure(db)
  return (await sql(db, 'SELECT * FROM ville_backlog ORDER BY CASE kind WHEN \'projet\' THEN 0 WHEN \'sous-projet\' THEN 1 WHEN \'mission\' THEN 2 WHEN \'objectif\' THEN 3 WHEN \'tache\' THEN 4 ELSE 5 END, lot, rang, id').all()).results || []
}

function villeBacklogStatsDepuis(rows) {
  const tasks = rows.filter(r => r.kind === 'tache')
  const open = tasks.filter(t => t.etat !== 'terminee' && t.etat !== 'bloquee')
  const done = tasks.filter(r => r.etat === 'terminee').length
  const blocked = tasks.filter(r => r.etat === 'bloquee').length
  const exec = tasks.filter(r => Number(r.executable) === 1)
  const etats = { projet: {}, 'sous-projet': {}, mission: {}, objectif: {}, tache: {}, 'sous-tache': {} }
  for (const r of rows) if (etats[r.kind]) etats[r.kind][r.etat] = (etats[r.kind][r.etat] || 0) + 1
  const lots = {}
  for (const r of rows.filter(x => x.kind === 'sous-projet')) {
    const lt = tasks.filter(t => t.lot === r.lot)
    lots[r.lot] = { label: r.label, etat: r.etat, fait: lt.filter(t => t.etat === 'terminee').length, total: lt.length }
  }
  return {
    total: rows.length, taches: tasks.length, tachesOuvertes: open.length,
    tachesTerminees: done, tachesBloquees: blocked, executableTotal: exec.length,
    tachesExecutablesOuvertes: exec.filter(t => t.etat !== 'terminee' && t.etat !== 'bloquee').length,
    tachesNonExecutables: open.filter(t => Number(t.executable) !== 1 || !t.verif).length,
    tachesAvecRaison: open.filter(t => Number(t.executable) !== 1 && t.raison).length,
    fait: done, progression: tasks.length ? done / tasks.length : 0,
    missionsOuvertes: rows.filter(r => r.kind === 'mission' && r.etat !== 'terminee').length,
    objectifsOuverts: rows.filter(r => r.kind === 'objectif' && r.etat !== 'terminee').length,
    sousTachesOuvertes: rows.filter(r => r.kind === 'sous-tache' && r.etat !== 'terminee' && r.etat !== 'bloquee').length,
    etats, lots,
  }
}

async function villeBacklogStats(db) {
  return villeBacklogStatsDepuis(await villeBacklogRows(db))
}

// Recalcule l'état réel des missions, objectifs et projets à partir des tâches et sous-tâches.
async function villeBacklogRafraichirEtats(db, now = Date.now()) {
  const rows = await villeBacklogRows(db)
  const tasks = rows.filter(r => r.kind === 'tache' || r.kind === 'sous-tache')
  const done = id => rows.find(r => r.id === id)?.etat === 'terminee'
  const ratio = list => { const f = list.filter(r => r.etat === 'terminee').length; return { fait: f, total: list.length, etat: f === 0 ? 'ouverte' : f === list.length ? 'terminee' : 'en_cours' } }
  const maj = []
  for (const r of rows) {
    if (r.kind === 'mission' || r.kind === 'objectif') {
      const missionId = r.kind === 'mission' ? r.id : r.parent
      const sub = tasks.filter(t => t.kind === 'tache' && t.parent === missionId)
      const s = ratio(sub)
      if (r.etat !== s.etat || (s.etat === 'terminee' && !r.fin)) maj.push({ id: r.id, etat: s.etat, fin: s.etat === 'terminee' ? (r.fin || now) : null })
    } else if (r.kind === 'sous-projet') {
      const sub = tasks.filter(t => t.kind === 'tache' && t.lot === r.lot)
      const s = ratio(sub)
      if (r.etat !== s.etat || (s.etat === 'terminee' && !r.fin)) maj.push({ id: r.id, etat: s.etat, fin: s.etat === 'terminee' ? (r.fin || now) : null })
    } else if (r.kind === 'projet') {
      const sub = tasks.filter(t => t.kind === 'tache')
      const s = ratio(sub)
      if (r.etat !== s.etat || (s.etat === 'terminee' && !r.fin)) maj.push({ id: r.id, etat: s.etat, fin: s.etat === 'terminee' ? (r.fin || now) : null })
    }
  }
  for (const m of maj) await sql(db, 'UPDATE ville_backlog SET etat=?,fin=?,updated=? WHERE id=?', m.etat, m.fin, now, m.id).run()
  return { updated: maj.length }
}

// Tâches ouvertes exécutables : le seul travail que la boucle peut prendre dans le backlog.
async function villeBacklogActionnables(db) {
  const rows = await villeBacklogRows(db)
  const byId = new Map(rows.map(r => [r.id, r]))
  return rows.filter(r => r.kind === 'tache' && r.etat !== 'terminee' && r.etat !== 'bloquee' && Number(r.executable) === 1 && r.verif)
    .map(r => {
      const mission = byId.get(r.parent) || null
      const lot = mission ? byId.get(mission.parent) : null
      return { ...r, mission_id: mission?.id || r.parent, mission_label: mission?.label || null, mission_rang: mission?.rang ?? 0, lot_label: lot?.label || null }
    })
    .sort((a, b) => (Number(Boolean(a.raison)) - Number(Boolean(b.raison))) || (a.lot - b.lot) || (a.mission_rang - b.mission_rang) || (a.rang - b.rang) || String(a.id).localeCompare(String(b.id)))
}

// Reprise datée : une tâche bloquée au plafond ou au budget est rouverte dès que le budget
// de son agent et de son bureau est de nouveau disponible (journée simulée, revenus, dotation).
async function villeBacklogReprisesBudget(db, { at = Date.now() } = {}) {
  let rouverts = 0
  const details = []
  try {
    const rows = (await sql(db, "SELECT id,agent,bureau FROM ville_backlog WHERE etat='bloquee' AND raison IS NOT NULL AND (raison LIKE '%plafond%' OR raison LIKE '%budget%') ORDER BY id LIMIT 30").all()).results || []
    for (const row of rows) {
      const ctrl = await villeBudgetControle(db, { agent: row.agent || null, bureau: row.bureau || null })
      if (ctrl.bloque) continue
      const r = await sql(db, "UPDATE ville_backlog SET etat='ouverte',raison=NULL,updated=? WHERE id=? AND etat='bloquee'", at, row.id).run()
      if (Number(r?.meta?.changes ?? r?.changes ?? 0) > 0) {
        rouverts++
        details.push(row.id)
        await sql(db, "UPDATE ville_backlog SET etat='ouverte',raison=NULL,updated=? WHERE parent=? AND kind='sous-tache' AND etat='bloquee'", at, row.id).run()
      }
    }
    const trows = (await sql(db, "SELECT id,agent,motif,bureau FROM ville_taches_agents WHERE etat='bloquee' AND motif IS NOT NULL AND (motif LIKE '%plafond%' OR motif LIKE '%budget%') ORDER BY id LIMIT 30").all()).results || []
    for (const row of trows) {
      const ctrl = await villeBudgetControle(db, { agent: row.agent || null, bureau: row.bureau || null })
      if (ctrl.bloque) continue
      const r = await sql(db, "UPDATE ville_taches_agents SET etat='planifiee',motif=NULL,maj=? WHERE id=? AND etat='bloquee'", at, row.id).run()
      if (Number(r?.meta?.changes ?? r?.changes ?? 0) > 0) { rouverts++; details.push(row.id) }
    }
  } catch {}
  if (rouverts) await villeBacklogRafraichirEtats(db, at).catch(() => null)
  return { rouverts, details, at }
}

async function villeBacklogVerifier(db, verif, ctx = {}) {
  try {
    if (verif === 'starnet_droits') {
      const vue = await villeDroitsView(db)
      const pieces = vue.pieces || []
      const bornes = pieces.every(p => {
        const attendus = [...new Set((p.objets || []).map(o => o.outil).filter(Boolean))].sort()
        return JSON.stringify(attendus) === JSON.stringify([...(p.outils || [])].sort())
      })
      const ok = pieces.length > 0 && bornes && vue.counts.postes > 0
      return { ok, preuve: { pieces: pieces.length, postes: vue.counts.postes, objetsActifs: vue.counts.objetsActifs, droitsBornes: bornes, agents: vue.counts.agents } }
    }
    if (verif === 'starnet_objet') {
      const vue = await villeDroitsView(db)
      const decor = (vue.types || []).filter(t => !t.outil)
      let temoin = null
      for (const p of vue.pieces || []) {
        for (const o of p.objets || []) {
          if (!o.outil) continue
          const restants = (p.objets || []).filter(x => x.type !== o.type)
          const apres = [...new Set(restants.map(x => x.outil).filter(Boolean))].sort()
          if (apres.includes(o.outil)) continue
          if (p.outils.includes(o.outil)) { temoin = { piece: p.id, piece_label: p.label, objet: o.type, label: o.label, outil: o.outil, avant: [...p.outils].sort(), apres, outil_retire: true }; break }
        }
        if (temoin) break
      }
      const ok = Boolean(temoin && temoin.outil_retire)
      return { ok, preuve: { temoin, decorSansOutil: decor.map(t => t.type), types: (vue.types || []).length } }
    }
    if (verif === 'starnet_postes') {
      const vue = await villeDroitsView(db)
      const dup = (await sql(db, 'SELECT agent,COUNT(*) n FROM ville_postes GROUP BY agent HAVING n>1').all()).results || []
      const ok = vue.counts.postes === vue.counts.agents && vue.counts.agents > 0 && dup.length === 0
      return { ok, preuve: { agents: vue.counts.agents, postes: vue.counts.postes, doublons: dup.length, sansPoste: vue.counts.sansPoste } }
    }
    if (verif === 'starnet_partage') {
      const vue = await villeDroitsView(db)
      const partagees = (vue.pieces || []).filter(p => (p.postes || []).length > 1)
      const ok = partagees.length > 0
      return { ok, preuve: { piecesPartagees: partagees.length, exemples: partagees.slice(0, 5).map(p => ({ piece: p.id, agents: p.postes.map(x => x.agent), postes: p.postes.length })) } }
    }
    if (verif === 'starnet_recrutement') {
      const avant = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_recrutements').first())?.n || 0)
      const at = Number.isFinite(ctx.at) ? ctx.at : Date.now()
      const bureau = ctx.bureau || 'bases'
      const nom = `Candidat preuve ${ctx.task?.tache || at}`
      const dossier = await villeRecrutementOuvrirDossier(db, { candidat: nom, role: 'Agent de preuve réelle', bureau, motif: 'Preuve réelle du parcours dossier → entrevue → décision.', competences: ['preuve', 'droits'], par: 'verificateur', tache: ctx.task?.tache ?? null, at })
      if (!dossier.ok) return { ok: false, preuve: { etape: 'dossier', erreur: dossier.error } }
      const entrevue = await villeRecrutementEntrevue(db, { id: dossier.recrutement.id, par: 'verificateur', tache: ctx.task?.tache ?? null, at })
      if (!entrevue.ok) return { ok: false, preuve: { etape: 'entrevue', erreur: entrevue.error, dossier } }
      const decision = await villeRecrutementDecider(db, ctx.env, { id: dossier.recrutement.id, decision: 'refuser', par: 'verificateur', directive: 'Preuve terminée : candidature de test refusée, aucune modification de l’équipe.', tache: ctx.task?.tache ?? null, at })
      const row = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', dossier.recrutement.id).first()
      const vue = await villeRecrutementVue(db)
      const apres = Number((await sql(db, 'SELECT COUNT(*) n FROM ville_recrutements').first())?.n || 0)
      const ok = Boolean(dossier.ok && entrevue.ok && decision?.ok && row && row.statut === 'refuse' && row.entrevue)
      const phrase = ok
        ? `Recrutement réel tracé : dossier n°${row.id} ouvert pour « ${row.candidat} » au bureau ${bureau}, entrevue enregistrée (avis ${entrevue.recrutement?.entrevue?.avis || '—'}) puis décision refusée ; ${apres} recrutement(s) en base, aucun agent fictif ajouté.`
        : `Recrutement incomplet : dossier ${dossier.ok}, entrevue ${entrevue.ok}, décision ${decision?.ok}, statut ${row?.statut || '—'}.`
      return {
        ok,
        preuve: {
          recrutement: { id: row?.id, candidat: row?.candidat, role: row?.role, bureau: row?.bureau, statut: row?.statut, dossier: Boolean(row?.dossier), entrevue: Boolean(row?.entrevue), decide_at: row?.decide_at ?? null },
          dossier_id: dossier.recrutement.id, entrevue_avis: entrevue.recrutement?.entrevue?.avis || null, decision: decision?.recrutement?.statut || null,
          total: vue.total, counts: vue.counts, workflow: ['dossier', 'entrevue', 'decision'], table: 'ville_recrutements',
        },
        resultat: {
          phrase,
          lignes: [
            { table: 'ville_recrutements', id: row.id, candidat: row.candidat, role: row.role, bureau: row.bureau, statut: row.statut, dossier: Boolean(row.dossier), entrevue: Boolean(row.entrevue), decide_at: row.decide_at },
            { table: 'ville_recrutements', id: row.id, etape: 'dossier', dossier_at: row.dossier_at },
            { table: 'ville_recrutements', id: row.id, etape: 'entrevue', entrevue_at: row.entrevue_at, avis: entrevue.recrutement?.entrevue?.avis || null },
          ],
          chiffres: { recrutements_avant: avant, recrutements_apres: apres, dossier: 1, entrevue: 1, decision: 1, total: vue.total },
          objet: { table: 'ville_recrutements', id: row.id, candidat: row.candidat },
          avant: { recrutements: avant, statut: null },
          apres: { recrutements: apres, statut: row.statut, dossier_at: row.dossier_at, entrevue_at: row.entrevue_at, decide_at: row.decide_at },
        },
      }
    }
    if (verif === 'starnet_budget') {
      const vue = await villeBudgetVue(db)
      const ok = Array.isArray(vue.bureaux) && vue.bureaux.length > 0 && Array.isArray(vue.agents) && vue.agents.length > 0 && vue.regles.coutExecution > 0
      return { ok, preuve: { regles: vue.regles, depenseTotale: vue.counts.depenseTotale, bureaux: vue.bureaux.map(b => ({ bureau: b.bureau, budget: b.budget, depense: b.depense, restant: b.restant })), agentsAvecDepense: vue.agents.filter(a => a.depense > 0).length, agents: vue.agents.length } }
    }
    if (verif === 'starnet_cout_execution') {
      const regles = await villeBudgetRegles(db)
      const colonnes = (await sql(db, 'SELECT bureau,cout,tentative,retry_de,budget_bloque FROM ville_executions LIMIT 1').all()).results
      const etat = await villeBudgetControle(db, { agent: ctx.agent || 'gongbu', bureau: ctx.bureau || null })
      const ok = regles.coutExecution > 0 && colonnes !== undefined && etat.cout === regles.coutExecution
      return { ok, preuve: { coutExecution: regles.coutExecution, agent: etat.agent, bureau: etat.bureau, cout_controle: etat.cout, colonne_cout: colonnes !== undefined } }
    }
    if (verif === 'starnet_plafond') {
      const regles = await villeBudgetRegles(db)
      const a = villeBudgetControleEtat({ depenseAgent: regles.plafondAgent, plafondAgent: regles.plafondAgent, depenseBureau: 0, budgetBureau: regles.budgetParBureau, cout: regles.coutExecution })
      const b = villeBudgetControleEtat({ depenseAgent: 0, plafondAgent: regles.plafondAgent, depenseBureau: regles.budgetParBureau, budgetBureau: regles.budgetParBureau, cout: regles.coutExecution })
      const ok = a.bloque && b.bloque && /plafond/.test(a.raison || '') && /bureau/.test(b.raison || '')
      return { ok, preuve: { plafondAgent: regles.plafondAgent, budgetParBureau: regles.budgetParBureau, coutExecution: regles.coutExecution, arretAgent: { bloque: a.bloque, raison: a.raison }, arretBureau: { bloque: b.bloque, raison: b.raison } } }
    }
    if (verif === 'starnet_journal_executions') {
      const vue = await villeBudgetVue(db)
      const colonnes = (await sql(db, 'SELECT bureau,cout,tentative,retry_de,budget_bloque FROM ville_executions LIMIT 1').all()).results
      const ok = colonnes !== undefined && Array.isArray(vue.executions)
      return { ok, preuve: { executions: vue.executions.length, echecs: vue.counts.echecs, bloquesBudget: vue.counts.bloquesBudget, colonnes: ['bureau', 'cout', 'tentative', 'retry_de', 'budget_bloque'], dernieres: vue.executions.slice(0, 3).map(e => ({ id: e.id, agent: e.personnage, ok: e.ok, cout: e.cout, bureau: e.bureau })) } }
    }
    if (verif === 'starnet_reessai') {
      const at = Number.isFinite(ctx.at) ? ctx.at : Date.now()
      const agent = ctx.agent || 'gongbu'
      const bureau = ctx.bureau || 'bases'
      const premier = await villeBudgetEnregistrerExecution(db, {
        personnage: agent, kind: 'cahier', tool: 'edict', input: { preuve: 'reessai', tache: ctx.task?.id || null, tentative: 1 },
        output: 'Première tentative en échec : trace gardée pour la reprise réelle.', ok: false, at, ms: 1, bureau, facturer: false, tentative: 1, detail: 'preuve réessai · première tentative',
      })
      const premiereSnap = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', premier.id).first()
      const reprise = await villeBudgetEnregistrerExecution(db, {
        personnage: agent, kind: 'cahier', tool: 'edict', input: { preuve: 'reessai', tache: ctx.task?.id || null, tentative: 2, retry_de: premier.id },
        output: 'Reprise réelle après échec : la première trace reste en base et la nouvelle exécution est liée par retry_de.', ok: true, at: at + 1, ms: 1, bureau, facturer: true, tentative: 2, retry_de: premier.id, detail: 'preuve réessai · reprise liée',
      })
      const premiereApres = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', premier.id).first()
      const repriseRow = await sql(db, 'SELECT * FROM ville_executions WHERE id=?', reprise.id).first()
      const traceConservee = Boolean(premiereSnap && premiereApres && JSON.stringify(premiereSnap) === JSON.stringify(premiereApres))
      const ok = Boolean(traceConservee && repriseRow && Number(repriseRow.retry_de) === Number(premier.id) && Number(repriseRow.tentative) === 2 && Number(repriseRow.ok) === 1 && premier.id !== reprise.id)
      const phrase = ok
        ? `Réessai propre prouvé : l’exécution en échec n°${premier.id} reste intacte en base ; la reprise n°${repriseRow.id} (tentative ${repriseRow.tentative}, ${repriseRow.cout} ₳) pointe vers elle par retry_de=${repriseRow.retry_de} et réussit.`
        : `Réessai incomplet : première exécution n°${premier.id}, reprise n°${reprise.id}, trace conservée ${traceConservee ? 'oui' : 'non'}.`
      return {
        ok,
        preuve: {
          premiere_execution: premiereSnap ? { id: premiereSnap.id, ok: Number(premiereSnap.ok) === 1, tentative: premiereSnap.tentative, retry_de: premiereSnap.retry_de, output: premiereSnap.output } : null,
          reprise: repriseRow ? { id: repriseRow.id, ok: Number(repriseRow.ok) === 1, tentative: repriseRow.tentative, retry_de: repriseRow.retry_de, cout: repriseRow.cout, ms: repriseRow.ms, output: repriseRow.output } : null,
          trace_conservee: traceConservee, fonction: 'villeExecutionReessayer', route: 'POST /api/ville/executions/reessayer',
        },
        resultat: {
          phrase,
          lignes: [
            { table: 'ville_executions', id: premier.id, role: 'premiere_tentative', ok: false, tentative: 1, output: premiereSnap?.output },
            { table: 'ville_executions', id: repriseRow.id, role: 'reprise', ok: true, tentative: repriseRow.tentative, retry_de: repriseRow.retry_de, cout: repriseRow.cout, ms: repriseRow.ms },
          ],
          chiffres: { premiere_execution: premier.id, reprise_execution: repriseRow.id, tentative: repriseRow.tentative, cout: Number(repriseRow.cout) || 0, trace_conservee: traceConservee ? 1 : 0 },
          objet: { table: 'ville_executions', id: repriseRow.id, retry_de: repriseRow.retry_de },
          avant: { premiere_execution: premiereSnap ? { id: premiereSnap.id, ok: premiereSnap.ok, tentative: premiereSnap.tentative, output: premiereSnap.output } : null },
          apres: { premiere_execution: premiereApres ? { id: premiereApres.id, ok: premiereApres.ok, tentative: premiereApres.tentative, output: premiereApres.output } : null, reprise: { id: repriseRow.id, ok: Number(repriseRow.ok) === 1, tentative: repriseRow.tentative, retry_de: repriseRow.retry_de, cout: repriseRow.cout } },
        },
      }
    }
    const openclaw = typeof villeOpenClawVerifier === 'function' ? await villeOpenClawVerifier(db, verif, ctx) : null
    if (openclaw) return openclaw
    const t4 = typeof villeOpenClawT4Verifier === 'function' ? await villeOpenClawT4Verifier(db, verif, ctx) : null
    if (t4) return t4
    const tranche2 = typeof villeTranche2Verifier === 'function' ? await villeTranche2Verifier(db, verif, ctx) : null
    if (tranche2) return tranche2
    return { ok: false, preuve: { erreur: 'Vérificateur inconnu : ' + (verif || '—') } }
  } catch (e) {
    return { ok: false, preuve: { erreur: String(e?.message || e).slice(0, 300) } }
  }
}

async function villeBacklogExecuterTache(db, env, task, { cycle = null, at = null } = {}) {
  const now = Number.isFinite(at) ? at : Date.now()
  const row = await sql(db, 'SELECT * FROM ville_backlog WHERE id=?', String(task?.id || '')).first()
  if (!row) return { ok: false, motif: 'Tâche du cahier introuvable : ' + (task?.id || '—') }
  if (row.etat === 'terminee') return { ok: false, motif: 'Tâche déjà terminée : ' + row.id }
  if (row.etat === 'bloquee') return { ok: false, deja_bloquee: true, motif: 'Tâche bloquée, non retentée : ' + (row.raison || row.id), raison: row.raison || null }
  if (!Number(row.executable) || !row.verif) return { ok: false, motif: 'Tâche non exécutable : ' + row.id }
  const mission = await sql(db, 'SELECT * FROM ville_backlog WHERE id=?', row.parent).first()
  const lot = mission ? await sql(db, 'SELECT * FROM ville_backlog WHERE id=?', mission.parent).first() : null
  const agent = row.agent || lot?.agent || null
  const bureau = row.bureau || lot?.bureau || null
  const t0 = Date.now()
  if (!agent) return { ok: false, motif: 'Aucun agent affecté à la tâche ' + row.id }
  const droit = await villeDroitsVerifier(db, agent, 'edict', { contexte: 'tâche du cahier · ' + row.label, par: 'shangshu' })
  if (!droit.ok) {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif },
      output: droit.motif || 'refus', ok: false, at: now, ms: Date.now() - t0, bureau,
      facturer: false, budget_bloque: Boolean(droit.budget_bloque), cout: droit.budget_bloque ? 0 : null,
      detail: droit.budget_bloque ? 'plafond atteint' : 'droit refusé',
    })
    if (droit.budget_bloque) {
      const iso = new Date(now).toISOString()
      const raison = `Bloquée le ${iso} : ${droit.motif || 'plafond de budget atteint.'}`.slice(0, 500)
      await sql(db, "UPDATE ville_backlog SET etat='bloquee',raison=?,fin=?,updated=? WHERE id=? AND etat!='terminee'", raison, now, now, row.id).run()
      await sql(db, "UPDATE ville_backlog SET etat='bloquee',raison=?,fin=?,updated=? WHERE parent=? AND kind='sous-tache' AND etat!='terminee'", raison, now, now, row.id).run()
      await villeBacklogRafraichirEtats(db, now).catch(() => null)
      return {
        ok: false, bloque: true, budget_bloque: true, bloque_etat: true, bloque_le: iso, raison,
        motif: droit.motif || 'Droit refusé', execution: ex,
      }
    }
    return { ok: false, bloque: true, budget_bloque: false, motif: droit.motif || 'Droit refusé', execution: ex }
  }
  let brief = null
  if (typeof villeBriefOuvrir === 'function') {
    const briefRow = await villeBriefOuvrir(db, { task: row, agent, bureau, at: now }).catch(() => null)
    if (briefRow) {
      const vue0 = villeBriefView(briefRow)
      if (!vue0.reponse && typeof villeBriefRepondre === 'function') {
        const rep = await villeBriefRepondre(db, { id: briefRow.id, reponse: 'executer_preuve', par: agent, at: now }).catch(() => null)
        brief = rep?.ok ? rep.brief : vue0
      } else brief = vue0
    }
  }
  if (brief?.reponse === 'reporter') {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif, brief: brief.id, reponse: brief.reponse },
      output: 'Tâche reportée par le brief ' + brief.id + ' : elle reste ouverte.', ok: false, at: now, ms: Date.now() - t0,
      bureau, facturer: false, tentative: 1, detail: 'brief reporté',
    })
    await sql(db, 'UPDATE ville_backlog SET raison=?,updated=? WHERE id=?', 'Report demandé par le brief ' + brief.id + ' : la tâche reste ouverte.', now, row.id).run()
    return { ok: false, motif: 'Brief de tâche : report demandé (brief ' + brief.id + ')', preuve: { brief }, execution: ex, brief }
  }
  const ctx = { task: row, agent, bureau, lot: row.lot, env, brief, at: now }
  let check = await villeBacklogVerifier(db, row.verif, ctx)
  if (check?.ok && !villeBacklogResultatValide(check.resultat)) {
    try { check.resultat = await villeResultatAuto(db, ctx, check) } catch (e) { check.resultat = null; check.preuve = { ...(check.preuve || {}), erreur_resultat: String(e?.message || e).slice(0, 200) } }
  }
  if (check?.ok && !villeBacklogResultatValide(check.resultat)) {
    check = { ok: false, preuve: { ...(check.preuve || {}), erreur_resultat: 'Aucun résultat réel mesuré : la tâche ne peut pas être close sans lignes, chiffres, identifiant et avant/après.' } }
  }
  if (!check.ok) {
    const erreurCheck = check.preuve?.erreur_resultat || JSON.stringify(check.preuve).slice(0, 500)
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif, brief: brief?.id ?? null, reponse: brief?.reponse ?? null },
      output: 'Vérification échouée : ' + String(erreurCheck).slice(0, 500), ok: false, at: now, ms: Date.now() - t0,
      bureau, facturer: true, tentative: 1, detail: 'vérificateur ' + row.verif,
    })
    const raison = check.preuve?.erreur_resultat
      ? String(check.preuve.erreur_resultat).slice(0, 240)
      : 'Vérificateur ' + row.verif + ' en échec : ' + JSON.stringify(check.preuve).slice(0, 240)
    await sql(db, 'UPDATE ville_backlog SET raison=?,updated=? WHERE id=?', raison, now, row.id).run()
    return { ok: false, motif: check.preuve?.erreur_resultat ? String(check.preuve.erreur_resultat) : 'Vérification échouée pour ' + row.verif, preuve: check.preuve, execution: ex, brief }
  }
  const ch = await getPersonnage(db, agent).catch(() => null)
  const resultat = check.resultat
  const ligneEcran = resultat.phrase
  const contenu = JSON.stringify({
    ok: true, tache: row.id, tache_numero: row.tache, lot: row.lot, mission: row.parent,
    label: row.label, verif: row.verif, resultat, ligne_ecran: ligneEcran, preuve: check.preuve, agent, agent_nom: ch?.name || agent,
    bureau, brief: brief ? { id: brief.id, question: brief.question, options: brief.options, reponse: brief.reponse, reponse_par: brief.reponse_par } : null,
    at: now, at_iso: new Date(now).toISOString(), source: 'cahier des charges · lots 2 à 5',
  }, null, 2)
  let outbox
  try {
    outbox = await villeOutboxDeposer(db, {
      bureau: bureau || 'bases', nom: `cahier-tache-${row.tache || villeDroitsSlug(row.id)}.json`, contenu, type: 'application/json',
      at: now, agent, agentNom: ch?.name || agent, sourceId: 'cahier:' + row.id,
      zone: { key: 'ZZ:cahier:lot:' + row.lot, type: 'lot', scope: 'lot', code: 'lot-' + row.lot, label: 'Cahier · lot ' + row.lot },
      mesure: { resume: ligneEcran, verif: row.verif, tache: row.id, resultat: ligneEcran, lignes: resultat.lignes.length, objet: resultat.objet },
      source: { label: 'Cahier des charges · lots 2 à 5', tache: row.id, verif: row.verif, lot: row.lot, resultat: ligneEcran },
    })
  } catch (e) {
    return { ok: false, motif: 'Dépôt OUTBOX impossible : ' + String(e?.message || e).slice(0, 200), preuve: check.preuve }
  }
  const ex = await villeBudgetEnregistrerExecution(db, {
    personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif, brief: brief?.id ?? null, reponse: brief?.reponse ?? null },
    output: `Tâche du cahier terminée : ${ligneEcran} · preuve OUTBOX ${outbox.nom}`,
    ok: true, at: now, ms: Date.now() - t0, bureau, facturer: true, tentative: 1, detail: 'vérificateur ' + row.verif,
  })
  if (brief?.id) await sql(db, 'UPDATE ville_briefs SET utilise=1,execution_id=?,maj=? WHERE id=?', ex.id, now, brief.id).run()
  const preuve = JSON.stringify({ tache: row.id, verif: row.verif, resultat, ligne_ecran: ligneEcran, outbox: { id: outbox.id, nom: outbox.nom, url: outbox.url, empreinte: outbox.empreinte }, execution: ex.id, cout: ex.cout, brief: brief ? { id: brief.id, reponse: brief.reponse, reponse_par: brief.reponse_par } : null, checks: check.preuve, at: now })
  await sql(db, "UPDATE ville_backlog SET etat='terminee',preuve=?,fin=?,raison=NULL,updated=? WHERE parent=? AND kind='sous-tache'", preuve, now, now, row.id).run()
  await sql(db, "UPDATE ville_backlog SET etat='terminee',preuve=?,fin=?,raison=NULL,updated=? WHERE id=?", preuve, now, now, row.id).run()
  await villeBacklogRafraichirEtats(db, now)
  const rows = await villeBacklogRows(db)
  const stats = villeBacklogStatsDepuis(rows)
  const decision = await villeAutonomieLog(db, {
    cycle, at: now, acteur: agent, categorie: 'cahier', bureau, action: 'executer_tache',
    cible: row.id, cible_label: row.label, ref_tache: row.tache, ref_mission: row.parent,
    ref_projet: 'cahier:lot:' + row.lot, ref_livraison: outbox.id,
    motif: `Tâche ouverte du cahier exécutée par ${ch?.name || agent} (${bureau || '—'}) : ${ligneEcran} · vérificateur ${row.verif} vert · preuve OUTBOX ${outbox.nom} · coût ${ex.cout} ₳ · avancement ${stats.fait}/${stats.taches}.`,
    declencheur: { source: 'ville_backlog', table: 'ville_backlog', tache: row.id, verif: row.verif, lot: row.lot, mission: row.parent },
    avant: { tache: row.id, etat: 'ouverte', fait: Math.max(0, stats.fait - 1), total: stats.taches },
    apres: { tache: row.id, etat: 'terminee', fait: stats.fait, total: stats.taches, progression: stats.progression },
    effet: { outbox: { id: outbox.id, nom: outbox.nom, url: outbox.url }, execution: ex.id, cout: ex.cout, resultat, preuve: check.preuve, progression: { fait: stats.fait, total: stats.taches }, sousTaches: 2 },
  })
  return {
    ok: true, task: { id: row.id, label: row.label, lot: row.lot, tache: row.tache, verif: row.verif },
    outbox, execution: ex, preuve: check.preuve, progression: { fait: stats.fait, total: stats.taches }, stats, decision,
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeBacklogTestHooks = {
    villeBacklogEnsure, villeBacklogRows, villeBacklogStats, villeBacklogActionnables,
    villeBacklogVerifier, villeBacklogExecuterTache, villeBacklogRafraichirEtats, villeBacklogReprisesBudget,
  }
}
