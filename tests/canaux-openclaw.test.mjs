import test from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../scripts/db.mjs'
import worker from '../dist/server/index.js'
import { piecesOverviewHtml } from '../src/pieces.js'

const reponse = (message, model = 'deepseek/deepseek-v4.1-flash') => Response.json({ model, choices: [{ message: { role: 'assistant', ...message } }] })
const appel = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

function gatewayApi(appels) {
  return async (profile, messages, options = {}) => {
    appels.push({ profile, messages, options })
    const outils = messages.filter(m => m.role === 'tool')
    if (!outils.length) return reponse({ content: '', tool_calls: [appel('api1', 'executer_commande', { commande: 'echo api-ok' })] })
    return reponse({ content: 'API fait : ' + String(outils.at(-1).content || '').split('\n')[0].slice(0, 80) })
  }
}

function fixture(envExtra = {}) {
  const DB = openDB(':memory:')
  const appels = []
  const env = { DB, GATEWAY: gatewayApi(appels), ...envExtra }
  const fetchPath = (path, { method = 'GET', body, headers = {}, targetEnv = env } = {}) => worker.fetch(new Request('https://local' + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), targetEnv)
  const villeGet = async path => {
    const r = await fetchPath('/api/ville' + path)
    return { status: r.status, json: await r.json() }
  }
  const villePost = async (path, body = {}, targetEnv = env) => {
    const r = await fetchPath('/api/ville' + path, { method: 'POST', body, headers: { 'x-city': '1' }, targetEnv })
    return { status: r.status, json: await r.json() }
  }
  return { DB, env, appels, fetchPath, villeGet, villePost }
}

