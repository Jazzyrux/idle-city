/**
 * Relevé des zones administratives italiennes depuis les sources publiques officielles, sans clé.
 * - ISTAT (Elenco-comuni-italiani.csv) : codes officiels des régions, des unités territoriales
 *   sovracomunali (provinces, villes métropolitaines, provinces autonomes), sigles et NUTS 2024,
 *   et nombre de communes de chaque zone ;
 * - Eurostat GISCO (NUTS 2024, GeoJSON 01M, EPSG:4326) : géométrie des NUTS 2 (régions) et
 *   NUTS 3 (provinces), reprise ENTIÈRE, sans simplification, sans arrondi et sans plafond de points ;
 * - Eurostat (API statistique, sans clé) : population résidente et superficie au niveau NUTS 3,
 *   agrégées par zone selon la table officielle ISTAT.
 * Si une zone n'a aucune géométrie disponible, un blocage daté est écrit dans le fichier et dans la
 * fiche de livraison. Aucune liste locale : codes, noms et géométries viennent des sources.
 */
import { writeFileSync } from 'node:fs';

const countryCode = 'IT';
const countryName = 'Italia';
const csvUrl = 'https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.csv';
const nutsYear = '2024';
const nutsBase = 'https://gisco-services.ec.europa.eu/distribution/v2/nuts/geojson';
const nutsUrls = {
  regions: `${nutsBase}/NUTS_RG_01M_${nutsYear}_4326_LEVL_2.geojson`,
  provinces: `${nutsBase}/NUTS_RG_01M_${nutsYear}_4326_LEVL_3.geojson`,
};
const eurostatBase = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/';

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(180000) });
  if (!r.ok) throw Error('HTTP ' + r.status + ' sur ' + url);
  return { data: await r.json(), url: r.url };
}

function parseCsv(text, sep = ';') {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n') {
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(v => v !== '')) rows.push(row); }
  return rows;
}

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
const round = n => Math.round(n * 100) / 100;

// 1. Table officielle ISTAT : codes, noms, type d'unité territoriale, rattachement NUTS 2024.
const csvRes = await fetch(csvUrl, { signal: AbortSignal.timeout(120000) });
if (!csvRes.ok) throw Error('HTTP ' + csvRes.status + ' sur ' + csvUrl);
const csvText = new TextDecoder('windows-1252').decode(await csvRes.arrayBuffer());
const csvRows = parseCsv(csvText);
const csvHeader = csvRows[0].map(h => h.replace(/\s+/g, ' ').trim().toLowerCase());
const col = (needle, occurrence = 0) => {
  const hits = [];
  csvHeader.forEach((h, i) => { if (h.startsWith(needle)) hits.push(i); });
  const index = hits[occurrence];
  if (index === undefined) throw Error('colonne absente dans le CSV ISTAT : ' + needle);
  return index;
};
const c = {
  region: col('codice regione'),
  uts: col("codice dell'unità territoriale"),
  province: col('codice provincia'),
  utsName: col("denominazione dell'unità territoriale"),
  regionName: col('denominazione regione'),
  tipo: col('tipologia di unità territoriale'),
  sigla: col('sigla automobilistica'),
  nuts2: col('codice nuts2 2024'),
  nuts3: col('codice nuts3 2024'),
};
const regionsByCode = new Map();
const provincesByCode = new Map();
for (const row of csvRows.slice(1)) {
  const regionCode = String(row[c.region] || '').trim();
  const utsCode = String(row[c.uts] || '').trim();
  if (!regionCode || !utsCode) continue;
  if (!regionsByCode.has(regionCode)) {
    regionsByCode.set(regionCode, {
      code: regionCode, nom: String(row[c.regionName] || '').trim(),
      nuts2: new Set(), communes: 0, provinces: new Set(),
    });
  }
  const region = regionsByCode.get(regionCode);
  region.communes++;
  region.provinces.add(utsCode);
  region.nuts2.add(String(row[c.nuts2] || '').trim());
  if (!provincesByCode.has(utsCode)) {
    provincesByCode.set(utsCode, {
      code: utsCode,
      codeRegion: regionCode,
      codeProvince: String(row[c.province] || '').trim(),
      nom: String(row[c.utsName] || '').trim(),
      sigla: String(row[c.sigla] || '').trim(),
      tipologia: String(row[c.tipo] || '').trim(),
      nuts2: String(row[c.nuts2] || '').trim(),
      nuts3: String(row[c.nuts3] || '').trim(),
      communes: 0,
    });
  }
  provincesByCode.get(utsCode).communes++;
}
const nuts3Codes = [...new Set([...provincesByCode.values()].map(p => p.nuts3).filter(Boolean))].sort();
if (!regionsByCode.size || !provincesByCode.size) throw Error('table ISTAT vide ou illisible');

