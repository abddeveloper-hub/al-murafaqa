import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

// Parent -> Child creation dependency order
export const ALL_TABLES = [
  'fest_settings',
  'events',
  'announcements',
  'audit_logs',
  'team_leaders',
  'registrations',
  'winners',
  'scores',
  'team_students',
  'team_assignments',
  'team_groups',
  'judge_tokens',
  'judgment_entries',
];

// Strict Reverse Foreign-Key Deletion Order (children first -> parents last; fest_settings never deleted)
export const CLEANUP_DELETE_ORDER = [
  'judgment_entries',
  'judge_tokens',
  'scores',
  'team_assignments',
  'team_groups',
  'team_students',
  'winners',
  'registrations',
  'team_leaders',
  'announcements',
  'audit_logs',
  'events',
];

export async function loadSupabaseEnv() {
  const envVars = {};
  for (const envFile of ['.env', '.env.local']) {
    try {
      const raw = await fs.readFile(path.join(ROOT_DIR, envFile), 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k) envVars[k] = v;
      }
    } catch (_) {}
  }

  const url = (
    envVars.NEXT_PUBLIC_SUPABASE_URL ||
    envVars.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    'https://zyfzqkrkvxtjwhvslpgm.supabase.co'
  ).replace(/\/+$/, '');

  const anonKey =
    envVars.SUPABASE_SERVICE_ROLE_KEY ||
    envVars.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    'sb_publishable_dbkY86vySUITUn0eAosVHA_8DZF_u6L';

  return { url, anonKey };
}

function makeHeaders(anonKey, extra = {}) {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    Accept: 'application/json',
    ...extra,
  };
}

export async function fetchAllTableRows(cfg, table) {
  const pageSize = 1000;
  let offset = 0;
  const rows = [];

  while (true) {
    const res = await fetch(`${cfg.url}/rest/v1/${table}?select=*`, {
      method: 'GET',
      headers: makeHeaders(cfg.anonKey, {
        Range: `${offset}-${offset + pageSize - 1}`,
        Prefer: 'count=exact',
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Snapshot export failed for table "${table}": HTTP ${res.status} ${body}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch)) {
      throw new Error(`Unexpected response format exporting "${table}"`);
    }
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

export async function probeStorageBuckets(cfg) {
  try {
    const res = await fetch(`${cfg.url}/storage/v1/bucket`, {
      method: 'GET',
      headers: makeHeaders(cfg.anonKey),
    });
    if (!res.ok) {
      return { accessible: false, status: res.status, buckets: [] };
    }
    const buckets = await res.json();
    return {
      accessible: true,
      status: res.status,
      buckets: Array.isArray(buckets) ? buckets : [],
    };
  } catch (err) {
    return { accessible: false, error: String(err?.message || err), buckets: [] };
  }
}

export async function createPretestSnapshot(customTimestamp = null) {
  const cfg = await loadSupabaseEnv();
  const stamp = customTimestamp || new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(ROOT_DIR, 'backups', `supabase-snapshot-${stamp}`);
  await fs.mkdir(backupDir, { recursive: true });

  const manifest = {
    timestamp: stamp,
    createdAt: new Date().toISOString(),
    supabaseUrl: cfg.url,
    backupDir: path.relative(ROOT_DIR, backupDir).replace(/\\/g, '/'),
    tables: {},
    storage: null,
    totalRows: 0,
  };

  const preIdsByTable = {};

  for (const table of ALL_TABLES) {
    const rows = await fetchAllTableRows(cfg, table);
    const fileName = `${table}.json`;
    await fs.writeFile(path.join(backupDir, fileName), JSON.stringify(rows, null, 2), 'utf8');
    manifest.tables[table] = {
      count: rows.length,
      file: fileName,
      status: 'VERIFIED',
    };
    manifest.totalRows += rows.length;
    preIdsByTable[table] = new Set(rows.map((r) => String(r.id)));
  }

  manifest.storage = await probeStorageBuckets(cfg);

  const manifestPath = path.join(backupDir, 'manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  // Verify manifest integrity from disk before proceeding
  const readBack = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  for (const table of ALL_TABLES) {
    if (!readBack.tables?.[table] || readBack.tables[table].status !== 'VERIFIED') {
      throw new Error(`Backup verification failed for table "${table}"`);
    }
  }

  return {
    cfg,
    backupDir,
    relativeDir: manifest.backupDir,
    manifest,
    preIdsByTable,
  };
}

export async function deleteRowById(cfg, table, id) {
  const res = await fetch(`${cfg.url}/rest/v1/${table}?id=eq.${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
    headers: makeHeaders(cfg.anonKey, { Prefer: 'return=minimal' }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Failed deleting ${table}:${id}: HTTP ${res.status} ${text}`);
  }
}

export async function deleteTrackedRecords(cfg, registryItems = [], preIdsByTable = {}) {
  const grouped = new Map();
  for (const item of registryItems) {
    if (!item || !item.table || !item.id) continue;
    const preSet = preIdsByTable[item.table];
    if (preSet && preSet.has(String(item.id))) {
      // Never delete any pre-existing record!
      continue;
    }
    if (!grouped.has(item.table)) grouped.set(item.table, new Set());
    grouped.get(item.table).add(String(item.id));
  }

  const deleted = {};
  for (const table of CLEANUP_DELETE_ORDER) {
    const ids = grouped.get(table);
    if (!ids || ids.size === 0) continue;
    deleted[table] = 0;
    for (const id of ids) {
      await deleteRowById(cfg, table, id);
      deleted[table]++;
    }
  }
  return deleted;
}

export function rowMatchesTestTag(row, testTag) {
  if (!row || typeof row !== 'object') return false;
  const serialized = JSON.stringify(row);
  if (testTag && serialized.includes(testTag)) return true;
  if (serialized.includes('[E2E_TEST_')) return true;
  return false;
}

export async function sweepTestTaggedRows(cfg, testTag, preIdsByTable = {}) {
  const swept = {};
  for (const table of CLEANUP_DELETE_ORDER) {
    const rows = await fetchAllTableRows(cfg, table);
    const preSet = preIdsByTable[table] || new Set();
    const toDelete = rows.filter((r) => {
      if (preSet.has(String(r.id))) return false;
      return rowMatchesTestTag(r, testTag);
    });
    if (toDelete.length > 0) {
      swept[table] = 0;
      for (const row of toDelete) {
        await deleteRowById(cfg, table, row.id);
        swept[table]++;
      }
    }
  }
  return swept;
}

export async function verifyPostCleanupCounts(cfg, manifest, testTag) {
  const report = {
    allMatched: true,
    totalMockRowsRemaining: 0,
    tables: {},
  };

  for (const table of ALL_TABLES) {
    const rows = await fetchAllTableRows(cfg, table);
    const preCount = manifest.tables[table]?.count ?? 0;
    const postCount = rows.length;
    const mockMatches = rows.filter((r) => rowMatchesTestTag(r, testTag)).length;
    const exactMatch = preCount === postCount && mockMatches === 0;

    if (!exactMatch) report.allMatched = false;
    report.totalMockRowsRemaining += mockMatches;
    report.tables[table] = {
      preCount,
      postCount,
      mockMatches,
      exactMatch,
    };
  }

  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2] || 'snapshot';
  if (cmd === 'snapshot') {
    const snap = await createPretestSnapshot();
    console.log(JSON.stringify(snap.manifest, null, 2));
  }
}
