import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../scripts/preuve-autonomie.mjs', import.meta.url))

function runProof(args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: process.cwd(), env: { ...process.env } })
    let stdout = '', stderr = '', done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      child.kill('SIGKILL')
      reject(new Error('preuve-autonomie bloquée\nstdout:\n' + stdout + '\nstderr:\n' + stderr))
    }, timeoutMs)
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('error', e => { clearTimeout(timer); if (!done) { done = true; reject(e) } })
    child.on('close', code => {
      clearTimeout(timer)
      if (done) return
      done = true
      resolve({ code, stdout, stderr })
    })
  })
}

async function withMock(handler, fn) {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

const promotion = {
  id: 1, at: Date.now(), at_iso: new Date().toISOString(), acteur: 'libu_hr', acteur_nom: 'Libu HR',
  categorie: 'rh', bureau: 'source', action: 'promouvoir', action_label: 'Promotion', cible: 'hubu', cible_label: 'Hubu',
  motif: 'Promu grade 2 → 3 · 1 succès, 1 livraison, 3015 XP', statut: 'appliquee',
  declencheur: { xp: 3015, moyenneBureau: 1090.6, xpPromotionAvant: 3014, gradeAvant: 2, gradeApres: 3, succes: 1, echecs: 0, livraisons: 1 },
  effet: { agent: 'hubu', grade: 3, xp: 3015 },
}

test('Preuve autonome · un échec (attentes humaines > 0) sort avec un code non nul et un succès avec 0', async () => {
  let posted = 0
  let mode = 'fail'
  const handler = (req, res) => {
    const url = new URL(req.url, 'http://mock')
    res.setHeader('content-type', 'application/json')
    if (req.method === 'GET' && url.pathname === '/api/ville/edict/autonomie') {
      const isAfter = posted > 0
      const decisions = isAfter ? [promotion] : []
      res.end(JSON.stringify({
        ok: true,
        counts: { decisions: decisions.length, recrutements: 0, promotions: decisions.length },
        decisions,
        besoins: { agents: 21, plafondAgents: 48, robots: 0, plafondRobots: 8, zonesEnAttente: 0, mesuresEnAttente: 0, missionsSansAgent: 0, tachesBloquees: 2, fileEnAttente: 0, profilsInutilises: 0, bureaux: [] },
        attentes: mode === 'fail'
          ? { total: 3, humaine: 3, automatique: 0, categories: { escalades_ouvertes: { n: 3, humaine: 3, raisons: ['3 escalades ouvertes'] } }, items: [] }
          : { total: 0, humaine: 0, automatique: 0, categories: {}, items: [] },
      }))
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/ville/edict/cycle') {
      posted++
      res.end(JSON.stringify({ ok: true }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ ok: false, error: 'route inconnue' }))
  }
  await withMock(handler, async base => {
    // Échec réel : 3 attentes humaines encore ouvertes → code non nul garanti.
    const echec = await runProof(['--url', base, '--sans-cycle'])
    assert.equal(echec.code, 1, 'échec → code 1\nstdout:\n' + echec.stdout + '\nstderr:\n' + echec.stderr)
    assert.match(echec.stderr, /Preuve NON confirmée/)
    assert.match(echec.stderr, /3 tâche\(s\) attendent encore une action humaine/)
    // Échec après cycle exécuté : toujours code non nul, jamais 0.
    const echecCycle = await runProof(['--url', base, '--cycles', '1'])
    assert.equal(echecCycle.code, 1, 'échec après cycle → code 1')
    assert.match(echecCycle.stderr, /3 tâche\(s\) attendent encore une action humaine/)

    // Succès complet : promotion lisible, chaîne OK, attentes humaines 0 → code 0.
    mode = 'ok'
    posted = 0
    const succes = await runProof(['--url', base, '--cycles', '1'])
    assert.equal(succes.code, 0, 'succès → code 0\nstdout:\n' + succes.stdout + '\nstderr:\n' + succes.stderr)
    assert.match(succes.stdout, /Preuve confirmée/)
    assert.match(succes.stdout, /Code retour preuve : 0/)
    assert.match(succes.stdout, /Diagnostic recrutement/)
  })
})
