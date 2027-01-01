// Idle City · Écran Paramètres : fournisseurs et clés, modèles, agents, gateway.
// Tout est lu sur les routes /api/ville/console/* et écrit par des routes réelles.
// Aucune clé n'est jamais réaffichée : le front ne reçoit que des empreintes.
import { DASH, dash, countDash, whenDash, clockDash } from './atelier-model.js'

const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fin = v => typeof v === 'number' && Number.isFinite(v)

export const CONSOLE_SECTIONS = [
  ['fournisseurs', 'Fournisseurs et clés'],
  ['modeles', 'Modèles'],
  ['agents', 'Agents'],
  ['gateway', 'Gateway'],
  ['profil', 'Profil OpenClaw'],
]

export const consoleState = {
  section: 'fournisseurs', editionFournisseur: null, editionAgent: null, parent: null,
  message: '', messageOk: true, busy: false, derniereDonnee: null,
}

const ACTION_LABELS = {
  demarrage: 'Démarrage', redemarrage: 'Redémarrage de la gateway', cle_ajoutee: 'Clé ajoutée au coffre', cle_remplacee: 'Clé remplacée au coffre',
  fournisseur_modifie: 'Fournisseur modifié', fournisseur_supprime: 'Fournisseur supprimé', fournisseur_change: 'Fournisseur primaire changé', fournisseur_essai: 'Fournisseur remis en essai',
  modele_change: 'Choix des modèles enregistré', test_fournisseur: 'Test fournisseur', test_modele: 'Test modèle', cle_tester: 'Test de clé', cle_teste: 'Test de clé',
  rechargement: 'Rechargement de la gateway', mesure_fournisseurs: 'Mesure des fournisseurs', profil_lu: 'Profil OpenClaw lu', profil_ecrit: 'Profil OpenClaw écrit',
  gateway_etat: 'État de la gateway lu', gateway_redemarrer: 'Redémarrage de la gateway', modele_changer: 'Modèle changé', cle_ajouter: 'Ajout de clé', cle_remplacer: 'Remplacement de clé',
  fournisseur_changer: 'Fournisseur primaire changé', fournisseur_essai: 'Fournisseur remis en essai', profil_openclaw_lire: 'Profil OpenClaw lu', profil_openclaw_ecrire: 'Profil OpenClaw écrit',
  agent_droits: 'Droits agent modifiés', ville_tache_supprimer: 'Tâches supprimées',
}
const actionLabel = a => ACTION_LABELS[a] || String(a || '').replaceAll('_', ' ') || DASH

function nomNombre(n) {
  return fin(n) ? n.toLocaleString('fr-FR', { maximumFractionDigits: 6 }) : DASH
}
export function consolePrixTxt(p) {
  if (!p || typeof p !== 'object') return DASH
  const e = p.entree, s = p.sortie, c = p.cache_hit ?? p.cache
  if (e === 0 && s === 0 && (c === 0 || c == null)) return 'gratuit (0 $/M)'
  if (!fin(e) && !fin(s) && !fin(c)) return DASH
  return `entrée ${fin(e) ? nomNombre(e) + ' $/M' : DASH} · sortie ${fin(s) ? nomNombre(s) + ' $/M' : DASH} · cache ${fin(c) ? nomNombre(c) + ' $/M' : DASH}`
}
function usdTxt(n) { return fin(n) ? '$' + n.toLocaleString('fr-FR', { minimumFractionDigits: 6, maximumFractionDigits: 6 }) : DASH }

function sectionsNav(st) {
  return `<nav class="consoleTabs" role="tablist" aria-label="Sections des paramètres">
    ${CONSOLE_SECTIONS.map(([id, label]) => `<button type="button" role="tab" class="consoleTab" data-console-section="${esc(id)}" aria-selected="${st.section === id}" aria-pressed="${st.section === id}">${esc(label)}</button>`).join('')}
  </nav>`
}
function messageHtml(st) {
  if (!st.message) return ''
  return `<p class="consoleMsg ${st.messageOk ? 'ok' : 'ko'}" role="status" data-console-message="${st.messageOk ? 'ok' : 'ko'}">${esc(st.message)}</p>`
}

