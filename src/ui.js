/**
 * Interface du jeu : HUD, onglets (Ville, Missions, Équipe, Planning, Connecteurs),
 * fiches d'agents (conscience relative), rapport d'absence, onboarding, toasts.
 * Tout ce qui est affiché sur le réel vient de releve.json / connecteurs.json.
 */
import {
  BLOCKS, BUILDING_TYPES, COMMERCE_KINDS, CONTRACT_HOPITAL, DECREES, HOUSING_KINDS, MS_PER_GAME_HOUR, NEEDS, PNJ_JOBS, blockOfHour,
} from './game/constants.js';
import { clockLabel, deriveConsciousness, productivityOf } from './game/mind.js';
import {
  applyConflict, assignMission, coupDeMain, missionCards, retireMission, serviceSummary, useDecree,
} from './game/sim.js';

const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('fr-FR') : String(value ?? ''));
const pct = (value) => `${Math.round((value || 0) * 100)}%`;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function timeLabel(state) {
  const hour = Math.floor(state.time) % 24;
  const minute = Math.floor((state.time - Math.floor(state.time)) * 60);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
function shortName(building) {
  return building ? building.name : '—';
}
function kmBetween(state, homeId, workId) {
  const a = state.buildings.find((b) => b.id === homeId);
  const b = state.buildings.find((b) => b.id === workId);
  if (!a || !b) return null;
  const d = Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) + Math.abs((a.y + a.h / 2) - (b.y + b.h / 2));
  return Math.round(d * 3 * 10) / 10; // 1 case ≈ 3 dixièmes de km
}
function coopLabel(building) {
  if (!building) return '';
  const kind = building.kind ? (HOUSING_KINDS[building.kind]?.short || COMMERCE_KINDS.find((k) => k.id === building.kind)?.label || building.kind) : BUILDING_TYPES[building.type]?.label || building.type;
  return `${building.glyph} ${kind}`;
}

