/**
 * Relevé des zones administratives italiennes depuis les sources publiques officielles ISTAT, sans clé.
 * - ISTAT · Elenco-comuni-italiani.xlsx : codes officiels des régions, des unités territoriales
 *   sovracomunali (provinces, villes métropolitaines, provinces autonomes), sigles, type et NUTS 2024 ;
 * - ISTAT · Classificazioni statistiche e dimensione dei comuni : population résidente, superficie
 *   territoriale et nombre de communes de chaque zone, agrégés sur la table officielle des comuni ;
 * - ISTAT · Confini delle unità amministrative a fini statistici (1er janvier 2026, version NON
 *   généralisée) : shapefiles régionaux et provinciaux, projetés de WGS84 UTM32N vers WGS84
 *   géographique. La géométrie est reprise ENTIÈRE, sans simplification, sans arrondi et sans
 *   plafond de points : un relevé de dizaines de Mo, construit localement et poussé une fois.
 * Si une zone n'a aucune géométrie disponible, un blocage daté est écrit dans le fichier et dans la
 * fiche de livraison. Aucune liste locale : codes, noms et géométries viennent des sources.
 */
import { writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const countryCode = 'IT';
const countryName = 'Italia';
const elencoUrl = 'https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.xlsx';
const classifUrl = 'https://www.istat.it/wp-content/uploads/2026/02/Classificazioni-statistiche-Anno_2026.zip';
const limitiUrl = 'https://www.istat.it/storage/cartografia/confini_amministrativi/non_generalizzati/2026/Limiti01012026.zip';

async function fetchBuffer(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(240000) });
  if (!r.ok) throw Error('HTTP ' + r.status + ' sur ' + url);
  return { buffer: Buffer.from(await r.arrayBuffer()), url: r.url };
}

// --- Lecture ZIP minimale (répertoire central + inflate) ---
function zipDirectory(buf) {
  let p = buf.length - 22;
  while (p >= 0 && buf.readUInt32LE(p) !== 0x06054b50) p--;
  if (p < 0) throw Error('archive ZIP illisible : fin de répertoire absente');
  const count = buf.readUInt16LE(p + 10);
  const start = buf.readUInt32LE(p + 16);
  const entries = new Map();
  let q = start;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(q) !== 0x02014b50) throw Error('archive ZIP illisible : entrée ' + i);
    const method = buf.readUInt16LE(q + 10);
    const compressed = buf.readUInt32LE(q + 20);
    const nameLen = buf.readUInt16LE(q + 28);
    const extraLen = buf.readUInt16LE(q + 30);
    const commentLen = buf.readUInt16LE(q + 32);
    const offset = buf.readUInt32LE(q + 42);
    const name = buf.slice(q + 46, q + 46 + nameLen).toString('utf8');
    entries.set(name, { name, method, compressed, offset });
    q += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function zipRead(buf, entry) {
  const nameLen = buf.readUInt16LE(entry.offset + 26);
  const extraLen = buf.readUInt16LE(entry.offset + 28);
  const start = entry.offset + 30 + nameLen + extraLen;
  const raw = buf.slice(start, start + entry.compressed);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) return inflateRawSync(raw);
  throw Error('compression ZIP non gérée (' + entry.method + ') pour ' + entry.name);
}