function fournisseursView(data, st) {
  const m = data?.consoleFournisseurs
  if (!m) return `<p class="ecranEmpty">Lecture des fournisseurs et des clés… — en attente de la réponse serveur.</p>`
  if (m.ok === false) return `<p class="errline">${esc(dash(m.error || 'Fournisseurs indisponibles.'))}</p>`
  const liste = Array.isArray(m.fournisseurs) ? m.fournisseurs : []
  const catalogue = Array.isArray(m.catalogue) ? m.catalogue : []
  const edition = st.editionFournisseur ? liste.find(f => String(f.id) === String(st.editionFournisseur)) : null
  const cartes = liste.map(f => {
    const etat = f.cle_configuree ? 'clé au coffre' : 'clé absente'
    const dernier = f.dernier_test
      ? `Dernier test ${f.dernier_test.ok ? 'réussi' : 'en échec'} · ${whenDash(f.dernier_test.at)}${f.dernier_test.detail ? ' · ' + esc(f.dernier_test.detail) : ''}`
      : 'Jamais testé'
    return `<article class="consoleCard" data-console-fournisseur="${esc(f.id)}">
      <div class="consoleTop"><b>${esc(dash(f.nom))}</b><span class="consoleBadge ${f.type === 'payant' ? 'payant' : 'gratuit'}">${esc(f.type === 'payant' ? 'payant' : 'gratuit')}</span><span class="consoleBadge ${f.cle_configuree ? 'ok' : 'ko'}">${esc(etat)}</span></div>
      <small>${esc(dash(f.base_url))} · modèle ${esc(dash(f.modele))}</small>
      <small>Prix : ${esc(consolePrixTxt(f.prix_usd_par_million_tokens))}</small>
      <small>${f.cle_configuree ? 'Clé rangée au coffre · empreinte ' + esc(dash(f.cle_empreinte)) : 'Aucune clé enregistrée pour ce fournisseur'}</small>
      <small>${dernier}</small>
      <div class="consoleBtns">
        <button type="button" class="consoleBtn" data-console-tester-fournisseur="${esc(f.id)}">Tester</button>
        <button type="button" class="consoleBtn" data-console-editer-fournisseur="${esc(f.id)}">Modifier</button>
        <button type="button" class="consoleBtn danger" data-console-supprimer-fournisseur="${esc(f.id)}">Supprimer</button>
      </div>
    </article>`
  }).join('')
  const optionsCatalogue = `<option value="">Nouveau fournisseur compatible OpenAI</option>` + catalogue.map((c, i) => `<option value="cat-${i}" data-cat-slug="${esc(c.slug || '')}" data-cat-nom="${esc(c.nom)}" data-cat-type="${esc(c.type)}" data-cat-base="${esc(c.base_url || '')}" data-cat-modele="${esc(c.modele || '')}" data-cat-entree="${esc(c.prix_usd_par_million_tokens?.entree ?? '')}" data-cat-sortie="${esc(c.prix_usd_par_million_tokens?.sortie ?? '')}" data-cat-cache="${esc(c.prix_usd_par_million_tokens?.cache_hit ?? '')}">${esc(c.nom)} · ${esc(c.type)}${c.modele ? ' · ' + esc(c.modele) : ''}</option>`).join('')
  const prix = edition?.prix_usd_par_million_tokens || {}
  const form = `<form class="consoleForm" data-console-form="fournisseur" autocomplete="off">
    <h4>${edition ? 'Modifier ' + esc(edition.nom) : 'Ajouter une clé'}</h4>
    ${edition ? `<input type="hidden" name="id" value="${esc(edition.id)}">` : `<input type="hidden" name="slug" value=""><label>Fournisseur connu (facultatif)<select class="consoleInput" name="catalogue" data-console-catalogue>${optionsCatalogue}</select></label>`}
    <label>Nom<input class="consoleInput" name="nom" type="text" maxlength="80" value="${esc(edition?.nom || '')}" placeholder="Nom du fournisseur" required></label>
    <label>Type<select class="consoleInput" name="type"><option value="payant"${edition?.type === 'payant' ? ' selected' : ''}>payant (bassin direction)</option><option value="gratuit"${edition?.type !== 'payant' ? ' selected' : ''}>gratuit (bassin micro)</option></select></label>
    <label>Base URL<input class="consoleInput" name="base_url" type="url" maxlength="500" value="${esc(edition?.base_url || '')}" placeholder="https://exemple.test/v1" required></label>
    <label>Modèle<input class="consoleInput" name="modele" type="text" maxlength="120" value="${esc(edition?.modele || '')}" placeholder="Nom du modèle" required></label>
    <label>Clé (jamais réaffichée ensuite)<input class="consoleInput" name="cle" type="password" maxlength="400" autocomplete="new-password" placeholder="${edition ? 'Laisser vide pour garder la clé actuelle' : 'Collez la clé : rangée chiffrée au coffre'}"${edition ? '' : ' required'}></label>
    <div class="consoleGrid3">
      <label>Prix entrée ($/M)<input class="consoleInput" name="prix_entree" type="number" min="0" step="any" value="${esc(prix.entree ?? '')}" placeholder="0"></label>
      <label>Prix sortie ($/M)<input class="consoleInput" name="prix_sortie" type="number" min="0" step="any" value="${esc(prix.sortie ?? '')}" placeholder="0"></label>
      <label>Prix cache ($/M)<input class="consoleInput" name="prix_cache" type="number" min="0" step="any" value="${esc(prix.cache_hit ?? '')}" placeholder="0"></label>
    </div>
    <div class="consoleBtns">
      <button type="button" class="consoleBtn primary" data-console-enregistrer-fournisseur${st.busy ? ' disabled' : ''}>${edition ? 'Enregistrer les modifications' : 'Enregistrer la clé'}</button>
      ${edition ? `<button type="button" class="consoleBtn" data-console-annuler-edition>Annuler</button>` : ''}
    </div>
  </form>`
  return `<div class="consoleStack" data-console-vue="fournisseurs">
    <p class="ecranMeta">${countDash(liste.length)} fournisseur(s) configuré(s). La clé part au coffre en base et n’est plus jamais affichée. Le serveur démarre sans clé : tout peut être ajouté ici.</p>
    <div class="consoleList">${cartes || `<p class="ecranEmpty">Aucun fournisseur configuré pour le moment.</p>`}</div>
    ${form}
  </div>`
}

