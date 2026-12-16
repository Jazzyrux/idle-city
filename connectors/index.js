/**
 * Couche d'accès des agents de la ville aux connecteurs natifs STARNET.
 *
 * Les agents (patrons de bureau, équipes) passent par ce module :
 *   - `connectorInventory({ env })` : inventaire des 72 connecteurs, sans aucun secret ;
 *   - `probeConnector(id, { env })` : sonde de connexion réelle (réseau ou base) ;
 *   - `readConnector(id, { env, query })` : sonde + lecture par MCP public si demandé.
 *
 * Règle d'honnêteté : un résultat ne contient jamais la valeur d'une variable
 * d'environnement, d'un jeton ou d'une URL signée. Sur un site statique sans
 * serveur ni identifiant, l'inventaire le dit (`status: 'needs-config'`).
 *
 * Côté navigateur, la vue « Connecteurs » lit l'instantané daté généré par
 * `scripts/build-connectors-snapshot.mjs` (même forme que `connectorInventory`).
 */
import {
  ENTERPRISE_CONNECTORS,
  enterpriseConnectorCatalog,
  missingEnv,
} from './services/starnet/agents/enterpriseConnectors.js';
import {
  KEYLESS_SOURCES,
  ACCOUNT_REQUIRED,
} from './services/starnet/agents/keylessSources.js';
import { WORLD_REGISTERS } from './services/starnet/agents/worldRegisters.js';

export { ENTERPRISE_CONNECTORS, KEYLESS_SOURCES, ACCOUNT_REQUIRED, WORLD_REGISTERS };

export const STATE_LABELS = Object.freeze({
  ready: 'disponible',
  'needs-config': 'config manquante',
  'needs-adapter': 'sonde indisponible',
});

const safeEntry = (entry) => ({
  id: entry.id,
  label: entry.label,
  vendor: entry.vendor || '',
  category: entry.category || '',
  description: entry.description || '',
  data: Array.isArray(entry.data) ? [...entry.data] : [],
  requires: Array.isArray(entry.requires) ? [...entry.requires] : [],
  auth: entry.auth || '',
  adapter: entry.adapter || 'http',
  docs: entry.docs || '',
  direction: entry.direction || 'read',
  operational: Boolean(entry.operational),
  probeAvailable: Boolean(entry.operational),
  missing: [...entry.missing],
  status: entry.status,
  stateLabel: STATE_LABELS[entry.status] || entry.status,
});

/**
 * Inventaire public des 72 connecteurs d'entreprise. Aucun secret.
 * @param {{ env?: Record<string, string>, stored?: Record<string, Record<string,string>> | null }} options
 */
export function connectorInventory({ env = {}, stored = {} } = {}) {
  const catalog = enterpriseConnectorCatalog(env, { stored: stored || {} });
  const entries = catalog.map(safeEntry);
  const counts = { total: entries.length, ready: 0, 'needs-config': 0, 'needs-adapter': 0 };
  for (const entry of entries) counts[entry.status] = (counts[entry.status] || 0) + 1;
  const categories = [...new Set(entries.map((entry) => entry.category))].sort();
  return {
    version: 1,
    kind: 'enterprise',
    counts,
    operationalProbes: entries.filter((entry) => entry.probeAvailable).length,
    categories,
    entries,
  };
}

/** Trouve l'entrée réelle d'un connecteur dans le registre STARNET. */
export function connectorById(id) {
  return ENTERPRISE_CONNECTORS.find((entry) => entry.id === id) || null;
}

/**
 * Sonde de connexion réelle. Ne renvoie jamais de corps de réponse ni de secret.
 * @param {string} id
 * @param {{ env?: Record<string, string>, timeoutMs?: number }} options
 */
export async function probeConnector(id, { env = process.env } = {}) {
  const entry = connectorById(id);
  if (!entry) {
    return { ok: false, connector: id, probe: false, detail: 'connecteur inconnu' };
  }
  const catalogEntry = enterpriseConnectorCatalog(env, { stored: {} }).find((e) => e.id === id);
  const missing = missingEnv(entry, env);
  if (typeof entry.probe !== 'function' || entry.probe.cataloguedOnly) {
    return {
      ok: false,
      connector: id,
      probe: false,
      state: catalogEntry.status,
      missing,
      detail: 'sonde indisponible : adaptateur non installé pour ce connecteur',
    };
  }
  try {
    const result = await entry.probe(env);
    const safe = {
      ok: Boolean(result?.ok),
      status: Number(result?.status) || 0,
      ms: Number(result?.ms) || 0,
      detail: String(result?.detail || (result?.ok ? 'répond' : 'échec')).slice(0, 180),
    };
    return {
      ok: safe.ok,
      connector: id,
      probe: true,
      state: catalogEntry.status,
      missing,
      ...safe,
    };
  } catch (error) {
    return {
      ok: false,
      connector: id,
      probe: true,
      status: 0,
      ms: 0,
      state: catalogEntry.status,
      missing,
      detail: String(error?.message || error).slice(0, 180),
    };
  }
}

/**
 * Lecture réelle : sonde d'abord ; si `mcpUrl` est fourni et que l'appelant
 * demande la liste d'outils MCP, passe par le client MCP natif STARNET.
 * Sans identifiant ou sans serveur, la réponse est un constat honnête.
 */
export async function readConnector(id, { env = process.env, mcpUrl = null } = {}) {
  const entry = connectorById(id);
  if (!entry) return { ok: false, connector: id, detail: 'connecteur inconnu' };
  if (mcpUrl) {
    try {
      const { openMcpSession } = await import('./services/starnet/agents/mcpClient.js');
      const session = await openMcpSession(mcpUrl);
      const tools = await session.listTools();
      await session.close?.();
      return {
        ok: true,
        connector: id,
        transport: 'mcp',
        url: mcpUrl,
        tools: Array.isArray(tools) ? tools.map((tool) => tool.name || tool) : [],
      };
    } catch (error) {
      return {
        ok: false,
        connector: id,
        transport: 'mcp',
        url: mcpUrl,
        detail: String(error?.message || error).slice(0, 180),
      };
    }
  }
  const probe = await probeConnector(id, { env });
  return {
    ok: probe.ok,
    connector: id,
    transport: 'probe',
    state: probe.state,
    missing: probe.missing,
    detail: probe.detail,
    readable: entry.data,
    note: probe.ok
      ? 'sonde réelle réussie ; les domaines lisibles déclarés sont listés dans readable'
      : 'aucune preuve de lecture tant que la sonde n’a pas répondu',
  };
}

/** Résumé court des sources sans clé et des registres, pour l'interface. */
export function connectorSummary() {
  return {
    enterprise: ENTERPRISE_CONNECTORS.length,
    keyless: KEYLESS_SOURCES.length,
    accountRequired: ACCOUNT_REQUIRED.length,
    registers: WORLD_REGISTERS.length,
  };
}