// 2. Géométries officielles Eurostat GISCO (NUTS 2 et NUTS 3), lues en entier puis filtrées sur le pays.
const [nuts2Res, nuts3Res] = await Promise.all([getJson(nutsUrls.regions), getJson(nutsUrls.provinces)]);
const fetchedAt = new Date().toISOString();
const nutsUrlsFinal = { regions: nuts2Res.url, provinces: nuts3Res.url };
const nutsMap = (kind, data) => {
  const map = new Map();
  for (const feature of data.features || []) {
    if (String(feature.properties?.CNTR_CODE || '') !== countryCode) continue;
    const geometry = toMultiPolygon(feature.geometry);
    if (!geometry) continue;
    map.set(String(feature.properties.NUTS_ID), { geometry, name: feature.properties.NUTS_NAME || '', nutsId: String(feature.properties.NUTS_ID) });
  }
  return map;
};
const nuts2Map = nutsMap('regions', nuts2Res.data);
const nuts3Map = nutsMap('provinces', nuts3Res.data);

// 3. Statistiques officielles Eurostat (API JSON-stat sans clé), par NUTS 3.
function jsonStatValues(json) {
  const dims = json.id;
  const sizes = json.size;
  const geoIndex = json.dimension.geo.category.index;
  const timeIndex = json.dimension.time.category.index;
  const geos = Object.keys(geoIndex);
  const times = Object.keys(timeIndex);
  const valueAt = (geo, time) => {
    let flat = 0;
    for (let i = 0; i < dims.length; i++) {
      const dim = dims[i];
      const pos = dim === 'geo' ? geoIndex[geo] : dim === 'time' ? timeIndex[time] : 0;
      if (pos === undefined) return undefined;
      flat = flat * sizes[i] + pos;
    }
    return json.value[flat];
  };
  // Année la plus récente où tous les NUTS 3 demandés ont une valeur réelle positive.
  const year = [...times].sort((a, b) => Number(b) - Number(a)).find(t => geos.length && nuts3Codes.every(g => {
    const v = valueAt(g, t);
    return Number.isFinite(v) && v > 0;
  }));
  if (!year) throw Error('aucune année complète dans ' + json.label);
  return { year, values: Object.fromEntries(nuts3Codes.map(g => [g, Number(valueAt(g, year))])) };
}
const geoQuery = nuts3Codes.map(g => 'geo=' + encodeURIComponent(g)).join('&');
const popUrl = `${eurostatBase}demo_r_pjanaggr3?format=JSON&lang=EN&unit=NR&sex=T&age=TOTAL&${geoQuery}`;
const areaUrl = `${eurostatBase}reg_area3?format=JSON&lang=EN&landuse=TOTAL&unit=KM2&${geoQuery}`;
const [popRes, areaRes] = await Promise.all([getJson(popUrl), getJson(areaUrl)]);
const pop = jsonStatValues(popRes.data);
const area = jsonStatValues(areaRes.data);

// 4. Assemblage des zones, géométries et blocages datés.
const blockages = [];
function contourFor(kind, code, nom, nutsIds, url) {
  const geometries = [];
  const missing = [];
  for (const id of nutsIds) {
    const hit = kind === 'regions' ? nuts2Map.get(id) : nuts3Map.get(id);
    if (hit?.geometry) geometries.push(hit.geometry);
    else missing.push(id);
  }
  const level = kind === 'regions' ? 'NUTS 2' : 'NUTS 3';
  if (geometries.length && !missing.length) {
    const geometry = geometries.length === 1
      ? geometries[0]
      : { type: 'MultiPolygon', coordinates: geometries.flatMap(g => g.coordinates) };
    return {
      geometry,
      contourSource: {
        dataset: `Eurostat GISCO · NUTS ${nutsYear}`,
        level,
        scale: '01M',
        projection: 'EPSG:4326',
        url,
        nuts: nutsIds,
        points: geometryPoints(geometry),
      },
      contourBlockage: null,
    };
  }
  const blockage = {
    at: fetchedAt,
    zoneType: kind === 'regions' ? 'region' : 'province',
    code, nom,
    api: `Eurostat GISCO · NUTS ${nutsYear}`,
    url,
    field: `geometry ${level}`,
    raison: `géométrie ${level} non publiée par Eurostat GISCO pour ${nutsIds.length > 1 ? 'toutes les unités ' + nutsIds.join(', ') : 'cette zone'}`,
    nonResolu: 'aucun contour disponible dans les sources publiques interrogées ; blocage daté',
  };
  blockages.push(blockage);
  return { geometry: null, contourSource: null, contourBlockage: blockage };
}