// --- Lecture XLSX (première feuille, chaînes partagées) ---
function unescapeXml(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
}
function xlsxRows(buf) {
  const dir = zipDirectory(buf);
  const get = name => dir.has(name) ? zipRead(buf, dir.get(name)) : null;
  const sharedXml = get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const shared = [];
  for (const m of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(unescapeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
  }
  const workbook = get('xl/workbook.xml')?.toString('utf8') || '';
  const relsXml = get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const firstSheet = workbook.match(/<sheet [^>]*r:id="([^"]+)"[^>]*\/?>/)?.[1];
  const rels = new Map([...relsXml.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map(m => [m[1], m[2]]));
  const target = (firstSheet && rels.get(firstSheet)) || 'worksheets/sheet1.xml';
  const sheetPath = target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : 'xl/' + target;
  const sheetXml = get(sheetPath)?.toString('utf8');
  if (!sheetXml) throw Error('feuille XLSX introuvable : ' + sheetPath);
  const rows = [];
  for (const rm of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = attrs.match(/r="([A-Z]+)\d+"/)?.[1];
      const type = attrs.match(/t="([^"]+)"/)?.[1];
      let col = row.length;
      if (ref) { col = 0; for (const ch of ref) col = col * 26 + (ch.charCodeAt(0) - 64); col -= 1; }
      const body = cm[2] || '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 's' && v !== undefined) value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = unescapeXml(body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] || '');
      else if (v !== undefined) value = unescapeXml(v);
      row[col] = value;
    }
    rows.push(row);
  }
  return rows;
}
function headerIndex(header, prefix, occurrence = 0) {
  const norm = header.map(h => String(h || '').replace(/\s+/g, ' ').trim().toLowerCase());
  const needle = prefix.toLowerCase();
  const hits = [];
  norm.forEach((h, i) => { if (h.startsWith(needle)) hits.push(i); });
  const index = hits[occurrence];
  if (index === undefined) throw Error('colonne absente dans la source : ' + prefix);
  return index;
}

// --- Lecture DBF et SHP (polygones) ---
function parseDbf(buf) {
  const count = buf.readUInt32LE(4), headerLen = buf.readUInt16LE(8), recordLen = buf.readUInt16LE(10);
  const fields = [];
  for (let i = 32; i < headerLen - 1; i += 32) {
    fields.push({ name: buf.slice(i, i + 11).toString('ascii').replace(/\0.*$/, ''), len: buf[i + 16] });
  }
  const rows = [];
  for (let p = headerLen; p < headerLen + count * recordLen && buf[p] !== 0x1a; p += recordLen) {
    if (buf[p] === 0x2a) continue;
    let o = p + 1;
    const row = {};
    for (const f of fields) { row[f.name] = buf.slice(o, o + f.len).toString('utf8').trim(); o += f.len; }
    rows.push(row);
  }
  return rows;
}
function parseShpRings(buf) {
  const records = [];
  let off = 100;
  while (off + 8 <= buf.length) {
    const len = buf.readInt32BE(off + 4) * 2;
    if (!len) break;
    const rec = buf.slice(off + 8, off + 8 + len);
    const type = rec.readInt32LE(0);
    if (type === 5 || type === 15 || type === 25) {
      const numParts = rec.readInt32LE(36);
      const numPoints = rec.readInt32LE(40);
      const parts = [];
      for (let i = 0; i < numParts; i++) parts.push(rec.readInt32LE(44 + i * 4));
      parts.push(numPoints);
      const base = 44 + numParts * 4;
      const rings = [];
      for (let i = 0; i < numParts; i++) {
        const ring = [];
        for (let j = parts[i]; j < parts[i + 1]; j++) ring.push([rec.readDoubleLE(base + j * 16), rec.readDoubleLE(base + j * 16 + 8)]);
        rings.push(ring);
      }
      records.push(rings);
    } else {
      records.push(null);
    }
    off += 8 + len;
  }
  return records;
}

