/** Générateur pseudo-aléatoire à graine : tout le contenu de la ville vient d'ici. */
export function hashString(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seed, salt = '') {
  const rng = mulberry32(hashString(`${seed}:${salt}`));
  rng.int = (min, max) => Math.floor(rng() * (max - min + 1)) + min;
  rng.pick = (list) => list[Math.floor(rng() * list.length)];
  rng.chance = (p) => rng() < p;
  rng.shuffle = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  return rng;
}

// Syllabes assemblées par le générateur : aucun nom de personne n'est écrit en dur.
const ONSETS = ['al', 'bre', 'ca', 'da', 'el', 'fa', 'ga', 'ha', 'in', 'ja', 'ka', 'li', 'ma', 'na', 'o', 'pa', 'ra', 'sa', 'ta', 'va', 'ya', 'zo', 'ben', 'cle', 'dri', 'flo', 'gre', 'lo', 'mi', 'no', 'ru', 'si', 'th', 'vi'];
const NUCLEI = ['a', 'e', 'i', 'o', 'u', 'an', 'en', 'in', 'on', 'ai', 'ei', 'ou', 'ie', 'é', 'è'];
const CODAS = ['', '', 'n', 'r', 's', 'l', 'ne', 'le', 'ri', 'sa', 'te', 've', 'lle', 'tte', 'na', 'ro'];
const SUFFIXES = ['', '', '', 'a', 'e', 'o', 'ine', 'elle', 'ien', 'ard', 'ette', 'is', 'as', 'or', 'ane', 'èle'];

export function generateName(seed, salt = 'person') {
  const rng = makeRng(seed, salt);
  const parts = [];
  const count = 1 + (rng.chance(0.65) ? 1 : 0);
  for (let i = 0; i < count; i += 1) {
    parts.push(rng.pick(ONSETS) + rng.pick(NUCLEI) + (i === count - 1 ? rng.pick(CODAS) : ''));
  }
  let name = parts.join('');
  if (rng.chance(0.5)) name += rng.pick(SUFFIXES);
  name = name.slice(0, 12);
  name = name.charAt(0).toUpperCase() + name.slice(1);
  return name.replace(/(.)\1\1+/g, '$1$1');
}

/** Portrait procédural déterministe : SVG en data-URI, aucune image externe. */
export function generatePortrait(seed, { hueShift = 0 } = {}) {
  const rng = makeRng(seed, 'portrait');
  const skin = ['#f6d5b8', '#eec39a', '#d9a06f', '#b97a4e', '#8d5a3b', '#6b4226', '#f3c6a5', '#c68863'][rng.int(0, 7)];
  const hair = ['#2b1d16', '#4a2f1b', '#7a4a21', '#b06b2c', '#d9b26f', '#6b6b7a', '#1c1c28', '#a33b2a'][rng.int(0, 7)];
  const outfit = `hsl(${(rng.int(0, 359) + hueShift) % 360} 62% ${rng.int(34, 52)}%)`;
  const bg1 = `hsl(${rng.int(0, 359)} 55% 46%)`;
  const bg2 = `hsl(${(rng.int(0, 359) + 40) % 360} 48% 26%)`;
  const hairStyle = rng.int(0, 3);
  const eyeY = 44 + rng.int(-2, 2);
  const eyeDx = 11 + rng.int(0, 2);
  const accessory = rng.int(0, 5);
  const mouth = rng.int(0, 2);
  const hairPath =
    hairStyle === 0
      ? `<path d="M22 40c0-16 11-24 26-24s26 8 26 24c-6-8-14-11-26-11s-20 3-26 11z" fill="${hair}"/>`
      : hairStyle === 1
        ? `<path d="M20 46c-2-20 12-30 28-30s30 10 28 30c-4-12-12-16-28-16s-24 4-28 16z" fill="${hair}"/><circle cx="24" cy="44" r="7" fill="${hair}"/><circle cx="72" cy="44" r="7" fill="${hair}"/>`
        : hairStyle === 2
          ? `<path d="M24 36c6-14 20-20 24-20s18 6 24 20c-8-6-16-8-24-8s-16 2-24 8z" fill="${hair}"/><path d="M66 34l10 18-12-4z" fill="${hair}"/>`
          : `<path d="M22 38c2-15 12-22 26-22s24 7 26 22c-4-4-10-6-14-8-6 4-18 4-24 0-4 2-10 4-14 8z" fill="${hair}"/>`;
  const glasses =
    accessory === 1
      ? `<g fill="none" stroke="#1b2230" stroke-width="2.2"><circle cx="${48 - eyeDx}" cy="${eyeY}" r="7"/><circle cx="${48 + eyeDx}" cy="${eyeY}" r="7"/><path d="M${48 - eyeDx + 7} ${eyeY}h${eyeDx * 2 - 14}"/></g>`
      : '';
  const beard = accessory === 2 ? `<path d="M30 56c4 14 12 20 18 20s14-6 18-20c-5 5-11 7-18 7s-13-2-18-7z" fill="${hair}" opacity="0.85"/>` : '';
  const smile = mouth === 0 ? `<path d="M39 60q9 8 18 0" stroke="#7a2e2e" stroke-width="2.4" fill="none" stroke-linecap="round"/>` : mouth === 1 ? `<path d="M40 62h16" stroke="#7a2e2e" stroke-width="2.4" stroke-linecap="round"/>` : `<path d="M39 60q9 10 18 0" stroke="#7a2e2e" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs><rect width="96" height="96" rx="22" fill="url(#g)"/><path d="M14 96c4-20 18-28 34-28s30 8 34 28z" fill="${outfit}"/><ellipse cx="48" cy="48" rx="23" ry="26" fill="${skin}"/>${hairPath}<circle cx="${48 - eyeDx}" cy="${eyeY}" r="2.6" fill="#1b2230"/><circle cx="${48 + eyeDx}" cy="${eyeY}" r="2.6" fill="#1b2230"/>${glasses}${beard}${smile}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
