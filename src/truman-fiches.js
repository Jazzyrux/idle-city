// STARNET City · fiches HTML (agent réel, bâtiment, mission, PNJ, tram) et panneaux des trois plans.
// Règle : aucune réussite non confirmée ; état inconnu = « inconnu » ; les trois plans sont étiquetés.

export const esc = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function fmtDate(ts) {
  if (!ts) return 'inconnu'
  try { return new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return 'inconnu' }
}
export function fmtHHMM(sec) {
  if (sec == null || !Number.isFinite(Number(sec))) return 'inconnu'
  const s = ((Number(sec) % 86400) + 86400) % 86400
  return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0')
}
export const fmtNb = n => (n == null || !Number.isFinite(Number(n))) ? 'inconnu' : Number(n).toLocaleString('fr-FR')
export const fmtCout = n => (n == null || !Number.isFinite(Number(n))) ? 'inconnu' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ₳'
export const fmtPrix = n => (n == null || !Number.isFinite(Number(n))) ? 'inconnu' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₳'

export const NATURE = {
  reel: { label: 'RÉEL', titre: 'Donnée lue dans la base du serveur' },
  simule: { label: 'SIMULÉ', titre: 'Monde inventé en code, déterministe, sans IA' },
  representation: { label: 'REPRÉSENTATION', titre: 'Avatar et position au siège : mise en scène d’une activité réelle' },
}
export const badgeNature = n => `<span class="trBadge trBadge-${esc(n)}" title="${esc(NATURE[n]?.titre || '')}">${esc(NATURE[n]?.label || 'INCONNU')}</span>`

const barre = pct => `<div class="trBarre" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`

function tete(titre, sous, nature, extra = '') {
  return `<header class="trFicheTete"><div><h2>${esc(titre)}</h2>${sous ? `<p class="trFicheSous">${esc(sous)}</p>` : ''}</div><div class="trFicheBadges">${nature ? badgeNature(nature) : ''}${extra}<button type="button" class="trX" data-agir="fermer" aria-label="Fermer la fiche">✕</button></div></header>`
}
function lignes(paires) {
  return `<dl class="trDl">${paires.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`
}

