import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ECRAN_TABS, ecranView } from '../src/ecran.js'

const read = p => readFileSync(p, 'utf8')
const arch = read('src/archipelago.js')
const ecran = read('src/ecran.js')
const css = read('src/neighborhood.css')
const star = read('src/star.js')
const control = read('src/control.js')
const hud = arch.slice(arch.indexOf('function renderHud'), arch.indexOf('function paintTop'))

test('Chargement à froid · aucun panneau ni dialogue ouvert au chargement', () => {
  // La barre du haut ne contient que le nom, les compteurs réels et l'unique bouton Écran (44 px).
  assert.equal((hud.match(/data-act="ecran"/g) || []).length, 1, 'un seul bouton Écran dans la barre du haut')
  assert.match(hud, /<header class="hudtop">[\s\S]*<\/header>/)
  assert.doesNotMatch(hud, /class="(sheet|sheethead|peek|tabs|pin)"/, 'aucune feuille, barre d’onglets ou étiquette fixe')
  assert.doesNotMatch(hud, /aria-selected|role="tab"|data-tab=|<nav/, 'aucun onglet rendu au chargement')
  assert.match(css, /\.hudtop \.ecranBtn\{[^}]*min-width:44px;min-height:44px/, 'bouton Écran de 44 px')
  // Aucun appel d'ouverture au niveau module : l'écran s'ouvre par clic, fiche ou lien #production.
  assert.doesNotMatch(arch, /^openEcran\(/m)
  assert.doesNotMatch(arch, /^setTimeout\([^\n]*openEcran/m)
  // L'écran unique n'est créé qu'à la demande : ensureEcran() n'est appelé que dans openEcran.
  const open = ecran.slice(ecran.indexOf('export function openEcran'), ecran.lastIndexOf("if (typeof window !== 'undefined') {"))
  assert.match(open, /ensureEcran\(\)/)
  assert.equal((ecran.match(/(?<!function )ensureEcran\(\)/g) || []).length, 1, 'ensureEcran seulement dans openEcran')
  // Aucun ancien dialogue orphelin : #star et #monitor n'entrent dans le DOM qu'à l'ouverture.
  assert.match(star, /if\(!panel\.isConnected\)document\.body\.append\(panel\)/)
  assert.doesNotMatch(star, /^document\.body\.append\(panel\)/m)
  assert.match(control, /if\(!d\.isConnected\)document\.body\.append\(d\)/)
  assert.doesNotMatch(control, /^document\.body\.append\(d\)/m)
  // Les boutons cachés de l'index et la barre caméra sont retirés du DOM au démarrage.
  assert.ok(arch.includes("for(const el of document.querySelectorAll('body > aside, #parler, #desk, #control, #italy, #outlink')) el.remove()"), 'anciens contrôles retirés du DOM')
})

test('Chargement à froid · barre d’onglets du bas, barre verticale fixe et panneau 3D supprimés', () => {
  // Barre d'onglets du bas (Ville, Habitants, Bâtiments, Données, Réglages) : plus de rendu ni de style.
  assert.ok(!/class="tabs"|\.tabs\{|\.tabs /.test(arch + css), 'barre d’onglets du bas supprimée')
  assert.ok(!/data-tab=/.test(hud + ecran), 'aucun onglet d’ancien HUD')
  // Barre verticale fixe de droite (⟳ ◇ + − ⌂) : masquée par CSS et retirée du DOM, plus de boutons câblés.
  assert.match(css, /body>aside\{display:none!important\}/)
  assert.doesNotMatch(css, /aside\{[^}]*position:fixed/)
  assert.doesNotMatch(css, /aside button/)
  assert.doesNotMatch(arch, /\$\('(orbit|plan|plus|minus|home)'\)/, 'plus de boutons caméra fixes câblés')
  assert.doesNotMatch(arch + ecran + css, /id="(orbit|plan|plus|minus|home)"/)
  // Panneau 3D « Écran de la ville · Idle City » : plus de mesh, de texture ni de texte peint dans l'air.
  assert.doesNotMatch(arch + ecran, /airScreen|paintAirScreen|drawEcranPanel|ecranPanelLines|airCanvas|Écran de la ville · Idle City/, 'panneau 3D supprimé')
  // Aucune étiquette flottante fixe au-dessus de la ville au chargement.
  assert.doesNotMatch(arch, /className='pin'|class="pin"/)
})

test('Chargement à froid · aucune largeur fixe > 390 px ne peut déborder sur un écran de 390 px', () => {
  // Barre du haut : une seule colonne flexible minmax(0,1fr) + deux colonnes compactes, jamais 5 colonnes auto.
  assert.match(css, /\.hudtop\{[^}]*grid-template-columns:minmax\(0,1fr\) auto auto/, 'barre du haut compacte')
  assert.match(css, /\.hudtop\{[^}]*max-width:calc\(100vw - 16px\)/)
  assert.match(css, /\.hudtop \.brand\{min-width:0\}/)
  assert.doesNotMatch(css, /grid-template-columns:auto auto 1fr auto auto/)
  // Aucun min-width > 390 px ni largeur fixe > 390 px hors media query de bureau.
  const withoutDesktop = css.replace(/@media\s*\(min-width:\s*\d+px\)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
  assert.ok(!/@media\s*\(min-width:/.test(withoutDesktop), 'toutes les media queries de bureau sont retirées avant contrôle')
  for (const m of withoutDesktop.matchAll(/min-width:\s*(\d+)px/g)) assert.ok(+m[1] <= 390, 'min-width trop grand : ' + m[0])
  for (const m of withoutDesktop.matchAll(/(?<![-\w])width:\s*(\d+)px/g)) assert.ok(+m[1] <= 390, 'width trop grande : ' + m[0])
  // Le canvas est plein écran ; la page ne défile pas horizontalement.
  assert.match(css, /canvas\{position:fixed;inset:0;width:100%;height:100%/)
  assert.match(css, /html,body\{[^}]*overflow:hidden/)
})

test('Chargement à froid · l’écran unique garde ses 7 onglets (Activité en tête, Paramètres en dernier), Production commence par les livraisons, anciens menus fusionnés', () => {
  assert.deepEqual(ECRAN_TABS.map(([id]) => id), ['activite', 'production', 'globe', 'objectifs', 'bureaux', 'decisions', 'parametres'])
  const data = {
    city: {
      deliveries: 3,
      counts: { zones: 2, sources: 5, agents: 7, bureaux: 4, tasks: 1 },
      lastDeliveredAt: '2026-12-28T14:00:00Z',
      themes: [{ key: 'sante', count: 2 }],
      recent: [{ id: 'liv-1', theme: 'sante', zone: { key: 'IT:region:18', label: 'Calabre' }, value: 772, unit: 'pharmacies', agent: { name: 'Cartographe' }, bureau: { label: 'Analyses' }, writtenAt: '2026-12-28T14:00:00Z' }],
    },
    production: { working: { agents: [{ agent: { id: 'a1', name: 'Agent Exécutant' }, status: 'working', action: 'Exécution', detail: 'Compteur d’exécution' }] } },
    organisation: { bureaux: [{ id: 'analyses', label: 'Analyses', building: 'Centre Data', room: 'Analyses' }], personnages: [{ id: 'p1', name: 'Habitant Réel', office: 'analyses', role: 'Analyste' }] },
    personnages: { personnages: [{ id: 'p1', name: 'Habitant Réel', office: 'analyses', role: 'Analyste' }] },
  }
  const prod = ecranView('production', data)
  // La première chose lue dans Production est ce qui est nouveau : les dernières livraisons utiles.
  assert.ok(prod.trimStart().startsWith('<h3 id="ecranDeliveries">'), 'la première chose lue est le titre des livraisons')
  assert.match(prod, /Dernières livraisons utiles/)
  assert.ok(prod.indexOf('Dernières livraisons utiles') < prod.indexOf('Agent Exécutant'), 'les livraisons passent avant les compteurs d’exécution des agents')
  assert.ok(prod.indexOf('Dernières livraisons utiles') < prod.indexOf('<section class="ecranCards">'), 'les livraisons passent avant les compteurs')
  // Informations des anciens menus (Ville, Données, Réglages) fusionnées dans l'écran unique.
  assert.match(prod, /<small>Sources<\/small><b>5<\/b>/, 'compteur Sources (Données) fusionné')
  assert.match(prod, /Réglages de la ville/)
  assert.match(prod, /data-hud-act="pause"/)
  assert.match(prod, /data-hud-act="overview"/)
  // Habitants et bâtiments réels dans l'onglet Bureaux et agents, avec accès « Visiter ».
  const bur = ecranView('bureaux', data)
  assert.match(bur, /Habitant Réel/)
  assert.match(bur, /Bâtiments de la ville/)
  assert.match(bur, /data-visit-bureau="analyses"/)
  // Tous les onglets rendent un état honnête sans données.
  for (const [id] of ECRAN_TABS) {
    const vide = ecranView(id, null)
    assert.ok(vide.length > 50)
    assert.doesNotMatch(vide, /undefined|NaN/)
  }
})