function modeleCarte(data, st, bassin) {
  const m = data?.consoleModeles
  const c = m?.[bassin]
  const titre = bassin === 'direction' ? 'Bassin direction (payant)' : 'Bassin micro (gratuits)'
  if (!c) return `<article class="consoleCard" data-console-modele="${bassin}"><h4>${esc(titre)}</h4><p class="ecranEmpty">Lecture du modèle…</p></article>`
  const options = Array.isArray(c.options) ? c.options : []
  const modeleActuel = c.modele_effectif || c.modele || ''
  const etatCle = c.cle_configuree ? 'clé prête' : 'clé absente'
  const optsHtml = options.length
    ? options.map(o => `<option value="${esc(o.id)}" data-modele-option="${esc(o.modele)}"${String(o.id) === String(c.fournisseur_id ?? c.id) ? ' selected' : ''}>${esc(o.nom)} · ${esc(o.modele)} · ${esc(consolePrixTxt(o.prix_usd_par_million_tokens))}</option>`).join('')
    : `<option value="">Aucun fournisseur ${bassin === 'direction' ? 'payant' : 'gratuit'} : ajoutez une clé dans Fournisseurs et clés</option>`
  const rotation = Array.isArray(c.rotation) && c.rotation.length
    ? `<div class="consoleSous"><small>Rotation du bassin micro (ordre réel)</small><ul class="consoleListSimple">${c.rotation.map(r => `<li>${esc(r.nom)} · ${esc(r.modele)} · ${esc(consolePrixTxt(r.prix_usd_par_million_tokens))}</li>`).join('')}</ul></div>`
    : ''
  const edition = st.editionModele === bassin
  return `<article class="consoleCard" data-console-modele="${bassin}">
    <h4>${esc(titre)}</h4>
    <p><b>${esc(c.nom ? c.nom + ' / ' + modeleActuel : 'Aucun fournisseur choisi')}</b></p>
    <small>Prix : ${esc(consolePrixTxt(c.prix_usd_par_million_tokens))}${c.modele_servi ? ' · modèle servi ' + esc(c.modele_servi) : ''}</small>
    <small>État : ${esc(etatCle)} · ${c.enregistre ? 'choix enregistré en base' : 'valeur par défaut'}</small>
    ${rotation}
    <form class="consoleForm" data-console-form="modele-${bassin}">
      <label>Fournisseur<select class="consoleInput" name="fournisseur_id" data-console-modele-fournisseur="${bassin}">${optsHtml}</select></label>
      <label>Modèle<input class="consoleInput" name="modele" type="text" maxlength="120" value="${esc(modeleActuel)}" placeholder="Nom du modèle"></label>
      <div class="consoleBtns">
        <button type="button" class="consoleBtn" data-console-tester-modele="${bassin}"${st.busy ? ' disabled' : ''}>Tester</button>
        <button type="button" class="consoleBtn primary" data-console-enregistrer-modele="${bassin}"${st.busy ? ' disabled' : ''}>Enregistrer le choix</button>
      </div>
    </form>
  </article>`
}

function modelesView(data, st) {
  const m = data?.consoleModeles
  if (!m) return `<p class="ecranEmpty">Lecture des modèles… — en attente de la réponse serveur.</p>`
  if (m.ok === false) return `<p class="errline">${esc(dash(m.error || 'Modèles indisponibles.'))}</p>`
  return `<div class="consoleStack" data-console-vue="modeles">
    <p class="ecranMeta">Le choix est enregistré en base et lu par la gateway à chaud. La direction exige un fournisseur payant, le micro un fournisseur gratuit.</p>
    ${modeleCarte(data, st, 'direction')}
    ${modeleCarte(data, st, 'micro')}
  </div>`
}

function outilsCases(outilsDispo, coches = []) {
  const set = new Set(coches || [])
  if (!outilsDispo.length) return `<small>Aucun outil déclaré par le serveur.</small>`
  return `<div class="consoleOutils">${outilsDispo.map(o => `<label class="consoleCheck"><input type="checkbox" name="outils" value="${esc(o.nom)}"${set.has(o.nom) ? ' checked' : ''}><span>${esc(o.nom)}</span></label>`).join('')}</div>`
}

function permissionCases(dispo, coches = []) {
  const set = new Set(coches || [])
  if (!dispo.length) return `<small>Aucune permission déclarée par le serveur.</small>`
  return `<div class="consoleOutils">${dispo.map(p => `<label class="consoleCheck"><input type="checkbox" name="permissions" value="${esc(p)}"${set.has(p) ? ' checked' : ''}><span>${esc(p)}</span></label>`).join('')}</div>`
}

