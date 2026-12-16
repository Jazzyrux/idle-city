/** Lit connectors/COPIE.json (relevé de copie daté) et le retourne. */
import { readFileSync } from 'node:fs';

export const COPIE = JSON.parse(readFileSync('connectors/COPIE.json', 'utf8'));
