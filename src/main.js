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

async function call(cmd={}){
 const response=await fetch('/api/city',{method:'POST',headers:{'X-City':'1','Content-Type':'application/json'},body:JSON.stringify(cmd)})
 if(!response.ok)throw Error(response.status)
 return response.json()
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

  let initial
  try{initial=await call()}catch{bootError('Serveur indisponible. Rechargez la page pour reprendre.');return}
  const state=initial.state
  state.lastTick=Date.now()
  const scene = createScene(document.getElementById('city'), document.getElementById('fx'));
  let ui = null;

  const queue=[]
  let busy=false,failed=false
  function save(cmd){queue.push({...cmd,key:crypto.randomUUID()});sync()}
  async function sync(){
    if(busy)return
    busy=true
    try{
      const cmd=queue[0]
      const result=await call(cmd)
      if(cmd)queue.shift()
      if(!queue.length){
        Object.assign(state,result.state,{lastTick:Date.now()})
        scene.sync(state)
        ui.refresh(true)
        if(result.report&&state.flags.onboarded)ui.showReport(state.lastReport)
      }
      if(result.error)ui.toast(result.error,'warn')
      if(failed)ui.toast('Ville synchronisée','good')
      failed=false
    }catch{
      if(!failed)ui.toast('Synchronisation interrompue, nouvelle tentative automatique','warn')
      failed=true
    }finally{busy=false;if(queue.length&&!failed)sync()}
  }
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

  if(!state.flags.onboarded)ui.showOnboarding()
  else if(initial.report)ui.showReport(state.lastReport)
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
  }
  setInterval(liveTick,TICK_MS)
  setInterval(()=>{if(!document.hidden)sync()},12000)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){state.lastTick=Date.now();sync()}})
  window.__idle = { state, releve, connecteurs, ui };
}

start();
