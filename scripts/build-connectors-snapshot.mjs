/**
 * Écrit public/data/connecteurs.json : inventaire daté des 72 connecteurs
 * natifs STARNET tel qu'il est calculé sans aucun identifiant (env vide), plus
 * le résumé des sources sans clé et des registres. Aucun secret n'est lu.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  connectorInventory,
  connectorSummary,
  STATE_LABELS,
} from '../connectors/index.js';
import { COPIE } from './connectors-copie.mjs';

const inventory = connectorInventory({ env: {}, stored: {} });
const snapshot = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source: {
    repo: 'https://github.com/Jazzyrux/sextant',
    commit: COPIE.sourceCommit,
    copy: 'connectors/COPIE.json',
    module: 'connectors/index.js',
  },
  honesty:
    'Relevé calculé sans identifiant et sans serveur : tous les connecteurs sont « config manquante » ou « sonde indisponible » sur le site statique. Une sonde réelle exige un serveur Node et les variables listées.',
  stateLabels: STATE_LABELS,
  summary: connectorSummary(),
  inventory,
};

mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/connecteurs.json', JSON.stringify(snapshot, null, 2) + '\n');
console.log(
  `connecteurs.json : ${inventory.counts.total} connecteurs, ${inventory.operationalProbes} sondes disponibles, ${inventory.counts['needs-config']} sans config`,
);
