// Idle City · Recrutement réel : dossier, entrevue, décision.
// L'entrevue s'appuie sur les données réelles de la ville : rôle, pièce, droits
// accordés par les objets actifs, budget restant du bureau et coût de création.

function villeRecrutementParse(v, fallback = null) {
  try { return v ? JSON.parse(v) : fallback } catch { return fallback }
}
function villeRecrutementView(r) {
  if (!r) return null
  return {
    id: r.id, at: r.at, candidat: r.candidat, role: r.role, bureau: r.bureau, statut: r.statut,
    dossier: villeRecrutementParse(r.dossier, null), dossier_at: r.dossier_at,
    entrevue: villeRecrutementParse(r.entrevue, null), entrevue_at: r.entrevue_at ?? null,
    decide_at: r.decide_at ?? null, agent: r.agent || null, motif: r.motif || null, maj: r.maj,
  }
}

async function villeRecrutementVue(db) {
  const rows = (await (async () => { try { return await sql(db, 'SELECT * FROM ville_recrutements ORDER BY id DESC LIMIT 60').all() } catch { return { results: [] } } })()).results || []
  const recrutements = rows.map(villeRecrutementView)
  const counts = { dossier: 0, entrevue: 0, accepte: 0, refuse: 0 }
  for (const r of recrutements) if (Object.hasOwn(counts, r.statut)) counts[r.statut]++
  return { ok: true, at: Date.now(), total: recrutements.length, counts, recrutements }
}

async function villeRecrutementDossierDonnees(db, bureau) {
  const org = villeOrg()
  const b = org.bureaux.find(x => x.id === bureau) || null
  let outils = []
  try {
    const vue = await villeDroitsView(db)
    const pieces = (vue.pieces || []).filter(p => (p.bureaux || []).some(x => x.id === bureau))
    outils = [...new Set(pieces.flatMap(p => p.outils || []))]
  } catch {}
  const regles = await villeBudgetRegles(db)
  const depense = await villeBudgetDepenseBureau(db, bureau)
  return {
    bureau: b ? { id: b.id, label: b.label, building: b.building, room: b.room } : { id: bureau, label: bureau },
    outils,
    budget: regles.budgetParBureau, depense, restant: Math.max(0, regles.budgetParBureau - depense),
    coutAgent: Math.max(0, villeBudgetNombre((await villeEdictRules(db).catch(() => ({}))).coutAgent, 40)),
  }
}

async function villeRecrutementOuvrirDossier(db, { candidat = '', role = '', bureau = '', motif = '', competences = [], par = 'libu_hr', tache = null, at = Date.now() } = {}) {
  const nom = String(candidat || '').trim().slice(0, 60)
  const roleTxt = String(role || '').trim().slice(0, 120)
  const motifTxt = String(motif || '').trim().slice(0, 500)
  const org = villeOrg()
  if (!nom) return { ok: false, status: 400, error: 'Nom du candidat requis.' }
  if (!roleTxt) return { ok: false, status: 400, error: 'Rôle du candidat requis.' }
  if (!org.bureaux.some(b => b.id === bureau)) return { ok: false, status: 404, error: 'Bureau inconnu : ' + (bureau || '—') }
  if (!motifTxt) return { ok: false, status: 400, error: 'Motif du recrutement requis (dossier vide refusé).' }
  const comp = (Array.isArray(competences) ? competences : String(competences || '').split(/[;,]/)).map(x => String(x || '').trim()).filter(Boolean).slice(0, 12)
  const donnees = await villeRecrutementDossierDonnees(db, bureau)
  const dossier = {
    at, par, motif: motifTxt, competences: comp,
    bureau_label: donnees.bureau.label, outils_piece: donnees.outils,
    budget_restant: donnees.restant, cout_agent: donnees.coutAgent,
  }
  const ins = await sql(db, `INSERT INTO ville_recrutements(at,candidat,role,bureau,dossier,dossier_at,statut,maj)
    VALUES(?,?,?,?,?,?,?,?)`, at, nom, roleTxt, bureau, JSON.stringify(dossier), at, 'dossier', at).run()
  if (tache != null) await villeEdictTrace(db, tache, par, 'dossier', `Dossier de recrutement ouvert pour ${nom} (${roleTxt}, bureau ${donnees.bureau.label}).`, 1).catch(() => {})
  const row = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', ins.meta.last_row_id).first()
  return { ok: true, recrutement: villeRecrutementView(row), dossier }
}

