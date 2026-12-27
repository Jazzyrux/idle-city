/**
 * Relevé des zones administratives françaises depuis la source publique officielle geo.api.gouv.fr.
 * Aucune liste locale : régions, départements, populations, surfaces et communes viennent de l'API.
 * Écrit public/data/france-zones.json, lu ensuite par la ville comme fichier de source daté.
 */
import { writeFileSync } from 'node:fs';

const base = 'https://geo.api.gouv.fr';
const get = async path => {
  const r = await fetch(base + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw Error('geo.api.gouv.fr HTTP ' + r.status + ' sur ' + path);
  return r.json();
};

const [regions, departements, communes] = await Promise.all([
  get('/regions?fields=nom,code,chefLieu'),
  get('/departements?fields=nom,code,codeRegion,chefLieu'),
  get('/communes?fields=code,codeRegion,codeDepartement,population,surface'),
]);

const agg = new Map();
for (const c of communes) {
  for (const key of ['region:' + c.codeRegion, 'departement:' + c.codeDepartement]) {
    if (!agg.has(key)) agg.set(key, { population: 0, surfaceHa: 0, communes: 0 });
    const a = agg.get(key);
    a.population += Number(c.population) || 0;
    a.surfaceHa += Number(c.surface) || 0;
    a.communes++;
  }
}
const round = n => Math.round(n * 100) / 100;

const fetchedAt = new Date().toISOString();
const out = {
  version: 1,
  source: {
    name: 'geo.api.gouv.fr',
    dataset: 'Découpage administratif · régions, départements et communes',
    url: base + '/regions ; ' + base + '/departements ; ' + base + '/communes',
    licence: 'Licence Ouverte 2.0',
    fetchedAt,
  },
  country: { code: 'FR', name: 'France' },
  regions: regions.map(r => {
    const a = agg.get('region:' + r.code) || { population: 0, surfaceHa: 0, communes: 0 };
    return {
      code: r.code, nom: r.nom, chefLieu: r.chefLieu || null,
      population: a.population, superficie_km2: round(a.surfaceHa / 100), communes: a.communes,
      departements: departements.filter(d => d.codeRegion === r.code).length,
    };
  }),
  departements: departements.map(d => {
    const a = agg.get('departement:' + d.code) || { population: 0, surfaceHa: 0, communes: 0 };
    return {
      code: d.code, nom: d.nom, codeRegion: d.codeRegion, chefLieu: d.chefLieu || null,
      population: a.population, superficie_km2: round(a.surfaceHa / 100), communes: a.communes,
    };
  }),
};
writeFileSync('public/data/france-zones.json', JSON.stringify(out) + '\n');
console.log(`Zones France : ${out.regions.length} régions, ${out.departements.length} départements, ${communes.length} communes — relevé ${fetchedAt}`);
