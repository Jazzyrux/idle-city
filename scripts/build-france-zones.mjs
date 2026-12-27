/**
 * Relevé des zones administratives françaises depuis les sources publiques officielles.
 * - geo.api.gouv.fr : régions, départements, populations, surfaces et communes ;
 * - champ `contour` GeoJSON de l'API quand il est rendu ;
 * - à défaut, jeu officiel « Contours administratifs » (Etalab / data.gouv.fr) utilisé par l'API,
 *   repris ici sans aucune simplification, sans arrondi et sans plafond de points.
 * Si une zone n'a aucun contour, un blocage daté est écrit dans le fichier et dans la fiche de livraison.
 * Aucune liste locale : codes, noms et géométries viennent des sources.
 */
import { writeFileSync } from 'node:fs';

const base = 'https://geo.api.gouv.fr';
const contourBase = 'https://etalab-datasets.geo.data.gouv.fr/contours-administratifs/latest/geojson';
const contourLevel = '100m';
const getJson = async url => {
  const r = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw Error('HTTP ' + r.status + ' sur ' + url);
  return { data: await r.json(), url: r.url };
};

const apiUrls = {
  regions: base + '/regions?fields=nom,code,chefLieu,contour',
  departements: base + '/departements?fields=nom,code,codeRegion,chefLieu,contour',
  communes: base + '/communes?fields=code,codeRegion,codeDepartement,population,surface',
};
const contourUrls = {
  regions: `${contourBase}/regions-${contourLevel}.geojson`,
  departements: `${contourBase}/departements-${contourLevel}.geojson`,
};

const [regionsRes, departementsRes, communesRes] = await Promise.all([
  getJson(apiUrls.regions), getJson(apiUrls.departements), getJson(apiUrls.communes),
]);
const regions = regionsRes.data;
const departements = departementsRes.data;
const communes = communesRes.data;
const fetchedAt = new Date().toISOString();

// Contours officiels de secours quand l'API n'expose pas le champ `contour` pour la zone.
const [regionsContoursRes, departementsContoursRes] = await Promise.all([
  getJson(contourUrls.regions), getJson(contourUrls.departements),
]);
const contourMaps = {
  regions: new Map((regionsContoursRes.data.features || []).map(f => [String(f.properties?.code), f])),
  departements: new Map((departementsContoursRes.data.features || []).map(f => [String(f.properties?.code), f])),
};
const contourSourceUrls = { regions: regionsContoursRes.url, departements: departementsContoursRes.url };

function toMultiPolygon(geometry) {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null;
  if (geometry.type === 'Polygon') return { type: 'MultiPolygon', coordinates: [geometry.coordinates] };
  if (geometry.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: geometry.coordinates };
  return null;
}
function geometryPoints(geometry) {
  if (!geometry || geometry.type !== 'MultiPolygon') return 0;
  let n = 0;
  for (const polygon of geometry.coordinates) for (const ring of polygon) n += ring.length;
  return n;
}

const blockages = [];
function contourFor(kind, row, code, nom) {
  const apiGeometry = toMultiPolygon(row.contour);
  if (apiGeometry) {
    return { geometry: apiGeometry, contourBlockage: null, contourSource: { api: 'geo.api.gouv.fr', field: 'contour', url: apiUrls[kind], level: 'source', points: geometryPoints(apiGeometry) } };
  }
  const feature = contourMaps[kind].get(code);
  const geometry = toMultiPolygon(feature?.geometry);
  const blockage = {
    at: fetchedAt,
    zoneType: kind === 'regions' ? 'region' : 'departement',
    code, nom,
    api: 'geo.api.gouv.fr',
    url: apiUrls[kind],
    field: 'contour',
    raison: `champ contour non rendu par geo.api.gouv.fr pour les ${kind === 'regions' ? 'régions' : 'départements'}`,
    ...(geometry
      ? { resolution: { dataset: 'Contours administratifs (Etalab / data.gouv.fr)', level: contourLevel, url: contourSourceUrls[kind], points: geometryPoints(geometry) } }
      : { nonResolu: 'aucun contour disponible dans les sources publiques interrogées ; blocage daté' }),
  };
  blockages.push(blockage);
  return {
    geometry,
    contourBlockage: blockage,
    contourSource: geometry
      ? { dataset: 'Contours administratifs (Etalab / data.gouv.fr)', level: contourLevel, url: contourSourceUrls[kind], points: geometryPoints(geometry) }
      : null,
  };
}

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

const out = {
  version: 2,
  source: {
    name: 'geo.api.gouv.fr',
    dataset: 'Découpage administratif · régions, départements et communes ; contours officiels Contours administratifs',
    url: apiUrls.regions + ' ; ' + apiUrls.departements + ' ; ' + apiUrls.communes,
    licence: 'Licence Ouverte 2.0',
    fetchedAt,
    contour: {
      apiField: 'contour',
      apiUrls: { regions: apiUrls.regions, departements: apiUrls.departements },
      apiContourRendu: { regions: regions.filter(r => toMultiPolygon(r.contour)).length, departements: departements.filter(d => toMultiPolygon(d.contour)).length },
      apiBlockage: { at: fetchedAt, raison: blockages.length ? 'champ contour non rendu par geo.api.gouv.fr pour les régions/départements ; résolu par le jeu officiel Contours administratifs quand la zone y figure' : null, zonesConcernees: blockages.length },
      fallback: {
        dataset: 'Contours administratifs (Etalab / data.gouv.fr)',
        level: contourLevel,
        urls: contourSourceUrls,
        licence: 'Licence Ouverte 2.0',
        note: 'géométrie GeoJSON conservée entière, sans simplification, sans arrondi et sans plafond de points',
      },
    },
  },
  country: { code: 'FR', name: 'France' },
  regions: regions.map(r => {
    const a = agg.get('region:' + r.code) || { population: 0, surfaceHa: 0, communes: 0 };
    const contour = contourFor('regions', r, String(r.code), r.nom);
    return {
      code: r.code, nom: r.nom, chefLieu: r.chefLieu || null,
      population: a.population, superficie_km2: round(a.surfaceHa / 100), communes: a.communes,
      departements: departements.filter(d => d.codeRegion === r.code).length,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  }),
  departements: departements.map(d => {
    const a = agg.get('departement:' + d.code) || { population: 0, surfaceHa: 0, communes: 0 };
    const contour = contourFor('departements', d, String(d.code), d.nom);
    return {
      code: d.code, nom: d.nom, codeRegion: d.codeRegion, chefLieu: d.chefLieu || null,
      population: a.population, superficie_km2: round(a.surfaceHa / 100), communes: a.communes,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  }),
  blockages,
};
writeFileSync('public/data/france-zones.json', JSON.stringify(out) + '\n');
console.log(`Zones France : ${out.regions.length} régions, ${out.departements.length} départements, ${communes.length} communes — relevé ${fetchedAt} — contours ${out.regions.filter(r => r.geometry).length}/${out.regions.length} régions et ${out.departements.filter(d => d.geometry).length}/${out.departements.length} départements — blocages datés : ${blockages.length}`);
