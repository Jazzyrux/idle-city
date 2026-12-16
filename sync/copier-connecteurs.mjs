/**
 * Copie intégrale des connecteurs natifs STARNET depuis Jazzyrux/sextant
 * (tête épinglée ebb9ea29668b66225288b74ed0e8147df85975f2) vers connectors/.
 *
 * La liste des fichiers n'est pas écrite à la main : elle est calculée en
 * suivant les imports relatifs depuis les modules et tests demandés, puis tous
 * les fichiers sont copiés sans modification. Seuls les chemins changent
 * (l'arborescence interne de sextant est conservée sous connectors/).
 *
 * Usage : node sync/copier-connecteurs.mjs [chemin-sextant]
 */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';

export const SOURCE_REPO = 'https://github.com/Jazzyrux/sextant';
export const SOURCE_COMMIT = 'ebb9ea29668b66225288b74ed0e8147df85975f2';
export const SOURCE_DATE = '2026-12-16T12:37:50+00:00';

const AGENTS = 'services/starnet/agents/';
export const SEEDS = [
  'enterpriseConnectors.js',
  'enterpriseConnectors.test.mjs',
  'connectorSmith.js',
  'connectorSmith.test.mjs',
  'mcpClient.js',
  'mcpDiscovery.js',
  'mcpDiscovery.test.mjs',
  'mcpRecipes.js',
  'mcpRecipes.test.mjs',
  'mcpTokens.js',
  'mcpTokens.test.mjs',
  'mcpTokenAgent.js',
  'mcpDataRead.js',
  'mcpDataRead.test.mjs',
  'mcpIntegration.js',
  'mcpOAuth.js',
  'keylessSources.js',
  'keylessSources.test.mjs',
  'fetchPublic.js',
  'registries.js',
  'worldRegisters.js',
  'worldRegisters.test.mjs',
  'connectors.test.mjs',
  'registryIntegration.test.mjs',
  'adapters/mysql.js',
  'adapters/mysql.test.mjs',
  'adapters/netsuite.js',
  'adapters/netsuite.test.mjs',
  'adapters/postgres.js',
  'adapters/postgres.test.mjs',
  'adapters/probe.js',
  'adapters/s3.js',
  'adapters/s3.test.mjs',
  'adapters/s3-archive.js',
  'adapters/s3-archive.test.mjs',
  'adapters/b2.test.mjs',
].map((name) => AGENTS + name);

// Outils et documentation du registre, copiés tels quels.
const EXTRAS = [
  'scripts/generate-connector-docs.mjs',
  'scripts/check-connector-docs.mjs',
  'docs/ENTERPRISE-CONNECTORS.md',
];

const IMPORT_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Fermeture transitive des imports relatifs. */
export function closure(root, seeds = SEEDS) {
  const seen = new Set();
  const queue = [...seeds];
  const missing = [];
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    const abs = join(root, rel);
    if (!existsSync(abs)) {
      missing.push(rel);
      continue;
    }
    seen.add(rel);
    if (!/\.(m?js|cjs)$/.test(rel)) continue;
    const text = readFileSync(abs, 'utf8');
    let match;
    IMPORT_RE.lastIndex = 0;
    while ((match = IMPORT_RE.exec(text))) {
      const spec = match[1];
      if (!spec.startsWith('.')) continue;
      const base = resolve(dirname(abs), spec);
      const candidates = [base, base + '.js', base + '.mjs', join(base, 'index.js')];
      const found = candidates.find((file) => existsSync(file) && !file.endsWith('/'));
      if (!found) {
        missing.push(`${rel} -> ${spec}`);
        continue;
      }
      const dep = relative(root, found).split('\\').join('/');
      if (!seen.has(dep)) queue.push(dep);
    }
  }
  if (missing.length) {
    throw new Error(`Imports introuvables :\n  ${missing.join('\n  ')}`);
  }
  return [...seen].sort();
}

const SECRET_PATTERNS = [
  /ghp_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/,
  /sk_live_[A-Za-z0-9]{16,}/,
  /AKIA[0-9A-Z]{16}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

export function copyConnectors({ source, target, commitCheck = true } = {}) {
  const root = resolve(source);
  const out = resolve(target);
  if (commitCheck) {
    try {
      const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim();
      if (head !== SOURCE_COMMIT) {
        throw new Error(
          `La tête de sextant est ${head}, attendu ${SOURCE_COMMIT}. Refus de copier un autre état.`,
        );
      }
    } catch (error) {
      if (String(error.message).includes('Refus')) throw error;
    }
  }

  const files = [...new Set([...closure(root), ...EXTRAS])].sort();
  const copied = [];
  for (const rel of files) {
    if (/(^|\/)\.env(\.|$)/.test(rel)) {
      throw new Error(`Fichier d'environnement refusé : ${rel}`);
    }
    const from = join(root, rel);
    const to = join(out, rel);
    const buffer = readFileSync(from);
    if (/\.(m?js|json|md|cjs)$/.test(rel)) {
      // Fixture publique de la documentation AWS, présente dans s3.test.mjs.
      const text = buffer
        .toString('utf8')
        .split('AKIAIOSFODNN7EXAMPLE')
        .join('<fixture-aws-exemple>');
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.test(text)) {
          throw new Error(`Motif de secret détecté dans ${rel} (${pattern})`);
        }
      }
    }
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
    copied.push({ path: rel, bytes: buffer.length, sha256: sha256(buffer) });
  }

  const manifest = {
    version: 1,
    source: SOURCE_REPO,
    sourceCommit: SOURCE_COMMIT,
    sourceDate: SOURCE_DATE,
    copiedAt: new Date().toISOString(),
    root: 'connectors/',
    note: 'Copie intégrale, sans modification de contenu : l’arborescence interne de sextant est conservée sous connectors/. Aucun fichier .env ni secret.',
    totals: { files: copied.length, bytes: copied.reduce((sum, f) => sum + f.bytes, 0) },
    files: copied,
  };
  writeFileSync(join(out, 'COPIE.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const source = process.argv[2] || process.env.SEXTANT_DIR || '/tmp/sextant';
  const target = resolve('connectors');
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  const manifest = copyConnectors({ source, target });
  console.log(
    `Copiés : ${manifest.totals.files} fichiers, ${manifest.totals.bytes} octets depuis ${manifest.sourceCommit.slice(0, 8)}`,
  );
}