export function createUI({ state, releve, connecteurs, scene, onSave }) {
  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const views = { ville: $('view-ville'), missions: $('view-missions'), equipe: $('view-equipe'), planning: $('view-planning'), connecteurs: $('view-connecteurs') };
  const ui = {
    tab: 'ville',
    bureau: 'acquisition',
    pnjFilter: 'all',
    connQuery: '',
    connCat: 'all',
    connProbe: 'all',
    onboardSlide: 0,
    sig: '',
    fullAt: 0,
    comboAt: 0,
    lastBlockId: '',
  };
  const activeOffices = releve.roster.offices.filter((o) => !o.future && o.patron);
  const futureOffices = releve.roster.offices.filter((o) => o.future);
  if (!activeOffices.some((o) => o.id === ui.bureau)) ui.bureau = activeOffices[0]?.id || 'acquisition';

  const save = cmd => onSave(cmd);

  // ─────────────────────────────────────────────────────────── toasts
  function toast(text, tone = 'info', ms = 2400) {
    const node = document.createElement('div');
    node.className = `toast ${tone}`;
    node.textContent = text;
    $('toasts').appendChild(node);
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 280); }, ms);
  }

  // ─────────────────────────────────────────────────────────── tabs
  function switchTab(tab) {
    if (!views[tab]) return;
    ui.tab = tab;
    for (const [name, node] of Object.entries(views)) node.classList.toggle('active', name === tab);
    document.querySelectorAll('.tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
    if (tab === 'connecteurs') renderConnecteurs();
    if (tab === 'missions' || tab === 'equipe' || tab === 'planning') renderActiveView();
    refresh(true);
    $('view-' + tab).scrollTop = ui.scroll?.[tab] ?? 0;
  }

  // ─────────────────────────────────────────────────────────── HUD & scène
  function renderHud() {
    const block = blockOfHour(state.time);
    const pop = state.agents.length + state.pnj.filter((p) => !p.left).length;
    const treas = Math.round(state.treasury);
    const tClass = treas < 0 ? 'bad' : treas < 3000 ? 'warn' : 'good';
    const pClass = state.popularity < 35 ? 'bad' : state.popularity < 55 ? 'warn' : 'good';
    $('hud').innerHTML = `
      <div class="hud-left">
        <div class="hud-day">Jour ${state.day} · ${block.glyph} ${esc(block.label)}</div>
        <div class="hud-clock">${timeLabel(state)}</div>
      </div>
      <div class="hud-res">
        <span class="res res-treasury ${tClass === 'bad' ? 'bad' : ''}" title="Trésorerie">💰 ${num(treas)} €</span>
        <span class="res ${pClass}" title="Popularité">❤ ${Math.round(state.popularity)}</span>
        <span class="res" title="Population">👥 ${pop}</span>
      </div>`;
    const dot = document.querySelector('.tab-dot[data-dot="missions"]');
    if (dot) dot.classList.toggle('show', state.conflicts.length > 0 || (!state.missions.flambeau.assigned && state.flags.onboarded));
  }

  function renderSceneChrome() {
    const block = blockOfHour(state.time);
    const mFl = state.missions.flambeau;
    const top = $('scene-top');
    let miss = '';
    if (!state.flags.onboarded) {
      miss = '';
    } else if (!mFl.assigned && !mFl.completed) {
      miss = `<button class="miss-chip launch" data-action="assign-flambeau" type="button">▶ Reprendre le flambeau</button>`;
    } else {
      const p = state.stats.tasksTotal ? state.stats.tasksDone / state.stats.tasksTotal : 1;
      miss = `<button class="miss-chip ${mFl.completed ? 'done' : ''}" data-tab="missions" type="button">
        ${mFl.completed ? '✓' : '📋'} <span>${mFl.completed ? 'Mission accomplie' : `${state.stats.tasksDone}/${state.stats.tasksTotal} relues`}</span>
        ${mFl.completed ? '' : `<span class="mini-bar"><i style="width:${pct(p)}"></i></span>`}
      </button>`;
    }
    const nightOn = state.nightBoost;
    const isNight = block.id === 'nuit';
    const night = `<button class="night-btn ${nightOn ? 'on' : ''} ${isNight ? '' : 'idle'}" data-action="toggle-night" type="button" aria-pressed="${nightOn}" title="Accélère la nuit ×3">×3 ☾</button>`;
    top.innerHTML = miss + night;

    const comboEl = $('scene-combo');
    const coup = state.coup || { combo: 0, lastAt: 0 };
    const active = coup.combo > 0 && Date.now() - coup.lastAt < 1700;
    if (active) {
      comboEl.innerHTML = `<span class="combo-pill">Coup de main ×${coup.combo}</span>${coup.lastText ? `<span class="combo-gain">${esc(coup.lastText)}</span>` : ''}`;
    } else if (comboEl.innerHTML) {
      comboEl.innerHTML = '';
    }

    let hint = '';
    if (state.flags.onboarded) {
      const crowded = state.buildings.find((b) => !b.closed && b.overflow > 0);
      if (!mFl.assigned && !mFl.completed) hint = 'Touchez ▶ pour lancer « Reprendre le flambeau »';
      else if (crowded && !state.flags.coupHintSeen) hint = `${crowded.glyph} ${crowded.name} déborde : touchez-le pour un coup de main`;
      else if (state.conflicts.length) hint = 'Le maire attend votre arbitrage → onglet Missions';
    }
    const hintEl = $('scene-hint');
    if (hintEl.textContent !== hint) hintEl.textContent = hint;
  }

  function renderVillePanel() {
    const mFl = state.missions.flambeau;
    const block = blockOfHour(state.time);
    const services = serviceSummary(state);
    const conflicts = state.conflicts;
    const feed = [...state.feed].slice(-4).reverse();
    const parts = [];

    // Mission
    if (!state.flags.onboarded) {
      parts.push(`<div class="card miss-banner"><div class="mb-ico">🏙</div><div class="mb-main"><div class="mb-title">La ville tourne, même sans vous</div><div class="mb-sub">Agents des bureaux · habitants des services</div></div></div>`);
    } else if (!mFl.assigned && !mFl.completed) {
      parts.push(`<div class="card miss-banner"><div class="mb-ico">📋</div><div class="mb-main"><div class="mb-title">${esc(releve.chantiers.length)} chantiers réels, ${state.stats.tasksTotal} tâches à relire</div><div class="mb-sub">Première mission : « Reprendre le flambeau »</div></div><button class="mb-go" data-action="assign-flambeau" type="button">Lancer</button></div>`);
    } else {
      const p = state.stats.tasksTotal ? state.stats.tasksDone / state.stats.tasksTotal : 1;
      parts.push(`<div class="card">
        <div class="miss-banner">
          <div class="mb-ico">${mFl.completed ? '✅' : '📋'}</div>
          <div class="mb-main">
            <div class="mb-title">${mFl.completed ? 'Reprendre le flambeau — accomplie' : 'Reprendre le flambeau'}</div>
            <div class="mb-sub">${mFl.completed ? 'Toutes les preuves réelles ont été relues' : `${state.stats.tasksDone}/${state.stats.tasksTotal} tâches relues par les bureaux`}</div>
          </div>
          <button class="btn small" data-tab="missions" type="button">Détail</button>
        </div>
        <div class="bar good" style="margin-top:8px"><i style="width:${pct(p)}"></i></div>
      </div>`);
    }

    // Arbitrages
    for (const c of conflicts) {
      parts.push(`<div class="card conflict-card">
        <div class="c-kicker">⚖ Arbitrage demandé par le maire</div>
        <h3>${esc(c.title)}</h3>
        <p>${esc(c.text)}</p>
        <div class="opt-list">
          ${c.options.map((o) => `<button class="opt-btn ${esc(o.tone || '')}" data-action="conflict" data-id="${esc(c.id)}" data-option="${esc(o.id)}" type="button">${esc(o.label)}</button>`).join('')}
        </div>
      </div>`);
    }

    // Décrets
    const dRows = Object.values(DECREES).map((def) => {
      const slot = state.decrees[def.id];
      if (!slot) return '';
      const ready = slot.charges > 0;
      const rechargePct = !ready ? clamp(1 - slot.recharge / def.rechargeHours, 0, 1) : 0;
      const pips = Array.from({ length: def.max }, (_, i) => `<span class="charge-pip ${i < slot.charges ? 'on' : ''}"></span>`).join('');
      return `<button class="decree-btn ${ready ? 'ready' : ''}" data-action="decree-${def.id}" type="button" ${ready ? '' : 'disabled'}>
        <span class="d-ico">${def.glyph}</span>
        <span><span class="d-name">${esc(def.label.replace('Décret ', ''))}</span><span class="d-sub">${pips} ${ready ? esc(def.desc.split('.')[0]) : `recharge ${slot.recharge}/${def.rechargeHours} h`}</span></span>
        ${ready ? '' : `<i class="d-recharge" style="width:${pct(rechargePct)}"></i>`}
      </button>`;
    }).join('');
    parts.push(`<div class="decrees-row">${dRows}</div>`);

    // Services du quotidien (produits par les PNJ)
    const svcHtml = services.length
      ? services.map((s) => `<span class="svc-chip ${s.ratio >= 95 ? 'ok' : s.ratio >= 70 ? 'mid' : 'low'}">${s.glyph} ${esc(s.label)} ${s.ratio}%</span>`).join('')
      : Object.keys(NEEDS).map((n) => `<span class="svc-chip">${NEEDS[n].glyph} ${esc(NEEDS[n].label)}</span>`).join('');
    parts.push(`<div class="card" style="padding:10px 10px 8px">
      <div class="section-title" style="margin:0 0 6px">Services du quotidien · bloc ${esc(block.label)}</div>
      <div class="svc-strip">${svcHtml}</div>
    </div>`);

    // Fil de ville
    if (feed.length) {
      parts.push(`<div class="card" style="padding:10px 12px">
        <div class="section-title" style="margin:0 0 5px">Ce qui vient de se passer</div>
        <div class="feed">
          ${feed.map((f) => `<div class="feed-line ${f.valence > 0.1 ? 'good' : f.valence < -0.1 ? 'bad' : ''}"><span class="fl-time">J${f.day} ${String(f.hour).padStart(2, '0')}h</span><span>${esc(f.text)}</span></div>`).join('')}
        </div>
      </div>`);
    }
    if (state.lastReport) {
      parts.push(`<button class="btn block" data-action="report-open" type="button">📄 Dernier rapport d’absence (${esc(state.lastReport.absenceLabel)})</button>`);
    }
    $('ville-panel').innerHTML = parts.join('');
  }

  // ─────────────────────────────────────────────────────────── Missions
  function bureauHtml(card) {
    const b = card.bureaux.find((x) => x.id === ui.bureau) || card.bureaux[0];
    if (!b) return '';
    const segs = card.bureaux.map((x) => `<button class="seg-btn ${x.id === b.id ? 'active' : ''}" data-action="bureau-tab" data-id="${esc(x.id)}" type="button">${esc(x.label)}<small>${x.done}/${x.tasks}</small></button>`).join('');
    const office = releve.roster.offices.find((o) => o.id === b.id);
    const chantiers = b.chantiersList.map((c) => {
      const tasks = c.tasks.map((t) => {
        const row = card.tasks.find((r) => r.id === t.id);
        const relu = Boolean(row?.relu);
        return `<div class="task-row ${relu ? 'relu' : ''}">
          <span class="task-check">${relu ? '✓' : ''}</span>
          <div><div class="t-label">${esc(t.label)}</div><div class="t-detail">${esc(t.detail || '')}</div>${relu && row?.by ? `<div class="t-by">Relu par ${esc(row.by)}</div>` : ''}</div>
        </div>`;
      }).join('');
      const measured = c.measured.map((m) => `<div class="measured"><div class="m-val">${num(m.value)}</div><div class="m-lab">${esc(m.label)}</div></div>`).join('');
      const proofs = c.proofs.map((p) => `<div class="proof">
        <div class="pr-top"><span class="pr-label">${esc(p.label)}</span><span class="badge ${p.commit ? 'good' : 'warn'}">${p.commit ? 'prouvé' : 'copié'}</span></div>
        <div class="pr-meta"><code>${esc(p.source)}</code>${p.commit ? `<span>commit ${esc(p.commit)}</span>` : ''}${p.date ? `<span>${esc(String(p.date).slice(0, 10))}</span>` : ''}</div>
        ${p.subject ? `<div class="pr-excerpt">${esc(p.subject)}</div>` : ''}
        ${p.excerpt ? `<div class="pr-excerpt">« ${esc(p.excerpt)} »</div>` : ''}
      </div>`).join('');
      return `<div class="chantier">
        <h4>${esc(c.title)}</h4>
        <div class="ch-resume">${esc(c.resume)}</div>
        <div class="real-prog"><span>réel</span><span class="bar"><i style="width:${pct(c.progress)}"></i></span><span>${pct(c.progress)}</span></div>
        <div class="measured-grid">${measured}</div>
        <details class="toggle-list"><summary>Preuves (${c.proofs.length})</summary>${proofs}</details>
        <details class="toggle-list" open><summary>Tâches à relire (${c.tasks.length})</summary>${tasks}</details>
      </div>`;
    }).join('');
    return `<div class="seg">${segs}</div>
      <div class="card">
        <div class="office-head">
          <div class="o-glyph">${esc(b.glyph || office?.glyph || '⌂')}</div>
          <div><div class="o-name">${esc(b.label)}</div><div class="o-mission">${esc(office?.mission || '')}</div></div>
        </div>
        <button class="patron-row" data-action="agent" data-id="patron-${esc(b.id)}" type="button">
          <img src="${esc(state.agents.find((a) => a.id === `patron-${b.id}`)?.portrait || '')}" alt="" />
          <span><span class="p-name">${esc(b.patron.name)}</span><br><span class="p-role">${esc(b.patron.role)} · patron de bureau</span></span>
          <span class="badge accent" style="margin-left:auto">${b.team} agents</span>
        </button>
        ${chantiers}
      </div>`;
  }

  function renderMissions() {
    const cards = missionCards(state, releve);
    const mFl = cards.flambeau;
    const mHo = cards.hopital;
    const conflicts = state.conflicts.map((c) => `<div class="card conflict-card">
      <div class="c-kicker">⚖ Arbitrage demandé par le maire</div>
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.text)}</p>
      <div class="opt-list">${c.options.map((o) => `<button class="opt-btn ${esc(o.tone || '')}" data-action="conflict" data-id="${esc(c.id)}" data-option="${esc(o.id)}" type="button">${esc(o.label)}</button>`).join('')}</div>
    </div>`).join('');

    const fl = `<div class="card">
      <div class="mission-head">
        <div><h3>${esc(mFl.title)}</h3><div class="m-sub">${esc(mFl.contract)}</div></div>
        <span class="badge ${mFl.completed ? 'good' : mFl.assigned ? 'accent' : 'warn'}">${mFl.completed ? 'Accomplie' : mFl.assigned ? 'En cours' : 'À lancer'}</span>
      </div>
      <div class="progress-row"><div class="bar ${mFl.completed ? 'good' : ''}"><i style="width:${pct(mFl.progress)}"></i></div><span class="p-label">${mFl.tasksDone}/${mFl.tasksTotal}</span></div>
      <div style="display:flex; gap:8px; margin-top:9px; flex-wrap:wrap">
        ${!mFl.assigned && !mFl.completed ? `<button class="btn primary" data-action="assign-flambeau" type="button">▶ Donner la mission</button>` : ''}
        ${mFl.assigned && !mFl.completed ? `<button class="btn danger small" data-action="retire-flambeau" type="button">Retirer la mission</button>` : ''}
      </div>
      <div class="honesty">${esc(mFl.honesty)} Relevé du ${esc(String(mFl.source.date || '').slice(0, 10))} · commit <code>${esc(String(mFl.source.commit || '').slice(0, 8))}</code> · dépôt ${esc(mFl.source.repo)}</div>
      ${bureauHtml(mFl)}
    </div>`;

    const ho = `<div class="card">
      <div class="mission-head">
        <div><h3>${esc(mHo.title)}</h3><div class="m-sub">${esc(mHo.objective)}</div></div>
        <span class="badge ${mHo.completed ? 'good' : mHo.assigned ? 'accent' : 'warn'}">${mHo.completed ? 'Rempli' : mHo.assigned ? 'En cours' : 'Contrat'}</span>
      </div>
      <div class="kv-grid">
        <div class="kv"><div class="k">Budget dépensé</div><div class="v">${num(mHo.spent)} / ${num(mHo.budget)} €</div></div>
        <div class="kv"><div class="k">Échéance</div><div class="v">${mHo.daysLeft} jour(s)</div></div>
        <div class="kv"><div class="k">Nuits couvertes</div><div class="v">${mHo.nightsCovered} / ${mHo.nightsTotal}</div></div>
        <div class="kv"><div class="k">Fiabilité gagnée</div><div class="v">+${mHo.reliabilityGain} %</div></div>
        <div class="kv"><div class="k">Soignants la nuit</div><div class="v">${mHo.caregiversNow} / ${mHo.caregiversNeed}</div></div>
        <div class="kv"><div class="k">Avancement</div><div class="v">${pct(mHo.progress)}</div></div>
      </div>
      <div class="progress-row"><div class="bar ${mHo.completed ? 'good' : ''}"><i style="width:${pct(mHo.progress)}"></i></div><span class="p-label">${pct(mHo.progress)}</span></div>
      <div style="display:flex; gap:8px; margin-top:9px; flex-wrap:wrap">
        ${!mHo.assigned ? `<button class="btn primary" data-action="assign-hopital" type="button">Signer le contrat</button>` : ''}
        ${mHo.assigned && !mHo.completed ? `<button class="btn danger small" data-action="retire-hopital" type="button">Retirer la mission</button>` : ''}
      </div>
      <div class="honesty">Le contrat est tenu par les habitants (soignants et aides-soignants, PNJ) sur le bloc Nuit 0 h – 6 h. Les agents des bureaux ne font pas ce travail.</div>
    </div>`;

    $('view-missions').innerHTML = `<div class="page">
      <div class="page-head"><h2>Missions & arbitrages</h2><p>Les preuves sont réelles et datées ; les chiffres ne sont jamais modifiés par le jeu.</p></div>
      ${conflicts}
      ${fl}
      ${ho}
    </div>`;
  }

  // ─────────────────────────────────────────────────────────── Équipe
  function miniBars(agent) {
    const mood = clamp(agent.mood, 0, 100);
    const fat = clamp(agent.fatigue, 0, 100);
    return `<div class="pc-bars"><div class="mini-bars">
      <div class="bar good"><i style="width:${mood}%"></i></div>
      <div class="bar ${fat > 65 ? 'bad' : ''}"><i style="width:${fat}%"></i></div>
    </div></div>`;
  }

  function renderEquipe() {
    const officesHtml = activeOffices.map((office) => {
      const patron = state.agents.find((a) => a.id === `patron-${office.id}`);
      const team = state.agents.filter((a) => a.officeId === office.id && a.kind === 'agent');
      const patronMind = patron ? deriveConsciousness(patron) : null;
      return `<div class="card">
        <div class="office-head">
          <div class="o-glyph">${esc(office.glyph)}</div>
          <div><div class="o-name">${esc(office.label)}</div><div class="o-mission">${esc(office.mission)}</div></div>
        </div>
        ${patron ? `<button class="patron-row" data-action="agent" data-id="${esc(patron.id)}" type="button">
          <img src="${esc(patron.portrait)}" alt="" />
          <span><span class="p-name">${esc(patron.name)}</span><br><span class="p-role">${esc(patron.role)}</span><br><span class="pc-mind">${esc(patronMind?.label || '')}</span></span>
          <span style="margin-left:auto">${miniBars(patron)}</span>
        </button>` : ''}
        <div class="section-title" style="margin:8px 2px 6px">Agents (${team.length})</div>
        <div class="people-grid">
          ${team.map((a) => `<button class="p-card" data-action="agent" data-id="${esc(a.id)}" type="button">
            <img src="${esc(a.portrait)}" alt="" />
            <span style="min-width:0"><span class="pc-name">${esc(a.name)}</span><br><span class="pc-role">${esc(a.role)}</span><br><span class="pc-mind">${esc(deriveConsciousness(a).label)}</span></span>
            ${miniBars(a)}
          </button>`).join('')}
        </div>
      </div>`;
    }).join('');

    const mayor = state.mayor;
    const mayorMind = deriveConsciousness(mayor);
    const mayorHtml = `<div class="card">
      <div class="office-head">
        <div class="o-glyph" style="background:rgba(143,240,208,0.14)">${esc(mayor.glyph || '★')}</div>
        <div><div class="o-name">Mairie</div><div class="o-mission">${esc(mayor.role)} · maire autonome : il ouvre, arbitre et réorganise seul.</div></div>
      </div>
      <button class="patron-row" data-action="agent" data-id="${esc(mayor.id)}" type="button">
        <img src="${esc(mayor.portrait)}" alt="" />
        <span><span class="p-name">${esc(mayor.name)}</span><br><span class="p-role">${esc(mayor.role)}</span><br><span class="pc-mind">${esc(mayorMind.label)}</span></span>
        <span style="margin-left:auto">${miniBars(mayor)}</span>
      </button>
    </div>`;

    const pnj = state.pnj.filter((p) => !p.left);
    const services = [...new Set(PNJ_JOBS.map((j) => j.service))];
    const chips = [`<button class="seg-btn ${ui.pnjFilter === 'all' ? 'active' : ''}" data-action="pnj-filter" data-id="all" type="button">Tous<small>${pnj.length}</small></button>`]
      .concat(services.map((s) => `<button class="seg-btn ${ui.pnjFilter === s ? 'active' : ''}" data-action="pnj-filter" data-id="${esc(s)}" type="button">${NEEDS[s]?.glyph || '•'} ${esc(NEEDS[s]?.label || s)}<small>${pnj.filter((p) => p.service === s).length}</small></button>`))
      .join('');
    const list = pnj.filter((p) => ui.pnjFilter === 'all' || p.service === ui.pnjFilter);
    const pnjHtml = `<div class="card">
      <div class="office-head">
        <div class="o-glyph" style="background:rgba(255,209,102,0.12); color:var(--accent)">🏘</div>
        <div><div class="o-name">Habitants (${pnj.length})</div><div class="o-mission">Les PNJ produisent les services du quotidien : logement, commerce, nourriture, santé, transport, école, loisirs, artisanat. Ils ne font pas le travail des bureaux.</div></div>
      </div>
      <div class="seg" style="margin-top:8px">${chips}</div>
      <div class="people-grid" style="margin-top:8px">
        ${list.map((p) => `<button class="p-card" data-action="pnj" data-id="${esc(p.id)}" type="button">
          <img src="${esc(p.portrait)}" alt="" />
          <span style="min-width:0"><span class="pc-name">${esc(p.name)}</span><br><span class="pc-role">${esc(p.jobLabel)}</span><br><span class="pc-mind">${esc(shortName(state.buildings.find((b) => b.id === p.homeId)))}</span></span>
          ${miniBars(p)}
        </button>`).join('')}
      </div>
    </div>`;

    $('view-equipe').innerHTML = `<div class="page">
      <div class="page-head"><h2>Agents & habitants</h2><p>Les agents sont les employés des bureaux ; les habitants font vivre la ville autour d’eux.</p></div>
      <div class="section-title">Bureaux (${activeOffices.length}) · ${state.agents.length} agents avec le maire</div>
      ${officesHtml}
      ${futureOffices.length ? `<div class="card"><div class="section-title" style="margin:0 0 4px">Bureaux déclarés, pas encore ouverts</div><div class="ch-resume">${futureOffices.map((o) => `<b>${esc(o.label)}</b> — ${esc(o.mission)}`).join('<br>')}</div></div>` : ''}
      <div class="section-title">Mairie</div>
      ${mayorHtml}
      <div class="section-title">Habitants · services du quotidien</div>
      ${pnjHtml}
    </div>`;
  }

  // ─────────────────────────────────────────────────────────── Planning
  function renderPlanning() {
    const plan = state.plan || { offices: {}, pnj: {} };
    const officeRows = activeOffices.map((office) => {
      const cov = plan.offices?.[office.id]?.coverage || {};
      const cells = BLOCKS.map((b) => {
        const c = cov[b.id] || { present: 0, need: 0, ok: true };
        const cls = c.need === 0 ? 'na' : c.ok ? 'ok' : 'ko';
        return `<td class="plan-cell ${cls}">${c.present}/${c.need}${c.need === 0 ? '' : `<small>${c.ok ? 'couvert' : 'manque'}</small>`}</td>`;
      }).join('');
      return `<tr><td class="row-lab">${esc(office.label)}</td>${cells}</tr>`;
    }).join('');
    const pnjCov = plan.pnj?.coverage || {};
    const healthCells = BLOCKS.map((b) => {
      const c = pnjCov[b.id] || { present: 0, need: b.id === 'nuit' ? CONTRACT_HOPITAL.baselineCaregivers : 4, ok: true };
      const cls = c.ok ? 'ok' : 'ko';
      return `<td class="plan-cell ${cls}">${c.present}/${c.need}<small>${c.ok ? 'couvert' : 'manque'}</small></td>`;
    }).join('');
    const svcCells = BLOCKS.map((b) => {
      const c = pnjCov[b.id];
      if (!c) return `<td class="plan-cell na">—</td>`;
      const count = c.totalPresent ?? c.present;
      return `<td class="plan-cell ${count >= 4 ? 'ok' : 'ko'}">${count}<small>présents</small></td>`;
    }).join('');

    const agentsSorted = [...state.agents].filter((a) => a.kind === 'agent').sort((a, b) => b.fatigue - a.fatigue);
    const fatigueRows = agentsSorted.slice(0, 8).map((a) => `<div class="list-row">
      <div class="lr-main"><div class="lr-name">${esc(a.name)}</div><div class="lr-sub">${esc(a.role)} · ${esc(a.shiftBlocks?.map((b) => BLOCKS.find((x) => x.id === b)?.short || b).join(', ') || '')}</div></div>
      <div class="bar ${a.fatigue > 65 ? 'bad' : ''}"><i style="width:${clamp(a.fatigue, 0, 100)}%"></i></div>
      <div class="lr-val">${Math.round(a.fatigue)}%</div>
    </div>`).join('');

    const homes = state.buildings.filter((b) => b.type === 'logement');
    const homesRows = homes.map((b) => {
      const occ = b.occupants.length;
      const ratio = b.beds ? occ / b.beds : 0;
      return `<div class="list-row">
        <div class="lr-main"><div class="lr-name">${esc(b.name)} ${b.closed ? '· fermé' : ''}</div><div class="lr-sub">${esc(HOUSING_KINDS[b.kind]?.short || 'Logement')} · loyer ${num(b.rent ?? 1)} · confort ${Math.round((b.comfort || 0) * 100)} %</div></div>
        <div class="bar ${ratio > 1 ? 'bad' : ratio > 0.9 ? '' : 'good'}"><i style="width:${pct(clamp(ratio, 0, 1))}"></i></div>
        <div class="lr-val">${occ}/${b.beds}</div>
      </div>`;
    }).join('');

    const commutes = state.agents.map((a) => ({ a, km: kmBetween(state, a.homeId, a.workId) })).filter((x) => x.km !== null);
    commutes.sort((x, y) => y.km - x.km);
    const avg = commutes.length ? Math.round((commutes.reduce((n, x) => n + x.km, 0) / commutes.length) * 10) / 10 : 0;
    const commuteRows = commutes.slice(0, 7).map(({ a, km }) => `<div class="list-row">
      <div class="lr-main"><div class="lr-name">${esc(a.name)}</div><div class="lr-sub">${esc(shortName(state.buildings.find((b) => b.id === a.homeId)))} → ${esc(shortName(state.buildings.find((b) => b.id === a.workId)))}</div></div>
      <div class="lr-val">${num(km)} km</div>
    </div>`).join('');

    $('view-planning').innerHTML = `<div class="page">
      <div class="page-head"><h2>Planning du jour J${state.day}</h2><p>Grille construite par les patrons des bureaux ; les soignants et services sont des habitants.</p></div>
      <div class="card">
        <div class="section-title" style="margin:0 0 4px">Couverture des blocs</div>
        <table class="plan-table">
          <thead><tr><th>Équipe</th>${BLOCKS.map((b) => `<th>${b.glyph} ${esc(b.short)}<br><small style="font-weight:600;color:#6f7aa8">${esc(b.range)}</small></th>`).join('')}</tr></thead>
          <tbody>
            ${officeRows}
            <tr><td class="row-lab">Hôpital (soignants)</td>${healthCells}</tr>
            <tr><td class="row-lab">Habitants · services</td>${svcCells}</tr>
          </tbody>
        </table>
        <div class="legend"><span><i class="leg-ok"></i>couvert (présents / besoin)</span><span><i class="leg-ko"></i>manque</span><span><i class="leg-na"></i>hors bloc</span></div>
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 2px">Fatigue des agents</div>
        ${fatigueRows || '<div class="ch-resume">Aucun agent.</div>'}
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 2px">Logements</div>
        ${homesRows}
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 2px">Trajets domicile → travail · moyenne ${num(avg)} km</div>
        ${commuteRows || '<div class="ch-resume">Aucun trajet.</div>'}
      </div>
    </div>`;
  }

  // ─────────────────────────────────────────────────────────── Connecteurs
  function renderConnecteurs() {
    const inv = connecteurs.inventory;
    const entries = inv.entries;
    const copy = releve.connectors || {};
    const cats = inv.categories;
    const items = entries.map((e) => {
      const probe = e.probeAvailable;
      const stateCls = e.status === 'ready' ? 'good' : probe ? 'warn' : 'bad';
      return `<details class="conn-item" data-id="${esc(e.id)}" data-search="${esc(`${e.label} ${e.id} ${e.vendor} ${e.category} ${e.description}`.toLowerCase())}" data-cat="${esc(e.category)}" data-probe="${probe ? 'yes' : 'no'}">
        <summary>
          <span class="conn-main">
            <span class="conn-name">${esc(e.label)} <code>${esc(e.id)}</code></span>
            <span class="conn-desc">${esc(e.description)}</span>
            <span class="conn-cat">${esc(e.category)} · ${esc(e.adapter)} · ${esc(e.auth)}</span>
          </span>
          <span class="badge ${probe ? 'warn' : 'bad'}">${probe ? 'sonde réelle' : 'sans sonde'}</span>
        </summary>
        <div class="conn-body">
          <div class="conn-kv">
            <span>État sans config : <b>${esc(e.stateLabel)}</b></span>
            <span>Lecture : ${esc(e.direction)}</span>
            <span>Opérationnel : ${e.operational ? 'oui' : 'non'}</span>
            <span>Données : ${esc((e.data || []).join(', '))}</span>
          </div>
          <div class="conn-req">${(e.requires || []).map((r) => `<code>${esc(r)}</code>`).join('') || '<span class="conn-note">aucune variable requise</span>'}</div>
          <div class="conn-kv">${e.docs ? `<a href="${esc(e.docs)}" target="_blank" rel="noopener noreferrer" style="color:var(--teal)">Documentation API ↗</a>` : ''}</div>
          <button class="btn small" data-action="probe" data-id="${esc(e.id)}" type="button">Sonder ce connecteur</button>
          <div class="conn-note">Côté serveur : <code>probeConnector('${esc(e.id)}', { env })</code>. Sur ce site statique, aucune sonde n’est exécutée et aucun secret n’est présent.</div>
        </div>
      </details>`;
    }).join('');
    $('view-connecteurs').innerHTML = `<div class="page">
      <div class="page-head"><h2>Connecteurs STARNET</h2><p>Copiés intégralement depuis <code>Jazzyrux/sextant</code> au commit <code>${esc(String(connecteurs.source.commit || '').slice(0, 8))}</code> · relevé du ${esc(String(connecteurs.generatedAt || '').slice(0, 10))}.</p></div>
      <div class="stat-grid">
        <div class="stat"><div class="s-val">${num(inv.counts.total)}</div><div class="s-lab">connecteurs entreprise</div></div>
        <div class="stat"><div class="s-val">${num(inv.operationalProbes)}</div><div class="s-lab">sondes réelles prêtes</div></div>
        <div class="stat"><div class="s-val">${num(inv.counts.ready)}</div><div class="s-lab">disponibles sans config</div></div>
        <div class="stat"><div class="s-val">${num(connecteurs.summary.keyless)}</div><div class="s-lab">sources sans clé</div></div>
        <div class="stat"><div class="s-val">${num(connecteurs.summary.accountRequired)}</div><div class="s-lab">sources à compte</div></div>
        <div class="stat"><div class="s-val">${num(connecteurs.summary.registers)}</div><div class="s-lab">registres mondiaux</div></div>
      </div>
      <div class="honesty">${esc(connecteurs.honesty)}</div>
      <div class="card">
        <div class="section-title" style="margin:0 0 4px">Copie dans ce dépôt</div>
        <div class="ch-resume">${num(copy.files)} fichiers · ${num(Math.round((copy.bytes || 0) / 1024))} Ko · commit source <code>${esc(String(copy.commit || '').slice(0, 10))}</code> · inventaire <code>${esc(copy.copy || 'connectors/COPIE.json')}</code>.<br>Les agents appellent <code>connectors/index.js</code> (inventaire, sonde, lecture, session MCP) côté serveur Node ; sans serveur ni identifiants, ils disent honnêtement qu’ils n’ont pas accès et s’appuient sur le relevé réel daté.</div>
      </div>
      <div class="card">
        <div class="section-title" style="margin:0 0 6px">Outils des bureaux</div>
        <div class="ch-resume">Les connecteurs entrants (CRM, ERP, bases, stockage, paiement) servent d’outils aux bureaux quand un serveur et des variables existent. Les sources publiques sans clé et la chaîne MCP publique complètent la boîte à outils des agents ; l’inventaire daté ci-dessus fait foi.</div>
      </div>
      <div class="toolbar">
        <input id="conn-search" class="search-input" type="search" placeholder="Rechercher un connecteur…" value="${esc(ui.connQuery)}" aria-label="Rechercher un connecteur" />
        <select id="conn-cat" class="filter-select" aria-label="Catégorie">
          <option value="all">Toutes catégories</option>
          ${cats.map((c) => `<option value="${esc(c)}" ${ui.connCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select id="conn-probe" class="filter-select" aria-label="Sonde" style="max-width:96px">
          <option value="all" ${ui.connProbe === 'all' ? 'selected' : ''}>Toutes</option>
          <option value="yes" ${ui.connProbe === 'yes' ? 'selected' : ''}>Avec sonde</option>
          <option value="no" ${ui.connProbe === 'no' ? 'selected' : ''}>Sans sonde</option>
        </select>
      </div>
      <div id="conn-count" class="section-title" style="margin:2px 2px 0"></div>
      <div id="conn-list">${items}</div>
    </div>`;
    const search = $('conn-search');
    if (search) search.addEventListener('input', () => { ui.connQuery = search.value; applyConnFilters(); });
    const cat = $('conn-cat');
    if (cat) cat.addEventListener('change', () => { ui.connCat = cat.value; applyConnFilters(); });
    const probe = $('conn-probe');
    if (probe) probe.addEventListener('change', () => { ui.connProbe = probe.value; applyConnFilters(); });
    applyConnFilters();
  }

  function applyConnFilters() {
    const q = ui.connQuery.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll('#conn-list .conn-item').forEach((node) => {
      const okQ = !q || node.dataset.search.includes(q);
      const okCat = ui.connCat === 'all' || node.dataset.cat === ui.connCat;
      const okProbe = ui.connProbe === 'all' || node.dataset.probe === ui.connProbe;
      const show = okQ && okCat && okProbe;
      node.classList.toggle('hidden', !show);
      if (show) shown += 1;
    });
    const count = $('conn-count');
    if (count) count.textContent = `${shown} connecteur(s) affiché(s) sur ${connecteurs.inventory.entries.length}`;
  }

  // ─────────────────────────────────────────────────────────── Fiches (sheet)
  function openSheet(html) {
    $('sheet').innerHTML = `<div class="sheet-handle"></div>${html}`;
    $('sheet-backdrop').hidden = false;
  }
  function closeSheet() { $('sheet-backdrop').hidden = true; $('sheet').innerHTML = ''; }

  function bipolar(label, value) {
    const v = clamp(Math.round(value), -100, 100);
    const w = Math.abs(v) / 2;
    const cls = v >= 0 ? 'pos' : 'neg';
    const style = v >= 0 ? `left:50%; width:${w}%` : `left:${50 - w}%; width:${w}%`;
    return `<div class="bipolar"><div class="bp-top"><span>${esc(label)}</span><span class="bp-val">${v > 0 ? '+' : ''}${v}</span></div><div class="bp-track"><i class="bp-fill ${cls}" style="${style}"></i></div></div>`;
  }

  function openAgentSheet(id) {
    const agent = state.agents.find((a) => a.id === id);
    if (!agent) return;
    const mind = deriveConsciousness(agent);
    const home = state.buildings.find((b) => b.id === agent.homeId);
    const work = state.buildings.find((b) => b.id === agent.workId);
    const office = activeOffices.find((o) => o.id === agent.officeId);
    const kindLabel = agent.kind === 'maire' ? 'Maire autonome' : agent.kind === 'patron' ? `Patron · ${office?.label || ''}` : `Agent · ${office?.label || ''}`;
    const blocks = (agent.shiftBlocks || []).map((b) => BLOCKS.find((x) => x.id === b)?.short || b).join(', ') || '—';
    const relations = Object.entries(agent.relations || {}).filter(([, v]) => v !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8)
      .map(([otherId, v]) => {
        const other = state.agents.find((x) => x.id === otherId);
        if (other) return `<span class="rel-chip ${v > 0 ? 'pos' : 'neg'}">${esc(other.name)} ${v > 0 ? '+' : ''}${v}</span>`;
        const pnj = state.pnj.find((x) => x.id === otherId);
        return pnj ? `<span class="rel-chip ${v > 0 ? 'pos' : 'neg'}">🏘 ${esc(pnj.name)} ${v > 0 ? '+' : ''}${v}</span>` : '';
      }).join('');
    const journal = state.journal.filter((j) => j.actorId === agent.id).slice(-8).reverse().map((j) => `<div class="j-entry">
      <div class="j-top"><span class="j-who">${esc(j.actorName)}</span><span>J${j.day} ${String(j.hour).padStart(2, '0')}h</span>${j.tone === 'good' ? '<span class="badge good">réussite</span>' : j.tone === 'warn' ? '<span class="badge warn">alerte</span>' : ''}</div>
      <div class="j-text">${esc(j.text)}</div>
      ${j.proof ? `<div class="j-proof">Preuve : ${esc(j.proof)}${j.source ? ` · ${esc(j.source)}` : ''}</div>` : j.source ? `<div class="j-proof">Source : ${esc(j.source)}</div>` : ''}
    </div>`).join('') || '<div class="ch-resume">Pas encore d’entrée de journal pour cet agent.</div>';
    const memories = mind.narrative.map((m) => `<div class="mem ${m.valence > 0.15 ? 'pos' : m.valence < -0.15 ? 'neg' : ''}"><span class="m-when">${esc(m.when)}</span><span>${esc(m.text)}</span></div>`).join('') || '<div class="ch-resume">Aucun souvenir marquant pour l’instant : laissez la ville tourner.</div>';

    openSheet(`
      <div class="sheet-head">
        <img class="portrait" src="${esc(agent.portrait)}" alt="Portrait généré de ${esc(agent.name)}" />
        <div style="min-width:0">
          <div class="sheet-title">${esc(agent.glyph || '')} ${esc(agent.name)}</div>
          <div class="sheet-sub">${esc(agent.role)}</div>
          <div style="margin-top:5px; display:flex; gap:5px; flex-wrap:wrap"><span class="badge accent">${esc(kindLabel)}</span>${agent.cell ? `<span class="badge">${esc(agent.cell)}</span>` : ''}</div>
        </div>
        <button class="sheet-close" data-action="close-sheet" type="button" aria-label="Fermer">✕</button>
      </div>
      <div class="kv-grid">
        <div class="kv"><div class="k">Humeur</div><div class="v">${Math.round(agent.mood)} / 100</div></div>
        <div class="kv"><div class="k">Fatigue</div><div class="v">${Math.round(agent.fatigue)} / 100</div></div>
        <div class="kv"><div class="k">Productivité</div><div class="v">${Math.round(productivityOf(agent) * 100)} %</div></div>
        <div class="kv"><div class="k">Blocs travaillés</div><div class="v">${esc(blocks)}</div></div>
        <div class="kv"><div class="k">Logement</div><div class="v">${esc(shortName(home))}</div></div>
        <div class="kv"><div class="k">Trajet</div><div class="v">${esc(shortName(work))} · ${kmBetween(state, agent.homeId, agent.workId) !== null ? `${num(kmBetween(state, agent.homeId, agent.workId))} km` : '—'}</div></div>
      </div>
      ${agent.mission ? `<div class="honesty" style="border-left-color:var(--accent)">Mission dans le bureau : ${esc(agent.mission)}${agent.source ? ` · <code>${esc(agent.source)}</code>` : ''}</div>` : agent.source ? `<div class="honesty">Source STARNET : <code>${esc(agent.source)}</code></div>` : ''}

      <div class="mind-card">
        <div class="mc-kicker">Conscience relative · simulée</div>
        <div class="mc-label">${esc(mind.label)}</div>
        <div class="mc-note">Vision du monde construite à partir de ce que cet agent vit dans la simulation (${mind.memoryCount} souvenir${mind.memoryCount > 1 ? 's' : ''} daté${mind.memoryCount > 1 ? 's' : ''}). Ce n’est pas une pensée réelle.</div>
        ${bipolar('Le maire', mind.mayor)}
        ${bipolar('Son patron', mind.patron)}
        ${bipolar('La ville', mind.city)}
        ${bipolar('Son travail', mind.work)}
        <div class="traits">${mind.traits.map((t) => `<span class="trait">${esc(t)}</span>`).join('')}</div>
        ${relations ? `<div class="section-title" style="margin:9px 0 2px">Relations</div><div class="relations">${relations}</div>` : ''}
        <div class="section-title" style="margin:9px 0 0">Souvenirs datés qui l’ont formée</div>
        <div class="mem-list">${memories}</div>
      </div>

      <div class="section-title" style="margin:12px 2px 0">Journal de l’agent</div>
      <div class="journal-list">${journal}</div>
    `);
  }

  function openPnjSheet(id) {
    const p = state.pnj.find((x) => x.id === id);
    if (!p) return;
    const home = state.buildings.find((b) => b.id === p.homeId);
    const work = state.buildings.find((b) => b.id === p.workId);
    const jobDef = PNJ_JOBS.find((j) => j.id === p.job);
    const blocks = (p.shiftBlocks || []).map((b) => BLOCKS.find((x) => x.id === b)?.short || b).join(', ') || '—';
    openSheet(`
      <div class="sheet-head">
        <img class="portrait" src="${esc(p.portrait)}" alt="Portrait généré de ${esc(p.name)}" />
        <div style="min-width:0">
          <div class="sheet-title">${esc(p.name)}</div>
          <div class="sheet-sub">${esc(p.jobLabel)} · ${p.age} ans</div>
          <div style="margin-top:5px; display:flex; gap:5px; flex-wrap:wrap"><span class="badge">Habitante / habitant (PNJ)</span><span class="badge accent">${esc(NEEDS[p.service]?.glyph || '')} ${esc(NEEDS[p.service]?.label || p.service)}</span></div>
        </div>
        <button class="sheet-close" data-action="close-sheet" type="button" aria-label="Fermer">✕</button>
      </div>
      <div class="kv-grid">
        <div class="kv"><div class="k">Humeur</div><div class="v">${Math.round(p.mood)} / 100</div></div>
        <div class="kv"><div class="k">Fatigue</div><div class="v">${Math.round(p.fatigue)} / 100</div></div>
        <div class="kv"><div class="k">Revenu mensuel</div><div class="v">${num(p.income)} €</div></div>
        <div class="kv"><div class="k">Enfants</div><div class="v">${p.children || 0}</div></div>
        <div class="kv"><div class="k">Logement</div><div class="v">${esc(shortName(home))}</div></div>
        <div class="kv"><div class="k">Lieu de travail</div><div class="v">${esc(work ? shortName(work) : 'sans lieu fixe')}</div></div>
        <div class="kv"><div class="k">Horaires</div><div class="v">${esc(blocks)}</div></div>
        <div class="kv"><div class="k">Arrivé·e au jour</div><div class="v">J${p.arrivedDay}</div></div>
      </div>
      <div class="honesty">Ce que fait cet habitant : ${esc(jobDef?.label || p.jobLabel)} — service « ${esc(NEEDS[p.service]?.label || p.service)} » pour les agents et les autres habitants.${jobDef?.building ? ` Il ou elle travaille dans un bâtiment de type ${esc(BUILDING_TYPES[jobDef.building]?.label || jobDef.building)}.` : ''} ${p.lifeEvent ? `<br>Dernier basculement de vie : ${esc(p.lifeEvent)}` : ''}</div>
      <div class="honesty" style="border-left-color:var(--violet)">Les habitants ont leur métier, leurs horaires, leurs revenus, leurs besoins, leurs humeurs et leur famille. Ils ne font pas le travail des bureaux et ne participent pas aux chantiers réels.</div>
    `);
  }

  function openBuildingSheet(id) {
    const b = state.buildings.find((x) => x.id === id);
    if (!b) return;
    const roleLabel = BUILDING_TYPES[b.type]?.label || b.type;
    const kindLabel = b.kind ? (HOUSING_KINDS[b.kind]?.short || COMMERCE_KINDS.find((k) => k.id === b.kind)?.label || b.kind) : roleLabel;
    const kvs = [];
    if (b.type === 'logement') {
      kvs.push(`<div class="kv"><div class="k">Lits</div><div class="v">${b.occupants.length} / ${b.beds}</div></div>`);
      kvs.push(`<div class="kv"><div class="k">Confort · loyer</div><div class="v">${Math.round((b.comfort || 0) * 100)} % · ${num(b.rent ?? 1)}</div></div>`);
    } else if (b.type === 'bureau') {
      kvs.push(`<div class="kv"><div class="k">Bureaux actifs</div><div class="v">${activeOffices.length}</div></div>`);
      kvs.push(`<div class="kv"><div class="k">Agents</div><div class="v">${state.agents.length}</div></div>`);
    } else {
      kvs.push(`<div class="kv"><div class="k">Capacité</div><div class="v">${Math.round(b.capacity || 0)}</div></div>`);
      kvs.push(`<div class="kv"><div class="k">Clients servis · perdus</div><div class="v">${num(Math.round(b.clientsServed || 0))} · ${num(Math.round(b.clientsLost || 0))}</div></div>`);
    }
    kvs.push(`<div class="kv"><div class="k">Ouvert au jour</div><div class="v">J${b.openedDay}</div></div>`);
    kvs.push(`<div class="kv"><div class="k">État</div><div class="v">${b.closed ? 'Fermé' : b.overflow > 0 ? `Déborde (${Math.round(b.overflow)} h)` : 'Ça tourne'}</div></div>`);
    let people = '';
    if (b.type === 'logement') {
      const names = b.occupants.map((pid) => state.agents.find((a) => a.id === pid)?.name || state.pnj.find((p) => p.id === pid)?.name).filter(Boolean);
      people = `<div class="section-title" style="margin:10px 2px 4px">Habitants (${names.length})</div><div class="relations">${names.map((n) => `<span class="rel-chip">${esc(n)}</span>`).join('') || '<span class="ch-resume">vide</span>'}</div>`;
    } else if (b.type === 'bureau') {
      people = `<div class="section-title" style="margin:10px 2px 4px">Bureaux dans ce bâtiment</div><div class="relations">${activeOffices.map((o) => `<span class="rel-chip">${esc(o.glyph)} ${esc(o.label)} — ${esc(o.patron.name)}</span>`).join('')}</div>`;
    } else {
      const workers = state.pnj.filter((p) => !p.left && p.workId === b.id).map((p) => p.name);
      const served = b.type === 'hopital' ? state.pnj.filter((p) => !p.left && p.service === 'sante').slice(0, 8).map((p) => p.name) : workers;
      if (served.length) people = `<div class="section-title" style="margin:10px 2px 4px">${b.type === 'hopital' ? 'Soignants (habitants)' : 'Travailleurs (habitants)'}</div><div class="relations">${served.map((n) => `<span class="rel-chip">${esc(n)}</span>`).join('')}</div>`;
    }
    openSheet(`
      <div class="sheet-head">
        <div class="sh-glyph">${esc(b.glyph)}</div>
        <div style="min-width:0">
          <div class="sheet-title">${esc(b.name)}</div>
          <div class="sheet-sub">${esc(kindLabel)} · ${esc(roleLabel)}</div>
          <div style="margin-top:5px"><span class="badge ${b.closed ? 'bad' : b.overflow > 0 ? 'warn' : 'good'}">${b.closed ? 'Fermé' : b.overflow > 0 ? 'Déborde — coup de main possible' : 'En activité'}</span></div>
        </div>
        <button class="sheet-close" data-action="close-sheet" type="button" aria-label="Fermer">✕</button>
      </div>
      <div class="kv-grid">${kvs.join('')}</div>
      ${people}
      ${b.overflow > 0 && !b.closed ? `<button class="btn teal block" style="margin-top:12px" data-action="coup" data-id="${esc(b.id)}" type="button">🤝 Donner un coup de main</button>` : ''}
      <div class="honesty">Un bâtiment qui déborde perd des clients. Touchez-le sur la ville pour un coup de main : plus vous enchaînez vite, plus le combo rapporte.</div>
    `);
  }

  // ─────────────────────────────────────────────────────────── Rapport d'absence
  function renderReport(report) {
    const r = report;
    const d = r.deltas || {};
    const deltaCell = (label, value, suffix = '') => {
      const cls = value > 0 ? 'pos' : value < 0 ? 'neg' : 'zero';
      const text = `${value > 0 ? '+' : ''}${num(value)}${suffix}`;
      return `<div class="delta ${cls}"><div class="d-val">${text}</div><div class="d-lab">${esc(label)}</div></div>`;
    };
    const vig = r.vignettes || {};
    const vigHtml = ['best', 'worst', 'life'].map((k) => {
      const v = vig[k];
      if (!v) return '';
      const cls = v.valence > 0.15 ? 'good' : v.valence < -0.15 ? 'bad' : 'warn';
      return `<div class="vignette ${cls}"><div class="v-title">${esc(v.title)}</div><div class="v-text">${esc(v.text)}</div></div>`;
    }).join('');
    const fl = r.mission.flambeau;
    const ho = r.mission.hopital;
    const realLines = (r.realAdvance || []).slice(-6).map((t) => `<div class="report-line">${esc(t)}</div>`).join('');
    const refusals = (r.mayorRefusals || []).map((x) => `<div class="report-line">${esc(x.title)} — refusé par le maire (${esc(x.reason)})</div>`).join('');
    const evidence = r.evidence || {};
    $('modal-root').innerHTML = `<div class="modal-overlay">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Rapport d'absence">
        <div class="report-head">
          <div class="report-kicker">Rapport d’absence</div>
          <div class="report-title">${esc(r.absenceLabel)} loin de la ville</div>
          <div class="report-sub">La ville a continué : ${num(r.simHours)} h de jeu écoulées · nous sommes au jour ${r.day}, ${String(r.time).padStart(2, '0')} h</div>
        </div>
        ${r.note ? `<div class="report-note">${esc(r.note)}</div>` : ''}
        <div class="vignettes">${vigHtml}</div>
        <div class="report-block">
          <h4>Missions</h4>
          <div class="report-line">${fl.assigned ? (fl.completed ? '✓ ' : '') + `« Reprendre le flambeau » : +${fl.gained} tâche(s) relue(s) (${fl.tasksDone}/${fl.tasksTotal})` : '« Reprendre le flambeau » : non lancée'}</div>
          <div class="report-line">${ho.assigned ? `« Hôpital de nuit » : ${ho.nightsCovered} nuit(s) couverte(s), +${ho.nightsGained} pendant l’absence · ${num(ho.spentGained)} € dépensés · avancement ${ho.progress} %` : '« Hôpital de nuit » : contrat non signé'}</div>
        </div>
        <div class="delta-grid">
          ${deltaCell('trésorerie', d.treasury, ' €')}
          ${deltaCell('popularité', d.popularity)}
          ${deltaCell('fiabilité', d.reliability)}
          ${deltaCell('population', d.population)}
          ${deltaCell('naissances', d.births)}
          ${deltaCell('arrivées', d.arrivals)}
          ${deltaCell('départs', -(d.left || 0))}
          ${deltaCell('ouvertures', d.opened)}
          ${deltaCell('fermetures', -(d.closed || 0))}
        </div>
        ${realLines ? `<div class="report-block"><h4>Ce que les agents ont réellement avancé</h4>${realLines}</div>` : ''}
        ${refusals ? `<div class="report-block"><h4>Ce que le maire a refusé seul</h4>${refusals}</div>` : ''}
        <div class="honesty" style="margin-top:10px">Relevé réel du ${esc(String(evidence.date || '').slice(0, 10))} · dépôt ${esc(evidence.source || '')} · commit <code>${esc(String(evidence.commit || '').slice(0, 8))}</code>. ${esc(evidence.honesty || '')}</div>
        <button class="btn primary block" style="margin-top:12px" data-action="report-close" type="button">Reprendre la main</button>
      </div>
    </div>`;
  }

  function showReport(report) {
    if (!report) return;
    renderReport(report);
  }

  // ─────────────────────────────────────────────────────────── Onboarding
  const SLIDES = [
    {
      art: '🌙🏙', cls: 'a1', title: 'La ville tourne, même sans vous',
      text: 'Un cycle de 24 min réelles = 24 h de jeu, en quatre blocs : Aube, Jour, Soir, Nuit. Les agents des bureaux travaillent sur de vrais chantiers ; les habitants (PNJ) font tourner les services du quotidien.',
      points: ['<b>Agents</b> = employés des bureaux : sources, données, intégration.', '<b>PNJ</b> = habitants : logement, commerce, santé, école, transport, loisirs.', `Le maire ${esc(state.mayor.name)} ouvre, arbitre et réorganise seul.`],
    },
    {
      art: '📋⚖', cls: 'a2', title: 'Donnez le cap : « Reprendre le flambeau »',
      text: 'Première mission disponible tout de suite : les bureaux relisent les preuves réelles et datées du relevé (catalogues, actualités, dérivation, MCP, taxis, connecteurs STARNET…).',
      points: ['Chaque tâche relue cite sa preuve : source, commit, date.', 'Le maire remonte les conflits : à vous d’arbitrer.', 'Vous pouvez signer aussi le contrat « Hôpital de nuit ».'],
    },
    {
      art: '🤝✨', cls: 'a3', title: 'Revenez : la ville a continué sans vous',
      text: 'Fermez l’app : à votre retour, un rapport d’absence d’une page raconte ce qui s’est passé, avec les avancées réelles des agents. En direct, touchez les bâtiments qui débordent pour un coup de main et enchaînez les combos.',
      points: ['<b>Décrets</b> : logement d’urgence, prime de nuit.', '<b>×3 Nuit</b> accélère les nuits de jeu.', 'Chaque agent développe une conscience relative simulée, lisible dans sa fiche.'],
    },
  ];
  function renderOnboarding() {
    const i = ui.onboardSlide;
    const s = SLIDES[i];
    $('modal-root').innerHTML = `<div class="modal-overlay">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Bienvenue dans Idle City">
        <div class="ob-art ${s.cls}"><span class="ob-float">${s.art}</span></div>
        <div class="ob-dots">${SLIDES.map((_, k) => `<span class="ob-dot ${k === i ? 'on' : ''}"></span>`).join('')}</div>
        <div class="ob-title">${esc(s.title)}</div>
        <div class="ob-text">${esc(s.text)}</div>
        <div class="ob-points">${s.points.map((p) => `<div class="ob-point"><span>•</span><span>${p}</span></div>`).join('')}</div>
        <div class="ob-actions">
          ${i > 0 ? `<button class="btn" data-action="onboarding-prev" type="button">Retour</button>` : `<button class="btn" data-action="onboarding-skip" type="button">Passer</button>`}
          ${i < SLIDES.length - 1
            ? `<button class="btn primary" data-action="onboarding-next" type="button">Suivant →</button>`
            : `<button class="btn primary" data-action="onboarding-start" type="button">▶ Lancer la mission</button>`}
        </div>
      </div>
    </div>`;
  }
  function showOnboarding() {
    ui.onboardSlide = 0;
    renderOnboarding();
  }
  function closeModal() { $('modal-root').innerHTML = ''; }

  // ─────────────────────────────────────────────────────────── Actions
  function doCoup(buildingId) {
    const res = coupDeMain(state, releve, buildingId);
    if (!res.ok) {
      if (res.reason === 'ce bâtiment ne déborde pas') openBuildingSheet(buildingId);
      else toast(res.reason || 'Impossible', 'warn');
      return;
    }
    state.flags.coupHintSeen = true;
    state.coup.lastText = res.text;
    scene.burstAt(buildingId, { text: res.text, color: res.combo >= 4 ? '#ff9f6e' : '#ffd166', count: Math.min(34, 14 + res.combo * 3), state });
    if (res.combo >= 2) toast(`Combo ×${res.combo} · ${res.text}`, 'good', 1100);
    if (navigator.vibrate) { try { navigator.vibrate(res.combo >= 3 ? 18 : 8); } catch { /* ignoré */ } }
    save({action:"coup",id:buildingId});
    refresh(true);
  }

  function onBuildingClick(id) {
    const b = state.buildings.find((x) => x.id === id);
    if (!b) return;
    if (b.closed) { toast(`${b.name} est fermé`, 'warn'); openBuildingSheet(id); return; }
    if (b.overflow > 0 || (b.boostUntil && b.boostUntil > Date.now())) { doCoup(id); return; }
    openBuildingSheet(id);
  }

  function handleAction(action, el) {
    if (action === 'assign-flambeau') {
      const res = assignMission(state, releve, 'flambeau');
      if (res.ok) { toast('Mission lancée : « Reprendre le flambeau »', 'good'); save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost}); if (ui.tab === 'missions') renderMissions(); refresh(true); } else toast(res.reason || 'Déjà lancée', 'warn');
    } else if (action === 'assign-hopital') {
      const res = assignMission(state, releve, 'hopital');
      if (res.ok) { toast('Contrat signé : « Hôpital de nuit »', 'good'); save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost}); renderMissions(); refresh(true); } else toast(res.reason || 'Déjà signé', 'warn');
    } else if (action === 'retire-flambeau' || action === 'retire-hopital') {
      const id = action === 'retire-flambeau' ? 'flambeau' : 'hopital';
      const res = retireMission(state, id);
      if (res.ok) { toast('Mission retirée', 'warn'); save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost}); renderMissions(); refresh(true); }
    } else if (action === 'conflict') {
      const res = applyConflict(state, releve, el.dataset.id, el.dataset.option);
      if (res.ok) {
        toast(`Arbitrage : ${res.option.label}`, res.option.tone === 'good' ? 'good' : 'warn');
        if (res.conflict.buildingId) scene.pulseBuilding(res.conflict.buildingId, state);
        save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost});
        if (ui.tab === 'missions') renderMissions();
        refresh(true);
      } else toast(res.reason || 'Arbitrage impossible', 'bad');
    } else if (action === 'decree-logement' || action === 'decree-primeNuit') {
      const id = action === 'decree-logement' ? 'logement' : 'primeNuit';
      const res = useDecree(state, releve, id);
      if (res.ok) {
        toast(res.text || 'Décret signé', 'good');
        if (res.target) scene.pulseBuilding(res.target, state);
        if (id === 'primeNuit') scene.pulseBuilding(state.buildings.find((b) => b.type === 'hopital')?.id, state);
        save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost});
        refresh(true);
      } else toast(res.reason || 'Décret indisponible', 'warn');
    } else if (action === 'toggle-night') {
      state.nightBoost = !state.nightBoost;
      const block = blockOfHour(state.time);
      toast(state.nightBoost ? (block.id === 'nuit' ? 'Nuit ×3 activée' : 'Nuit ×3 activée — effet au prochain bloc Nuit') : 'Nuit ×3 désactivée', 'info');
      save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost});
      refresh(true);
    } else if (action === 'coup') {
      doCoup(el.dataset.id);
      closeSheet();
    } else if (action === 'agent') {
      openAgentSheet(el.dataset.id);
    } else if (action === 'pnj') {
      openPnjSheet(el.dataset.id);
    } else if (action === 'close-sheet') {
      closeSheet();
    } else if (action === 'report-open') {
      showReport(state.lastReport);
    } else if (action === 'report-close') {
      closeModal();
    } else if (action === 'bureau-tab') {
      ui.bureau = el.dataset.id;
      renderMissions();
    } else if (action === 'pnj-filter') {
      ui.pnjFilter = el.dataset.id;
      renderEquipe();
    } else if (action === 'probe') {
      const e = connecteurs.inventory.entries.find((x) => x.id === el.dataset.id);
      const missing = (e?.missing || e?.requires || []).slice(0, 4).join(', ');
      toast(`Sonde impossible sur ce site statique. Il faut un serveur Node et : ${missing || 'les variables du connecteur'}`, 'warn', 3600);
    } else if (action === 'onboarding-next') {
      ui.onboardSlide = Math.min(SLIDES.length - 1, ui.onboardSlide + 1);
      renderOnboarding();
    } else if (action === 'onboarding-prev') {
      ui.onboardSlide = Math.max(0, ui.onboardSlide - 1);
      renderOnboarding();
    } else if (action === 'onboarding-skip') {
      state.flags.onboarded = true;
      state.flags.tutorialSeen = true;
      closeModal();
      save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost});
      refresh(true);
    } else if (action === 'onboarding-start') {
      state.flags.onboarded = true;
      state.flags.tutorialSeen = true;
      assignMission(state, releve, 'flambeau');
      closeModal();
      save({action,id:el.dataset.id,option:el.dataset.option,enabled:state.nightBoost});
      switchTab('ville');
      toast('Mission lancée : « Reprendre le flambeau » — les bureaux s’y mettent', 'good');
      refresh(true);
    }
  }

  app.addEventListener('click', (event) => {
    if (event.target.closest('#sheet-backdrop') === event.target) { closeSheet(); return; }
    const modalOverlay = event.target.classList?.contains('modal-overlay') ? event.target : null;
    if (modalOverlay && ui.tab && state.flags.onboarded && $('modal-root').querySelector('[data-action="report-close"]')) { closeModal(); return; }
    const tabBtn = event.target.closest('[data-tab]');
    if (tabBtn) {
      switchTab(tabBtn.dataset.tab);
      return;
    }
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      if (actionEl.disabled) return;
      handleAction(actionEl.dataset.action, actionEl);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { closeSheet(); if ($('modal-root').innerHTML && state.flags.onboarded) closeModal(); }
  });

  // ─────────────────────────────────────────────────────────── refresh
  function renderActiveView() {
    if (ui.tab === 'missions') renderMissions();
    else if (ui.tab === 'equipe') renderEquipe();
    else if (ui.tab === 'planning') renderPlanning();
  }

  function computeSig() {
    const mFl = state.missions.flambeau;
    const mHo = state.missions.hopital;
    return [
      ui.tab, ui.bureau, ui.pnjFilter,
      state.day, Math.floor(state.time), blockOfHour(state.time).id,
      state.stats.tasksDone, mFl.assigned ? 1 : 0, mFl.completed ? 1 : 0,
      mHo.assigned ? 1 : 0, mHo.completed ? 1 : 0, mHo.nightsCovered, Math.round(mHo.progress * 100),
      state.conflicts.map((c) => c.id).join(','),
      Object.values(state.decrees).map((d) => d.charges).join(','),
      Math.round(state.treasury), Math.round(state.popularity), Math.round(state.reliability),
      state.buildings.length, state.buildings.filter((b) => b.overflow > 0).length,
      state.pnj.filter((p) => !p.left).length, state.agents.length,
      state.nightBoost ? 1 : 0, state.flags.onboarded ? 1 : 0,
      state.feed.length, state.journal.length, state.lastReport?.id || '',
    ].join('|');
  }

  function refresh(force = false) {
    const now = Date.now();
    const sig = computeSig();
    const changed = sig !== ui.sig;
    if (!force && !changed && now - ui.fullAt < 900) return;
    ui.sig = sig;
    ui.fullAt = now;
    renderHud();
    renderSceneChrome();
    if (ui.tab === 'ville') renderVillePanel();
    if (force || changed) renderActiveView();
  }

  // expose building click to the SVG scene
  window.__idleHandlers = { buildingClick: onBuildingClick };

  return {
    refresh,
    switchTab,
    closeSheet,
    showReport,
    showOnboarding,
    toast,
    onBuildingClick,
    openAgentSheet,
    openPnjSheet,
    openBuildingSheet,
    get tab() { return ui.tab; },
  };
}