// ── Fiche agent réel ────────────────────────────────────────────────────────
export function ficheAgent(a, snap) {
  if (!a) return `<div class="trFiche"><p>Agent inconnu (absent de la base).</p><button type="button" data-agir="fermer">Fermer</button></div>`
  const ex = a.executions || {}
  const d = a.derniereExecution
  const cout = ex.coutLignes > 0 ? fmtCout(ex.cout) : 'inconnu'
  const missionLiee = d ? (d.budgetBloque ? ' · plafond de budget atteint' : '') : ''
  return `<article class="trFiche" data-fiche="agent:${esc(a.id)}">
    ${tete(a.nom, `${a.role || 'Agent'} · ${a.bureauLabel || 'Direction'}`, 'reel', a.represente ? '<span class="trBadge trBadge-rep">REPRÉSENTÉ AU SIÈGE</span>' : '<span class="trBadge trBadge-off">NON REPRÉSENTÉ</span>')}
    <div class="trFicheCorps">
      <section class="trBloc">
        <h3>Statut réel</h3>
        ${lignes([
          ['Statut', `<span class="trStatut trSt-${esc(a.statut)}">${esc(a.statutLabel || 'inconnu')}</span>`],
          ['Détail', esc(a.statutDetail || 'inconnu')],
          ['Modèle', esc(a.modele || 'inconnu')],
          ['Base', `ville_personnages.status = ${esc(a.statutBase || '—')}`],
        ])}
      </section>
      <section class="trBloc">
        <h3>Exécutions réelles (ville_executions)</h3>
        <div class="trKpis4">
          <div><b>${fmtNb(ex.total)}</b><span>total</span></div>
          <div><b class="ok">${fmtNb(ex.ok)}</b><span>réussies</span></div>
          <div><b class="${ex.echec ? 'ko' : ''}">${fmtNb(ex.echec)}</b><span>en échec</span></div>
          <div><b>${esc(cout)}</b><span>coût observé</span></div>
        </div>
        ${ex.coutLignes > 0 ? '' : '<p class="trMuted">Aucun coût enregistré en base pour cet agent : le coût observé reste inconnu.</p>'}
        ${d ? `<div class="trPreuve">
          <p><strong>Dernière exécution n°${esc(d.id)}</strong> · ${esc(d.kind || '—')} · outil ${esc(d.tool || '—')} · <span class="${d.ok ? 'ok' : 'ko'}">${d.ok ? 'réussie (confirmée en base)' : 'en échec'}</span>${missionLiee}</p>
          <p class="trMuted">${esc(fmtDate(d.at))} · ${d.ms != null ? esc(d.ms) + ' ms' : 'durée inconnue'} · coût ${d.cout != null ? esc(fmtCout(d.cout)) : 'non renseigné'}</p>
          ${d.sortie ? `<pre class="trSortie">${esc(String(d.sortie).slice(0, 420))}</pre>` : '<p class="trMuted">Sortie non enregistrée : à vérifier dans l’outbox.</p>'}
        </div>` : '<p class="trMuted">Aucune exécution enregistrée pour cet agent.</p>'}
      </section>
      <section class="trBloc">
        <h3>${badgeNature('simule')} Travail réel payé dans le jeu</h3>
        ${lignes([
          ['Salaires simulés reçus', `${esc(fmtPrix(a.salaireSimule?.total ?? 0))} · ${fmtNb(a.salaireSimule?.versements ?? 0)} versement(s)`],
          ['Règle', 'chaque exécution réelle réussie verse un salaire simulé (pont réel → économie du jeu), tracé en base avec le modèle utilisé'],
        ])}
        ${(() => {
          const paie = (snap?.reel?.pont?.derniers || []).filter(x => x.agent === a.id).slice(0, 4)
          return paie.length ? `<ul class="trListe">${paie.map(p => `<li><small>${esc(fmtDate(p.at))} · n°${esc(p.execution_id ?? '—')} · modèle ${esc(p.modele || 'non tracé')}</small> ${esc(fmtPrix(p.montant))}</li>`).join('')}</ul>` : '<p class="trMuted">Aucun versement de salaire simulé enregistré pour cet agent.</p>'
        })()}
      </section>
      <section class="trBloc">
        <h3>Travail en cours et livrables</h3>
        ${lignes([
          ['Tâche active', a.tacheActive ? esc(a.tacheActive) : 'aucune tâche en cours en base'],
          ['Outbox', `${fmtNb(a.outbox?.total)} fichier(s)${a.outbox?.dernierAt ? ' · dernier ' + esc(fmtDate(a.outbox.dernierAt)) : ''}`],
          ['Preuve', `execution la plus récente : ${d ? 'n°' + esc(d.id) : 'inconnue'}`],
        ])}
      </section>
      <section class="trBloc trBlocRep">
        <h3>${badgeNature('representation')} Au siège</h3>
        ${lignes([
          ['Pièce', esc(a.pieceLabel || 'inconnu') + (a.place != null ? ` · place ${a.place + 1}` : '')],
          ['Activité représentée', esc(a.activiteRepresentee || 'inconnu')],
        ])}
        <p class="trMuted">${esc(a.libelle || 'Position et apparence = représentation ; activité = réelle.')}</p>
      </section>
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="parler" data-agent="${esc(a.id)}">Parler à ${esc(a.nom)}</button>
        <button type="button" class="trBtn" data-agir="entrer" data-batiment="starnet">Aller au siège</button>
        <button type="button" class="trBtn" data-agir="journal" data-acteur="${esc(a.id)}">Journal de l’agent</button>
      </div>
    </div>
  </article>`
}