// --- Projection inverse WGS84 UTM zone 32N (EPSG:32632) vers WGS84 géographique (EPSG:4326) ---
const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F);
const EP = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
const K0 = 0.9996, LON0 = 9 * Math.PI / 180, E0 = 500000, N0 = 0;
function utm32ToWgs84(x, y) {
  const m = (y - N0) / K0;
  const mu = m / (A * (1 - E2 / 4 - 3 * E2 * E2 / 64 - 5 * E2 * E2 * E2 / 256));
  const phi1 = mu + (3 * EP / 2 - 27 * EP ** 3 / 32) * Math.sin(2 * mu) + (21 * EP * EP / 16 - 55 * EP ** 4 / 32) * Math.sin(4 * mu) + (151 * EP ** 3 / 96) * Math.sin(6 * mu);
  const sin1 = Math.sin(phi1), cos1 = Math.cos(phi1), tan1 = Math.tan(phi1);
  const c1 = EP * cos1 * cos1, t1 = tan1 * tan1;
  const n1 = A / Math.sqrt(1 - E2 * sin1 * sin1);
  const r1 = A * (1 - E2) / Math.pow(1 - E2 * sin1 * sin1, 1.5);
  const d = (x - E0) / (n1 * K0);
  const lat = phi1 - (n1 * tan1 / r1) * (d * d / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * E2) * d ** 4 / 24 + (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * E2 - 3 * c1 * c1) * d ** 6 / 720);
  const lon = LON0 + (d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * E2 + 24 * t1 * t1) * d ** 5 / 120) / cos1;
  return [lon * 180 / Math.PI, lat * 180 / Math.PI];
}
function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > pt[1]) !== (yj > pt[1])) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Shapefile : anneaux extérieurs dans le sens horaire (aire signée < 0), trous dans l'autre sens.
// GeoJSON : extérieur anti-horaire, trous horaires. On renvoie les anneaux renversés, tous les points gardés.
function ringsToMultiPolygon(rings, label) {
  if (!rings || !rings.length) return null;
  const outers = [], holes = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    for (const [x, y] of ring) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('coordonnée invalide pour ' + label);
      if (x < 100000 || x > 2700000 || y < 3800000 || y > 5600000) throw Error('coordonnée hors UTM32N pour ' + label + ' : ' + x + ',' + y);
    }
    (signedArea(ring) < 0 ? outers : holes).push(ring);
  }
  const polygons = outers.map(ring => [ring]);
  for (const hole of holes) {
    const owner = polygons.find(poly => pointInRing(hole[0], poly[0]));
    if (owner) owner.push(hole);
    else polygons.push([hole]);
  }
  // Vérifie que chaque point source est conservé (aucune perte, aucun plafond).
  const sourcePoints = rings.reduce((n, r) => n + r.length, 0);
  const coordinates = polygons.map(poly => poly.map(ring => ring.slice().reverse().map(([x, y]) => utm32ToWgs84(x, y))));
  let points = 0;
  for (const poly of coordinates) for (const ring of poly) points += ring.length;
  if (points !== sourcePoints) throw Error('points perdus pour ' + label + ' : ' + points + ' / ' + sourcePoints);
  return { geometry: { type: 'MultiPolygon', coordinates }, points, rings: rings.length, polygons: coordinates.length };
}
function geometryPoints(geometry) {
  if (!geometry || geometry.type !== 'MultiPolygon') return 0;
  let n = 0;
  for (const polygon of geometry.coordinates) for (const ring of polygon) n += ring.length;
  return n;
}
const round = n => Math.round(n * 100) / 100;

