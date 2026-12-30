import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'

const read = p => readFileSync(p, 'utf8')

test('Vue principale · boutons Écran et Paramètres à 390 px, même écran unique que /ancien, aucune copie', async () => {
  const html = read('index.html')
  assert.ok(html.includes('<link rel="stylesheet" href="/src/neighborhood.css">'), 'les styles du dialogue et des Paramètres sont servis aussi sur /')
  assert.ok(html.indexOf('/src/neighborhood.css') < html.indexOf('/src/truman.css'), 'truman.css garde la priorité visuelle')
  assert.match(html, /<button[^>]*id="trEcran"[^>]*data-act="ecran"[^>]*>Écran<\/button>/, 'bouton Écran dans la barre principale')
  assert.match(html, /<button[^>]*id="trParametres"[^>]*data-act="parametres"[^>]*>Paramètres<\/button>/, 'bouton Paramètres dans la barre principale')
  const css = read('src/truman.css')
  assert.match(css, /\.trIconePrim\{/, 'bouton Écran mis en avant')
  assert.match(css, /\.trIconeParam\{/, 'bouton Paramètres lisible')
  const blocMobile = css.slice(css.indexOf('@media (max-width:400px)'))
  assert.match(blocMobile, /\.trIcone\{[^}]*min-height:44px/, 'zone tactile 44 px conservée à 390 px')

  const truman = read('src/truman.js')
  assert.match(truman, /import \{ openEcran \} from '\.\/ecran\.js'/, 'truman.js importe l’unique écran')
  assert.match(truman, /els\.ecranBtn\?\.addEventListener\('click', \(\) => \{ fermerPanneau\(\); openEcran\(\) \}\)/)
  assert.match(truman, /els\.parametresBtn\?\.addEventListener\('click', \(\) => \{ fermerPanneau\(\); openEcran\('parametres'\) \}\)/)
  assert.ok(!/createElement\('dialog'\)|showModal/.test(truman), 'aucune copie du dialogue dans truman.js')

  const arch = read('src/archipelago.js')
  assert.match(arch, /import \{openEcran,refreshEcran\} from '\.\/ecran\.js'/, '/ancien utilise le même module')
  const ecran = read('src/ecran.js')
  assert.match(ecran, /export function openEcran\(/)
  assert.ok(ecran.includes("['parametres', 'Paramètres']"))
  const consoleJs = read('src/console.js')
  assert.ok(consoleJs.includes("['fournisseurs', 'Fournisseurs et clés']"))
  assert.ok(consoleJs.includes("['modeles', 'Modèles']"))
  assert.ok(consoleJs.includes("['agents', 'Agents']"))
  assert.ok(consoleJs.includes("['gateway', 'Gateway']"))

  const DB = openDB(':memory:')
  const root = await worker.fetch(new Request('https://local/'), { DB })
  assert.equal(root.status, 200)
  const rootHtml = await root.text()
  assert.ok(rootHtml.includes('id="trEcran"'))
  assert.ok(rootHtml.includes('id="trParametres"'))
  assert.ok(rootHtml.includes('/src/neighborhood.css'))
  const moduleEcran = await worker.fetch(new Request('https://local/src/ecran.js'), { DB })
  assert.equal(moduleEcran.status, 200)
  assert.match(await moduleEcran.text(), /export function openEcran\(/)
})