function agentsView(data, st) {
  const m = data?.consoleAgents
  if (!m) return `<p class="ecranEmpty">Lecture des agents… — en attente de la réponse serveur.</p>`
  if (m.ok === false) return `<p class="errline">${esc(dash(m.error || 'Agents indisponibles.'))}</p>`
  const agents = Array.isArray(m.agents) ? m.agents : []
  const outilsDispo = Array.isArray(m.outils_disponibles) ? m.outils_disponibles : []
  const permissionsDispo = Array.isArray(m.permissions_disponibles) ? m.permissions_disponibles : []
  const edition = st.editionAgent ? agents.find(a => String(a.id) === String(st.editionAgent)) : null
  const parent = st.parent ? agents.find(a => String(a.id) === String(st.parent)) : null
  const c = m.counts || {}
  const cartes = agents.map(a => {
    const actions = [`<button type="button" class="consoleBtn" data-console-configurer-agent="${esc(a.id)}">Configurer</button>`]
    if (a.actif) actions.push(`<button type="button" class="consoleBtn" data-console-arreter-agent="${esc(a.id)}">Arrêter</button>`)
    else actions.push(`<button type="button" class="consoleBtn primary" data-console-relancer-agent="${esc(a.id)}">Relancer</button>`)
    if (a.bassin === 'micro') actions.push(`<button type="button" class="consoleBtn" data-console-promouvoir-agent="${esc(a.id)}">Promouvoir</button>`)
    actions.push(`<button type="button" class="consoleBtn" data-console-sous-agent="${esc(a.id)}">Sous-agent</button>`)
    const budget = a.budget === null || a.budget === undefined ? DASH : countDash(a.budget) + ' ₳'
    const outils = Array.isArray(a.outils) && a.outils.length ? a.outils.join(', ') : 'tous par défaut'
    const permissions = Array.isArray(a.permissions) && a.permissions.length ? a.permissions.join(', ') : 'aucune'
    return `<article class="consoleCard" data-console-agent="${esc(a.id)}">
      <div class="consoleTop"><b>${esc(dash(a.nom))}</b><span class="consoleBadge ${a.bassin === 'direction' ? 'payant' : 'gratuit'}">${esc(a.bassin)}</span><span class="consoleBadge ${a.actif ? 'ok' : 'ko'}">${esc(a.actif ? 'actif' : 'arrêté')}</span>${a.kind === 'sous-agent' ? '<span class="consoleBadge">sous-agent</span>' : ''}</div>
      <small>${esc(dash(a.role))} · ${esc(dash(a.bureau))}${a.parent ? ' · parent ' + esc(a.parent) : ''}</small>
      <small>Modèle : ${esc(a.modele || 'auto')}${a.modele_effectif ? ' · effectif ' + esc(a.modele_effectif) : ''}</small>
      <small>Budget : ${esc(budget)} · dépensé ${esc(countDash(a.depense))} ₳ · outils : ${esc(outils)}</small>
      <small data-console-agent-permissions>Permissions : ${esc(permissions)}</small>
      ${a.retire_motif && !a.actif ? `<small>Motif : ${esc(a.retire_motif)}</small>` : ''}
      <div class="consoleBtns">${actions.join('')}</div>
    </article>`
  }).join('')
  const formCreation = `<form class="consoleForm" data-console-form="agent" autocomplete="off">
    <h4>${parent ? 'Créer un sous-agent pour ' + esc(parent.nom) : 'Créer un agent'}</h4>
    ${parent ? `<input type="hidden" name="parent" value="${esc(parent.id)}">` : ''}
    <label>Nom<input class="consoleInput" name="nom" type="text" maxlength="60" placeholder="${parent ? 'Sous-agent de ' + esc(parent.nom) : 'Nom de l’agent'}"${parent ? '' : ' required'}></label>
    <label>Rôle<input class="consoleInput" name="role" type="text" maxlength="120" placeholder="Analyste, coordinatrice…" required></label>
    <label>Bassin<select class="consoleInput" name="bassin"><option value="micro"${parent ? ' selected' : ''}>micro (gratuit)</option><option value="direction">direction (payant)</option></select></label>
    <label>Modèle (vide = auto, modèle du bassin)<input class="consoleInput" name="modele" type="text" maxlength="80" placeholder="auto"></label>
    <label>Budget (₳)<input class="consoleInput" name="budget" type="number" min="0" step="any" placeholder="sans limite"></label>
    <div class="consoleSous"><small>Outils (aucun coché = tous les outils par défaut)</small>${outilsCases(outilsDispo, [])}</div>
    <div class="consoleSous"><small>Permissions (aucune cochée = chat et mission)</small>${permissionCases(permissionsDispo, ['chat', 'mission'])}</div>
    <div class="consoleBtns">
      <button type="button" class="consoleBtn primary" data-console-creer-agent${st.busy ? ' disabled' : ''}>${parent ? 'Créer le sous-agent' : 'Créer l’agent'}</button>
      ${parent ? `<button type="button" class="consoleBtn" data-console-annuler-sous-agent>Annuler le sous-agent</button>` : ''}
    </div>
  </form>`
  const formEdition = edition ? `<form class="consoleForm" data-console-form="agent-edition" autocomplete="off">
    <h4>Configurer ${esc(edition.nom)}</h4>
    <input type="hidden" name="id" value="${esc(edition.id)}">
    <label>Nom<input class="consoleInput" name="nom" type="text" maxlength="60" value="${esc(edition.nom)}" required></label>
    <label>Rôle<input class="consoleInput" name="role" type="text" maxlength="120" value="${esc(edition.role)}" required></label>
    <label>Bassin<select class="consoleInput" name="bassin"><option value="auto"${!edition.bassin_force ? ' selected' : ''}>auto (selon le rôle)</option><option value="micro"${edition.bassin_force && edition.bassin === 'micro' ? ' selected' : ''}>micro (gratuit)</option><option value="direction"${edition.bassin_force && edition.bassin === 'direction' ? ' selected' : ''}>direction (payant)</option></select></label>
    <label>Modèle (auto = modèle du bassin)<input class="consoleInput" name="modele" type="text" maxlength="80" value="${esc(edition.modele || 'auto')}"></label>
    <label>Budget (₳)<input class="consoleInput" name="budget" type="number" min="0" step="any" value="${edition.budget ?? ''}" placeholder="sans limite"></label>
    <div class="consoleSous"><small>Outils (aucun coché = tous les outils par défaut)</small>${outilsCases(outilsDispo, edition.outils || [])}</div>
    <div class="consoleSous"><small>Permissions</small>${permissionCases(permissionsDispo, edition.permissions || [])}</div>
    <div class="consoleBtns">
      <button type="button" class="consoleBtn primary" data-console-enregistrer-agent-edition${st.busy ? ' disabled' : ''}>Enregistrer la configuration</button>
      <button type="button" class="consoleBtn" data-console-annuler-edition-agent>Annuler</button>
    </div>
  </form>` : ''
  return `<div class="consoleStack" data-console-vue="agents">
    <section class="ecranCards">
      <div class="card"><small>Agents</small><b>${esc(countDash(c.total))}</b></div>
      <div class="card"><small>Actifs</small><b>${esc(countDash(c.actifs))}</b></div>
      <div class="card"><small>Arrêtés</small><b>${esc(countDash(c.arretes))}</b></div>
      <div class="card"><small>Direction</small><b>${esc(countDash(c.direction))}</b></div>
      <div class="card"><small>Micro</small><b>${esc(countDash(c.micro))}</b></div>
    </section>
    <div class="consoleList">${cartes || `<p class="ecranEmpty">Aucun agent enregistré.</p>`}</div>
    ${formEdition}
    ${formCreation}
  </div>`
}

function fmtValeurConsole(v) {
  if (v === null || v === undefined) return ''
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v)) return v.map(fmtValeurConsole).filter(Boolean).join(', ')
  return Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => k + ' : ' + fmtValeurConsole(x)).join(' · ')
}