async function villeRecrutementEntrevue(db, { id, reponses = null, avis = null, par = 'libu_hr', tache = null, at = Date.now() } = {}) {
  const row = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, status: 404, error: 'Dossier de recrutement inconnu : ' + (id ?? '—') }
  if (row.statut !== 'dossier' && row.statut !== 'entrevue') return { ok: false, status: 409, error: `Recrutement déjà ${row.statut} : entrevue impossible.` }
  const dossier = villeRecrutementParse(row.dossier, {}) || {}
  const donnees = await villeRecrutementDossierDonnees(db, row.bureau)
  const questions = [
    { q: `Quel rôle et quelle mission dans le bureau ${donnees.bureau.label} ?`, r: `${row.role} · ${dossier.motif || '—'}` },
    { q: `Quels droits réels les objets actifs de la pièce accordent-ils ?`, r: donnees.outils.length ? donnees.outils.join(', ') : '—' },
    { q: `Quel budget reste-t-il au bureau et quel est le coût de création ?`, r: `${donnees.restant} ₳ restants sur ${donnees.budget} ₳ · création ${donnees.coutAgent} ₳` },
  ]
  if (Array.isArray(reponses) && reponses.length) reponses.forEach((r, i) => { if (questions[i]) questions[i].r = String(r || '—').slice(0, 400) })
  const critereOk = Boolean(donnees.outils.length && donnees.restant >= donnees.coutAgent && String(dossier.motif || '').trim())
  const avisChoisi = ['favorable', 'defavorable', 'reserve'].includes(avis) ? avis : (critereOk ? 'favorable' : 'defavorable')
  const entrevue = {
    at, par, questions, avis: avisChoisi,
    criteres: { outils_piece: donnees.outils.length, budget_suffisant: donnees.restant >= donnees.coutAgent, dossier_complet: Boolean(String(dossier.motif || '').trim()) },
    outils: donnees.outils, budget_restant: donnees.restant, cout_agent: donnees.coutAgent,
  }
  await sql(db, 'UPDATE ville_recrutements SET entrevue=?,entrevue_at=?,statut=?,maj=? WHERE id=?',
    JSON.stringify(entrevue), at, 'entrevue', at, row.id).run()
  if (tache != null) await villeEdictTrace(db, tache, par, 'entrevue', `Entrevue de ${row.candidat} (${row.role}) : avis ${avisChoisi}.`, avisChoisi === 'favorable' ? 1 : 0).catch(() => {})
  const updated = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', row.id).first()
  return { ok: true, recrutement: villeRecrutementView(updated), entrevue }
}

