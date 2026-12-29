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
          ['Dotation du siège STARNET', `${esc(fmtPrix(a.dotationSimulee?.total ?? 0))} · ${fmtNb(a.dotationSimulee?.versements ?? 0)} versement(s) (caisse de production du quartier, chaque journée simulée)`],
          ['Règle', 'chaque exécution réelle réussie verse un salaire simulé (pont réel → économie du jeu), tracé en base avec le modèle utilisé ; le siège STARNET verse aussi une dotation quotidienne aux agents actifs'],
        ])}
        ${(() => {
          const paie = (snap?.reel?.pont?.derniers || []).filter(x => x.agent === a.id).slice(0, 4)
          return paie.length ? `<ul class="trListe">${paie.map(p => `<li><small>${esc(fmtDate(p.at))} · n°${esc(p.execution_id ?? '—')} · modèle ${esc(p.modele || 'non tracé')}</small> ${esc(fmtPrix(p.montant))}</li>`).join('')}</ul>` : '<p class="trMuted">Aucun versement de salaire simulé enregistré pour cet agent.</p>'
        })()}
      </section>
      ${a.budget ? `<section class="trBloc">
        <h3>${badgeNature('simule')} Budget simulé de l’agent · journée en cours</h3>
        <div class="trKpis4">
          <div><b>${fmtPrix(a.budget.depense)}</b><span>dépensé</span></div>
          <div><b>${fmtPrix(a.budget.plafondEffectif ?? a.budget.plafond)}</b><span>plafond effectif</span></div>
          <div><b class="ok">${fmtPrix(a.budget.revenu ?? 0)}</b><span>revenus du travail réel</span></div>
          <div><b>${fmtPrix(a.budget.resteEffectif ?? 0)}</b><span>reste</span></div>
        </div>
        <p class="trMuted">Plafond de base ${esc(fmtPrix(a.budget.plafond))} + salaires et dotation du siège gagnés aujourd’hui ${esc(fmtPrix(a.budget.revenu ?? 0))}. ${a.budget.bloque ? 'Plafond atteint : les nouvelles exécutions attendent la reconstitution (journée simulée, revenus, dotation).' : 'Exécutions autorisées.'}${(() => { const b = (snap?.reel?.budget?.bureaux || []).find(x => x.bureau === a.bureau); return b ? ` Bureau ${esc(b.label || b.bureau)} : dépensé ${esc(fmtPrix(b.depense))} / plafond effectif ${esc(fmtPrix(b.budgetEffectif ?? b.budget))} (revenus ${esc(fmtPrix(b.revenu ?? 0))}).` : '' })()}</p>
      </section>` : ''}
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
      <p class="${c.ouvert ? 'trOk' : 'trKo'}"><strong>${c.ouvert ? 'Ouvert' : 'Fermé'}</strong> · ${esc(c.horaires)} · ${esc(c.cuisinier)}</p>
      ${c.causeFermeture ? `<p class="trKo">Cause : ${esc(c.causeFermeture)}</p>` : ''}
      ${c.reapproCause ? `<p class="trKo">Réapprovisionnement bloqué : ${esc(c.reapproCause)}</p>` : ''}
      <p>Stock : <strong>${fmtNb(c.stock)} / ${fmtNb(c.stockMax)}</strong> repas</p>${barre(pct)}
      ${c.stock <= 0 ? `<p class="trKo">Stock épuisé : ${fmtNb(c.file)} client(s) en attente · réapprovisionnement dans ${Math.max(0, Math.round(c.reapproDansSec || 0))} s simulées, payé par le café.</p>` : ''}
      ${lignes([
        ['Employée (simulée)', c.employePresent === false ? 'Nora absente (salaire impayé)' : 'Nora présente à son poste'],
        ['File d’attente', `${fmtNb(c.file)} client(s)`],
        ['Repas servis', fmtNb(c.servis)],
        ['Commandes en attente', fmtNb(c.attentes)],
        ['Revenus virtuels', `${esc(fmtPrix(c.revenus))} (jamais d’argent réel)`],
        ['Prix du repas', esc(fmtPrix(c.prix))],
        ['Réapprovisionnement', `dans ${Math.max(0, Math.round(c.reapproDansSec || 0))} s simulées · complète le stock à ${fmtNb(c.stockMax)} si ≤ 10 · payé par le café (1,00 ₳ simulé / repas à la régie approvisionnement)`],
        ['Plat', esc(c.plat)],
      ])}
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-agir="cafe.commander" ${c.ouvert ? '' : 'disabled'}>Commander un repas (−4,50 ₳ virtuel)</button>
        ${b.interieur ? `<button type="button" class="trBtn" data-agir="entrer" data-batiment="cafe">Entrer dans le café</button>` : ''}
      </div>
      ${c.ouvert ? '' : `<p class="trMuted">Café fermé : ${esc(c.causeFermeture || 'hors horaires')}. La commande est impossible tant que le service est fermé.</p>`}
      <div class="trFicheActions">
        <button type="button" class="trBtn" data-panneau="economie">Économie du quartier</button>
        <button type="button" class="trBtn" data-panneau="carte">Carte du quartier</button>
      </div>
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
      ${ch.statut === 'livre' && (snap.postes || []).length ? `<h3>Postes du quartier (${(snap.postes || []).filter(p => p.statut === 'pourvu').length}/${(snap.postes || []).length} pourvus · Annexe STARNET : ${(snap.postes || []).filter(p => p.source === 'annexe' && p.statut === 'pourvu').length}/${(snap.postes || []).filter(p => p.source === 'annexe').length})</h3>
      <ul class="trListe">${(snap.postes || []).map(p => `<li>${esc(p.titre)} · ${esc(p.employeurLabel || 'STARNET')} ${p.occupeNom ? `<small>${esc(p.occupeNom)} · ${esc(p.horaire)} · ${esc(fmtPrix(p.salaire))} / cycle</small>` : `<small class="trKo">vacant · ${esc(p.cause || 'cause inconnue')}</small>`}</li>`).join('')}</ul>
      <p class="trMuted">Un nouveau ménage simulé s’installe à chaque cycle économique (logement libre sur 12) et remplit un poste. Cause des postes restants vacants : ${esc(snap.etatsService?.postes?.causeVacance || 'à vérifier')}.</p>
      <div class="trFicheActions"><button type="button" class="trBtn" data-panneau="economie">Économie du quartier</button></div>` : ''}
    </section>`
  } else if (b.id === 'station' && snap?.tram) {
    const t = snap.tram, e = t.etat
    extra = `<section class="trBloc"><h3>${badgeNature('simule')} Tram T1 en direct</h3>
      ${lignes([
        ['Service', esc(t.horaires)],
        ['Conductrice', esc(t.conductrice)],
        ['État', e.enService ? ((snap.etatsService?.tram?.plein ? 'rame pleine · ' : '') + (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`)) : (t.arretCause ? 'arrêté · ' + esc(t.arretCause) : 'hors service (nuit simulée)')],
        ['Conductrice (simulée)', snap.etatsService?.tram?.arrete && snap.etatsService?.tram?.cause ? `Lina · ${esc(snap.etatsService.tram.cause)}` : 'Lina à son poste'],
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
      ${snap?.economie ? (() => {
        const p = (snap.postes || []).find(x => x.occupePar === n.id)
        const c = (snap.economie.comptes || []).find(x => x.id === 'menage:' + n.id)
        const abs = (snap.economie.absents || []).find(a => a.id === n.id)
        return `<section class="trBloc">
        <h3>${badgeNature('simule')} Logement et emploi simulés</h3>
        ${lignes([
          ['Logement', `Immeuble Les Verrières · ${fmtNb(snap.economie.logements?.occupes)}/${fmtNb(snap.economie.logements?.total)} logements occupés`],
          ['Emploi', p ? `${esc(p.titre)} · ${esc(p.employeurLabel)} · ${esc(p.horaire)} · ${esc(fmtPrix(p.salaire))} / cycle` : esc(n.metier || 'sans emploi simulé')],
          ['Salaire et budget', c ? `solde ${esc(fmtPrix(c.solde))} · revenus ${esc(fmtPrix(c.revenus))} · dépenses ${esc(fmtPrix(c.depenses))}` : (p ? 'compte non encore crédité (premier cycle à venir)' : 'aucun compte ménage (PNJ de la phase 1)')],
        ])}
        <p class="trMuted">${abs ? 'Absent : ' + esc(abs.cause) : (p ? 'Présence au poste selon les horaires simulés.' : 'Résident simulé sans poste ou retraité simulé.')}</p>
        <button type="button" class="trBtn" data-panneau="economie">Voir l’économie du quartier</button>
      </section>` })() : ''}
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
          ['Position', e.enService ? ((snap?.etatsService?.tram?.plein ? 'rame pleine · ' : '') + (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`)) : (t.arretCause ? 'arrêté · ' + esc(t.arretCause) : 'hors service (nuit simulée)')],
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

function organisationHtml(o) {
  if (!o || !o.ok) return ''
  const c = o.comptes || {}
  const missions = o.missions || []
  const equipes = o.equipes || []
  const bilans = o.bilans || []
  const apps = o.approbations || []
  const inv = o.inventaire || []
  const budgetTotal = Number(c.budget_total) || 0
  const depenseTotale = Number(c.depense_totale) || 0
  return `<section class="trBloc" data-organisation-etendue>
      <h3>Organisation étendue · équipes et missions autonomes</h3>
      <p class="trMuted">Inventaire réel de ${fmtNb(c.agents_inventories)} agent(s) actif(s) et de leurs accès (droits, outils, connecteurs) · ${fmtNb(c.equipes)} équipe(s) · ${fmtNb(c.missions)} mission(s) dont ${fmtNb(c.actives)} active(s) · ${fmtNb(c.bilans)} bilan(s) d’exploitation dont ${fmtNb(c.bilans_ok)} réussi(s) · ${fmtNb(c.approbations_en_attente)} approbation(s) en attente. Source : <code>${esc(o.source || 'inconnue')}</code> · relevé ${esc(fmtDate(o.at))}.</p>
      <div class="trKpis">
        ${kpi('budget des missions', fmtPrix(budgetTotal), 'enveloppes distinctes par mission')}
        ${kpi('dépensé', fmtPrix(depenseTotale), 'coûts réels facturés aux missions')}
        ${kpi('reste', fmtPrix(Math.round((budgetTotal - depenseTotale) * 100) / 100), 'budget total − dépensé')}
        ${kpi('agents inventoriés', fmtNb(c.agents_inventories), 'actifs, accès lus en base')}
      </div>
      <h4>Équipes (${equipes.length})</h4>
      <ul class="trListe">${equipes.map(e => `<li data-equipe="${esc(e.code)}"><strong>${esc(e.nom || e.code)}</strong> <small>chef ${esc(e.chef_nom || '—')} · bureau ${esc(e.bureau || '—')} · membres ${esc((e.membres_noms || []).join(', ') || '—')} · outils ${esc((e.outils || []).join(', ') || '—')}</small></li>`).join('')}</ul>
      <h4>Missions autonomes (${missions.length})</h4>
      <ul class="trListe">${missions.map(m => `<li data-mission-etendue="${esc(m.code)}">
        <strong>${esc(m.titre || m.code)}</strong> <small>${esc(m.type || '—')} · ${esc(m.equipe_nom || '—')} · ${esc(m.statut || 'inconnu')}${m.autonomie ? ' · sans intervention' : ''} · cadence ${m.cadence_ms ? fmtNb(Math.round(m.cadence_ms / 1000)) + ' s' : '—'}${Number.isFinite(m.prochaine) ? ' · prochaine ' + esc(fmtDate(m.prochaine)) : ''}</small>
        <br><small>budget ${esc(fmtPrix(m.budget))} − dépensé ${esc(fmtPrix(m.depense))} = reste ${esc(fmtPrix(m.reste))} · ${fmtNb(m.executions)} exécution(s) · permissions ${esc((m.permissions || []).join(', ') || '—')} · agents ${esc((m.agents_noms || []).join(', ') || '—')}</small>
        ${m.dernier_bilan ? `<br><small class="trMuted">Dernier bilan ${esc(fmtDate(m.dernier_bilan.at))} · ${m.dernier_bilan.ok ? 'réussi' : esc(m.dernier_bilan.statut || 'échec')} · ${esc(m.dernier_bilan.agent_nom || '—')} · ${esc(fmtPrix(m.dernier_bilan.cout))} · ${esc(m.dernier_bilan.resume || '')}</small>` : ''}
      </li>`).join('')}</ul>
      <h4>Règles d’approbation</h4>
      <p class="trMuted">Tout dépassement du budget d’une mission (seuil ${fmtNb(o.regles?.seuil_depassement ?? 0)} ₳) crée une demande datée lisible ; l’approbation étend le budget de ${esc(fmtPrix(o.regles?.extension_approbation))}, le refus suspend la mission. Chaque mission vérifie aussi que l’agent détient toutes ses permissions (issues de l’inventaire réel) et que son budget réel n’est pas bloqué (blocage daté).</p>
      <h4>Approbations (${apps.length})</h4>
      ${apps.length ? `<ul class="trListe">${apps.slice(0, 8).map(a => `<li data-approbation="${esc(a.id)}"><strong>${esc(a.mission_titre || a.mission || 'Mission')}</strong> · ${esc(a.action || '—')} · ${esc(a.statut || 'inconnu')}${Number.isFinite(a.montant) ? ' · ' + esc(fmtPrix(a.montant)) : ''} · ${esc(fmtDate(a.at))}${a.decide_at ? ' · décidé ' + esc(fmtDate(a.decide_at)) + ' par ' + esc(a.decide_par || '—') : ''}<br><small class="trMuted">${esc(a.motif || '—')}</small>${a.statut === 'en_attente' ? `<div class="trFicheActions"><button type="button" class="trBtn trBtnPrim" data-agir="org-approuver" data-id="${esc(a.id)}">Approuver (+${esc(fmtPrix(o.regles?.extension_approbation))})</button><button type="button" class="trBtn" data-agir="org-refuser" data-id="${esc(a.id)}">Refuser</button></div>` : ''}</li>`).join('')}</ul>` : '<p class="trMuted">Aucune approbation enregistrée.</p>'}
      <h4>Bilans d’exploitation (${bilans.length} derniers)</h4>
      ${bilans.length ? `<ul class="trListe trExecs">${bilans.slice(0, 8).map(b => `<li data-bilan="${esc(b.id)}"><span class="${b.ok ? 'ok' : 'ko'}">${b.ok ? 'réussi' : esc(b.statut || 'échec')}</span> · <strong>${esc(b.mission_titre || b.mission || '—')}</strong> · ${esc(b.agent_nom || '—')} · ${esc(fmtDate(b.at))} · ${esc(fmtPrix(b.cout))}${b.objet_table ? ' · objet ' + esc(b.objet_table) + ' n°' + esc(b.objet_id ?? '—') : ''}<br><small class="trMuted">${esc(b.resume || '—')}</small></li>`).join('')}</ul>` : '<p class="trMuted">Aucun bilan d’exploitation enregistré : état inconnu.</p>'}
      <p class="trMuted">Inventaire des accès : ${inv.slice(0, 8).map(a => `${esc(a.nom || a.id)} (${esc((a.acces || []).join(', ') || '—')})`).join(' · ') || '—'}${inv.length > 8 ? ' · +' + fmtNb(inv.length - 8) + ' autre(s)' : ''}.</p>
    </section>`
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
        ${kpi('dotations du siège versées', fmtPrix(r.pont?.dotationsVersees ?? 0), 'caisse de production du quartier → agents actifs')}
      </div>
      ${(r.pont?.derniers || []).length ? `<ul class="trListe trExecs">${r.pont.derniers.slice(0, 8).map(p => `<li><strong>${esc(nomDe(p.agent))}</strong> · ${esc(fmtPrix(p.montant))} · exécution n°${esc(p.execution_id ?? '—')} · modèle ${esc(p.modele || 'non tracé')} · <small>${esc(fmtDate(p.at))}</small></li>`).join('')}</ul>` : '<p class="trMuted">Aucun salaire simulé versé pour l’instant : les prochaines exécutions réussies seront payées.</p>'}
    </section>
    ${r.outbox?.dernier ? `<section class="trBloc"><h3>Dernier fichier outbox</h3><p>${esc(r.outbox.dernier.nom)} · agent ${esc(r.outbox.dernier.nomAgent || r.outbox.dernier.agent || 'inconnu')} · ${esc(fmtDate(r.outbox.dernier.at))}</p></section>` : ''}
    ${organisationHtml(r.organisation)}`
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
      <h3>Ville autonome · ${badgeNature('simule')}</h3>
      <p class="trMuted">Boucle logement → emploi → transport → commerce → construction : les ménages simulés gagnent un salaire, paient loyer, repas, achats et impôts. Chaque flux est écrit dans le registre du quartier et boucle (la masse monétaire reste égale aux dotations).</p>
      ${snap.economie ? `<div class="trKpis4">
        <div><b>${fmtNb(snap.economie.cycles ?? 0)}</b><span>cycles économiques</span></div>
        <div><b>${fmtNb(snap.economie.logements?.occupes)}/${fmtNb(snap.economie.logements?.total)}</b><span>logements occupés</span></div>
        <div><b>${fmtNb(snap.economie.postesCounts?.pourvus)}/${fmtNb(snap.economie.postesCounts?.total)}</b><span>postes pourvus</span></div>
        <div><b>${fmtPrix(snap.economie.masseMonetaire)}</b><span>masse simulée</span></div>
      </div>
      ${lignes([
        ['Prochain cycle économique', snap.economie.prochainCycleDansSec != null ? `dans ${fmtNb(snap.economie.prochainCycleDansSec)} s simulées` : 'inconnu'],
        ['Impayés cumulés', fmtNb(snap.economie.impayes) + (snap.economie.dernierImpaye ? ` · dernier : ${esc(snap.economie.dernierImpaye.type || '')} (${esc(snap.economie.dernierImpaye.cause || '')})` : '')],
        ['Absents', (snap.economie.absents || []).length ? snap.economie.absents.map(a => `${esc(a.nom)} : ${esc(a.cause)}`).join(' · ') : 'aucun'],
      ])}` : '<p class="trMuted">Économie du quartier indisponible : état inconnu.</p>'}
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-panneau="carte">Carte du quartier</button>
        <button type="button" class="trBtn" data-panneau="economie">Économie du quartier</button>
      </div>
    </section>
    <section class="trBloc">
      <h3>${esc(c.nom || 'Café Le Comptoir')}</h3>
      <p class="${c.ouvert ? 'trOk' : 'trKo'}"><strong>${c.ouvert ? 'Ouvert' : 'Fermé'}</strong> · ${esc(c.horaires)}${c.causeFermeture ? ' · cause : ' + esc(c.causeFermeture) : ''}${c.reapproCause ? ' · réappro bloqué : ' + esc(c.reapproCause) : ''}</p>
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
        ['État', e.enService ? ((snap.etatsService?.tram?.plein ? 'rame pleine · ' : '') + (e.enArret ? `à quai · ${esc(e.arretCourant)}` : `en route vers ${esc(e.prochainArret)}`)) : (t.arretCause ? 'arrêté · ' + esc(t.arretCause) : 'hors service')],
        ['Passagers', `${fmtNb(e.passagers)} / ${fmtNb(t.capacite)} · ${fmtNb(e.refuses)} refusé(s)`],
        ['Conductrice', esc(t.conductrice) + (snap.etatsService?.tram?.arrete ? ' · arrêt : ' + esc(snap.etatsService.tram.cause || 'hors service') : '')],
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

export function panneauEconomie(snap) {
  const e = snap?.economie
  if (!e) return '<p class="trMuted">Économie du quartier indisponible : état inconnu.</p>'
  const compteRow = c => `<tr><th scope="row">${esc(c.label || c.id)}</th><td>${esc(fmtPrix(c.solde))}</td><td class="ok">+${esc(fmtPrix(c.revenus))}</td><td class="ko">−${esc(fmtPrix(c.depenses))}</td></tr>`
  const ecartOk = Math.abs(Number(e.ecartMasse) || 0) < 0.02
  const absents = (e.absents || []).length ? e.absents.map(a => `${a.nom} : ${a.cause}`).join(' · ') : 'aucun'
  return `<section class="trBloc">
      <p class="trNote">${badgeNature('simule')} Circuit fermé en monnaie simulée (${esc(e.monnaie || '₳ simulé')}) : toutes les ${Math.max(1, Math.round((e.cycleMs || 0) / 60000))} min simulées, salaires, dotations, loyers, repas, achats et impôts sont écrits dans le registre du quartier. Aucun argent réel.</p>
      <div class="trKpis4">
        <div><b>${fmtNb(e.cycles)}</b><span>cycles écoulés</span></div>
        <div><b>${fmtPrix(e.masseMonetaire)}</b><span>masse en circulation</span></div>
        <div><b>${fmtPrix(e.dotations)}</b><span>dotations d’ouverture</span></div>
        <div><b class="${ecartOk ? 'ok' : 'ko'}">${fmtPrix(e.ecartMasse)}</b><span>écart masse − dotations</span></div>
      </div>
      ${lignes([
        ['Prochain cycle', e.prochainCycleDansSec != null ? `dans ${fmtNb(e.prochainCycleDansSec)} s simulées` : 'inconnu'],
        ['Logements occupés', `${fmtNb(e.logements?.occupes)} / ${fmtNb(e.logements?.total)}`],
        ['Postes', `${fmtNb(e.postesCounts?.pourvus)} pourvu(s) · ${fmtNb(e.postesCounts?.vacants)} vacant(s) sur ${fmtNb(e.postesCounts?.total)}`],
        ['Impayés cumulés', fmtNb(e.impayes)],
        ['Absents', esc(absents)],
      ])}
    </section>
    <section class="trBloc">
      <h3>Comptes simulés : budget, revenus, dépenses</h3>
      <div class="trTableau"><table>
        <thead><tr><th>Compte</th><th>Solde</th><th>Revenus</th><th>Dépenses</th></tr></thead>
        <tbody>${(e.comptes || []).map(compteRow).join('')}</tbody>
      </table></div>
      <p class="trMuted">La masse monétaire reste égale aux dotations : les transferts déplacent la monnaie sans la créer. Un compte ne peut pas devenir négatif ; tout paiement impossible devient un impayé daté avec sa cause.</p>
    </section>
    <section class="trBloc">
      <h3>Derniers flux simulés</h3>
      ${(e.fluxRecents || []).length ? `<ul class="trListe">${e.fluxRecents.map(f => `<li><strong>${esc(f.de)} → ${esc(f.vers)}</strong> · ${esc(fmtPrix(f.montant))} <small>${esc(fmtHHMM(f.simSecondes))} simulé · ${esc(f.libelle || f.categorie || '')}</small></li>`).join('')}</ul>` : '<p class="trMuted">Aucun flux enregistré pour l’instant : le premier cycle économique arrive.</p>'}
    </section>
    <section class="trBloc">
      <h3>Postes (${fmtNb(e.postesCounts?.pourvus)} pourvus / ${fmtNb(e.postesCounts?.total)})</h3>
      <ul class="trListe">${(e.postes || []).map(p => `<li>${esc(p.titre)} · ${esc(p.employeurLabel || '')} <small>${p.occupeNom ? `${esc(p.occupeNom)} · ${esc(p.horaire)} · ${esc(fmtPrix(p.salaire))} / cycle` : `vacant · ${esc(p.cause || 'cause inconnue')}`}</small></li>`).join('') || '<li class="trMuted">Aucun poste enregistré.</li>'}</ul>
    </section>
    ${(e.impayesRecents || []).length ? `<section class="trBloc"><h3>Impayés récents et leur cause</h3><ul class="trListe">${e.impayesRecents.map(i => `<li>${esc(i.type || 'Impayé')} <small>${esc(fmtHHMM(i.simSecondes))} simulé · ${esc(i.cause || i.libelle || 'cause inconnue')}</small></li>`).join('')}</ul></section>` : ''}
    <section class="trBloc">
      <h3>Infocards liés</h3>
      <div class="trFicheActions">
        <button type="button" class="trBtn trBtnPrim" data-panneau="carte">Carte du quartier</button>
        <button type="button" class="trBtn" data-fiche="batiment:cafe">Fiche du café</button>
        <button type="button" class="trBtn" data-fiche="batiment:terrain">Fiche du terrain</button>
        <button type="button" class="trBtn" data-fiche="batiment:boutique">Fiche Maison Lumen</button>
      </div>
    </section>`
}

export function carteHtml(snap) {
  if (!snap) return '<p class="trMuted">Carte indisponible : état inconnu.</p>'
  const bats = (snap.batiments || []).filter(b => b.x0 != null && b.x1 != null && b.z0 != null && b.z1 != null)
  const npcs = snap.npcs || []
  const tram = snap.tram?.etat || {}
  const xTram = Number(tram.x)
  const tramEnService = !!snap.tram?.etat?.enService
  const livre = snap.chantier?.statut === 'livre'
  const rects = bats.map(b => {
    const larg = Number(b.x1) - Number(b.x0), prof = Number(b.z1) - Number(b.z0)
    const estTerrain = b.id === 'terrain'
    const fill = estTerrain ? '#3c5b4c' : (b.couleur || '#3b5a75')
    const stroke = estTerrain ? '#ffd166' : (b.toit || '#27425a')
    const courts = { 'Café Le Comptoir': 'Comptoir', 'Maison Lumen': 'Lumen', 'Annexe STARNET': 'Annexe', 'Station STARNET': 'Station', 'Immeuble Les Verrières': 'Les Verrières', 'Siège STARNET': 'STARNET' }
    const label = courts[b.nom] || String(b.nom || '').replace(' constructible', '').replace('Siège ', '').replace('Immeuble ', 'Imm.')
    return `<g class="trCarteBat" data-fiche="batiment:${esc(b.id)}"><title>${esc(b.nom || '')}</title>
      <rect x="${Number(b.x0)}" y="${Number(b.z0)}" width="${larg}" height="${prof}" rx="0.9" fill="${esc(fill)}" fill-opacity="0.88" stroke="${esc(stroke)}" stroke-width="0.7"${estTerrain && !livre ? ' stroke-dasharray="1.8 1.2"' : ''}/>
      <text x="${(Number(b.x0) + Number(b.x1)) / 2}" y="${(Number(b.z0) + Number(b.z1)) / 2 + 0.9}" text-anchor="middle" class="trCarteNom">${esc(label)}</text></g>`
  }).join('')
  const pts = npcs.map(n => {
    const x = Number(n.x), z = Number(n.z)
    if (!Number.isFinite(x) || !Number.isFinite(z)) return ''
    const dedans = !!n.interieur || n.visible === false
    return `<g class="trCartePt${dedans ? ' trCarteDedans' : ''}" data-fiche="npc:${esc(n.id)}"><title>${esc(n.nom || '')} · ${esc(n.activite || '')}</title>
      <circle cx="${x.toFixed(1)}" cy="${z.toFixed(1)}" r="${dedans ? 1.5 : 2}" fill="${esc(n.couleur || '#7dd3fc')}"/>
      <text x="${x.toFixed(1)}" y="${(z - 2.7).toFixed(1)}" text-anchor="middle" class="trCartePrenom">${esc(n.nom || '')}</text></g>`
  }).join('')
  const tramPt = tramEnService && Number.isFinite(xTram) ? `<g class="trCarteTram" data-fiche="tram:T1"><title>Tram T1</title><rect x="${(xTram - 2.4).toFixed(1)}" y="-8.4" width="4.8" height="3.4" rx="0.9" fill="#ffd166" stroke="#04121c" stroke-width="0.4"/><text x="${xTram.toFixed(1)}" y="-10.1" text-anchor="middle" class="trCartePrenom">T1</text></g>` : ''
  const gens = npcs.map(n => `<li><button type="button" class="trLien" data-fiche="npc:${esc(n.id)}"><i class="trPt" style="background:${esc(n.couleur || '#7dd3fc')}"></i>${esc(n.nom || '')} <small>${esc(n.activite || 'activité inconnue')}${(n.visible === false || n.interieur) ? ' · à l’intérieur' : ''}${n.lieu?.label ? ' · ' + esc(n.lieu.label) : ''}</small></button></li>`).join('')
  return `<section class="trBloc">
      <p class="trNote">${badgeNature('simule')} Carte du quartier — un point = un habitant simulé (${npcs.length}). Touchez un point, un bâtiment ou le tram pour ouvrir sa fiche.</p>
      <div class="trCarte"><svg viewBox="-60 -40 126 72" role="img" aria-label="Carte du quartier : bâtiments, tram et habitants simulés" preserveAspectRatio="xMidYMid meet">
        <rect x="-60" y="-40" width="126" height="72" rx="3" fill="#0b2133"/>
        <rect x="-60" y="-10" width="126" height="20" fill="#143650"/>
        <line x1="-60" y1="-10" x2="66" y2="-10" stroke="#2f6388" stroke-width="0.35"/>
        <line x1="-60" y1="10" x2="66" y2="10" stroke="#2f6388" stroke-width="0.35"/>
        <line x1="-60" y1="-6.6" x2="66" y2="-6.6" stroke="${tramEnService ? '#ffd166' : '#8a7a50'}" stroke-width="0.5" stroke-dasharray="2 1.2"/>
        ${rects}${tramPt}${pts}
      </svg></div>
      <p class="trMuted">Fond simplifié : rues, bâtiments (couleurs de la ville 3D), ligne T1 en pointillés, position des habitants. Un habitant à l’intérieur est posé sur son bâtiment (cercle plus petit et pointillé).</p>
    </section>
    <section class="trBloc">
      <h3>Où sont les gens et ce qu’ils font (${npcs.length})</h3>
      <ul class="trListe">${gens || '<li class="trMuted">Aucun habitant simulé.</li>'}</ul>
    </section>
    <section class="trBloc">
      <h3>Lieux et état de service</h3>
      <ul class="trListe">${(snap.batiments || []).map(b => `<li><button type="button" class="trLien" data-fiche="batiment:${esc(b.id)}">${esc(b.nom || '')} <small>${esc(b.activite || 'état inconnu')}</small></button></li>`).join('')}</ul>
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
        <li><strong>Café</strong> : stock 5/20 au départ, repas à 4,50 ₳ simulés payés par un ménage (net au café + TVA à la ville), clients automatiques déterministes (07:00–19:00), réappro toutes les 8 min si stock ≤ 10 (complète à 20, payé par la trésorerie du café 1,00 ₳/repas) ; clients automatiques toutes les 40 s simulées ; si la trésorerie manque, le réappro est bloqué avec sa cause ; au-delà du stock, la commande attend (file).</li>
        <li><strong>Ville autonome (Phase 2)</strong> : cycle économique toutes les 2 min simulées — salaires, loyers (taxe 25 %), achats à la Maison Lumen, impôts locaux, titres de transport, entretien, dotations STARNET. Un impayé de salaire rend l’employé absent (café fermé, tram arrêté) et l’écran l’explique. L’Annexe livrée crée 12 postes ; un nouveau ménage s’installe par cycle jusqu’à 12 logements occupés ; les 6 postes restants affichent leur cause de vacance. Boutons <strong>Carte</strong> (où sont les gens) et <strong>Éco</strong> (comptes, flux, postes, impayés).</li>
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