function gatewayView(data) {
  const g = data?.consoleGateway
  if (!g) return `<p class="ecranEmpty">Lecture de la gateway… — en attente de la réponse serveur.</p>`
  if (g.ok === false) return `<p class="errline">${esc(dash(g.error || 'Gateway indisponible.'))}</p>`
  const d = g.resume?.direction || null
  const m = g.resume?.micro || null
  const dispoInf = g.disponibilite || null
  const consoInf = g.consommation || null
  const fmtJetons = n => Number.isFinite(Number(n)) ? Number(n).toLocaleString('fr-FR') : DASH
  const journal = Array.isArray(g.journal) ? g.journal.slice(0, 20) : []
  const reel = g.openclaw_reel || null
  const etat = g.actif ? 'active' : (g.mode === 'secours' ? 'mode secours (modèle local)' : 'sans fournisseur actif')
  const sonde = reel?.sonde || null
  const errs = Array.isArray(reel?.errors) ? reel.errors : []
  const configLue = reel?.channels?.config_path || reel?.config_cli || null
  const readyz = reel?.readyz ? `${reel.readyz.body_kind || 'corps'} (HTTP ${reel.readyz.http ?? '—'})${reel.readyz.ready === true ? ' prêt' : reel.readyz.ready === false ? ' non prêt' : ''}` : 'non interrogé'
  const reelHtml = reel ? `<article class="consoleCard" data-console-openclaw-reel="${reel.disponible === false ? 'non_verifie' : (reel.ok ? 'verifie' : 'non_pret')}" data-console-openclaw-sonde="${esc(sonde?.type || 'aucune')}">
      <div class="consoleTop"><b>Moteur OpenClaw réel : ${reel.disponible === false ? 'non vérifié' : (reel.ok ? 'vérifié en direct' : 'sonde en échec')}</b><span class="consoleBadge ${reel.ok ? 'ok' : 'ko'}">${esc(reel.version ? dash(reel.version) : 'version indisponible')}</span></div>
      ${reel.disponible === false ? `<small>${esc(dash(reel.raison || 'sonde absente'))}</small>` : `<small>Gateway ${esc(dash(reel.gateway_url))} · /readyz : ${esc(readyz)} · ${esc(countDash(reel.models?.ids?.length ?? 0))} modèle(s)</small>
      <small>Config attendue ${esc(dash(reel.config_path))} · lue par le CLI ${esc(dash(configLue))} · canaux ${esc((reel.channels?.configured || []).join(', ') || 'aucun')} · sonde ${esc(sonde ? `${dash(sonde.type)} ${dash(sonde.endpoint)} HTTP ${sonde.http ?? '—'}` : 'aucune')}${sonde?.note ? ' — ' + esc(sonde.note) : ''}</small>
      <small>Telegram par le gateway : ${reel.telegram ? `${esc(dash(reel.telegram.lifecycle))} · ${reel.telegram.connected ? 'connecté' : 'non connecté'} · ${esc(dash(reel.telegram.mode))} · jeton ${esc(dash(reel.telegram.tokenSource))}` : 'canal absent'} · sondé ${reel.at ? esc(whenDash(reel.at)) : DASH}</small>
      <small>Diagnostic : ${esc(errs.length ? errs.join(' · ') : (reel.version_erreur ? 'version: ' + reel.version_erreur : (reel.ok ? 'aucune erreur de sonde' : 'aucune erreur détaillée')))}</small>`}
    </article>` : `<p class="ecranEmpty">Moteur OpenClaw réel : non vérifié (sonde absente).</p>`
  const outilsControle = Array.isArray(g.outils_controle) ? g.outils_controle : []
  const outilsHtml = `<h4>Outils MCP exposés aux agents</h4>
    <div class="consoleList" data-controle-outils>${outilsControle.map(o => `<article class="consoleJournal" data-controle-outil="${esc(o.nom || o.name || '')}"><div class="consoleTop"><b>${esc(dash(o.nom || o.name))}</b></div><small>${esc(dash(o.description))}</small></article>`).join('') || `<p class="ecranEmpty">Aucun outil de contrôle déclaré.</p>`}</div>`
  const lignesJournal = journal.map(j => `<article class="consoleJournal" data-console-journal="${esc(j.id)}">
    <div class="consoleTop"><b>${esc(actionLabel(j.action))}</b><span class="consoleBadge ${j.ok ? 'ok' : 'ko'}">${esc(j.ok ? 'ok' : 'échec')}</span></div>
    <small>${esc(whenDash(j.at))} · agent ${esc(dash(j.agent || j.auteur))}</small>
    ${j.parametres ? `<small data-console-journal-parametres>Paramètres : ${esc(fmtValeurConsole(j.parametres) || DASH)}</small>` : ''}
    ${j.resultat ? `<small data-console-journal-resultat>Résultat : ${esc(fmtValeurConsole(j.resultat) || DASH)}</small>` : ''}
    ${j.detail ? `<p>${esc(j.detail)}</p>` : ''}
  </article>`).join('')
  return `<div class="consoleStack" data-console-vue="gateway">
    <article class="consoleCard" data-console-gateway-etat>
      <div class="consoleTop"><b>Gateway : ${esc(etat)}</b><span class="consoleBadge ${g.actif ? 'ok' : 'ko'}">génération ${esc(countDash(g.generation))}</span></div>
      <small>Source : ${esc(dash(g.source === 'base' ? 'base (écran Paramètres)' : g.source === 'environnement' ? 'environnement' : 'aucune'))} · dernier rechargement ${esc(g.dernier_rechargement ? whenDash(g.dernier_rechargement) : DASH)}</small>
      <small>Direction : ${d ? `${esc(d.nom)} / ${esc(d.modele)} · ${d.disponible ? 'clé prête' : 'clé absente'} · ${esc(countDash(d.appels))} appel(s) · ${esc(usdTxt(d.cout_usd))}` : DASH}</small>
      <small>Micro : ${m ? `${esc((m.fournisseurs || []).join(' → ') || 'aucun fournisseur')} · ${esc(countDash(m.appels_gratuits))} appel(s) gratuit(s) · ${esc(countDash(m.attentes))} attente(s)${(m.en_repos || []).length ? ' · en repos : ' + esc(m.en_repos.join(', ')) : ''}` : DASH}</small>
      ${dispoInf ? `<small data-console-inference-etat="${dispoInf.aucun_disponible ? 'bloque' : 'ok'}">${dispoInf.aucun_disponible ? 'Aucun fournisseur disponible' : 'Inférence'} · ${esc(dash(dispoInf.message))}${dispoInf.prochain_essai_iso ? ` · prochain essai à ${esc(dispoInf.prochain_essai_heure || dispoInf.prochain_essai_iso.slice(11, 16) + ' UTC')} (${esc(dispoInf.prochain_essai_iso)})` : ''}${(dispoInf.codes || []).length ? ' · codes réels : ' + esc(dispoInf.codes.map(x => `${x.fournisseur} ${(x.codes || []).map(c => `${c.compte || 'principal'} ${c.http != null ? 'HTTP ' + c.http : (c.erreur || 'non mesuré')}`).join('/')}`).join(' · ')) : ''}</small>` : ''}
      ${consoInf ? `<small data-console-inference-consommation>Jetons mesurés : ${esc(fmtJetons(consoInf.jetons_fenetre ?? consoInf.jetons_utilises ?? 0))} / ${esc(fmtJetons(consoInf.budget_jetons ?? 0))} (${esc(Math.round((Number(consoInf.ratio) || 0) * 100))} %) sur ${esc(countDash(consoInf.fenetre_heures ?? 24))} h · ${esc(countDash(consoInf.appels ?? 0))} appel(s)${consoInf.serre ? ' · quota serré (1 appel/cycle)' : ''}${consoInf.intervalle_ms ? ' · intervalle ' + Math.round(consoInf.intervalle_ms / 1000) + ' s' : ''}</small>` : ''}
      <div class="consoleBtns"><button type="button" class="consoleBtn primary" data-console-redemarrer-gateway>Redémarrer la gateway</button></div>
    </article>
    ${reelHtml}
    ${outilsHtml}
    <h4>Journal récent</h4>
    <div class="consoleJournalList">${lignesJournal || `<p class="ecranEmpty">Aucun événement au journal pour le moment.</p>`}</div>
  </div>`
}