async function villeRecrutementEnregistrerAccepte(db, { candidat, role, bureau, motif = null, par = 'libu_hr', agent, tache = null, at = Date.now(), entrevue = null, dossier = null } = {}) {
  const nom = String(candidat || agent || '').slice(0, 60)
  if (!nom || !bureau) return null
  let donnees = null
  try { donnees = await villeRecrutementDossierDonnees(db, bureau) } catch {}
  const d = dossier || {
    at, par, motif: String(motif || role || '').slice(0, 500), competences: [],
    bureau_label: donnees?.bureau?.label || bureau, outils_piece: donnees?.outils || [],
    budget_restant: donnees?.restant ?? null, cout_agent: donnees?.coutAgent ?? null,
  }
  const e = entrevue || {
    at, par, avis: 'favorable',
    questions: [
      { q: 'Quel rôle et quelle mission ?', r: `${role || '—'} · ${d.motif || '—'}` },
      { q: 'Quels droits réels la pièce accorde-t-elle ?', r: (donnees?.outils || []).length ? donnees.outils.join(', ') : '—' },
    ],
    criteres: { outils_piece: donnees?.outils?.length || 0, dossier_complet: Boolean(d.motif) },
    outils: donnees?.outils || [],
  }
  const ins = await sql(db, `INSERT INTO ville_recrutements(at,candidat,role,bureau,dossier,dossier_at,entrevue,entrevue_at,statut,decide_at,agent,motif,maj)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    at, nom, String(role || 'Agent').slice(0, 120), bureau, JSON.stringify(d), d.at || at,
    JSON.stringify(e), e.at || at, 'accepte', at, agent || null, d.motif || null, at).run()
  if (tache != null) await villeEdictTrace(db, tache, par, 'recrutement', `Recrutement accepté : ${nom} (${role || 'Agent'}) → agent ${agent || '—'}.`, 1).catch(() => {})
  return ins.meta.last_row_id
}

async function villeRecrutementDecider(db, env, { id, decision = 'accepter', par = 'libu_hr', directive = null, nom = null, tache = null, at = Date.now() } = {}) {
  const row = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, status: 404, error: 'Dossier de recrutement inconnu : ' + (id ?? '—') }
  if (row.statut !== 'entrevue') return { ok: false, status: 409, error: `Décision impossible : le recrutement est ${row.statut} (une entrevue est requise avant décision).` }
  const entrevue = villeRecrutementParse(row.entrevue, null)
  const dossier = villeRecrutementParse(row.dossier, null)
  if (decision === 'refuser') {
    const motif = String(directive || 'Candidature refusée après entrevue.').slice(0, 400)
    await sql(db, "UPDATE ville_recrutements SET statut='refuse',decide_at=?,motif=?,maj=? WHERE id=?", at, motif, at, row.id).run()
    const updated = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', row.id).first()
    return { ok: true, recrutement: villeRecrutementView(updated) }
  }
  if (decision !== 'accepter') return { ok: false, status: 400, error: 'Décision inconnue : ' + decision }
  if (!entrevue || entrevue.avis !== 'favorable') return { ok: false, status: 409, error: 'Entrevue non favorable : recrutement refusé.' }
  const created = await villeEdictCreate(db, env, {
    type: 'agent', nom: nom || row.candidat, role: row.role,
    directive: directive || dossier?.motif || row.role, bureau: row.bureau, par: par || 'libu_hr',
    tache: tache ?? null, recrutementId: row.id,
  })
  if (!created.ok) return { ok: false, status: created.status || 409, error: created.message }
  await sql(db, "UPDATE ville_recrutements SET statut='accepte',decide_at=?,agent=?,motif=?,maj=?,entrevue=?,entrevue_at=? WHERE id=?",
    at, created.cible, String(dossier?.motif || 'Recrutement accepté.').slice(0, 400), at,
    JSON.stringify(entrevue), row.entrevue_at || at, row.id).run()
  const updated = await sql(db, 'SELECT * FROM ville_recrutements WHERE id=?', row.id).first()
  await villeAutonomieLog(db, {
    at, acteur: par || 'libu_hr', categorie: 'rh', bureau: row.bureau, action: 'recruter',
    cible: created.cible, cible_label: `${row.candidat} · ${row.role}`, ref_tache: tache ?? null,
    motif: `Recrutement accepté après dossier et entrevue (avis ${entrevue.avis}) : ${row.candidat} rejoint le bureau ${row.bureau} · coût ${created.cout} ₳ · budget restant ${created.budgetRestant} ₳.`,
    declencheur: { recrutement: row.id, candidat: row.candidat, role: row.role, bureau: row.bureau, avis: entrevue.avis, dossier: Boolean(dossier), entrevue: Boolean(entrevue), cout: created.cout, budgetRestant: created.budgetRestant },
    avant: { statut: 'entrevue' }, apres: { statut: 'accepte', agent: created.cible },
    effet: { recrutement: row.id, agent: created.cible, role: row.role, bureau: row.bureau, cout: created.cout, budgetRestant: created.budgetRestant },
  }).catch(() => {})
  return { ok: true, recrutement: villeRecrutementView(updated), agent: created.agent, cout: created.cout, budgetRestant: created.budgetRestant }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeRecrutementTestHooks = {
    villeRecrutementVue, villeRecrutementOuvrirDossier, villeRecrutementEntrevue, villeRecrutementDecider,
  }
}