test('Canaux hors app · clé API créée au coffre (empreinte seule), état réel visible, API OpenAI-compatible qui exécute de vrais outils', async () => {
  const f = fixture()
  const avant = await f.villeGet('/openclaw/canaux')
  assert.equal(avant.status, 200)
  assert.equal(avant.json.canaux.find(c => c.code === 'api-openai').etat, 'debranche')
  assert.equal(avant.json.canaux.find(c => c.code === 'webhook').etat, 'debranche')

  const creation = await f.villePost('/openclaw/api/cles', { label: 'Poste de test' })
  assert.equal(creation.status, 200, JSON.stringify(creation.json).slice(0, 300))
  assert.equal(creation.json.ok, true)
  assert.match(creation.json.cle, /^idle_[0-9a-f]{48}$/)
  assert.equal(creation.json.affichee_une_fois, true)
  const cle = creation.json.cle
  // La clé est rangée au coffre : empreinte SHA-256, aucun secret en clair.
  const coffre = f.DB.prepare("SELECT * FROM ville_cles_coffre WHERE fournisseur='idle-city-api'").first()
  assert.ok(coffre && coffre.statut === 'configure' && coffre.porte === undefined)
  const empreinte = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode('idle-city-api:' + cle))
  const attendue = Array.from(new Uint8Array(empreinte), x => x.toString(16).padStart(2, '0')).join('')
  assert.equal(coffre.empreinte, attendue)
  assert.equal(JSON.stringify(coffre).includes(cle), false, 'aucun secret en clair dans le coffre')
  const meta = f.DB.prepare('SELECT * FROM ville_openclaw_api_cles').first()
  assert.equal(meta.label, 'Poste de test')
  assert.equal(JSON.stringify(meta).includes(cle), false, 'aucun secret en clair dans la table des clés')
  const vue = await f.villeGet('/openclaw/api/cles')
  assert.equal(vue.json.configuree, true)
  assert.equal(vue.json.actives, 1)
  assert.equal(JSON.stringify(vue.json).includes(cle), false, 'la clé n’est jamais renvoyée après création')

  const canaux = await f.villeGet('/openclaw/canaux')
  const api = canaux.json.canaux.find(c => c.code === 'api-openai')
  assert.equal(api.etat, 'branche')
  assert.match(api.detail, /POST \/v1\/chat\/completions/)
  assert.match(api.detail, new RegExp(meta.prefix.split('…')[0]))

  // Sans clé ou avec une mauvaise clé : refus OpenAI honnête.
  const sansCle = await f.fetchPath('/v1/chat/completions', { method: 'POST', body: { model: 'idle-city/taizi', messages: [{ role: 'user', content: 'Bonjour' }] } })
  assert.equal(sansCle.status, 401)
  const errSans = await sansCle.json()
  assert.equal(errSans.error.type, 'authentication_error')
  const mauvaise = await f.fetchPath('/v1/chat/completions', { method: 'POST', body: { model: 'idle-city/taizi', messages: [{ role: 'user', content: 'Bonjour' }] }, headers: { authorization: 'Bearer idle_mauvaise' } })
  assert.equal(mauvaise.status, 401)

  // Appel réel : l'agent Taizi exécute un outil réel et répond au format chat.completion.
  const r = await f.fetchPath('/v1/chat/completions', {
    method: 'POST', headers: { authorization: 'Bearer ' + cle },
    body: { model: 'idle-city/taizi', messages: [{ role: 'system', content: 'Réponds court.' }, { role: 'user', content: 'Lance une commande réelle pour vérifier.' }] },
  })
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json().catch(() => null)).slice(0, 400))
  const json = await r.json()
  assert.equal(json.object, 'chat.completion')
  assert.match(json.id, /^chatcmpl-/)
  assert.equal(typeof json.created, 'number')
  assert.match(json.model, /deepseek\/deepseek-v4\.1-flash/)
  assert.equal(json.choices.length, 1)
  assert.equal(json.choices[0].message.role, 'assistant')
  assert.match(json.choices[0].message.content, /API fait : api-ok/)
  assert.equal(json.choices[0].finish_reason, 'stop')
  assert.equal(json.idle_city.ok, true)
  assert.equal(json.idle_city.agent, 'taizi')
  assert.match(json.idle_city.session, /^api-taizi-/)
  assert.equal(json.idle_city.tools.length, 1)
  assert.equal(json.idle_city.tools[0].outil, 'executer_commande')
  assert.equal(json.idle_city.tools[0].ok, true)
  assert.match(json.idle_city.tools[0].resume, /api-ok/)
  assert.ok(json.idle_city.cout > 0)
  assert.ok(f.appels[0].options.tools.some(t => t.function.name === 'executer_commande'), 'les outils réels sont proposés au modèle')
  assert.match(f.appels[0].messages[0].content, /Consigne système : Réponds court\./)
  assert.match(f.appels[0].messages[0].content, /Lance une commande réelle/)
  const etape = f.DB.prepare("SELECT * FROM ville_openclaw_etapes WHERE outil='executer_commande'").first()
  assert.ok(etape && etape.ok === 1 && etape.execution_id && etape.agent === 'taizi')
  const apres = f.DB.prepare('SELECT * FROM ville_openclaw_api_cles WHERE id=?').bind(meta.id).first()
  assert.equal(apres.nb_appels, 1)
  assert.equal(apres.dernier_agent, 'taizi')
  assert.ok(apres.dernier_at > 0)
  const canauxApres = await f.villeGet('/openclaw/canaux')
  const apiApres = canauxApres.json.canaux.find(c => c.code === 'api-openai')
  assert.match(apiApres.detail, /dernier appel .* par taizi/)

  // Continuation de fil : le champ OpenAI `user` garde la même session ; sans user, session neuve.
  const fil1 = await (await f.fetchPath('/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'taizi', user: 'fil-1', messages: [{ role: 'user', content: 'Premier message du fil' }] } })).json()
  const fil2 = await (await f.fetchPath('/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'taizi', user: 'fil-1', messages: [{ role: 'user', content: 'Premier message du fil' }, { role: 'assistant', content: 'Réponse précédente.' }, { role: 'user', content: 'Second message du fil' }] } })).json()
  assert.equal(fil1.idle_city.session, 'api-taizi-fil-1')
  assert.equal(fil2.idle_city.session, 'api-taizi-fil-1')
  assert.notEqual(fil1.idle_city.session, json.idle_city.session)
  assert.ok(f.appels.some(a => /Second message du fil/.test(a.messages[0].content) && /Historique récent/.test(a.messages[0].content) && /Premier message du fil/.test(a.messages[0].content)), 'le fil `user` transmet l’historique réel')
  assert.ok(f.appels.some(a => a.messages[0].content.includes('Réponse précédente.')), 'les tours assistant précédents sont transmis au modèle')

  // Choix de l'agent par le modèle, agent inconnu refusé, route alias /api/ville/openclaw/v1.
  const gongbu = await (await f.fetchPath('/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'idle-city/gongbu', messages: [{ role: 'user', content: 'Vérifie.' }] } })).json()
  assert.equal(gongbu.idle_city.agent, 'gongbu')
  const inconnu = await f.fetchPath('/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'idle-city/robot-inexistant', messages: [{ role: 'user', content: 'Bonjour' }] } })
  assert.equal(inconnu.status, 404)
  assert.equal((await inconnu.json()).error.code, 'model_not_found')
  const alias = await f.fetchPath('/api/ville/openclaw/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'taizi', messages: [{ role: 'user', content: 'Via alias.' }] } })
  assert.equal(alias.status, 200)
  const modeles = await (await f.fetchPath('/v1/models', { headers: { authorization: 'Bearer ' + cle } })).json()
  assert.equal(modeles.object, 'list')
  assert.ok(modeles.data.some(m => m.id === 'idle-city/taizi'))
  assert.ok(modeles.data.some(m => m.id === 'idle-city/gongbu'))
  assert.equal((await f.fetchPath('/v1/models')).status, 401)
  const methode = await f.fetchPath('/v1/chat/completions', { headers: { authorization: 'Bearer ' + cle } })
  assert.equal(methode.status, 405)
  const corpsVide = await f.fetchPath('/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + cle }, body: { model: 'taizi', messages: [] } })
  assert.equal(corpsVide.status, 400)
})

test('Canaux hors app · webhook entrant (jeton au coffre, /hooks/agent et /hooks/wake) et blocage Telegram daté', async () => {
  const f = fixture()
  const vieuxToken = process.env.TELEGRAM_BOT_TOKEN
  const vieuxHook = process.env.OPENCLAW_HOOKS_TOKEN
  const vieuxDeepseek = process.env.DEEPSEEK_API_KEY
  try {
    delete process.env.TELEGRAM_BOT_TOKEN
    delete process.env.OPENCLAW_HOOKS_TOKEN
    delete process.env.DEEPSEEK_API_KEY

    // Sans jeton : webhook débranché et refus 401.
    const avant = await f.villeGet('/openclaw/canaux')
    assert.equal(avant.json.canaux.find(c => c.code === 'webhook').etat, 'debranche')
    const refuse = await f.fetchPath('/hooks/agent', { method: 'POST', body: { message: 'Bonjour' } })
    assert.equal(refuse.status, 401)
    assert.equal((await refuse.json()).ok, false)

    const jetonCre = await f.villePost('/openclaw/webhook/token', {})
    assert.equal(jetonCre.status, 200, JSON.stringify(jetonCre.json).slice(0, 300))
    const jeton = jetonCre.json.jeton
    assert.match(jeton, /^hook_[0-9a-f]{48}$/)
    const coffre = f.DB.prepare("SELECT * FROM ville_cles_coffre WHERE fournisseur='webhook'").first()
    assert.equal(coffre.statut, 'configure')
    assert.equal(JSON.stringify(coffre).includes(jeton), false, 'jeton rangé au coffre par empreinte seule')
    const canal = (await f.villeGet('/openclaw/canaux')).json.canaux.find(c => c.code === 'webhook')
    assert.equal(canal.etat, 'branche')
    assert.match(canal.detail, /POST \/hooks\/agent/)

    // /hooks/agent : l'agent réel exécute ses outils.
    const hook = await f.fetchPath('/hooks/agent', { method: 'POST', headers: { authorization: 'Bearer ' + jeton }, body: { agent: 'gongbu', name: 'Test', message: 'Vérifie via webhook.' } })
    assert.equal(hook.status, 200, JSON.stringify(await hook.clone().json().catch(() => null)).slice(0, 400))
    const hj = await hook.json()
    assert.equal(hj.ok, true)
    assert.equal(hj.agent, 'gongbu')
    assert.match(hj.text, /API fait : api-ok/)
    assert.equal(hj.tools[0].outil, 'executer_commande')
    assert.equal(hj.tools[0].ok, true)
    assert.match(hj.session, /^hook-/)
    assert.ok(hj.execution_id)
    const exec = f.DB.prepare('SELECT * FROM ville_executions WHERE id=?').bind(hj.execution_id).first()
    assert.ok(exec && exec.kind === 'modele' && exec.personnage === 'gongbu' && /webhook \/hooks\/agent/.test(exec.input))
    const apres = (await f.villeGet('/openclaw/canaux')).json.canaux.find(c => c.code === 'webhook')
    assert.equal(apres.dernier_agent, 'gongbu')
    assert.ok(apres.dernier_at > 0)

    // Jeton refusé, jeton en query refusé, en-tête x-openclaw-token accepté.
    assert.equal((await f.fetchPath('/hooks/agent', { method: 'POST', headers: { authorization: 'Bearer hook_faux' }, body: { message: 'x' } })).status, 401)
    assert.equal((await f.fetchPath('/hooks/agent?token=' + jeton, { method: 'POST', body: { message: 'x' } })).status, 401)
    const wake = await f.fetchPath('/hooks/wake', { method: 'POST', headers: { 'x-openclaw-token': jeton }, body: { text: 'Réveille-toi et vérifie la file.' } })
    assert.equal(wake.status, 200)
    const wj = await wake.json()
    assert.equal(wj.ok, true)
    assert.equal(wj.wake, true)
    assert.equal(wj.agent, 'taizi')
    assert.match(f.appels.at(-1).messages[0].content, /Réveil webhook : Réveille-toi/)
    const direct = await f.fetchPath('/api/ville/openclaw/webhook', { method: 'POST', headers: { authorization: 'Bearer ' + jeton }, body: { agent: 'taizi', text: 'Via route ville.' } })
    assert.equal(direct.status, 200)
    assert.equal((await direct.json()).ok, true)

    // Blocages datés : Telegram sans jeton et bassin direction sans DEEPSEEK_API_KEY.
    const b1 = (await f.villeGet('/openclaw/blocages')).json.blocages
    assert.equal(b1.length, 2)
    const tg1 = b1.find(b => b.code === 'telegram')
    const dir1 = b1.find(b => b.code === 'direction')
    assert.ok(tg1 && dir1)
    assert.ok(tg1.at > 0 && dir1.at > 0)
    assert.match(tg1.motif, /Jeton Telegram absent/)
    assert.match(dir1.motif, /DEEPSEEK_API_KEY/)
    assert.match(tg1.date, /^\d{4}-\d{2}-\d{2}T/)
    assert.match(dir1.date, /^\d{4}-\d{2}-\d{2}T/)
    await new Promise(r => setTimeout(r, 15))
    const b2 = (await f.villeGet('/openclaw/blocages')).json.blocages
    assert.equal(b2.find(b => b.code === 'telegram').at, tg1.at, 'la date du blocage est conservée')
    assert.equal(b2.find(b => b.code === 'direction').at, dir1.at, 'la date du blocage direction est conservée')
    assert.ok(b2.find(b => b.code === 'telegram').maj >= tg1.maj)
    const vue1 = (await f.villeGet('/openclaw')).json
    assert.ok(vue1.blocages.some(b => b.code === 'telegram'))
    assert.ok(vue1.blocages.some(b => b.code === 'direction'))
    assert.equal(vue1.webhook.jeton_configure, true)
    assert.equal(vue1.api.configuree, false)

    // Avec un vrai jeton Telegram, seul le blocage Telegram disparaît.
    const envTg = { ...f.env, TELEGRAM_BOT_TOKEN: '123456:JETON-REEL' }
    const b3 = (await f.fetchPath('/api/ville/openclaw/blocages', { targetEnv: envTg })).status
    assert.equal(b3, 200)
    const vueTg = await f.fetchPath('/api/ville/openclaw', { targetEnv: envTg })
    const jsTg = await vueTg.json()
    assert.equal(jsTg.blocages.length, 1)
    assert.equal(jsTg.blocages[0].code, 'direction')
    assert.equal(jsTg.canaux.find(c => c.code === 'telegram' && c.code).code, 'telegram')
    // Avec le jeton Telegram et la clé DeepSeek, plus aucun blocage daté.
    const envTous = { ...envTg, DEEPSEEK_API_KEY: 'sk-test' }
    const jsTous = await (await f.fetchPath('/api/ville/openclaw', { targetEnv: envTous })).json()
    assert.equal(jsTous.blocages.length, 0)
  } finally {
    if (vieuxToken == null) delete process.env.TELEGRAM_BOT_TOKEN
    else process.env.TELEGRAM_BOT_TOKEN = vieuxToken
    if (vieuxHook == null) delete process.env.OPENCLAW_HOOKS_TOKEN
    else process.env.OPENCLAW_HOOKS_TOKEN = vieuxHook
    if (vieuxDeepseek == null) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = vieuxDeepseek
  }
})

test('Canaux hors app · l’écran montre l’API, le webhook, la clé au coffre et le blocage Telegram daté', async () => {
  const f = fixture()
  const vieuxToken = process.env.TELEGRAM_BOT_TOKEN
  const vieuxDeepseek = process.env.DEEPSEEK_API_KEY
  try {
    delete process.env.TELEGRAM_BOT_TOKEN
    delete process.env.DEEPSEEK_API_KEY
    await f.villePost('/openclaw/api/cles', { label: 'Écran' })
    await f.villePost('/openclaw/webhook/token', {})
    const droits = (await f.villeGet('/droits')).json
    const html = piecesOverviewHtml(droits, { items: [], total: 0 })
    assert.match(html, /Hors app · API OpenAI-compatible et webhook/)
    assert.match(html, /data-openclaw-apikey/)
    assert.match(html, /data-openclaw-webhook-token/)
    assert.match(html, /data-openclaw-api-key="1"/)
    assert.match(html, /data-openclaw-blocage="telegram"/)
    assert.match(html, /Blocage daté .*telegram.*Jeton Telegram absent/)
    assert.match(html, /data-openclaw-blocage="direction"/)
    assert.match(html, /data-openclaw-bassin="direction"/)
    assert.match(html, /data-openclaw-bassin="micro"/)
    const canalApi = droits.openclaw.canaux.find(c => c.code === 'api-openai')
    assert.equal(canalApi.etat, 'branche')
    assert.equal(droits.openclaw.api.configuree, true)
    assert.equal(droits.openclaw.webhook.jeton_configure, true)
    const code = await (await f.fetchPath('/src/pieces.js')).text()
    assert.match(code, /data-openclaw-apikey/)
    assert.match(code, /data-openclaw-webhook-token/)
  } finally {
    if (vieuxToken == null) delete process.env.TELEGRAM_BOT_TOKEN
    else process.env.TELEGRAM_BOT_TOKEN = vieuxToken
    if (vieuxDeepseek == null) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = vieuxDeepseek
  }
})