function profilView(data) {
  const p = data?.consoleProfil
  if (!p) return `<p class="ecranEmpty">Lecture du profil OpenClaw… — en attente de la réponse serveur.</p>`
  if (p.ok === false) return `<p class="errline" data-console-profil-erreur>${esc(dash(p.error || 'Profil OpenClaw indisponible.'))}</p>`
  const r = p.resume || {}
  const modeles = r.modeles_par_agent && typeof r.modeles_par_agent === 'object' ? r.modeles_par_agent : {}
  const lignesModeles = Object.entries(modeles).map(([id, ref]) => `<li>${esc(id)} · ${esc(dash(ref))}</li>`).join('')
  const sessions = r.sessions ? fmtValeurConsole(r.sessions) : DASH
  const outils = r.outils ? fmtValeurConsole(r.outils) : DASH
  const canaux = Array.isArray(r.canaux) && r.canaux.length ? r.canaux.join(', ') : 'aucun'
  const texte = JSON.stringify(p.config || {}, null, 2)
  return `<div class="consoleStack" data-console-vue="profil">
    <article class="consoleCard" data-controle-profil-resume>
      <div class="consoleTop"><b>Profil OpenClaw</b><span class="consoleBadge ok">${esc(dash(p.config_path))}</span></div>
      <small data-controle-profil-modele>Modèle par défaut : ${esc(dash(r.modele_par_defaut))} · ${esc(countDash(r.agents))} entrée(s) agent</small>
      <small data-controle-profil-sessions>Sessions : ${esc(sessions)}</small>
      <small data-controle-profil-outils>Outils : ${esc(outils)}</small>
      <small data-controle-profil-canaux>Canaux : ${esc(canaux)}</small>
      <small>Modèles par agent : ${esc(lignesModeles ? '' : DASH)}</small>
      ${lignesModeles ? `<ul class="consoleListSimple">${lignesModeles}</ul>` : ''}
    </article>
    <form class="consoleForm" data-console-form="profil" autocomplete="off">
      <h4>Configuration complète (JSON validé avant écriture, sauvegarde horodatée)</h4>
      <textarea class="consoleInput" name="json" rows="18" spellcheck="false" data-console-profil-json>${esc(texte)}</textarea>
      <div class="consoleBtns">
        <button type="button" class="consoleBtn primary" data-console-enregistrer-profil>Enregistrer le profil</button>
      </div>
    </form>
  </div>`
}

export function consoleViewHtml(data, ui = null) {
  const st = { ...consoleState, ...(ui || {}) }
  if (data) consoleState.derniereDonnee = data
  let vue = ''
  if (st.section === 'modeles') vue = modelesView(data, st)
  else if (st.section === 'agents') vue = agentsView(data, st)
  else if (st.section === 'gateway') vue = gatewayView(data)
  else if (st.section === 'profil') vue = profilView(data)
  else vue = fournisseursView(data, st)
  return `${sectionsNav(st)}${messageHtml(st)}${vue}`
}

