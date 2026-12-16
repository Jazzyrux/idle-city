/**
 * Construit dist/ : le site statique de la ville (aucun bundler, ES modules natifs).
 * Le relevé réel daté et l'inventaire des connecteurs sont copiés tels quels.
 */
import { cpSync, mkdirSync, rmSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'data'), { recursive: true });
mkdirSync(join(dist, 'src', 'game'), { recursive: true });

copyFileSync(join(root, 'index.html'), join(dist, 'index.html'));
for (const file of ['main.js', 'ui.js', 'render.js', 'styles.css']) {
  copyFileSync(join(root, 'src', file), join(dist, 'src', file));
}
for (const file of ['rng.js', 'constants.js', 'mind.js', 'world.js', 'sim.js']) {
  copyFileSync(join(root, 'src', 'game', file), join(dist, 'src', 'game', file));
}
for (const file of ['releve.json', 'connecteurs.json']) {
  const src = join(root, 'public', 'data', file);
  if (!existsSync(src)) {
    console.error(`Donnée manquante : ${src}. Lancez npm run releve et npm run connectors:snapshot.`);
    process.exit(1);
  }
  copyFileSync(src, join(dist, 'data', file));
}
copyFileSync(join(root, 'public', 'manifest.json'), join(dist, 'manifest.json'));

// Worker statique pour le déploiement Freebuff Sites : sert dist/ et rien d'autre.
mkdirSync(join(root, 'worker'), { recursive: true });
writeFileSync(
  join(root, 'worker', 'index.js'),
  `export default {\n  async fetch(request, env) {\n    return env.ASSETS.fetch(request);\n  },\n};\n`,
);

console.log('dist/ prêt : index.html, src/, data/releve.json, data/connecteurs.json, manifest, worker static.');
