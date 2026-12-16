/**
 * Rendu animé de la ville : scène SVG (grille 12×12, routes, bâtiments, Lampadaires,
 * étoiles, lune/soleil), personnages qui se déplacent entre logement et travail,
 * débordements, bursts de particules du coup de main.
 */
import { BLOCKS, BLOCK_BY_ID, GRID, blockOfHour } from './game/constants.js';
import { makeRng } from './game/rng.js';
import { PNJ_JOBS } from './game/constants.js';

const CELL = 60;
const SIZE = GRID * CELL;
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    node.setAttribute(key, String(value));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function windowsFor(b, seed) {
  const rng = makeRng(seed, `win-${b.id}`);
  const w = b.w * CELL;
  const h = b.h * CELL;
  const cols = Math.max(2, Math.round(b.w / 0.42));
  const rows = Math.max(2, Math.round(b.h / 0.46));
  const marginX = w * 0.16;
  const top = h * 0.26;
  const areaW = w * 0.68;
  const areaH = h * 0.52;
  const winW = Math.max(4, areaW / cols - 3);
  const winH = Math.max(4, areaH / rows - 3);
  const list = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      list.push({
        x: marginX + (c * areaW) / cols,
        y: top + (r * areaH) / rows,
        w: winW,
        h: winH,
        lit: rng.chance(0.6),
      });
    }
  }
  return list;
}

const PALETTE = {
  logement: { wall: '#f1ddba', wall2: '#e2c594', roof: '#c8674a', accent: '#8a4b34' },
  commerce: { wall: '#d8f1ea', wall2: '#a9dccf', roof: '#2f9a8a', accent: '#1f6f64' },
  bureau: { wall: '#9db6e8', wall2: '#6d8bd0', roof: '#3f5ea8', accent: '#2b3f7c' },
  usine: { wall: '#b3bac6', wall2: '#8e97a6', roof: '#5c6474', accent: '#3c4250' },
  bar: { wall: '#3b2142', wall2: '#2a1730', roof: '#ff6f91', accent: '#ffb347' },
  hopital: { wall: '#f7f9ff', wall2: '#dfe7fb', roof: '#e05263', accent: '#b33245' },
  ecole: { wall: '#ffe2a8', wall2: '#f6cc72', roof: '#d1843c', accent: '#9a5a22' },
};