// ── Actions réelles de l'écran : chaque bouton appelle une route serveur ──
function remonterEcran() {
  const body = typeof document !== 'undefined' ? document.querySelector('#ecranAir #ecranBody') : null
  if (body) body.scrollTop = 0
}
function emit(recharger = false, force = false) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ecran-console-refresh', { detail: { recharger, force } }))
}
function setMsg(text, ok = true, recharger = true) {
  consoleState.message = String(text || '').slice(0, 400)
  consoleState.messageOk = ok
  consoleState.busy = false
  emit(recharger, recharger)
}
async function post(path, body) {
  const r = await fetch('/api/ville/console/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-city': '1' }, body: JSON.stringify(body || {}),
  })
  let j = null
  try { j = await r.json() } catch {}
  if (!r.ok || j?.ok === false) throw Error(j?.error || ('HTTP ' + r.status))
  return j || {}
}
function champ(form, name) {
  const el = form?.querySelector(`[name="${name}"]`)
  return el ? String(el.value ?? '').trim() : ''
}
function coches(form) {
  return [...(form?.querySelectorAll('input[name="outils"]:checked') || [])].map(x => x.value)
}
function permissionsCochees(form) {
  const tous = form?.querySelectorAll ? form.querySelectorAll('input[name="permissions"]') : null
  if (!tous || !tous.length || typeof tous[0]?.checked !== 'boolean') return null
  return [...tous].filter(x => x.checked).map(x => x.value)
}
function trouverAgent(id) {
  const liste = consoleState.derniereDonnee?.consoleAgents?.agents || []
  return liste.find(a => String(a.id) === String(id)) || null
}
async function lancer(fn) {
  if (consoleState.busy) return
  consoleState.busy = true
  try { await fn() } catch (e) { setMsg('Erreur : ' + String(e?.message || e).slice(0, 240), false, true) }
}

async function sauverFournisseur(form) {
  if (!form) return
  const id = champ(form, 'id')
  const cle = champ(form, 'cle')
  if (!id && !cle) { setMsg('Clé requise pour ajouter un fournisseur.', false, false); return }
  const body = {
    nom: champ(form, 'nom'), type: champ(form, 'type'), base_url: champ(form, 'base_url'), modele: champ(form, 'modele'),
    prix_entree: champ(form, 'prix_entree') === '' ? null : Number(champ(form, 'prix_entree')),
    prix_sortie: champ(form, 'prix_sortie') === '' ? null : Number(champ(form, 'prix_sortie')),
    prix_cache: champ(form, 'prix_cache') === '' ? null : Number(champ(form, 'prix_cache')),
  }
  const slug = champ(form, 'slug')
  if (slug) body.slug = slug
  if (cle) body.cle = cle
  if (id) body.id = Number(id)
  await lancer(async () => {
    const chemin = id ? 'fournisseurs/modifier' : 'fournisseurs'
    const j = await post(chemin, body)
    consoleState.editionFournisseur = null
    setMsg(j.message || (id ? 'Fournisseur modifié.' : 'Clé enregistrée au coffre.'), true, true)
  })
}

async function creerAgent(form) {
  if (!form) return
  const parent = champ(form, 'parent')
  const budget = champ(form, 'budget')
  const body = {
    nom: champ(form, 'nom'), role: champ(form, 'role'), bassin: champ(form, 'bassin'), modele: champ(form, 'modele'),
    outils: coches(form), budget: budget === '' ? null : Number(budget),
  }
  const perms = permissionsCochees(form)
  if (perms) body.permissions = perms
  if (parent) { body.parent = parent; if (!body.nom) body.nom = 'Sous-agent de ' + (trouverAgent(parent)?.nom || parent) }
  await lancer(async () => {
    const j = await post(parent ? 'agents/sous-agent' : 'agents/creer', body)
    consoleState.parent = null
    setMsg(j.message || 'Agent créé.', true, true)
  })
}

async function sauverAgentEdition(form) {
  if (!form) return
  const id = champ(form, 'id')
  const budget = champ(form, 'budget')
  const body = {
    id, nom: champ(form, 'nom'), role: champ(form, 'role'), bassin: champ(form, 'bassin'), modele: champ(form, 'modele'),
    outils: coches(form), budget: budget === '' ? null : Number(budget),
  }
  const perms = permissionsCochees(form)
  if (perms) body.permissions = perms
  await lancer(async () => {
    const j = await post('agents/configurer', body)
    consoleState.editionAgent = null
    setMsg(j.message || 'Agent configuré.', true, true)
  })
}

async function testerFournisseur(id) {
  consoleState.section = 'fournisseurs'
  await lancer(async () => {
    const j = await post('fournisseurs/tester', { id: Number(id) })
    const t = j.test || {}
    if (t.ok) setMsg(`Réponse de ${t.fournisseur || 'fournisseur'} : « ${t.reponse || DASH} » (${t.modele || DASH}, ${t.ms ?? DASH} ms).`, true, true)
    else setMsg(`Test en échec : ${t.erreur || 'erreur inconnue'}`, false, true)
  })
}

async function testerModele(form, bassin) {
  const body = { bassin, modele: champ(form, 'modele') }
  const fid = champ(form, 'fournisseur_id')
  if (fid) body.fournisseur_id = Number(fid)
  await lancer(async () => {
    const j = await post('modeles/tester', body)
    const t = j.test || {}
    if (t.ok) setMsg(`Réponse de ${t.fournisseur || 'fournisseur'} (${t.modele || DASH}) : « ${t.reponse || DASH} » en ${t.ms ?? DASH} ms.`, true, true)
    else setMsg(`Test en échec : ${t.erreur || 'erreur inconnue'}`, false, true)
  })
}

async function enregistrerModele(form, bassin) {
  const fid = champ(form, 'fournisseur_id')
  if (!fid) { setMsg('Choisissez d’abord un fournisseur pour ce bassin.', false, false); return }
  await lancer(async () => {
    const j = await post('modeles', { bassin, fournisseur_id: Number(fid), modele: champ(form, 'modele') })
    setMsg(j.message || 'Choix enregistré.', true, true)
  })
}

export function handleConsoleChange(target) {
  const sel = target?.closest?.('[data-console-catalogue]')
  if (sel) {
    const opt = sel.options?.[sel.selectedIndex]
    const form = sel.closest('form')
    if (opt?.dataset?.catNom && form) {
      const set = (name, v) => { const el = form.querySelector(`[name="${name}"]`); if (el) el.value = v || '' }
      set('slug', opt.dataset.catSlug); set('nom', opt.dataset.catNom); set('type', opt.dataset.catType); set('base_url', opt.dataset.catBase); set('modele', opt.dataset.catModele)
      set('prix_entree', opt.dataset.catEntree); set('prix_sortie', opt.dataset.catSortie); set('prix_cache', opt.dataset.catCache)
    }
    return true
  }
  const selModele = target?.closest?.('[data-console-modele-fournisseur]')
  if (selModele) {
    const opt = selModele.options?.[selModele.selectedIndex]
    const form = selModele.closest('form')
    if (form && opt?.dataset?.modeleOption != null) { const input = form.querySelector('[name="modele"]'); if (input) input.value = opt.dataset.modeleOption }
    return true
  }
  return false
}

