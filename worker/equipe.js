// Idle City · Équipe — une seule mission propre par agent actif, les doublons sont retirés.
// La revue des agents vit dans la table ville_equipe (migration 0017) : source unique de
// vérité pour le statut, le bureau et la mission de chaque agent. Les agents retirés restent
// en base avec leurs livraisons, tâches et exécutions : aucun lien historique n'est cassé.

function villeEquipeSlug(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mission'
}

async function villeEquipeRows(db) {
  try { return (await sql(db, 'SELECT * FROM ville_equipe ORDER BY CASE statut WHEN \'actif\' THEN 0 ELSE 1 END, bureau, agent').all()).results || [] } catch { return [] }
}

async function villeEquipeMap(db) {
  return new Map((await villeEquipeRows(db)).map(r => [r.agent, r]))
}

function estAgentActif(ch, equipe = null) {
  if (!ch) return false
  const eq = equipe instanceof Map ? equipe.get(ch.id) : equipe
  if (eq) return eq.statut === 'actif'
  return ch.actif !== false && ch.retire !== true
}

async function villeEquipeBureau(db, bureau) {
  const rows = (await villeEquipeRows(db)).filter(r => r.statut === 'actif' && r.bureau === bureau)
  return rows.length === 1 ? rows[0] : null
}

async function villeEquipeCreer(db, { agent, bureau, mission, missionLabel, objectif, motif = null }) {
  const id = String(agent || '').trim()
  const missionCode = villeEquipeSlug(mission || missionLabel || objectif)
  if (!id) return { ok: false, raison: 'agent manquant' }
  if (!bureau) return { ok: false, raison: 'bureau manquant' }
  const existing = await sql(db, 'SELECT * FROM ville_equipe WHERE mission=?', missionCode).first()
  if (existing && existing.agent !== id) return { ok: false, raison: `la mission « ${missionCode} » est déjà portée par ${existing.agent}` }
  const now = Date.now()
  await sql(db, `INSERT INTO ville_equipe(agent,bureau,mission,mission_label,objectif,statut,remplacant,motif,maj) VALUES(?,?,?,?,?,'actif',NULL,?,?)
    ON CONFLICT(agent) DO UPDATE SET bureau=excluded.bureau,mission=excluded.mission,mission_label=excluded.mission_label,
    objectif=excluded.objectif,statut='actif',remplacant=NULL,motif=excluded.motif,maj=excluded.maj`,
    id, String(bureau), missionCode, String(missionLabel || missionCode).slice(0, 160), String(objectif || '').slice(0, 800), motif, now).run()
  return { ok: true, agent: id, mission: missionCode }
}

// Synchronise le statut de l'équipe sur les personnages réels. Appelée par ensureVille :
// un agent retiré garde sa ligne (liens historiques) mais porte actif=false et retire=true.
async function villeEquipeSync(db) {
  const rows = await villeEquipeRows(db)
  if (!rows.length) return null
  const byId = new Map(rows.map(r => [r.agent, r]))
  const chars = await getPersonnages(db)
  for (const ch of chars) {
    const eq = byId.get(ch.id) || null
    const actif = eq?.statut === 'actif'
    const patch = actif
      ? { actif: true, retire: false, retireMotif: null, remplacant: null, mission: eq.mission, missionLabel: eq.mission_label, objectifMission: eq.objectif, bureauMission: eq.bureau }
      : {
        actif: false, retire: true, mission: null, missionLabel: null, objectifMission: null,
        retireMotif: eq?.motif || 'Hors équipe après la revue des agents.', remplacant: eq?.remplacant || null,
      }
    const same = ch.actif === patch.actif && ch.retire === patch.retire && (ch.mission || null) === (patch.mission || null)
      && (ch.retireMotif || null) === (patch.retireMotif || null) && (ch.missionLabel || null) === (patch.missionLabel || null)
      && (ch.remplacant || null) === (patch.remplacant || null)
    if (same) continue
    await setPersonnage(db, ch.id, patch).catch(() => null)
  }
  return rows
}

async function villeEquipeVue(db) {
  const rows = await villeEquipeRows(db)
  const org = villeOrg()
  const bureauLabel = id => org.bureaux.find(b => b.id === id)?.label || id
  const chars = await getPersonnages(db).catch(() => [])
  const nameOf = new Map(chars.map(c => [c.id, c.name || c.id]))
  const view = r => ({
    agent: r.agent, nom: nameOf.get(r.agent) || r.agent, bureau: r.bureau, bureau_label: bureauLabel(r.bureau),
    mission: r.mission, mission_label: r.mission_label, objectif: r.objectif,
    statut: r.statut, actif: r.statut === 'actif', remplacant: r.remplacant || null, motif: r.motif || null,
  })
  const actifs = rows.filter(r => r.statut === 'actif').map(view)
  const retires = rows.filter(r => r.statut !== 'actif').map(view)
  const missions = new Set(actifs.map(r => r.mission))
  return {
    ok: true, at: Date.now(),
    actifs, retires,
    counts: { actifs: actifs.length, retires: retires.length, missionsUniques: missions.size === actifs.length, retiresAvecMission: 0 },
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeEquipeTestHooks = { villeEquipeRows, villeEquipeSync, villeEquipeCreer, villeEquipeVue, villeEquipeBureau }
}