// 1. Table officielle ISTAT des codes (mise à jour 21 février 2026, Sardaigne comprise).
const elencoRes = await fetchBuffer(elencoUrl);
const elencoRows = xlsxRows(elencoRes.buffer);
const eh = elencoRows[0];
const ec = {
  region: headerIndex(eh, 'codice regione'),
  uts: headerIndex(eh, "codice dell'unità territoriale"),
  comune: headerIndex(eh, 'codice comune formato alfanumerico'),
  province: headerIndex(eh, 'codice provincia'),
  utsName: headerIndex(eh, "denominazione dell'unità territoriale"),
  regionName: headerIndex(eh, 'denominazione regione'),
  tipo: headerIndex(eh, 'tipologia di unità territoriale'),
  sigla: headerIndex(eh, 'sigla automobilistica'),
  nuts2: headerIndex(eh, 'codice nuts2 2024'),
  nuts3: headerIndex(eh, 'codice nuts3 2024'),
};
const regionsByCode = new Map();
const provincesByCode = new Map();
const comuneToUts = new Map();
for (const row of elencoRows.slice(1)) {
  const regionCode = String(row[ec.region] || '').trim();
  const utsCode = String(row[ec.uts] || '').trim();
  if (!/^\d{2}$/.test(regionCode) || !/^\d{3}$/.test(utsCode)) continue;
  const comuneCode = String(row[ec.comune] || '').trim();
  if (/^\d{6}$/.test(comuneCode)) comuneToUts.set(comuneCode, utsCode);
  if (!regionsByCode.has(regionCode)) {
    regionsByCode.set(regionCode, { code: regionCode, nom: String(row[ec.regionName] || '').trim(), nuts2: new Set(), nuts3: new Set(), communes: 0, provinces: new Set() });
  }
  const region = regionsByCode.get(regionCode);
  region.communes++;
  region.provinces.add(utsCode);
  region.nuts2.add(String(row[ec.nuts2] || '').trim());
  region.nuts3.add(String(row[ec.nuts3] || '').trim());
  if (!provincesByCode.has(utsCode)) {
    provincesByCode.set(utsCode, {
      code: utsCode, codeRegion: regionCode,
      codeProvince: String(row[ec.province] || '').trim(),
      nom: String(row[ec.utsName] || '').trim(),
      tipologia: String(row[ec.tipo] || '').trim(),
      sigla: String(row[ec.sigla] || '').trim(),
      nuts2: new Set(), nuts3: new Set(), communes: 0,
    });
  }
  const province = provincesByCode.get(utsCode);
  province.communes++;
  province.nuts2.add(String(row[ec.nuts2] || '').trim());
  province.nuts3.add(String(row[ec.nuts3] || '').trim());
}
if (regionsByCode.size !== 20 || provincesByCode.size !== 110) throw Error('table ISTAT inattendue : ' + regionsByCode.size + ' régions, ' + provincesByCode.size + ' unités territoriales');

// 2. Statistiques ISTAT par commune (population résidente, superficie territoriale), agrégées par zone.
const classifZip = await fetchBuffer(classifUrl);
const classifDir = zipDirectory(classifZip.buffer);
const classifEntries = [...classifDir.keys()].filter(n => /\.xlsx$/i.test(n) && !n.startsWith('__MACOSX/'));
const entryDate = name => {
  const m = name.match(/_(\d{2})_(\d{2})_(\d{4})\.xlsx$/i);
  return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
};
const classifEntry = classifEntries.sort((a, b) => entryDate(b) - entryDate(a))[0];
if (!classifEntry) throw Error('archive des statistiques communales sans fichier XLSX');
const classifRows = xlsxRows(zipRead(classifZip.buffer, classifDir.get(classifEntry)));
const ch = classifRows[0];
const cc = {
  region: headerIndex(ch, 'codice regione'),
  comune: headerIndex(ch, 'codice istat del comune (alfanumerico'),
  superficie: headerIndex(ch, 'superficie territoriale'),
  population: headerIndex(ch, 'popolazione residente'),
};
const statsByUts = new Map();
let classifComunes = 0;
for (const row of classifRows.slice(1)) {
  const code = String(row[cc.comune] || '').trim();
  const regionCode = String(row[cc.region] || '').trim();
  if (!/^\d{6}$/.test(code)) continue;
  const uts = comuneToUts.get(code);
  if (!uts) throw Error('commune sans unité territoriale dans la table ISTAT : ' + code);
  if (!statsByUts.has(uts)) statsByUts.set(uts, { regionCode, population: 0, superficie: 0, communes: 0 });
  const s = statsByUts.get(uts);
  s.population += Number(row[cc.population]) || 0;
  s.superficie += Number(row[cc.superficie]) || 0;
  s.communes++;
  classifComunes++;
}
for (const [code, province] of provincesByCode) {
  const s = statsByUts.get(code);
  if (!s) throw Error('statistiques absentes pour l\'unité territoriale ' + code + ' ' + province.nom);
  if (s.regionCode !== province.codeRegion) throw Error('région incohérente pour ' + code);
  if (s.communes !== province.communes) throw Error('nombre de communes incohérent pour ' + code + ' : ' + s.communes + ' / ' + province.communes);
  province.population = s.population;
  province.superficie_km2 = round(s.superficie);
}