function drawBuilding(parent, b, index) {
  const pal = PALETTE[b.type] || PALETTE.logement;
  const x = b.x * CELL;
  const y = b.y * CELL;
  const w = b.w * CELL;
  const h = b.h * CELL;
  const g = el('g', {
    class: `building building-${b.type}`,
    'data-id': b.id,
    transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`,
    tabindex: '0',
    role: 'button',
    'aria-label': b.name,
  }, parent);
  // ombre
  el('ellipse', { cx: w / 2, cy: h - 3, rx: w * 0.46, ry: 7, fill: 'rgba(10,14,30,0.28)' }, g);
  // halo de boost / débordement
  el('rect', { class: 'boost-halo', x: -5, y: -5, width: w + 10, height: h + 10, rx: 18, fill: 'none' }, g);
  if (b.type === 'logement') {
    el('rect', { x: w * 0.08, y: h * 0.28, width: w * 0.84, height: h * 0.62, rx: 6, fill: pal.wall }, g);
    el('polygon', { points: `${w * 0.02},${h * 0.34} ${w * 0.5},${h * 0.08} ${w * 0.98},${h * 0.34} ${w * 0.5},${h * 0.2}`, fill: pal.roof }, g);
    el('polygon', { points: `${w * 0.02},${h * 0.34} ${w * 0.5},${h * 0.08} ${w * 0.98},${h * 0.34} ${w * 0.92},${h * 0.4} ${w * 0.5},${h * 0.17} ${w * 0.08},${h * 0.4}`, fill: pal.roof, opacity: 0.92 }, g);
    // porte
    el('rect', { x: w * 0.44, y: h * 0.76, width: w * 0.12, height: h * 0.16, rx: 2, fill: pal.accent }, g);
    el('circle', { class: 'chimney-smoke', cx: w * 0.8, cy: h * 0.12, r: 3, fill: '#fff', opacity: 0.35 }, g);
  } else if (b.type === 'bureau') {
    el('rect', { x: w * 0.12, y: h * 0.12, width: w * 0.76, height: h * 0.8, rx: 8, fill: pal.wall2 }, g);
    el('rect', { x: w * 0.1, y: h * 0.08, width: w * 0.8, height: h * 0.14, rx: 5, fill: pal.roof }, g);
    el('rect', { x: w * 0.2, y: h * 0.02, width: w * 0.14, height: h * 0.1, rx: 2, fill: pal.accent }, g);
    el('rect', { x: w * 0.44, y: h * 0.9, width: w * 0.14, height: h * 0.1, rx: 2, fill: pal.accent }, g);
  } else if (b.type === 'usine') {
    el('rect', { x: w * 0.08, y: h * 0.34, width: w * 0.84, height: h * 0.58, rx: 4, fill: pal.wall2 }, g);
    el('polygon', { points: `${w * 0.08},${h * 0.34} ${w * 0.24},${h * 0.16} ${w * 0.24},${h * 0.34} ${w * 0.42},${h * 0.16} ${w * 0.42},${h * 0.34}`, fill: pal.roof }, g);
    el('rect', { x: w * 0.68, y: h * 0.06, width: w * 0.12, height: h * 0.34, rx: 3, fill: pal.accent }, g);
    for (let i = 0; i < 3; i += 1) {
      el('circle', { class: 'smoke', cx: w * 0.74 + i * 3, cy: h * 0.02 - i * 6, r: 4 + i * 2, fill: '#e8ecf5', opacity: 0.4 - i * 0.1 }, g);
    }
    el('rect', { x: w * 0.42, y: h * 0.72, width: w * 0.16, height: h * 0.2, rx: 2, fill: pal.accent }, g);
  } else if (b.type === 'bar') {
    el('rect', { x: w * 0.08, y: h * 0.3, width: w * 0.84, height: h * 0.62, rx: 6, fill: pal.wall2 }, g);
    el('rect', { x: w * 0.06, y: h * 0.26, width: w * 0.88, height: h * 0.12, rx: 4, fill: pal.roof }, g);
    const stripes = 5;
    for (let i = 0; i < stripes; i += 1) {
      el('rect', { x: w * 0.1 + (i * w * 0.8) / stripes, y: h * 0.27, width: (w * 0.8) / stripes / 2, height: h * 0.1, fill: pal.accent, opacity: 0.9 }, g);
    }
    el('circle', { class: 'neon', cx: w * 0.5, cy: h * 0.56, r: w * 0.1, fill: 'none', stroke: '#ffd166', 'stroke-width': 3 }, g);
    el('text', { x: w * 0.5, y: h * 0.59, 'text-anchor': 'middle', 'font-size': 13, fill: '#ffd166', class: 'neon-text' }, g).textContent = 'BAR';
  } else if (b.type === 'hopital') {
    el('rect', { x: w * 0.08, y: h * 0.22, width: w * 0.84, height: h * 0.7, rx: 8, fill: pal.wall }, g);
    el('rect', { x: w * 0.06, y: h * 0.16, width: w * 0.88, height: h * 0.14, rx: 6, fill: pal.roof }, g);
    // croix rouge
    el('rect', { x: w * 0.47, y: h * 0.02, width: w * 0.06, height: h * 0.1, rx: 1, fill: '#fff' }, g);
    el('rect', { x: w * 0.465, y: h * 0.045, width: w * 0.07, height: h * 0.04, rx: 1, fill: '#fff' }, g);
    el('rect', { x: w * 0.44, y: h * 0.78, width: w * 0.12, height: h * 0.14, rx: 3, fill: pal.accent }, g);
  } else if (b.type === 'commerce') {
    el('rect', { x: w * 0.08, y: h * 0.32, width: w * 0.84, height: h * 0.6, rx: 6, fill: pal.wall }, g);
    el('rect', { x: w * 0.04, y: h * 0.26, width: w * 0.92, height: h * 0.14, rx: 4, fill: pal.roof }, g);
    for (let i = 0; i < 4; i += 1) {
      el('rect', { x: w * 0.08 + i * w * 0.22, y: h * 0.27, width: w * 0.11, height: h * 0.12, fill: '#fff', opacity: 0.75 }, g);
    }
    el('rect', { x: w * 0.43, y: h * 0.74, width: w * 0.14, height: h * 0.18, rx: 2, fill: pal.accent }, g);
  } else {
    el('rect', { x: w * 0.08, y: h * 0.3, width: w * 0.84, height: h * 0.62, rx: 6, fill: pal.wall }, g);
    el('rect', { x: w * 0.06, y: h * 0.24, width: w * 0.88, height: h * 0.12, rx: 4, fill: pal.roof }, g);
  }

  // Fenêtres (allumées selon l'heure)
  const wins = windowsFor(b, 'windows');
  wins.forEach((wn, i) => {
    if (b.type !== 'bureau' && b.type !== 'bar') {
      el('rect', {
        class: `window win-${i}`,
        x: wn.x,
        y: wn.y,
        width: wn.w,
        height: wn.h,
        rx: 1.5,
        fill: '#2a3550',
        opacity: 0.55,
      }, g);
    }
  });
  if (b.type === 'bureau') {
    // grille de fenêtres vitrées
    const cols = 4;
    const rows = 5;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        el('rect', {
          class: `window win-${r * cols + c}`,
          x: w * 0.19 + (c * w * 0.62) / cols,
          y: h * 0.26 + (r * h * 0.52) / rows,
          width: (w * 0.62) / cols - 4,
          height: (h * 0.52) / rows - 4,
          rx: 1.5,
          fill: '#33456f',
          opacity: 0.75,
        }, g);
      }
    }
  }

  // Pastille emoji (repère visuel rapide)
  el('text', {
    class: 'building-glyph',
    x: w * 0.5,
    y: h * 0.46,
    'text-anchor': 'middle',
    'font-size': b.type === 'bureau' || b.type === 'hopital' ? 26 : 22,
  }, g).textContent = b.glyph;

  // Badge de débordement (coup de main)
  const badge = el('g', { class: 'overflow-badge', 'aria-hidden': 'true', transform: `translate(${w - 12} ${6}) scale(0)`, style: 'display:none' }, g);
  el('circle', { r: 15, fill: '#ff5a5f', stroke: '#fff', 'stroke-width': 2.5 }, badge);
  el('text', { y: 5, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 800, fill: '#fff' }, badge).textContent = '!';
  // Pastille de fermeture
  el('g', { class: 'closed-cover', transform: `translate(0 0)` }, g);

  g.addEventListener('click', (event) => {
    event.stopPropagation();
    g.classList.add('pressed');
    setTimeout(() => g.classList.remove('pressed'), 160);
    if (typeof window !== 'undefined' && window.__idleHandlers?.buildingClick) {
      window.__idleHandlers.buildingClick(b.id);
    }
  });
  g.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      g.dispatchEvent(new Event('click'));
    }
  });
  return g;
}

export function createScene(svg, canvas) {
  svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  svg.innerHTML = '';
  const defs = el('defs', {}, svg);
  const lampGlow = el('radialGradient', { id: 'lampGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#ffe9a8', 'stop-opacity': 0.9 }, lampGlow);
  el('stop', { offset: '100%', 'stop-color': '#ffe9a8', 'stop-opacity': 0 }, lampGlow);
  const skyGlow = el('radialGradient', { id: 'skyGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#fff6d8', 'stop-opacity': 0.5 }, skyGlow);
  el('stop', { offset: '100%', 'stop-color': '#fff6d8', 'stop-opacity': 0 }, skyGlow);

  const bg = el('g', { id: 'scene-background' }, svg);
  // Sol et quartiers
  el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, rx: 20, class: 'ground-base' }, bg);
  const rng = makeRng('scene-decor', 'v1');
  // Routes : bandes à x=3, x=7, y=3, y=7 (et bordure)
  const roadXs = [3 * CELL, 7 * CELL, SIZE - 16];
  const roadYs = [3 * CELL, 7 * CELL, SIZE - 16];
  for (const rx of roadXs) {
    el('rect', { x: rx - 15, y: 6, width: 30, height: SIZE - 12, rx: 9, class: 'road' }, bg);
    el('line', { x1: rx, y1: 14, x2: rx, y2: SIZE - 14, class: 'road-dash' }, bg);
  }
  for (const ry of roadYs) {
    el('rect', { x: 6, y: ry - 15, width: SIZE - 12, height: 30, rx: 9, class: 'road' }, bg);
    el('line', { x1: 14, y1: ry, x2: SIZE - 14, y2: ry, class: 'road-dash' }, bg);
  }
  // Trottoirs clairs
  for (const rx of [3 * CELL, 7 * CELL]) {
    el('rect', { x: rx - 20, y: 6, width: 4, height: SIZE - 12, rx: 2, class: 'curb' }, bg);
    el('rect', { x: rx + 16, y: 6, width: 4, height: SIZE - 12, rx: 2, class: 'curb' }, bg);
  }
  for (const ry of [3 * CELL, 7 * CELL]) {
    el('rect', { x: 6, y: ry - 20, width: SIZE - 12, height: 4, rx: 2, class: 'curb' }, bg);
    el('rect', { x: 6, y: ry + 16, width: SIZE - 12, height: 4, rx: 2, class: 'curb' }, bg);
  }
  // Parcs : arbres et bancs sur les espaces libres
  const trees = [];
  for (let i = 0; i < 26; i += 1) {
    const tx = 26 + rng() * (SIZE - 52);
    const ty = 26 + rng() * (SIZE - 52);
    const onRoadX = roadXs.some((rx) => Math.abs(tx - rx) < 26);
    const onRoadY = roadYs.some((ry) => Math.abs(ty - ry) < 26);
    if (onRoadX || onRoadY) continue;
    trees.push({ tx, ty, s: 0.8 + rng() * 0.5, hue: rng.int(0, 3) });
  }
  const treeLayer = el('g', { id: 'scene-trees' }, bg);
  for (const t of trees) {
    const g = el('g', { transform: `translate(${t.tx.toFixed(1)} ${t.ty.toFixed(1)}) scale(${t.s.toFixed(2)})` }, treeLayer);
    el('rect', { x: -2, y: 2, width: 4, height: 10, rx: 1.5, fill: '#6b4a2f' }, g);
    el('circle', { cx: 0, cy: -2, r: 10, fill: t.hue === 0 ? '#3f9c5a' : t.hue === 1 ? '#4cae63' : t.hue === 2 ? '#2f8a55' : '#59b56d' }, g);
    el('circle', { cx: -4, cy: -6, r: 5, fill: '#7ed087', opacity: 0.55 }, g);
  }
  // Lampadaires aux intersections
  const lampLayer = el('g', { id: 'scene-lamps' }, bg);
  const lamps = [];
  for (const lx of [3 * CELL, 7 * CELL]) {
    for (const ly of [3 * CELL, 7 * CELL, 0.8 * CELL, SIZE - 0.8 * CELL]) {
      lamps.push({ x: lx + 19, y: ly - 16 });
      lamps.push({ x: lx - 19, y: ly + 16 });
    }
  }
  for (const lamp of lamps) {
    const g = el('g', { class: 'lamp' }, lampLayer);
    el('circle', { cx: lamp.x, cy: lamp.y, r: 30, fill: 'url(#lampGlow)', class: 'lamp-glow' }, g);
    el('rect', { x: lamp.x - 1.5, y: lamp.y, width: 3, height: 15, rx: 1.5, fill: '#4a5068' }, g);
    el('circle', { cx: lamp.x, cy: lamp.y, r: 4, class: 'lamp-bulb' }, g);
  }
  // Ciel : étoiles, lune, soleil, nuages
  const sky = el('g', { id: 'scene-sky' }, svg);
  const starLayer = el('g', { class: 'stars' }, sky);
  for (let i = 0; i < 46; i += 1) {
    const sx = rng() * SIZE;
    const sy = rng() * SIZE * 0.55;
    el('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: (0.8 + rng() * 1.8).toFixed(2), fill: '#fff', opacity: (0.35 + rng() * 0.65).toFixed(2), class: i % 4 === 0 ? 'twinkle' : '' }, starLayer);
  }
  const moon = el('g', { class: 'moon', transform: 'translate(612 76)' }, sky);
  el('circle', { r: 30, fill: '#fff6d2', opacity: 0.16 }, moon);
  el('circle', { r: 19, fill: '#fff3c4' }, moon);
  el('circle', { cx: 8, cy: -5, r: 17, fill: 'var(--sky-moon-cut, #0d1736)' }, moon);
  const sun = el('g', { class: 'sun', transform: 'translate(620 80)' }, sky);
  el('circle', { r: 42, fill: 'url(#skyGlow)' }, sun);
  el('circle', { r: 22, fill: '#ffe08a' }, sun);
  el('circle', { r: 28, fill: '#ffd166', opacity: 0.25 }, sun);
  const cloudLayer = el('g', { class: 'clouds' }, sky);
  for (let i = 0; i < 4; i += 1) {
    const cg = el('g', { class: `cloud cloud-${i}`, transform: `translate(${80 + i * 170} ${70 + (i % 2) * 60})` }, cloudLayer);
    el('ellipse', { cx: 0, cy: 0, rx: 34, ry: 13, fill: '#fff', opacity: 0.5 }, cg);
    el('ellipse', { cx: 22, cy: -6, rx: 22, ry: 12, fill: '#fff', opacity: 0.45 }, cg);
    el('ellipse', { cx: -20, cy: 3, rx: 20, ry: 10, fill: '#fff', opacity: 0.4 }, cg);
  }

  const buildingLayer = el('g', { id: 'scene-buildings' }, svg);
  const personLayer = el('g', { id: 'scene-people' }, svg);

  const tokens = new Map();
  let buildingSig = '';
  let blockSig = '';
  let hoverId = null;
  let fx = [];
  let lastFrame = 0;

  function buildingSignature(state) {
    return state.buildings.map((b) => `${b.id}:${b.x}:${b.y}:${b.w}:${b.h}:${b.closed ? 1 : 0}:${b.kind || ''}`).join('|');
  }

  function sync(state) {
    const sig = buildingSignature(state);
    if (sig !== buildingSig) {
      buildingSig = sig;
      buildingLayer.innerHTML = '';
      state.buildings.forEach((b, index) => drawBuilding(buildingLayer, b, index));
    }
    // état des bâtiments (fermé, boost, débordement)
    for (const b of state.buildings) {
      const node = buildingLayer.querySelector(`[data-id="${b.id}"]`);
      if (!node) continue;
      node.classList.toggle('is-closed', Boolean(b.closed));
      node.classList.toggle('is-boosted', Boolean(b.boostUntil && b.boostUntil > Date.now()));
      node.classList.toggle('is-overflow', b.overflow >= 0.8 && !b.closed);
      const badge = node.querySelector('.overflow-badge');
      if (badge) {
        const show = b.overflow >= 0.8 && !b.closed;
        badge.style.display = show ? '' : 'none';
        badge.setAttribute('transform', `translate(${(b.w * CELL - 12).toFixed(1)} 6) scale(${show ? 1 : 0})`);
      }
    }
    const block = blockOfHour(state.time);
    if (block.id !== blockSig) {
      blockSig = block.id;
      svg.parentElement?.setAttribute('data-block', block.id);
      document.documentElement.setAttribute('data-block', block.id);
    }
    // fenêtres allumées
    for (const b of state.buildings) {
      const node = buildingLayer.querySelector(`[data-id="${b.id}"]`);
      if (!node) continue;
      const wins = node.querySelectorAll('.window');
      const rngW = makeRng(`${state.seed}-${b.id}`, `lit-${block.id}-${state.day}`);
      const litChance =
        b.closed ? 0.02
          : b.type === 'logement' ? (block.id === 'nuit' || block.id === 'soir' ? 0.72 : 0.18)
            : b.type === 'bureau' ? (['aube', 'jour', 'soir'].includes(block.id) ? 0.85 : 0.12)
              : b.type === 'bar' ? (block.id === 'soir' || block.id === 'nuit' ? 0.92 : 0.2)
                : b.type === 'hopital' ? 0.8
                  : b.type === 'usine' ? (['aube', 'jour'].includes(block.id) ? 0.75 : 0.15)
                    : b.type === 'ecole' ? (['aube', 'jour'].includes(block.id) ? 0.85 : 0.05)
                      : ['aube', 'jour', 'soir'].includes(block.id) ? 0.8 : 0.25;
      const warm = b.type === 'bar' ? '#ff8fd0' : b.type === 'hopital' ? '#c9f5ff' : '#ffd66b';
      wins.forEach((winNode) => {
        const idx = Number((winNode.getAttribute('class').match(/win-(\d+)/) || [])[1] || 0);
        const r = makeRng(`${state.seed}-${b.id}-${idx}`, `lit-${block.id}-${state.day}`);
        const lit = b.boostUntil > Date.now() || r.chance(litChance);
        winNode.setAttribute('fill', lit ? warm : '#2a3550');
        winNode.setAttribute('opacity', lit ? 0.95 : 0.45);
      });
    }
    // jetons de personnages
    const people = [
      ...state.agents.map((a) => ({ id: a.id, kind: a.kind === 'maire' ? 'maire' : a.kind === 'patron' ? 'patron' : 'agent', homeId: a.homeId, workId: a.workId, shiftBlocks: a.shiftBlocks, color: a.kind === 'agent' ? '#ffd166' : a.kind === 'patron' ? '#ff9f6e' : '#8ff0d0' })),
      ...state.pnj.filter((p) => !p.left).map((p) => ({ id: p.id, kind: 'pnj', homeId: p.homeId, workId: p.workId, shiftBlocks: p.shiftBlocks, color: p.color })),
    ];
    const alive = new Set(people.map((p) => p.id));
    for (const [id, token] of tokens) {
      if (!alive.has(id)) {
        token.node.remove();
        tokens.delete(id);
      }
    }
    for (const person of people) {
      if (!tokens.has(person.id)) {
        const node = el('g', { class: `person person-${person.kind}`, 'data-person': person.id }, personLayer);
        el('circle', { r: person.kind === 'pnj' ? 7.2 : 8, fill: person.color, stroke: '#0d1428', 'stroke-width': 2 }, node);
        el('circle', { cy: -6.4, r: 3.8, fill: person.color, stroke: '#0d1428', 'stroke-width': 1.5 }, node);
        if (person.kind === 'agent' || person.kind === 'patron' || person.kind === 'maire') {
          el('circle', { r: 12, fill: 'none', stroke: person.kind === 'maire' ? '#8ff0d0' : '#ffd166', 'stroke-width': 1.4, opacity: 0.6 }, node);
        }
        tokens.set(person.id, { node, x: null, y: null, from: null, to: null, started: 0, targetKey: null, dur: 1500, person });
      } else {
        tokens.get(person.id).person = person;
      }
    }
  }

  function placeCenter(b) {
    return { x: (b.x + b.w / 2) * CELL, y: (b.y + b.h / 2) * CELL + 8 };
  }
  function nearestRoadRow(cy) {
    return (cy < 6 ? 3 : 7) * CELL;
  }
  function nearestRoadCol(cx) {
    return (cx < 6 ? 3 : 7) * CELL;
  }
  function commutePath(home, work) {
    const a = placeCenter(home);
    const b = placeCenter(work);
    const ry1 = nearestRoadRow(a.y);
    const rx1 = nearestRoadCol(a.x);
    const ry2 = nearestRoadRow(b.y);
    const rx2 = nearestRoadCol(b.x);
    return [a, { x: a.x, y: ry1 }, { x: rx1, y: ry1 }, { x: rx1, y: ry2 }, { x: rx2, y: ry2 }, { x: b.x, y: ry2 }, b];
  }
  function pointOnPath(path, t) {
    if (t <= 0) return path[0];
    if (t >= 1) return path[path.length - 1];
    const lengths = [];
    let total = 0;
    for (let i = 1; i < path.length; i += 1) {
      const d = Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
      lengths.push(d);
      total += d;
    }
    let target = t * total;
    for (let i = 0; i < lengths.length; i += 1) {
      if (target <= lengths[i] || i === lengths.length - 1) {
        const f = lengths[i] ? Math.min(1, target / lengths[i]) : 1;
        return { x: path[i].x + (path[i + 1].x - path[i].x) * f, y: path[i].y + (path[i + 1].y - path[i].y) * f };
      }
      target -= lengths[i];
    }
    return path[path.length - 1];
  }

  function frame(state, now) {
    if (now - lastFrame < 33) return;
    lastFrame = now;
    const block = blockOfHour(state.time);
    const byId = new Map(state.buildings.map((b) => [b.id, b]));
    for (const token of tokens.values()) {
      const person = token.person;
      const home = byId.get(person.homeId) || state.buildings[0];
      const work = byId.get(person.workId) || byId.get([...byId.keys()].find((id) => byId.get(id).type === 'bureau')) || home;
      const working = person.shiftBlocks?.includes(block.id);
      const sleeping = !working && (block.id === 'nuit' || (block.id === 'soir' && state.time > 21));
      const targetBuilding = working ? work : home;
      const targetKey = `${targetBuilding.id}:${working ? 'w' : 'h'}`;
      if (token.targetKey === null) {
        const p = placeCenter(targetBuilding);
        token.x = p.x + (Math.random() - 0.5) * 10;
        token.y = p.y + (Math.random() - 0.5) * 10;
        token.targetKey = targetKey;
      } else if (token.targetKey !== targetKey) {
        token.targetKey = targetKey;
        token.from = { x: token.x, y: token.y };
        token.to = commutePath(home, work);
        token.working = working;
        token.started = now;
        token.dur = 1500 + Math.random() * 600;
      }
      let x = token.x;
      let y = token.y;
      if (token.to && token.started) {
        const t = Math.min(1, (now - token.started) / token.dur);
        const path = [token.from, ...token.to];
        const p = pointOnPath(path, t);
        x = p.x;
        y = p.y;
        if (t >= 1) {
          token.x = p.x;
          token.y = p.y;
          token.to = null;
          token.started = 0;
        }
      }
      if (!token.to) {
        // Flânerie douce autour du point d'ancrage (les personnages restent vivants).
        const p = placeCenter(targetBuilding);
        const phase = (now / 1000 + (token.node.dataset.person?.length || 0)) * 0.6;
        x = p.x + Math.sin(phase) * 9;
        y = p.y + Math.cos(phase * 1.3) * 7;
      }
      token.x = x;
      token.y = y;
      token.node.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      const hidden = token.to ? 1 : sleeping ? 0.22 : working ? 0.95 : 0.75;
      token.node.setAttribute('opacity', hidden.toFixed(2));
    }
    if (canvas) drawFx(state, now);
  }

  function resizeCanvas() {
    if (!canvas) return;
    const rect = svg.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function drawFx(state, now) {
    resizeCanvas();
    const ctx = canvas.getContext('2d');
    const rect = svg.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    fx = fx.filter((p) => now - p.born < p.life);
    for (const p of fx) {
      const t = (now - p.born) / p.life;
      const x = (p.x + p.vx * t) * scaleX;
      const y = (p.y - p.vy * t + p.g * t * t) * scaleY;
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = p.color;
      if (p.text) {
        ctx.font = `800 ${Math.round(p.size * scaleX)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(p.text, x, y);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.size * scaleX * (1 - t * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function burstAt(buildingId, { text = '', color = '#ffd166', count = 18, state = null } = {}) {
    if (!state) return;
    const b = state.buildings.find((x) => x.id === buildingId);
    if (!b || !canvas) return;
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / SIZE;
    const cx = (b.x + b.w / 2) * CELL * scale;
    const cy = (b.y + b.h / 2) * CELL * scale;
    const now = performance.now();
    const colors = [color, '#fff3b0', '#8ff0d0', '#ff8f6b', '#ffffff'];
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const speed = 22 + Math.random() * 42;
      fx.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.9,
        g: 30,
        size: 2.2 + Math.random() * 3.4,
        color: colors[i % colors.length],
        born: now,
        life: 520 + Math.random() * 420,
      });
    }
    if (text) {
      fx.push({ x: cx, y: cy - 8, vx: (Math.random() - 0.5) * 10, vy: 34, g: -8, size: 13, color, text, born: now, life: 900 });
    }
  }

  function pulseBuilding(buildingId, state) {
    if (!canvas || !state) return;
    const b = state.buildings.find((x) => x.id === buildingId);
    if (!b) return;
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / SIZE;
    const cx = (b.x + b.w / 2) * CELL * scale;
    const cy = (b.y + b.h / 2) * CELL * scale;
    const now = performance.now();
    for (let i = 0; i < 26; i += 1) {
      fx.push({
        x: cx + (Math.random() - 0.5) * 30,
        y: cy + (Math.random() - 0.5) * 24,
        vx: (Math.random() - 0.5) * 24,
        vy: 20 + Math.random() * 30,
        g: -10,
        size: 2 + Math.random() * 3,
        color: i % 2 ? '#ffd166' : '#8ff0d0',
        born: now,
        life: 600 + Math.random() * 300,
      });
    }
  }

  return { sync, frame, burstAt, pulseBuilding };
}