const regions = [...regionsByCode.values()]
  .sort((a, b) => a.code.localeCompare(b.code))
  .map(r => {
    const nuts2 = [...r.nuts2].filter(Boolean).sort();
    const nuts3 = [...new Set([...provincesByCode.values()].filter(p => p.codeRegion === r.code).map(p => p.nuts3))].sort();
    const contour = contourFor('regions', r.code, r.nom, nuts2, nutsUrlsFinal.regions);
    const population = nuts3.reduce((n, id) => n + (pop.values[id] || 0), 0);
    const superficie = round(nuts3.reduce((n, id) => n + (area.values[id] || 0), 0));
    return {
      code: r.code, nom: r.nom,
      nuts2, nuts3,
      population, superficie_km2: superficie, communes: r.communes, provinces: r.provinces.size,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  });

const provinces = [...provincesByCode.values()]
  .sort((a, b) => a.code.localeCompare(b.code))
  .map(p => {
    const contour = contourFor('provinces', p.code, p.nom, [p.nuts3], nutsUrlsFinal.provinces);
    return {
      code: p.code, nom: p.nom, codeRegion: p.codeRegion, codeProvince: p.codeProvince,
      sigla: p.sigla, tipologia: p.tipologia, nuts2: p.nuts2, nuts3: p.nuts3,
      population: pop.values[p.nuts3] || 0, superficie_km2: round(area.values[p.nuts3] || 0), communes: p.communes,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  });

const out = {
  version: 2,
  source: {
    name: 'ISTAT · Eurostat GISCO · Eurostat',
    dataset: 'Zones administratives italiennes · codes ISTAT, confini NUTS 2024, population et superficie Eurostat',
    url: [csvUrl, nutsUrls.regions, nutsUrls.provinces, popUrl, areaUrl].join(' ; '),
    licence: 'ISTAT (données publiques) ; Eurostat GISCO / Eurostat © Union européenne, réutilisation autorisée avec mention de la source',
    fetchedAt,
    codes: {
      dataset: 'ISTAT · Elenco-comuni-italiani.csv',
      url: csvUrl,
      note: 'codes région, unité territoriale sovracomunale, sigle, type et NUTS 2024 lus dans la table officielle',
    },
    contour: {
      dataset: `Eurostat GISCO · NUTS ${nutsYear}`,
      level: '01M',
      scale: '1:1 000 000',
      projection: 'EPSG:4326',
      urls: nutsUrlsFinal,
      licence: '© Union européenne · Eurostat GISCO, réutilisation autorisée avec mention de la source',
      note: 'géométrie GeoJSON NUTS 2024 reprise entière, sans simplification, sans arrondi et sans plafond de points',
      regions: regions.filter(r => r.geometry).length,
      provinces: provinces.filter(p => p.geometry).length,
    },
    stats: {
      population: { dataset: 'Eurostat demo_r_pjanaggr3', url: popUrl, year: pop.year, unit: 'habitants', note: 'population au 1er janvier, somme des NUTS 3 de la zone' },
      superficie: { dataset: 'Eurostat reg_area3', url: areaUrl, year: area.year, unit: 'km²', note: 'superficie totale, somme des NUTS 3 de la zone' },
    },
  },
  country: { code: countryCode, name: countryName },
  regions,
  provinces,
  blockages,
};
writeFileSync('public/data/italy-zones.json', JSON.stringify(out) + '\n');
const points = list => list.reduce((n, z) => n + (z.geometry ? geometryPoints(z.geometry) : 0), 0);
console.log(`Zones Italie : ${regions.length} régions (${regions.filter(r => r.geometry).length} avec contour), ${provinces.length} provinces (${provinces.filter(p => p.geometry).length} avec contour) — ${points(regions)} points régions, ${points(provinces)} points provinces — population ${pop.year}, superficie ${area.year} — relevé ${fetchedAt} — blocages datés : ${blockages.length}`);