// 3. Confini ISTAT non généralisés (1er janvier 2026) : shapefiles régionaux et provinciaux.
const limitiZip = await fetchBuffer(limitiUrl);
const limitiDir = zipDirectory(limitiZip.buffer);
const findEntry = re => [...limitiDir.keys()].find(n => re.test(n));
const shpFiles = {
  regions: { shp: findEntry(/(^|\/)Reg\d+_WGS84\.shp$/), dbf: findEntry(/(^|\/)Reg\d+_WGS84\.dbf$/) },
  provinces: { shp: findEntry(/(^|\/)ProvCM\d+_WGS84\.shp$/), dbf: findEntry(/(^|\/)ProvCM\d+_WGS84\.dbf$/) },
};
for (const [kind, pair] of Object.entries(shpFiles)) {
  if (!pair.shp || !pair.dbf) throw Error('shapefile ' + kind + ' absent de l\'archive ISTAT');
}
function readShapeLayer(kind) {
  const pair = shpFiles[kind];
  const rings = parseShpRings(zipRead(limitiZip.buffer, limitiDir.get(pair.shp)));
  const rows = parseDbf(zipRead(limitiZip.buffer, limitiDir.get(pair.dbf)));
  if (rings.length !== rows.length) throw Error('shapefile ' + kind + ' incohérent : ' + rings.length + ' géométries / ' + rows.length + ' fiches');
  return { rings, rows, shpFile: pair.shp };
}
const regLayer = readShapeLayer('regions');
const provLayer = readShapeLayer('provinces');
const fetchedAt = new Date().toISOString();
const datasetName = 'ISTAT · Confini delle unità amministrative a fini statistici · 1° gennaio 2026 (non generalizzati)';

const blockages = [];
function contourFor(kind, code, nom, layer, recordIndex) {
  const rings = recordIndex === undefined ? null : layer.rings[recordIndex];
  const built = ringsToMultiPolygon(rings, nom);
  if (built) {
    return {
      geometry: built.geometry,
      contourSource: {
        dataset: datasetName,
        level: kind === 'regions' ? 'regionale' : 'provinciale',
        file: layer.shpFile,
        projection: 'EPSG:32632 (WGS84 UTM32N) → EPSG:4326 (WGS84 géographique), projection inverse Transverse Mercator',
        url: limitiZip.url,
        points: built.points,
        polygons: built.polygons,
        rings: built.rings,
      },
      contourBlockage: null,
    };
  }
  const blockage = {
    at: fetchedAt,
    zoneType: kind === 'regions' ? 'region' : 'province',
    code, nom,
    api: datasetName,
    url: limitiZip.url,
    field: kind === 'regions' ? 'Reg (shapefile régional)' : 'ProvCM (shapefile provincial)',
    raison: `géométrie ${kind === 'regions' ? 'régionale' : 'provinciale'} non publiée par ISTAT pour cette zone`,
    nonResolu: 'aucun contour disponible dans les sources publiques interrogées ; blocage daté',
  };
  blockages.push(blockage);
  return { geometry: null, contourSource: null, contourBlockage: blockage };
}

const regIndexByCode = new Map(regLayer.rows.map((r, i) => [String(Number(r.COD_REG)).padStart(2, '0'), i]));
const provIndexByCode = new Map(provLayer.rows.map((r, i) => [String(Number(r.COD_UTS)).padStart(3, '0'), i]));