export function handleConsoleForm(form) {
  const type = form?.dataset?.consoleForm || ''
  if (type === 'fournisseur') { void sauverFournisseur(form); return true }
  if (type === 'agent') { void creerAgent(form); return true }
  if (type === 'agent-edition') { void sauverAgentEdition(form); return true }
  if (type === 'modele-direction') { void enregistrerModele(form, 'direction'); return true }
  if (type === 'modele-micro') { void enregistrerModele(form, 'micro'); return true }
  return false
}

export async function handleConsoleClick(target) {
  if (!target || typeof target.closest !== 'function') return false
  const closest = sel => target.closest(sel)
  const section = closest('[data-console-section]')
  if (section) {
    consoleState.section = section.dataset.consoleSection
    consoleState.editionFournisseur = null; consoleState.editionAgent = null; consoleState.parent = null
    consoleState.message = ''; consoleState.messageOk = true; consoleState.busy = false
    remonterEcran(); emit(false); return true
  }
  const editF = closest('[data-console-editer-fournisseur]')
  if (editF) {
    consoleState.section = 'fournisseurs'; consoleState.editionFournisseur = Number(editF.dataset.consoleEditerFournisseur)
    consoleState.message = ''; consoleState.busy = false; emit(false); return true
  }
  if (closest('[data-console-annuler-edition]')) { consoleState.editionFournisseur = null; consoleState.message = ''; emit(false); return true }
  const supF = closest('[data-console-supprimer-fournisseur]')
  if (supF) {
    const id = Number(supF.dataset.consoleSupprimerFournisseur)
    const f = (consoleState.derniereDonnee?.consoleFournisseurs?.fournisseurs || []).find(x => Number(x.id) === id)
    if (typeof globalThis.confirm === 'function' && !globalThis.confirm(`Supprimer ${f?.nom || 'ce fournisseur'} et sa clé du coffre ?`)) return true
    await lancer(async () => {
      const j = await post('fournisseurs/supprimer', { id })
      if (Number(consoleState.editionFournisseur) === id) consoleState.editionFournisseur = null
      setMsg(j.message || 'Fournisseur supprimé.', true, true)
    })
    return true
  }
  const testF = closest('[data-console-tester-fournisseur]')
  if (testF) { await testerFournisseur(testF.dataset.consoleTesterFournisseur); return true }
  const enrF = closest('[data-console-enregistrer-fournisseur]')
  if (enrF) { await sauverFournisseur(enrF.closest('form')); return true }
  const testM = closest('[data-console-tester-modele]')
  if (testM) { await testerModele(testM.closest('form'), testM.dataset.consoleTesterModele); return true }
  const enrM = closest('[data-console-enregistrer-modele]')
  if (enrM) { await enregistrerModele(enrM.closest('form'), enrM.dataset.consoleEnregistrerModele); return true }
  const creerA = closest('[data-console-creer-agent]')
  if (creerA) { await creerAgent(creerA.closest('form')); return true }
  const confA = closest('[data-console-configurer-agent]')
  if (confA) {
    consoleState.section = 'agents'; consoleState.editionAgent = confA.dataset.consoleConfigurerAgent; consoleState.parent = null
    consoleState.message = ''; consoleState.busy = false; emit(false); return true
  }
  if (closest('[data-console-annuler-edition-agent]')) { consoleState.editionAgent = null; consoleState.message = ''; emit(false); return true }
  if (closest('[data-console-annuler-sous-agent]')) { consoleState.parent = null; consoleState.message = ''; emit(false); return true }
  const enrA = closest('[data-console-enregistrer-agent-edition]')
  if (enrA) { await sauverAgentEdition(enrA.closest('form')); return true }
  for (const [attr, chemin, libelle] of [
    ['data-console-arreter-agent', 'agents/arreter', 'Agent arrêté.'],
    ['data-console-relancer-agent', 'agents/relancer', 'Agent relancé.'],
    ['data-console-promouvoir-agent', 'agents/promouvoir', 'Agent promu en direction.'],
  ]) {
    const b = closest('[' + attr + ']')
    if (b) {
      const id = b.getAttribute(attr)
      await lancer(async () => {
        const j = await post(chemin, { id })
        if (chemin === 'agents/arreter' && String(consoleState.editionAgent) === String(id)) consoleState.editionAgent = null
        setMsg(j.message || libelle, true, true)
      })
      return true
    }
  }
  const sousA = closest('[data-console-sous-agent]')
  if (sousA) {
    consoleState.section = 'agents'; consoleState.parent = sousA.dataset.consoleSousAgent; consoleState.editionAgent = null
    consoleState.message = ''; consoleState.busy = false; emit(false); return true
  }
  const enrProfil = closest('[data-console-enregistrer-profil]')
  if (enrProfil) {
    const form = enrProfil.closest('form')
    const zone = form?.querySelector('[name="json"]')
    const texte = zone ? String(zone.value ?? '') : ''
    await lancer(async () => {
      const j = await post('profil', { json: texte })
      setMsg(j.message || 'Profil OpenClaw écrit.', true, true)
    })
    return true
  }
  if (closest('[data-console-redemarrer-gateway]')) {
    await lancer(async () => {
      const j = await post('gateway/redemarrer', {})
      setMsg((j.message || 'Gateway redémarrée.') + (j.generation ? ' (génération ' + j.generation + ')' : ''), true, true)
    })
    return true
  }
  return false
}
