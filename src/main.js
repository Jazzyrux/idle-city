/**
 * Point d'entrée du jeu : charge le relevé réel daté, restaure la sauvegarde,
 * fait tourner la boucle de simulation en direct, gère l'absence (rapport) et
 * la persistance locale.
 */
import { SAVE_KEY, TICK_MS } from './game/constants.js';
import { SAVE_VERSION, createWorld } from './game/world.js';
import { advance, computeServices, tick } from './game/sim.js';
import { createScene } from './render.js';
import { createUI } from './ui.js';

const SEED = 'idle-city-2026';
const boot = document.getElementById('boot');
const bootText = document.getElementById('boot-text');

function bootError(message) {
  bootText.textContent = message;
  bootText.classList.add('err');
}

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== SAVE_VERSION || parsed.seed !== SEED) return null;
    if (!parsed.buildings || !parsed.agents || !parsed.pnj || !parsed.missions) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function start() {
  let releve;
  let connecteurs;
  try {
    const [r1, r2] = await Promise.all([
      fetch('./data/releve.json', { cache: 'no-cache' }),
      fetch('./data/connecteurs.json', { cache: 'no-cache' }),
    ]);
    if (!r1.ok || !r2.ok) throw new Error('fichiers de données introuvables');
    releve = await r1.json();
    connecteurs = await r2.json();
  } catch (error) {
    bootError(`Impossible de charger le relevé réel (${error.message}). Le site doit servir ./data/releve.json et ./data/connecteurs.json.`);
    return;
  }

  let state = loadSave();
  const isNew = !state;
  if (isNew) state = createWorld(releve, SEED);
  if (!state.services || !state.services.coverage || !state.plan?.pnj?.coverage) {
    computeServices(state, state.time);
  }
  state.lastTick = Number(state.lastTick) || Date.now();

  const scene = createScene(document.getElementById('city'), document.getElementById('fx'));
  let ui = null;

  const save = () => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch {
      /* stockage plein ou indisponible : le jeu continue en mémoire */
    }
  };
  let lastSave = 0;

  ui = createUI({
    state,
    releve,
    connecteurs,
    scene,
    onSave: save,
  });

  scene.sync(state);
  ui.switchTab('ville');
  boot.classList.add('hidden');
  setTimeout(() => boot.remove(), 420);

  if (isNew && !state.flags.onboarded) {
    ui.showOnboarding();
  } else if (!state.flags.onboarded) {
    ui.showOnboarding();
  } else {
    // Retour après absence : la ville a continué.
    const res = advance(state, releve, Date.now());
    scene.sync(state);
    ui.refresh(true);
    if (res.offline && res.report) {
      ui.showReport(res.report);
    }
  }

  // ── Boucle de jeu en direct
  let lastFrame = performance.now();
  function raf(now) {
    scene.frame(state, now);
    lastFrame = now;
    requestAnimationFrame(raf);
  }
  requestAnimationFrame(raf);

  function liveTick() {
    if (document.hidden) return;
    const now = Date.now();
    const elapsed = now - (Number(state.lastTick) || now);
    if (elapsed <= 0) return;
    state.lastTick = now;
    tick(state, releve, Math.min(elapsed, 120000), { offline: false, autoResolve: false });
    scene.sync(state);
    ui.refresh();
    if (now - lastSave > 4000) {
      lastSave = now;
      save();
    }
  }
  setInterval(liveTick, TICK_MS);

  function goOffline() {
    const now = Date.now();
    const elapsed = now - (Number(state.lastTick) || now);
    if (elapsed > 0) {
      state.lastTick = now;
      tick(state, releve, elapsed, { offline: false, autoResolve: false });
      scene.sync(state);
      ui.refresh();
    }
    save();
  }

  function comeBack() {
    if (document.hidden) return;
    const res = advance(state, releve, Date.now());
    scene.sync(state);
    ui.refresh(true);
    if (res.offline && res.report) {
      ui.showReport(res.report);
      ui.toast('La ville a continué pendant votre absence', 'info');
    }
    save();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) goOffline();
    else comeBack();
  });
  window.addEventListener('pagehide', goOffline);
  window.addEventListener('beforeunload', goOffline);
  window.addEventListener('blur', () => { /* la boucle continue tant que l'onglet est visible */ });
  window.__idle = { state, releve, connecteurs, ui };
}

start();