const regions = [...regionsByCode.values()]
  .sort((a, b) => a.code.localeCompare(b.code))
  .map(r => {
    const provinces = [...r.provinces].map(code => provincesByCode.get(code)).filter(Boolean);
    const contour = contourFor('regions', r.code, r.nom, regLayer, regIndexByCode.get(r.code));
    const population = provinces.reduce((n, p) => n + p.population, 0);
    const superficie = round(provinces.reduce((n, p) => n + p.superficie_km2, 0));
    return {
      code: r.code, nom: r.nom,
      nuts2: [...r.nuts2].filter(Boolean).sort(), nuts3: [...r.nuts3].filter(Boolean).sort(),
      population, superficie_km2: superficie, communes: r.communes, provinces: r.provinces.size,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  });

const provinces = [...provincesByCode.values()]
  .sort((a, b) => a.code.localeCompare(b.code))
  .map(p => {
    const contour = contourFor('provinces', p.code, p.nom, provLayer, provIndexByCode.get(p.code));
    return {
      code: p.code, nom: p.nom, codeRegion: p.codeRegion, codeProvince: p.codeProvince,
      sigla: p.sigla, tipologia: p.tipologia,
      nuts2: [...p.nuts2].filter(Boolean).sort(), nuts3: [...p.nuts3].filter(Boolean).sort(),
      population: p.population, superficie_km2: p.superficie_km2, communes: p.communes,
      ...(contour.geometry ? { geometry: contour.geometry } : {}),
      ...(contour.contourSource ? { contourSource: contour.contourSource } : {}),
      ...(contour.contourBlockage ? { contourBlockage: contour.contourBlockage } : {}),
    };
  });

const out = {
  version: 3,
  source: {
    name: 'ISTAT',
    dataset: 'Zones administratives italiennes · codes ISTAT, confini amministrativi non généralisés, population et superficie ISTAT',
    url: [elencoUrl, classifUrl, limitiUrl].join(' ; '),
    licence: 'ISTAT · données publiques, réutilisation autorisée avec citation de la source',
    fetchedAt,
    codes: {
      dataset: 'ISTAT · Elenco-comuni-italiani.xlsx',
      url: elencoRes.url,
      note: 'codes région, unité territoriale sovracomunale, sigle, type et NUTS 2024 lus dans la table officielle ISTAT (21 février 2026)',
    },
    stats: {
      archive: classifEntry,
      url: classifZip.url,
      dataset: 'ISTAT · Classificazioni statistiche e dimensione dei comuni (21 février 2026)',
      population: { field: 'Popolazione residente al 31/12/2024', unit: 'habitants', note: 'somme des comuni de la zone' },
      superficie: { field: 'Superficie territoriale (kmq) al 01/01/2025', unit: 'km²', note: 'somme des comuni de la zone' },
      communes: classifComunes,
    },
    contour: {
      dataset: datasetName,
      version: 'non généralisée',
      archive: limitiZip.url,
      files: { regions: shpFiles.regions.shp, provinces: shpFiles.provinces.shp },
      projection: 'EPSG:32632 → EPSG:4326',
      note: 'shapefiles ISTAT non généralisés lus en entier, projetés sans simplification, sans arrondi et sans plafond de points',
      regions: regions.filter(r => r.geometry).length,
      provinces: provinces.filter(p => p.geometry).length,
      points: regions.reduce((n, r) => n + geometryPoints(r.geometry), 0) + provinces.reduce((n, p) => n + geometryPoints(p.geometry), 0),
    },
  },
  country: { code: countryCode, name: countryName },
  regions,
  provinces,
  blockages,
};
writeFileSync('public/data/italy-zones.json', JSON.stringify(out) + '\n');
const points = list => list.reduce((n, z) => n + (z.geometry ? geometryPoints(z.geometry) : 0), 0);
const ringCount = kind => (kind === 'regions' ? regLayer : provLayer).rings.reduce((n, rings) => n + (rings ? rings.length : 0), 0);
console.log(`Zones Italie (ISTAT non généralisé) : ${regions.length} régions (${regions.filter(r => r.geometry).length} avec contour, ${points(regions)} points, ${ringCount('regions')} anneaux), ${provinces.length} provinces (${provinces.filter(p => p.geometry).length} avec contour, ${points(provinces)} points, ${ringCount('provinces')} anneaux) — ${classifComunes} communes — superficie et population ISTAT — relevé ${fetchedAt} — blocages datés : ${blockages.length}`);
