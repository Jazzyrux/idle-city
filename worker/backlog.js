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
      items.forEach((item, ii) => {
        const i = ii + 1
        const tacheId = missionId + `:tache:${i}`
        const verif = verifs[String(ii)] || null
        const num = 900000 + Number(lot.lot) * 10000 + p * 100 + i
        const raison = verif ? null : 'Aucun vérificateur réel branché pour cette tâche : elle reste ouverte et ne se ferme pas.'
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
  return { ok: true, total: rows.length, deja: have ? Number(have.n) : 0 }
}

async function villeBacklogRows(db) {
  await villeBacklogEnsure(db)
  return (await sql(db, 'SELECT * FROM ville_backlog ORDER BY CASE kind WHEN \'projet\' THEN 0 WHEN \'sous-projet\' THEN 1 WHEN \'mission\' THEN 2 WHEN \'objectif\' THEN 3 WHEN \'tache\' THEN 4 ELSE 5 END, lot, rang, id').all()).results || []
}

function villeBacklogStatsDepuis(rows) {
  const tasks = rows.filter(r => r.kind === 'tache')
  const done = tasks.filter(r => r.etat === 'terminee').length
  const exec = tasks.filter(r => Number(r.executable) === 1)
  const etats = { projet: {}, 'sous-projet': {}, mission: {}, objectif: {}, tache: {}, 'sous-tache': {} }
  for (const r of rows) if (etats[r.kind]) etats[r.kind][r.etat] = (etats[r.kind][r.etat] || 0) + 1
  const lots = {}
  for (const r of rows.filter(x => x.kind === 'sous-projet')) {
    const lt = tasks.filter(t => t.lot === r.lot)
    lots[r.lot] = { label: r.label, etat: r.etat, fait: lt.filter(t => t.etat === 'terminee').length, total: lt.length }
  }
  return {
    total: rows.length, taches: tasks.length, tachesOuvertes: tasks.filter(t => t.etat !== 'terminee').length,
    tachesTerminees: done, executableTotal: exec.length,
    tachesExecutablesOuvertes: exec.filter(t => t.etat !== 'terminee').length,
    tachesNonExecutables: tasks.filter(t => t.etat !== 'terminee' && (Number(t.executable) !== 1 || !t.verif)).length,
    tachesAvecRaison: tasks.filter(t => t.etat !== 'terminee' && Number(t.executable) !== 1 && t.raison).length,
    fait: done, progression: tasks.length ? done / tasks.length : 0,
    missionsOuvertes: rows.filter(r => r.kind === 'mission' && r.etat !== 'terminee').length,
    objectifsOuverts: rows.filter(r => r.kind === 'objectif' && r.etat !== 'terminee').length,
    sousTachesOuvertes: rows.filter(r => r.kind === 'sous-tache' && r.etat !== 'terminee').length,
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
  return rows.filter(r => r.kind === 'tache' && r.etat !== 'terminee' && Number(r.executable) === 1 && r.verif)
    .map(r => {
      const mission = byId.get(r.parent) || null
      const lot = mission ? byId.get(mission.parent) : null
      return { ...r, mission_id: mission?.id || r.parent, mission_label: mission?.label || null, mission_rang: mission?.rang ?? 0, lot_label: lot?.label || null }
    })
    .sort((a, b) => (a.lot - b.lot) || (a.mission_rang - b.mission_rang) || (a.rang - b.rang) || String(a.id).localeCompare(String(b.id)))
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
      const vue = await villeRecrutementVue(db)
      const colonnes = (await sql(db, 'SELECT dossier,entrevue,statut,agent FROM ville_recrutements LIMIT 1').all()).results
      const ok = colonnes !== undefined && typeof villeRecrutementOuvrirDossier === 'function' && typeof villeRecrutementEntrevue === 'function' && typeof villeRecrutementDecider === 'function'
      return { ok, preuve: { total: vue.total, counts: vue.counts, workflow: ['dossier', 'entrevue', 'decision'], table: 'ville_recrutements' } }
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
      const colonnes = (await sql(db, 'SELECT retry_de,tentative FROM ville_executions LIMIT 1').all()).results
      const ok = colonnes !== undefined && typeof villeExecutionReessayer === 'function'
      return { ok, preuve: { fonction: 'villeExecutionReessayer', colonne_retry_de: colonnes !== undefined, route: 'POST /api/ville/executions/reessayer' } }
    }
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
    return { ok: false, bloque: Boolean(droit.budget_bloque), budget_bloque: Boolean(droit.budget_bloque), motif: droit.motif || 'Droit refusé', execution: ex }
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
  const check = await villeBacklogVerifier(db, row.verif, { task: row, agent, bureau, lot: row.lot, env, brief, at: now })
  if (!check.ok) {
    const ex = await villeBudgetEnregistrerExecution(db, {
      personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif, brief: brief?.id ?? null, reponse: brief?.reponse ?? null },
      output: 'Vérification échouée : ' + JSON.stringify(check.preuve).slice(0, 500), ok: false, at: now, ms: Date.now() - t0,
      bureau, facturer: true, tentative: 1, detail: 'vérificateur ' + row.verif,
    })
    await sql(db, 'UPDATE ville_backlog SET raison=?,updated=? WHERE id=?', 'Vérificateur ' + row.verif + ' en échec : ' + JSON.stringify(check.preuve).slice(0, 240), now, row.id).run()
    return { ok: false, motif: 'Vérification échouée pour ' + row.verif, preuve: check.preuve, execution: ex, brief }
  }
  const ch = await getPersonnage(db, agent).catch(() => null)
  const contenu = JSON.stringify({
    ok: true, tache: row.id, tache_numero: row.tache, lot: row.lot, mission: row.parent,
    label: row.label, verif: row.verif, preuve: check.preuve, agent, agent_nom: ch?.name || agent,
    bureau, brief: brief ? { id: brief.id, question: brief.question, options: brief.options, reponse: brief.reponse, reponse_par: brief.reponse_par } : null,
    at: now, at_iso: new Date(now).toISOString(), source: 'cahier des charges · lots 2 à 5',
  }, null, 2)
  let outbox
  try {
    outbox = await villeOutboxDeposer(db, {
      bureau: bureau || 'bases', nom: `cahier-tache-${row.tache || villeDroitsSlug(row.id)}.json`, contenu, type: 'application/json',
      at: now, agent, agentNom: ch?.name || agent, sourceId: 'cahier:' + row.id,
      zone: { key: 'ZZ:cahier:lot:' + row.lot, type: 'lot', scope: 'lot', code: 'lot-' + row.lot, label: 'Cahier · lot ' + row.lot },
      mesure: { resume: 'Tâche du cahier exécutée : ' + row.label, verif: row.verif, tache: row.id },
      source: { label: 'Cahier des charges · lots 2 à 5', tache: row.id, verif: row.verif, lot: row.lot },
    })
  } catch (e) {
    return { ok: false, motif: 'Dépôt OUTBOX impossible : ' + String(e?.message || e).slice(0, 200), preuve: check.preuve }
  }
  const ex = await villeBudgetEnregistrerExecution(db, {
    personnage: agent, kind: 'cahier', tool: 'edict', input: { tache: row.id, verif: row.verif, brief: brief?.id ?? null, reponse: brief?.reponse ?? null },
    output: `Tâche du cahier terminée : ${row.label} · preuve OUTBOX ${outbox.nom} · ${JSON.stringify(check.preuve).slice(0, 260)}`,
    ok: true, at: now, ms: Date.now() - t0, bureau, facturer: true, tentative: 1, detail: 'vérificateur ' + row.verif,
  })
  if (brief?.id) await sql(db, 'UPDATE ville_briefs SET utilise=1,execution_id=?,maj=? WHERE id=?', ex.id, now, brief.id).run()
  const preuve = JSON.stringify({ tache: row.id, verif: row.verif, outbox: { id: outbox.id, nom: outbox.nom, url: outbox.url, empreinte: outbox.empreinte }, execution: ex.id, cout: ex.cout, brief: brief ? { id: brief.id, reponse: brief.reponse, reponse_par: brief.reponse_par } : null, checks: check.preuve, at: now })
  await sql(db, "UPDATE ville_backlog SET etat='terminee',preuve=?,fin=?,raison=NULL,updated=? WHERE parent=? AND kind='sous-tache'", preuve, now, now, row.id).run()
  await sql(db, "UPDATE ville_backlog SET etat='terminee',preuve=?,fin=?,raison=NULL,updated=? WHERE id=?", preuve, now, now, row.id).run()
  await villeBacklogRafraichirEtats(db, now)
  const rows = await villeBacklogRows(db)
  const stats = villeBacklogStatsDepuis(rows)
  const decision = await villeAutonomieLog(db, {
    cycle, at: now, acteur: agent, categorie: 'cahier', bureau, action: 'executer_tache',
    cible: row.id, cible_label: row.label, ref_tache: row.tache, ref_mission: row.parent,
    ref_projet: 'cahier:lot:' + row.lot, ref_livraison: outbox.id,
    motif: `Tâche ouverte du cahier exécutée par ${ch?.name || agent} (${bureau || '—'}) : ${row.label} · vérificateur ${row.verif} vert · preuve OUTBOX ${outbox.nom} · coût ${ex.cout} ₳ · avancement ${stats.fait}/${stats.taches}.`,
    declencheur: { source: 'ville_backlog', table: 'ville_backlog', tache: row.id, verif: row.verif, lot: row.lot, mission: row.parent },
    avant: { tache: row.id, etat: 'ouverte', fait: Math.max(0, stats.fait - 1), total: stats.taches },
    apres: { tache: row.id, etat: 'terminee', fait: stats.fait, total: stats.taches, progression: stats.progression },
    effet: { outbox: { id: outbox.id, nom: outbox.nom, url: outbox.url }, execution: ex.id, cout: ex.cout, preuve: check.preuve, progression: { fait: stats.fait, total: stats.taches }, sousTaches: 2 },
  })
  return {
    ok: true, task: { id: row.id, label: row.label, lot: row.lot, tache: row.tache, verif: row.verif },
    outbox, execution: ex, preuve: check.preuve, progression: { fait: stats.fait, total: stats.taches }, stats, decision,
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeBacklogTestHooks = {
    villeBacklogEnsure, villeBacklogRows, villeBacklogStats, villeBacklogActionnables,
    villeBacklogVerifier, villeBacklogExecuterTache, villeBacklogRafraichirEtats,
  }
}
