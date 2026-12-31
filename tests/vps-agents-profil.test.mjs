import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import { agentsProfil } from '../scripts/vps.mjs'

const cfg = {
  bassins: {
    direction: { agents: ['taizi'], roles: ['maire'], inclure_chefs: true },
    micro: { kinds: ['robot', 'sous-agent'] },
  },
}

test('VPS · agentsProfil lit la base réelle, le bassin de chaque agent et son fournisseur primaire', async () => {
  const DB = openDB(':memory:')
  await DB.prepare('CREATE TABLE IF NOT EXISTS ville_inference_agents_primaires (agent TEXT PRIMARY KEY, fournisseur TEXT NOT NULL, modele TEXT, maj INTEGER NOT NULL)').run()
  const ajouter = (id, data, model = 'auto') => DB.prepare('INSERT OR REPLACE INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)')
    .bind(id, JSON.stringify(data), 'ready', model, Date.now(), Date.now()).run()
  await ajouter('taizi', { role: 'Maire', chef: true })
  await ajouter('nadia', { role: 'Analyste', model: 'auto', outils: ['lire_fichier', 'gateway_etat', 3, null] })
  await ajouter('robot-1', { role: 'Agent', kind: 'robot', model: 'auto' })
  await DB.prepare('INSERT INTO ville_inference_agents_primaires(agent,fournisseur,modele,maj) VALUES(?,?,?,?)')
    .bind('nadia', 'sandtest', 'sand-x', Date.now()).run()

  const liste = await agentsProfil(DB, cfg)
  assert.deepEqual(liste.find(a => a.id === 'taizi'), { id: 'taizi', bassin: 'direction', fournisseur: null })
  assert.deepEqual(liste.find(a => a.id === 'nadia'), {
    id: 'nadia', bassin: 'micro', fournisseur: 'sandtest', modele: 'sand-x', outils: ['lire_fichier', 'gateway_etat'],
  })
  assert.deepEqual(liste.find(a => a.id === 'robot-1'), { id: 'robot-1', bassin: 'micro', fournisseur: null })
})

test('VPS · agentsProfil ajoute taizi en direction quand la base ne le contient pas', async () => {
  const DB = openDB(':memory:')
  await DB.prepare('CREATE TABLE IF NOT EXISTS ville_inference_agents_primaires (agent TEXT PRIMARY KEY, fournisseur TEXT NOT NULL, modele TEXT, maj INTEGER NOT NULL)').run()
  await DB.prepare('INSERT OR REPLACE INTO ville_personnages(id,data,status,model,created,updated) VALUES(?,?,?,?,?,?)').bind('nadia', JSON.stringify({ role: 'Analyste' }), 'ready', 'auto', Date.now(), Date.now()).run()
  await DB.prepare('INSERT INTO ville_inference_agents_primaires(agent,fournisseur,modele,maj) VALUES(?,?,?,?)').bind('nadia', 'deepseek', 'ds-x', Date.now()).run()
  await DB.prepare('CREATE TABLE IF NOT EXISTS ville_inference_fournisseurs (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, base_url TEXT NOT NULL, modele TEXT NOT NULL, type TEXT NOT NULL DEFAULT \'gratuit\', prix_entree REAL, prix_sortie REAL, prix_cache REAL, cooldown_seconds INTEGER NOT NULL DEFAULT 60, actif INTEGER NOT NULL DEFAULT 1, dernier_test_ok INTEGER, dernier_test_at INTEGER, dernier_test_detail TEXT, at INTEGER NOT NULL, maj INTEGER NOT NULL)').run()
  await DB.prepare('INSERT INTO ville_inference_fournisseurs(slug,nom,base_url,modele,type,cooldown_seconds,actif,at,maj) VALUES(?,?,?,?,?,?,?,?,?)').bind('deepseek', 'DeepSeek', 'https://api.deepseek.com', 'deepseek-flash', 'payant', 60, 1, Date.now(), Date.now()).run()
  const liste = await agentsProfil(DB, cfg)
  assert.deepEqual(liste.find(a => a.id === 'nadia'), { id: 'nadia', bassin: 'micro', fournisseur: null })
  assert.deepEqual(liste.find(a => a.id === 'taizi'), { id: 'taizi', bassin: 'direction', fournisseur: null })
})
