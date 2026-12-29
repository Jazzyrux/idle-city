// Idle City · OUTBOX persistée par bureau : de vrais fichiers livrés par les agents.
// Chaque fichier est écrit sur disque et indexé en base avec son nom, sa taille, son
// type, son empreinte SHA-256, sa date, l'agent, la tâche, la zone et la mesure source.

async function villeOutboxRoot() {
  const path = await import('node:path')
  const env = globalThis.process?.env || {}
  if (env.IDLE_OUTBOX_DIR) return env.IDLE_OUTBOX_DIR
  if (env.IDLE_ATLAS_DIR) return path.join(env.IDLE_ATLAS_DIR, 'outbox')
  if (env.ATLAS_DATA_ROOT) return path.join(env.ATLAS_DATA_ROOT, 'outbox')
  return path.join(await villeRoot(), 'data', 'outbox')
}

function villeOutboxSafeName(nom) {
  const base = String(nom || 'livrable').replace(/\\/g, '/').split('/').pop() || 'livrable'
  const clean = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120)
  return clean || 'livrable'
}
function villeOutboxType(nom, type) {
  if (type) return String(type)
  const n = String(nom || '').toLowerCase()
  if (n.endsWith('.json')) return 'application/json'
  if (n.endsWith('.md')) return 'text/markdown; charset=utf-8'
  if (n.endsWith('.csv')) return 'text/csv; charset=utf-8'
  if (n.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (n.endsWith('.html')) return 'text/html; charset=utf-8'
  if (n.endsWith('.pdf')) return 'application/pdf'
  return 'application/octet-stream'
}
function villeOutboxRowView(r) {
  if (!r) return null
  const parse = (v, f) => { try { return v ? JSON.parse(v) : f } catch { return f } }
  return {
    id: r.id, bureau: r.bureau, nom: r.nom, fichier: r.fichier, taille: r.taille, type: r.type,
    empreinte: r.empreinte, at: r.at, agent: r.agent, agent_nom: r.agent_nom || r.agent,
    tache: r.tache, zone: parse(r.zone, null), mesure: parse(r.mesure, null), source: parse(r.source, null),
    livraison_id: r.livraison_id || null, output_id: r.output_id ?? null, run_id: r.run_id || null,
    url: '/api/ville/outbox/fichier?id=' + r.id,
    download_url: '/api/ville/outbox/fichier?id=' + r.id + '&download=1',
  }
}

async function villeOutboxDeposer(db, data = {}) {
  const fs = await villeFs()
  const path = await import('node:path')
  const bureau = String(data.bureau || 'mairie').trim() || 'mairie'
  const nom = villeOutboxSafeName(data.nom || 'livrable.txt')
  const binaire = data.contenu instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(data.contenu))
  const contenu = binaire ? data.contenu : (typeof data.contenu === 'string' ? data.contenu : String(data.contenu ?? ''))
  const root = await villeOutboxRoot()
  const dir = path.join(root, villeDroitsSlug(bureau))
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, nom)
  // Anti-doublon disque : quand le fichier source est déjà écrit sur le même volume
  // (livraison ATLAS), l'OUTBOX en partage l'inode au lieu d'en recopier tout le contenu.
  // La réécriture atomique d'une livraison remplace son inode sans toucher celui de l'OUTBOX.
  let lie = false
  if (typeof data.lien === 'string' && data.lien && path.resolve(data.lien) !== path.resolve(file)) {
    try {
      const tmp = file + '.tmp-' + Math.random().toString(36).slice(2)
      try { fs.unlinkSync(file) } catch {}
      fs.linkSync(data.lien, tmp)
      fs.renameSync(tmp, file)
      lie = true
    } catch { lie = false }
  }
  if (!lie) {
    const tmp = file + '.tmp-' + Math.random().toString(36).slice(2)
    fs.writeFileSync(tmp, contenu)
    fs.renameSync(tmp, file)
  }
  const bytes = binaire ? contenu.length : Buffer.byteLength(contenu, 'utf8')
  const empreinte = binaire
    ? (await import('node:crypto')).createHash('sha256').update(contenu).digest('hex')
    : await workHash(contenu)
  const type = villeOutboxType(nom, data.type)
  const at = Number.isFinite(data.at) ? data.at : Date.now()
  const fichier = villeDroitsSlug(bureau) + '/' + nom
  const sourceId = data.sourceId || (data.livraisonId ? 'livraison:' + data.livraisonId : data.runId ? 'run:' + data.runId : 'fichier:' + fichier)
  const zone = data.zone != null ? autonomieJsonSafe(data.zone) : null
  const mesure = data.mesure != null ? autonomieJsonSafe(data.mesure) : null
  const source = data.source != null ? autonomieJsonSafe(data.source) : null
  const existing = await sql(db, 'SELECT * FROM ville_outbox WHERE source_id=?', sourceId).first()
  if (existing) {
    await sql(db, `UPDATE ville_outbox SET bureau=?,nom=?,fichier=?,taille=?,type=?,empreinte=?,at=?,agent=?,agent_nom=?,
      tache=?,zone=?,mesure=?,source=?,livraison_id=?,output_id=?,run_id=? WHERE id=?`,
      bureau, nom, fichier, bytes, type, empreinte, at, data.agent || null, data.agentNom || data.agent || null,
      data.tache ?? null, zone, mesure, source, data.livraisonId || null, data.outputId ?? null, data.runId || null, existing.id).run()
    return { ...villeOutboxRowView({ ...existing, bureau, nom, fichier, taille: bytes, type, empreinte, at, agent: data.agent || null, agent_nom: data.agentNom || data.agent || null, tache: data.tache ?? null, zone, mesure, source, livraison_id: data.livraisonId || null, output_id: data.outputId ?? null, run_id: data.runId || null }), remplace: true }
  }
  const ins = await sql(db, `INSERT INTO ville_outbox(bureau,nom,fichier,source_id,taille,type,empreinte,at,agent,agent_nom,tache,zone,mesure,source,livraison_id,output_id,run_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    bureau, nom, fichier, sourceId, bytes, type, empreinte, at, data.agent || null, data.agentNom || data.agent || null,
    data.tache ?? null, zone, mesure, source, data.livraisonId || null, data.outputId ?? null, data.runId || null).run()
  const row = await sql(db, 'SELECT * FROM ville_outbox WHERE id=?', ins.meta.last_row_id).first()
  return villeOutboxRowView(row)
}

async function villeOutboxRows(db, bureau = '') {
  return bureau
    ? (await sql(db, 'SELECT * FROM ville_outbox WHERE bureau=? ORDER BY at DESC, id DESC LIMIT 100', bureau).all()).results || []
    : (await sql(db, 'SELECT * FROM ville_outbox ORDER BY at DESC, id DESC LIMIT 200').all()).results || []
}

async function villeOutboxView(db, { bureau = '', limit = 60 } = {}) {
  const org = villeOrg()
  const rows = await villeOutboxRows(db, bureau)
  const fs = await villeFs()
  const path = await import('node:path')
  const root = await villeOutboxRoot()
  const bureauLabels = new Map(org.bureaux.map(b => [b.id, b.label]))
  const items = rows.slice(0, limit).map(r => {
    const view = villeOutboxRowView(r)
    let existe = false
    try { existe = fs.existsSync(path.join(root, r.fichier)) } catch {}
    return { ...view, bureau_label: bureauLabels.get(r.bureau) || r.bureau, existe }
  })
  const bureaux = org.bureaux.map(b => {
    const all = rows.filter(r => r.bureau === b.id)
    return { id: b.id, label: b.label, building: b.building, room: b.room, fichiers: all.length, taille: all.reduce((n, r) => n + (Number(r.taille) || 0), 0), dernierAt: all[0]?.at || null }
  })
  for (const id of [...new Set(rows.map(r => r.bureau))]) if (!bureaux.some(b => b.id === id)) bureaux.push({ id, label: id, fichiers: rows.filter(r => r.bureau === id).length })
  return { ok: true, at: Date.now(), bureau: bureau || null, total: rows.length, items, bureaux, racine: 'outbox' }
}

async function villeOutboxResponse(db, url) {
  const f = await villeOutboxFile(db, url.searchParams.get('id'))
  if (!f.ok) return Response.json({ ok: false, error: f.error }, { status: f.status || 404, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  const download = url.searchParams.get('download') === '1'
  const safe = String(f.row.nom || 'fichier').replace(/[^A-Za-z0-9._-]+/g, '-')
  return new Response(f.contenu, {
    status: 200,
    headers: {
      'content-type': f.row.type || 'application/octet-stream',
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${safe}"`,
      'x-outbox-sha256': f.row.empreinte || '',
      'cache-control': 'no-store',
    },
  })
}

async function villeOutboxFile(db, id) {
  const row = await sql(db, 'SELECT * FROM ville_outbox WHERE id=?', Number(id)).first()
  if (!row) return { ok: false, status: 404, error: 'Fichier OUTBOX inconnu ou absent.' }
  const fs = await villeFs()
  const path = await import('node:path')
  const root = path.resolve(await villeOutboxRoot())
  const full = path.resolve(root, row.fichier)
  if (!full.startsWith(root + path.sep)) return { ok: false, status: 403, error: 'Chemin OUTBOX hors de la racine.' }
  let contenu
  try { contenu = fs.readFileSync(full, 'utf8') } catch { return { ok: false, status: 410, error: 'Le fichier OUTBOX n’est plus présent sur le disque : ' + row.fichier } }
  return { ok: true, row: villeOutboxRowView(row), contenu }
}

if (typeof globalThis !== 'undefined') {
  globalThis.__villeOutboxTestHooks = { villeOutboxDeposer, villeOutboxView, villeOutboxFile }
}