// ── Fiche bâtiment ──────────────────────────────────────────────────────────
export function ficheBatiment(b, snap) {
  if (!b) return `<div class="trFiche"><p>Bâtiment inconnu.</p></div>`
  const nature = ['cafe', 'terrain', 'station', 'depot'].includes(b.type) ? 'simule' : (b.type === 'siege' || b.type === 'logement') ? null : 'simule'
  let extra = ''
  if (b.id === 'starnet') {
    const agents = (snap?.reel?.agents || []).filter(a => a.represente)
    extra = `<section class="trBloc"><h3>Agents réels représentés (${agents.length})</h3>
      <p class="trMuted">Un clic ouvre la fiche réelle avec la preuve d’exécution. Le siège mêle donc ${badgeNature('reel')} et ${badgeNature('representation')}.</p>
      <ul class="trListe">${agents.map(a => `<li><button type="button" class="trLien" data-fiche="agent:${esc(a.id)}"><i class="trPt trSt-${esc(a.statut)}"></i>${esc(a.nom)} <small>${esc(a.pieceLabel)} · ${esc(a.role || '')}</small></button></li>`).join('') || '<li class="trMuted">Aucun agent représenté (base vide ou tous retirés).</li>'}</ul>
      <p class="trMuted">KPI réels : ${fmtNb(snap?.reel?.kpis?.executions)} exécution(s) en base · ${fmtNb(snap?.reel?.kpis?.outbox)} fichier(s) outbox · ${fmtNb(snap?.reel?.kpis?.livraisons)} livraison(s).</p>
    </section>`
  } else if (b.id === 'cafe' && snap?.cafe) {
    const c = snap.cafe
    const pct = Math.round(100 * c.stock / Math.max(1, c.stockMax))
    extra = `<section class="trBloc">
      <h3>${badgeNature('simule')} Service du café</h3>
      <p class="${c.ouvert ? 'trOk' : 'trKo'}"><strong>${c.ouvert ? 'Ouvert' : 'Fermé (simulé)'}</strong> · ${esc(c.horaires)} · ${esc(c.cuisinier)}</p>
      <p>Stock : <strong>${fmtNb(c.stock)} / ${fmtNb(c.stockMax)}</strong> repas</p>${barre(pct)}
      ${lignes([
        ['File d’attente', `${fmtNb(c.file)} client(s)`],
        ['Repas servis', fmtNb(c.servis)],
        ['Commandes en attente', fmtNb(c.attentes)],
        ['Revenus virtuels', `${esc(fmtPrix(c.revenus))} (jamais d’argent réel)`],
        ['Prix du repas', esc(fmtPrix(c.prix))],
        ['Réapprovisionnement', `dans ${Math.max(0, Math.round(c.reapproDansSec || 0))} s simulées · +12 repas max si stock ≤ 10`],
        ['Plat', esc(c.plat)],
      ])}
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="cafe.commander" ${c.ouvert ? '' : 'disabled'}>Commander un repas (−4,50 ₳ virtuel)</button>
        ${b.interieur ? `<button type="button" class="trBtn" data-agir="entrer" data-batiment="cafe">Entrer dans le café</button>` : ''}
      </div>
      ${c.ouvert ? '' : '<p class="trMuted">Café fermé : la commande est impossible jusqu’à 07:00 simulées.</p>'}
    </section>`
  } else if (b.id === 'terrain' && snap?.chantier) {
    const ch = snap.chantier
    const bloque = ch.statut === 'disponible' && ch.reseau < ch.reseauRequis
    extra = `<section class="trBloc">
      <h3>${badgeNature('simule')} Chantier · Annexe STARNET</h3>
      ${lignes([
        ['Statut', `<strong>${esc(ch.statut === 'livre' ? 'livré' : ch.statut === 'en_cours' ? 'en cours' : bloque ? 'bloqué' : 'disponible')}</strong>${ch.statut === 'disponible' && !bloque && ch.budget < ch.cout ? ' (budget insuffisant)' : ''}`],
        ['Phase', ch.statut === 'livre' ? 'Annexe STARNET ouverte' : `${ch.phaseCourante || 0} / ${(ch.phases || []).length} · ${esc(ch.phaseLabel || '')}`],
        ['Budget virtuel', `${esc(fmtCout(ch.budget))} (simulé)`],
        ['Coût du chantier', esc(fmtCout(ch.cout))],
        ['Réseau d’énergie', `${fmtNb(ch.reseau)} % · ${fmtNb(ch.reseauRequis)} % requis`],
        ['Extension réseau', `${esc(fmtCout(ch.extensionCout))} → ${fmtNb(70)} %`],
        ['Ouvrier', esc(ch.ouvrier || 'Théo (simulé)')],
        ['Capacité ajoutée', ch.capaciteAjoutee ? '+12 postes simulés (une seule fois)' : '0 pour l’instant'],
        ['Cause du blocage', esc(ch.raison || 'aucune')],
      ])}
      ${ch.statut === 'en_cours' ? barre(Math.round(100 * (ch.progression || 0))) : ''}
      <div class="trFicheActions">
        ${ch.reseau < ch.reseauRequis && ch.statut !== 'livre' ? `<button type="button" class="trBtn trBtnPrim" data-agir="reseau.etendre">Étendre le réseau (−${esc(fmtCout(ch.extensionCout))})</button>` : ''}
        ${ch.statut === 'disponible' ? `<button type="button" class="trBtn ${ch.reseau >= ch.reseauRequis ? 'trBtnPrim' : ''}" data-agir="chantier.lancer">Lancer le chantier (−${esc(fmtCout(ch.cout))})</button>` : ''}
      </div>
      <p class="trMuted">Phases de 30 s simulées : terrassement, structure, raccordement, finitions. Le lancement échoue avec une cause lisible si le réseau ou le budget est insuffisant.</p>
    </section>`
  } else if (b.id === 'station' && snap?.tram) {
    const t = snap.tram, e = t.etat
    extra = `<section class="trBloc"><h3>${badgeNature('simule')} Tram T1 en direct</h3>
      ${lignes([
        ['Service', esc(t.horaires)],
        ['Conductrice', esc(t.conductrice)],
        ['État', e.enService ? (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`) : 'hors service (nuit simulée)'],
        ['Voyageurs', `${fmtNb(e.passagers)} / ${fmtNb(t.capacite)} · ${fmtNb(e.refuses)} refusé(s) cumulé(s)`],
        ['Arrêts', t.arrets.map(a => esc(a.nom)).join(' · ')],
        ['Vitesse', `${fmtNb(t.vitesse)} m/s · arrêt ${fmtNb(t.dwell)} s`],
      ])}
      <button type="button" class="trBtn" data-fiche="tram:T1">Fiche du tram</button>
    </section>`
  } else if (b.id === 'immeuble' && snap?.npcs) {
    const res = snap.npcs.filter(n => n.interieur === 'immeuble')
    extra = `<section class="trBloc"><h3>${badgeNature('simule')} Résidents à l’intérieur</h3>
      <ul class="trListe">${res.map(n => `<li><button type="button" class="trLien" data-fiche="npc:${esc(n.id)}">${esc(n.nom)} <small>${esc(n.activite)}</small></button></li>`).join('') || '<li class="trMuted">Aucun résident à la maison en ce moment.</li>'}</ul>
      <p class="trMuted">Appartement visitable au rez-de-chaussée. Aucune donnée personnelle réelle.</p>
      <button type="button" class="trBtn" data-agir="entrer" data-batiment="immeuble">Entrer dans l’immeuble</button>
    </section>`
  } else if ((b.id === 'depot' || b.id === 'boutique') && snap) {
    const npcsLieu = snap.npcs.filter(n => n.lieu?.id === b.id || (b.id === 'boutique' && n.interieur === 'boutique'))
    extra = `<section class="trBloc"><h3>${badgeNature('simule')} En ce moment</h3>
      ${npcsLieu.length ? `<ul class="trListe">${npcsLieu.map(n => `<li><button type="button" class="trLien" data-fiche="npc:${esc(n.id)}">${esc(n.nom)} <small>${esc(n.activite)}</small></button></li>`).join('')}</ul>` : '<p class="trMuted">Personne sur place selon la simulation.</p>'}
      <p class="trMuted">Intérieur non ouvert dans cette phase (Phases 0 et 1).</p>
    </section>`
  }
  if (nature === null) extra += `<p class="trMuted trMixte">Fiche mixte : ${badgeNature('reel')} pour les données, ${badgeNature('simule')} pour le bâtiment, ${badgeNature('representation')} pour les avatars.</p>`
  return `<article class="trFiche" data-fiche="batiment:${esc(b.id)}">
    ${tete(b.nom, b.fonction || b.type, nature, `<span class="trBadge trBadge-${esc(b.type)}">${esc(String(b.type || '').toUpperCase())}</span>`)}
    <div class="trFicheCorps">
      ${extra}
      <section class="trBloc">
        <h3>Informations</h3>
        ${lignes([
          ['Description', esc(b.description || 'inconnue')],
          ['Horaires', esc(b.horaires || 'inconnus')],
          ['Capacité', esc(b.capacite || 'inconnue')],
          ['Propriétaire', esc(b.proprietaire || 'inconnu')],
          ['Activité', esc(b.activite || 'inconnue')],
        ])}
      </section>
      <div class="trFicheActions">
        ${b.interieur ? `<button type="button" class="trBtn trBtnPrim" data-agir="entrer" data-batiment="${esc(b.id)}">Entrer</button>` : ''}
        ${b.interieur ? '' : `<button type="button" class="trBtn" data-agir="fermer">Fermer</button>`}
      </div>
    </div>
  </article>`
}

// ── Fiche PNJ simulé ────────────────────────────────────────────────────────
export function ficheNpc(n, snap) {
  if (!n) return `<div class="trFiche"><p>PNJ inconnu.</p></div>`
  const suivi = snap?.__suivi?.type === 'npc' && snap.__suivi.id === n.id
  return `<article class="trFiche" data-fiche="npc:${esc(n.id)}">
    ${tete(`${n.nom} · ${n.metier || 'PNJ'}`, 'Habitant simulé du quartier 1', 'simule')}
    <div class="trFicheCorps">
      <section class="trBloc">
        <h3>Activité maintenant</h3>
        ${lignes([
          ['Activité', `<strong>${esc(n.activite || 'inconnue')}</strong>`],
          ['Destination', esc(n.dest || n.lieu?.label || 'inconnue')],
          ['Lieu', esc(n.lieu?.label || 'inconnu')],
          ['Position', n.interieur ? `dans ${esc(n.interieur === 'starnet' ? 'le siège STARNET' : n.interieur === 'cafe' ? 'le café Le Comptoir' : n.interieur === 'immeuble' ? 'l’immeuble Les Verrières' : n.interieur === 'boutique' ? 'la Maison Lumen' : n.interieur)}` : n.visible ? `en extérieur (${Math.round(n.x)}, ${Math.round(n.z)})` : 'non visible'],
          ['Horaire simulé', esc(snap?.horloge?.simTexte || 'inconnu')],
        ])}
      </section>
      <section class="trBloc">
        <h3>Horaires de la journée (simulés)</h3>
        <ul class="trHoraire">${(n.horaire || []).map(h => `<li><b>${esc(h.debut)}–${esc(h.fin)}</b> ${esc(h.activite)}</li>`).join('') || '<li class="trMuted">Horaire inconnu.</li>'}</ul>
      </section>
      <p class="trMuted">PNJ 100 % déterministe : horaires, trajets et paroles sont calculés en code, sans appel d’IA. Aucun chiffre de réussite réelle ici.</p>
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="suivre" data-type="npc" data-id="${esc(n.id)}">${suivi ? 'Arrêter le suivi' : 'Suivre en caméra'}</button>
        ${n.interieur ? `<button type="button" class="trBtn" data-agir="entrer" data-batiment="${esc(n.interieur === 'boutique' ? 'boutique' : n.interieur)}">Aller à l’intérieur</button>` : ''}
      </div>
    </div>
  </article>`
}

// ── Fiche mission réelle ────────────────────────────────────────────────────
export function ficheMission(m, snap) {
  if (!m) return `<div class="trFiche"><p>Mission inconnue (absente de la base).</p></div>`
  const p = m.progression || { fait: 0, total: 0, pct: 0 }
  const agent = m.agent ? (snap?.reel?.agents || []).find(a => a.id === m.agent) : null
  return `<article class="trFiche" data-fiche="mission:${esc(m.id)}">
    ${tete(m.titre || 'Mission', `${m.sourceLabel || m.source || 'Base'} · bureau ${m.bureau || '—'}`, 'reel')}
    <div class="trFicheCorps">
      <section class="trBloc">
        <h3>État réel</h3>
        ${lignes([
          ['État en base', `<strong>${esc(m.etatLabel || m.etat || 'inconnu')}</strong>`],
          ['Statut confirmé', esc(m.statutReel || 'à vérifier')],
          ['Agent', agent ? `<button type="button" class="trLien" data-fiche="agent:${esc(agent.id)}">${esc(agent.nom)}</button>` : esc(m.agent || '—')],
          ['Créée', esc(fmtDate(m.cree))],
          ['Mise à jour', esc(fmtDate(m.maj))],
        ])}
        ${p.total > 0 ? `<p>Avancement : <strong>${fmtNb(p.fait)} / ${fmtNb(p.total)}</strong> (${fmtNb(p.pct)} %)</p>${barre(p.pct)}` : '<p class="trMuted">Avancement inconnu (aucune tâche détaillée en base).</p>'}
      </section>
      ${(m.taches || []).length ? `<section class="trBloc"><h3>Tâches liées</h3><ul class="trListe">${m.taches.map(t => `<li>${esc(t.titre)} <small>${esc(t.etatLabel || t.etat || 'état inconnu')}</small></li>`).join('')}</ul></section>` : ''}
      <section class="trBloc">
        <h3>Preuves</h3>
        ${lignes([
          ['Livrables', `${fmtNb(m.preuves?.count)} ${esc(m.preuves?.libelle || '')}`],
          ['Rapport', m.rapport ? `<span class="trSortie">${esc(m.rapport)}</span>` : 'aucun rapport enregistré'],
        ])}
        <p class="trMuted">Une réussite n’est affichée que si la base la confirme (état terminé / livré). Sinon : en cours, bloquée ou à vérifier.</p>
      </section>
    </div>
  </article>`
}

// ── Fiche tram ──────────────────────────────────────────────────────────────
export function ficheTram(t, snap) {
  if (!t) return `<div class="trFiche"><p>Tram inconnu.</p></div>`
  const e = t.etat || {}
  const suivi = snap?.__suivi?.type === 'tram'
  return `<article class="trFiche" data-fiche="tram:T1">
    ${tete(t.nom || 'Tram T1', `Ligne ${t.ligne || 'T1'} · quartier 1`, 'simule')}
    <div class="trFicheCorps">
      <section class="trBloc">
        <h3>État en direct (déterministe)</h3>
        ${lignes([
          ['Service', esc(t.horaires || 'inconnu')],
          ['Conductrice', esc(t.conductrice || 'Lina (simulée)')],
          ['Position', e.enService ? (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`) : 'hors service (nuit simulée)'],
          ['Passagers', `${fmtNb(e.passagers)} / ${fmtNb(t.capacite)} · ${fmtNb(e.refuses)} refusé(s) cumulé(s)`],
          ['Vitesse', `${fmtNb(t.vitesse)} m/s · arrêt en station ${fmtNb(t.dwell)} s`],
        ])}
      </section>
      <section class="trBloc"><h3>Arrêts</h3><ul class="trListe">${(t.arrets || []).map(a => `<li>${esc(a.nom)} <small>s=${esc(a.s)} · x=${esc(Math.round(a.x))}</small></li>`).join('')}</ul></section>
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="suivre" data-type="tram" data-id="T1">${suivi ? 'Arrêter le suivi' : 'Suivre le tram en caméra'}</button>
        <button type="button" class="trBtn" data-agir="fermer">Fermer</button>
      </div>
    </div>
  </article>`
}

// ── Panneaux : réel, simulé, représentation, journal, aide ─────────────────
function kpi(label, valeur, note = '') {
  return `<div class="trKpi"><b>${valeur}</b><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`
}

export function panneauReel(snap) {
  const r = snap?.reel
  if (!r) return '<p class="trMuted">Données réelles indisponibles : état inconnu.</p>'
  const k = r.kpis || {}
  const th = k.tachesHierarchie || {}
  const te = k.tachesEdict || {}
  const somme = o => Object.values(o || {}).reduce((a, b) => a + Number(b || 0), 0)
  const detailTh = Object.entries(th).map(([e, n]) => `${e} ${n}`).join(' · ') || 'inconnu'
  const detailTe = Object.entries(te).map(([e, n]) => `${e} ${n}`).join(' · ') || 'inconnu'
  const nomDe = id => (r.agents || []).find(a => a.id === id)?.nom || id
  return `<section class="trBloc">
      <p class="trNote">${badgeNature('reel')} Tout ici est lu dans la base du serveur. Aucun chiffre n’est inventé. Source : <code>${esc(r.source || 'inconnue')}</code> · relevé ${esc(fmtDate(r.at))}.</p>
      <div class="trKpis">
        ${kpi('agents en base', fmtNb(k.agents), `${fmtNb(k.agentsRepresentes)} représenté(s) au siège`)}
        ${kpi('exécutions', fmtNb(k.executions), `${fmtNb(k.executionsOk)} réussies · ${fmtNb(k.executionsEchec)} en échec`)}
        ${kpi('coût observé', k.coutLignes ? fmtCout(k.coutObserve) : 'inconnu', k.coutLignes ? `${fmtNb(k.coutLignes)} ligne(s) avec coût` : 'aucun coût renseigné en base')}
        ${kpi('outbox', fmtNb(k.outbox), 'fichiers livrés en base')}
        ${kpi('livraisons', fmtNb(k.livraisons), 'ATLAS rattachées')}
        ${kpi('tâches hiérarchie', fmtNb(somme(th)), detailTh)}
        ${kpi('tâches Édict', fmtNb(somme(te)), detailTe)}
      </div>
    </section>
    <section class="trBloc">
      <h3>Agents du siège (${(r.agents || []).length})</h3>
      <ul class="trListe">${(r.agents || []).map(a => `<li><button type="button" class="trLien" data-fiche="agent:${esc(a.id)}">
        <i class="trPt trSt-${esc(a.statut)}"></i>${esc(a.nom)} <small>${esc(a.role || '')} · ${esc(a.statutLabel || 'inconnu')} · ${a.represente ? esc(a.pieceLabel || 'représenté') : (a.statut === 'hors_service' ? 'hors service (retiré en base)' : 'non représenté')}</small></button></li>`).join('')}
      </ul>
    </section>
    <section class="trBloc">
      <h3>Dernières exécutions réelles</h3>
      ${(r.dernieresExecutions || []).length ? `<ul class="trListe trExecs">${r.dernieresExecutions.map(e => `<li>
        <span class="${e.ok ? 'ok' : 'ko'}">${e.ok ? 'réussie' : 'en échec'}</span> · <strong>${esc(nomDe(e.personnage))}</strong> · ${esc(e.tool || e.kind || '—')} · ${esc(fmtDate(e.at))} · ${e.ms != null ? esc(e.ms) + ' ms' : 'durée inconnue'} · ${e.cout != null ? esc(fmtCout(e.cout)) : 'coût non renseigné'} <small>n°${esc(e.id)}${e.budgetBloque ? ' · plafond atteint' : ''}</small>
      </li>`).join('')}</ul>` : '<p class="trMuted">Aucune exécution en base (ou lecture impossible) : état inconnu.</p>'}
    </section>
    <section class="trBloc">
      <h3>Missions réelles (${(r.missions || []).length})</h3>
      ${(r.missions || []).length ? `<ul class="trListe">${r.missions.map(m => `<li><button type="button" class="trLien" data-fiche="mission:${esc(m.id)}">${esc(m.titre || 'Sans titre')} <small>${esc(m.sourceLabel)} · ${esc(m.etatLabel || 'inconnu')} · ${esc(m.statutReel || 'à vérifier')}</small></button></li>`).join('')}</ul>` : '<p class="trMuted">Aucune mission lisible en base : état inconnu.</p>'}
    </section>
    <section class="trBloc">
      <h3>Pont réel → économie du jeu (${badgeNature('simule')})</h3>
      <p class="trMuted">Chaque exécution réelle réussie est facturée en monnaie simulée et verse un salaire simulé à l'agent et à son bureau. Ce salaire augmente leur enveloppe budgétaire de la journée simulée.</p>
      <div class="trKpis">
        ${kpi('exécutions payées', fmtNb(r.pont?.executionsPayees), 'travail réel confirmé')}
        ${kpi('salaires simulés versés', fmtPrix(r.pont?.salairesVerses ?? 0), 'monnaie simulée, jamais réelle')}
      </div>
      ${(r.pont?.derniers || []).length ? `<ul class="trListe trExecs">${r.pont.derniers.slice(0, 8).map(p => `<li><strong>${esc(nomDe(p.agent))}</strong> · ${esc(fmtPrix(p.montant))} · exécution n°${esc(p.execution_id ?? '—')} · modèle ${esc(p.modele || 'non tracé')} · <small>${esc(fmtDate(p.at))}</small></li>`).join('')}</ul>` : '<p class="trMuted">Aucun salaire simulé versé pour l’instant : les prochaines exécutions réussies seront payées.</p>'}
    </section>
    ${r.outbox?.dernier ? `<section class="trBloc"><h3>Dernier fichier outbox</h3><p>${esc(r.outbox.dernier.nom)} · agent ${esc(r.outbox.dernier.nomAgent || r.outbox.dernier.agent || 'inconnu')} · ${esc(fmtDate(r.outbox.dernier.at))}</p></section>` : ''}`
}

export function panneauSimule(snap) {
  const c = snap?.cafe, ch = snap?.chantier, t = snap?.tram
  if (!c || !ch || !t) return '<p class="trMuted">Simulation indisponible : état inconnu.</p>'
  const e = t.etat || {}
  return `<section class="trBloc">
      <p class="trNote">${badgeNature('simule')} Monde inventé en code et calculé côté serveur, sans aucun appel d’IA. Tourne même navigateur fermé.</p>
      ${lignes([
        ['Horloge', esc(snap.horloge?.simTexte || 'inconnu') + ' · ' + esc(snap.horloge?.ratio || '')],
        ['Météo', esc(snap.horloge?.meteo?.libelle || 'inconnue') + ` · ${fmtNb(snap.horloge?.meteo?.temperature)} °C (simulé)`],
      ])}
    </section>
    <section class="trBloc">
      <h3>${esc(c.nom || 'Café Le Comptoir')}</h3>
      <p class="${c.ouvert ? 'trOk' : 'trKo'}"><strong>${c.ouvert ? 'Ouvert' : 'Fermé'}</strong> · ${esc(c.horaires)}</p>
      ${lignes([
        ['Stock', `${fmtNb(c.stock)} / ${fmtNb(c.stockMax)} repas`],
        ['File', `${fmtNb(c.file)} client(s)`],
        ['Servis', `${fmtNb(c.servis)} repas · ${fmtNb(c.attentes)} attente(s)`],
        ['Revenus virtuels', esc(fmtPrix(c.revenus))],
        ['Prix', esc(fmtPrix(c.prix))],
        ['Réappro', `dans ${Math.round(c.reapproDansSec || 0)} s simulées`],
      ])}
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="cafe.commander" ${c.ouvert ? '' : 'disabled'}>Commander (−4,50 ₳ virtuel)</button>
        <button type="button" class="trBtn" data-fiche="batiment:cafe">Fiche du café</button>
      </div>
    </section>
    <section class="trBloc">
      <h3>Chantier · Annexe STARNET</h3>
      ${lignes([
        ['Statut', esc(ch.statut || 'inconnu') + (ch.raison ? ` · ${esc(ch.raison)}` : '')],
        ['Phase', esc(ch.phaseLabel || 'inconnue')],
        ['Budget virtuel', esc(fmtCout(ch.budget))],
        ['Réseau', `${fmtNb(ch.reseau)} % / ${fmtNb(ch.reseauRequis)} % requis`],
      ])}
      ${ch.statut === 'en_cours' ? barre(Math.round(100 * (ch.progression || 0))) : ''}
      <div class="trFicheActions">
        ${ch.reseau < ch.reseauRequis && ch.statut !== 'livre' ? `<button type="button" class="trBtn" data-agir="reseau.etendre">Étendre le réseau (−800 ₳)</button>` : ''}
        ${ch.statut === 'disponible' ? `<button type="button" class="trBtn" data-agir="chantier.lancer">Lancer le chantier (−4 000 ₳)</button>` : ''}
        <button type="button" class="trBtn" data-fiche="batiment:terrain">Fiche du terrain</button>
      </div>
    </section>
    <section class="trBloc">
      <h3>Tram T1</h3>
      ${lignes([
        ['État', e.enService ? (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`) : 'hors service'],
        ['Passagers', `${fmtNb(e.passagers)} / ${fmtNb(t.capacite)} · ${fmtNb(e.refuses)} refusé(s)`],
        ['Conductrice', esc(t.conductrice)],
      ])}
      <button type="button" class="trBtn" data-fiche="tram:T1">Fiche du tram</button>
    </section>
    <section class="trBloc">
      <h3>Habitants simulés (${(snap.npcs || []).length})</h3>
      <ul class="trListe">${(snap.npcs || []).map(n => `<li><button type="button" class="trLien" data-fiche="npc:${esc(n.id)}">${esc(n.nom)} <small>${esc(n.metier)} · ${esc(n.activite)}</small></button></li>`).join('')}</ul>
    </section>`
}

export function panneauRepresentation(snap) {
  const agents = (snap?.reel?.agents || []).filter(a => a.represente)
  const reps = (snap?.journal?.evenements || []).filter(e => e.nature === 'representation').slice(0, 10)
  return `<section class="trBloc">
      <p class="trNote">${badgeNature('representation')} Au siège, chaque avatar est une mise en scène : la position, la pièce et l’apparence sont une représentation ; l’activité et les preuves sont réelles.</p>
      <p class="trMuted">Séparation stricte : ${badgeNature('reel')} données de la base · ${badgeNature('simule')} monde déterministe · ${badgeNature('representation')} avatar au siège.</p>
    </section>
    <section class="trBloc">
      <h3>Avatars représentés (${agents.length})</h3>
      <ul class="trListe">${agents.map(a => `<li><button type="button" class="trLien" data-fiche="agent:${esc(a.id)}"><i class="trPt trSt-${esc(a.statut)}"></i>${esc(a.nom)} <small>${esc(a.pieceLabel)} · ${esc(a.activiteRepresentee)}</small></button></li>`).join('') || '<li class="trMuted">Aucun avatar représenté.</li>'}</ul>
    </section>
    <section class="trBloc">
      <h3>Dernières activités représentées</h3>
      ${reps.length ? `<ul class="trListe">${reps.map(e => `<li><small>${esc(fmtHHMM(e.simSecondes))} (simulé)</small> ${esc(e.texte)}</li>`).join('')}</ul>` : '<p class="trMuted">Aucune activité représentée dans le journal récent.</p>'}
    </section>`
}

export function journalHtml(snap, filtre = 'tout') {
  const evs = (snap?.journal?.evenements || []).filter(e => filtre === 'tout' || e.nature === filtre)
  if (!evs.length) return '<p class="trMuted">Aucun événement pour ce filtre.</p>'
  return `<ul class="trJournal">${evs.map(e => `<li class="trEv trEv-${esc(e.nature)}">
    <span class="trEvTete">${badgeNature(e.nature)} <small>${esc(fmtHHMM(e.simSecondes))} simulé · ${esc(fmtDate(e.at))}</small></span>
    <p>${esc(e.texte)}</p>
  </li>`).join('')}</ul>`
}

export function aideHtml() {
  return `<section class="trBloc">
      <h3>Se déplacer</h3>
      <p>Glissez sur la scène pour tourner la caméra · pincez ou molette pour zoomer · WASD / ZQSD / flèches au clavier · joystick tactile en bas à gauche. Le bouton <strong>Marcher</strong> apparaît quand vous pouvez entrer quelque part ; <strong>Sortir</strong> vous ramène dehors. Un clic sur un bâtiment, un PNJ, le tram ou un agent ouvre sa fiche.</p>
    </section>
    <section class="trBloc">
      <h3>Les trois plans</h3>
      <p>${badgeNature('reel')} chiffres et agents lus dans la base. ${badgeNature('simule')} tram, café, chantier, PNJ : inventés en code, déterministes, zéro IA. ${badgeNature('representation')} avatars au siège : mise en scène d’une activité réelle.</p>
    </section>
    <section class="trBloc">
      <h3>Choix faits pour les arbitrages ouverts</h3>
      <ul class="trListe trListeTexte">
        <li><strong>Horloge</strong> : 1 seconde réelle = 1 seconde simulée, journée de 24 h ; le monde démarre à 10:00 simulées et l’heure est persistée en base.</li>
        <li><strong>Lumière</strong> : jour permanent pour la lisibilité ; météo seulement indicielle (« Ciel dégagé, 21 °C », simulé).</li>
        <li><strong>Café</strong> : stock 5/20 au départ, repas à 4,50 ₳ virtuel, clients automatiques déterministes (07:00–19:00), réappro +12 toutes les 12 min si stock ≤ 10 ; au-delà du stock, la commande attend (file).</li>
        <li><strong>Chantier</strong> : budget virtuel 5 000 ₳, réseau 55 % pour 60 % requis → bloqué avec cause ; extension du réseau −800 ₳ (→ 70 %), lancement −4 000 ₳, 4 phases de 30 s simulées, +12 postes simulés une seule fois.</li>
        <li><strong>Tram T1</strong> : navette Dépôt ↔ Rue commerçante (4 arrêts), 6 m/s, 3 s à quai, capacité 24, passagers et refus déterministes, service 06:00–22:00.</li>
        <li><strong>Siège</strong> : 16 emplacements au plus ; les agents actifs de la base sont représentés en priorité (accueil, bureau d’équipe, salle de réunion, café d’étage).</li>
        <li><strong>Mobile 390 px</strong> : Three.js sans WebGL de bureau, plafond de résolution, ombres désactivées sur mobile, moins d’arbres et de nuages, étiquettes filtrées par distance.</li>
      </ul>
    </section>
    <section class="trBloc">
      <h3>Anciens écrans (toujours accessibles)</h3>
      <p><a href="/ancien">Ancienne carte de l’île</a> · <a href="/ancien#production">Production</a> · <a href="/productions">Production (lien historique)</a> · <a href="/travaux">Travaux</a>. Le chat et l’édit s’ouvrent avec <strong>Parler</strong> ou depuis une fiche d’agent.</p>
    </section>`
}
