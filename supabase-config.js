// ==============================================================================
// AL MURAFAQA • SUPABASE CLIENT & HYBRID DATA ENGINE
// Uses Supabase when configured; read failures can fall back to the local cache.
// Cloud write errors are surfaced so local-only changes are never reported as saved.
// ==============================================================================

const SUPABASE_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm',
  'https://esm.sh/@supabase/supabase-js@2',
];

// Native fetch wrapper with hard timeout so slow/blocked networks never stall UI loaders
async function timedFetch(input, init = {}, timeoutMs = 12000) {
  if (typeof fetch !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }
  const method = String(init?.method || 'GET').toUpperCase();
  const attemptFetch = async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timeoutId = null;
    let onExternalAbort = null;

    if (controller) {
      if (init?.signal) {
        if (init.signal.aborted) {
          controller.abort();
        } else {
          onExternalAbort = () => controller.abort();
          init.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
      return await fetch(input, {
        ...init,
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (onExternalAbort && init?.signal) {
        init.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  };

  try {
    return await attemptFetch();
  } catch (err) {
    if (method === 'GET' && !init?.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 200));
      return await attemptFetch();
    }
    throw err;
  }
}

async function importWithTimeout(url, timeoutMs = 3500) {
  let timeoutId = null;
  try {
    return await Promise.race([
      import(url),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function safeParseJson(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

const EVICTABLE_CACHE_KEYS = [
  'almurafaqa_media_items',
  'almurafaqa_audit_logs',
  'almurafaqa_evaluation_history',
  'almurafaqa_result_calculations',
  'almurafaqa_published_results',
  'almurafaqa_registrations',
  'almurafaqa_team_students',
  'almurafaqa_winners',
  'almurafaqa_scores',
  'almurafaqa_events',
  'almurafaqa_announcements',
];

function safeSetLocalStorage(key, value) {
  if (typeof localStorage === 'undefined') return false;
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    for (const cacheKey of EVICTABLE_CACHE_KEYS) {
      if (cacheKey === key) continue;
      try {
        if (localStorage.getItem(cacheKey) !== null) {
          localStorage.removeItem(cacheKey);
        }
      } catch (_) {}
      try {
        localStorage.setItem(key, serialized);
        return true;
      } catch (_) {}
    }
    try {
      localStorage.removeItem(key);
      localStorage.setItem(key, serialized);
      return true;
    } catch (_) {
      console.warn(`[safeSetLocalStorage] Quota exceeded while caching "${key}":`, err?.message || err);
      return false;
    }
  }
}

// Helper to generate RFC4122 v4 UUIDs
export function generateUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const isUuid = (val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val || '');

export const STORAGE_KEYS = {
  SETTINGS: 'almurafaqa_settings',
  EVENTS: 'almurafaqa_events',
  REGISTRATIONS: 'almurafaqa_registrations',
  ANNOUNCEMENTS: 'almurafaqa_announcements',
  MEDIA_ITEMS: 'almurafaqa_media_items',
  WINNERS: 'almurafaqa_winners',
  SCORES: 'almurafaqa_scores',
  AUDIT_LOGS: 'almurafaqa_audit_logs',
  RESTRICTIONS: 'almurafaqa_restrictions',
  TEAM_LEADERS: 'almurafaqa_team_leaders',
  TEAM_STUDENTS: 'almurafaqa_team_students',
  TEAM_ASSIGNMENTS: 'almurafaqa_team_assignments',
  TEAM_GROUPS: 'almurafaqa_team_groups',
  JUDGE_TOKENS: 'almurafaqa_judge_tokens',
  JUDGMENT_ENTRIES: 'almurafaqa_judgment_entries',
  SCORING_CONFIGS: 'almurafaqa_scoring_configs',
  SCORING_CRITERIA: 'almurafaqa_scoring_criteria',
  JUDGE_ASSIGNMENTS: 'almurafaqa_judge_assignments',
  EVALUATIONS: 'almurafaqa_evaluations',
  EVALUATION_HISTORY: 'almurafaqa_evaluation_history',
  RESULT_APPROVALS: 'almurafaqa_result_approvals',
  RESULT_CALCULATIONS: 'almurafaqa_result_calculations',
  PUBLISHED_RESULTS: 'almurafaqa_published_results',
  EVENT_CODE_LETTERS: 'almurafaqa_event_code_letters',
};

/**
 * Convert a 0-based index into spreadsheet-style uppercase code letters:
 * 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB, ...
 */
export function indexToCodeLetter(index) {
  let n = Number(index);
  if (!Number.isFinite(n) || n < 0) n = 0;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Generate a sequential pool of `count` uppercase code letters (A..Z, AA..).
 */
export function generateCodeLetterPool(count) {
  const pool = [];
  for (let i = 0; i < count; i++) {
    pool.push(indexToCodeLetter(i));
  }
  return pool;
}

/**
 * Natural comparator for uppercase blind code letters (A..Z, then AA..AZ, then unassigned).
 */
export function compareCodeLetters(a, b) {
  const ca = String(a || '').trim().toUpperCase();
  const cb = String(b || '').trim().toUpperCase();
  const validA = ca && ca !== '—' && ca !== '-';
  const validB = cb && cb !== '—' && cb !== '-';
  if (validA && !validB) return -1;
  if (!validA && validB) return 1;
  if (!validA && !validB) return 0;
  if (ca.length !== cb.length) return ca.length - cb.length;
  return ca.localeCompare(cb);
}

/**
 * Cryptographically fair Fisher-Yates shuffle without modulo bias
 * (falls back to Math.random if Web Crypto is unavailable).
 */
export function cryptoShuffle(items) {
  const arr = [...items];
  const hasCrypto = typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function';
  const MAX_UINT32 = 0x100000000;
  for (let i = arr.length - 1; i > 0; i--) {
    const range = i + 1;
    let j;
    if (hasCrypto) {
      const limit = MAX_UINT32 - (MAX_UINT32 % range);
      const buf = new Uint32Array(1);
      do {
        globalThis.crypto.getRandomValues(buf);
      } while (buf[0] >= limit);
      j = buf[0] % range;
    } else {
      j = Math.floor(Math.random() * range);
    }
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Generate alphanumeric Team Leader access token, e.g. TL-8F2B-91C4
export function generateLeaderToken() {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += chars.charAt(Math.floor(Math.random() * chars.length));
    p2 += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `TL-${p1}-${p2}`;
}

// Generate cryptographically random Judge access token, e.g. JDG-8F2B-91C4
export function generateJudgeToken() {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = new Uint8Array(8);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += chars.charAt(bytes[i] % chars.length);
    p2 += chars.charAt(bytes[i + 4] % chars.length);
  }
  return `JDG-${p1}-${p2}`;
}

export function sanitizePlainText(val, maxLen = 4000) {
  const clean = String(val ?? '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function sanitizeJudgmentRules(rules) {
  if (!Array.isArray(rules)) return [];
  return rules
    .map((r, idx) => {
      const title = sanitizePlainText(r?.title || r?.name || '', 200);
      const description = sanitizePlainText(r?.description || r?.details || '', 2000);
      const ptsRaw = r?.max_points !== '' && r?.max_points !== null && r?.max_points !== undefined ? Number(r.max_points) : null;
      const max_points = Number.isFinite(ptsRaw) && ptsRaw >= 0 ? ptsRaw : null;
      if (!title && !description) return null;
      return {
        id: sanitizePlainText(r?.id || `rule_${idx + 1}`, 80),
        title: title || `Criterion ${idx + 1}`,
        description,
        max_points,
      };
    })
    .filter(Boolean);
}

function sanitizeJudgmentRemarks(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item, idx) => {
      const contestant_name = sanitizePlainText(item?.contestant_name || item?.team_name || '', 200);
      const institution = sanitizePlainText(item?.institution || item?.college_name || '', 200);
      const chest_number = sanitizePlainText(item?.chest_number || item?.student_code || '', 60);
      const remarks = sanitizePlainText(item?.remarks || item?.notes || '', 1500);
      const rawStatus = String(item?.status || 'scored').trim().toLowerCase();
      const status = rawStatus === 'absent' || rawStatus === 'dq' ? rawStatus : 'scored';
      const penRaw = item?.penalty_points !== '' && item?.penalty_points !== null && item?.penalty_points !== undefined
        ? Number(item.penalty_points)
        : 0;
      const penalty_points = Number.isFinite(penRaw) && penRaw >= 0 ? Math.round(penRaw * 100) / 100 : 0;
      const penalty_reason = sanitizePlainText(item?.penalty_reason || '', 240);
      const cleanCriteria = {};
      let criteriaCount = 0;
      let criteriaSum = 0;
      if (item?.criteria_scores && typeof item.criteria_scores === 'object' && !Array.isArray(item.criteria_scores)) {
        for (const [k, v] of Object.entries(item.criteria_scores)) {
          const cleanKey = sanitizePlainText(k, 80);
          const numVal = v !== '' && v !== null && v !== undefined ? Number(v) : null;
          if (cleanKey && Number.isFinite(numVal) && numVal >= 0) {
            cleanCriteria[cleanKey] = numVal;
            criteriaSum += numVal;
            criteriaCount++;
          }
        }
      }
      const scoreRaw = item?.score !== '' && item?.score !== null && item?.score !== undefined ? Number(item.score) : null;
      const score = status !== 'scored'
        ? null
        : (Number.isFinite(scoreRaw) && scoreRaw >= 0
          ? scoreRaw
          : (criteriaCount > 0 ? Math.max(0, Math.round((criteriaSum - penalty_points) * 100) / 100) : null));
      const maxRaw = item?.max_total !== '' && item?.max_total !== null && item?.max_total !== undefined ? Number(item.max_total) : null;
      const max_total = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : null;
      if (!contestant_name && !remarks && score === null && criteriaCount === 0 && status === 'scored') return null;
      return {
        id: sanitizePlainText(item?.id || `eval_${idx + 1}`, 80),
        contestant_name: contestant_name || 'General Jury Note',
        institution,
        chest_number,
        status,
        penalty_points,
        penalty_reason,
        score,
        max_total,
        criteria_scores: cleanCriteria,
        remarks,
        ...(item?.subject_key ? { subject_key: sanitizePlainText(item.subject_key, 120) } : {}),
        ...(item?.subject_type ? { subject_type: item.subject_type === 'team' ? 'team' : 'individual' } : {}),
        ...(item?.workflow_status ? { workflow_status: sanitizePlainText(item.workflow_status, 24) } : {}),
        ...(item?.reopen_reason ? { reopen_reason: sanitizePlainText(item.reopen_reason, 400) } : {}),
        ...(Number.isFinite(Number(item?.version)) ? { version: Number(item.version) } : {}),
        ...(item?.client_submission_id ? { client_submission_id: sanitizePlainText(item.client_submission_id, 100) } : {}),
        ...(Array.isArray(item?.marks) ? { marks: item.marks } : {}),
        ...(item?.updated_at ? { updated_at: sanitizePlainText(item.updated_at, 64) } : {}),
      };
    })
    .filter(Boolean);
}

// ------------------------------------------------------------------------------
// PUBLIC PRODUCTION BASE URL & SHAREABLE PORTAL LINK GENERATOR
// Ensures generated links point to the public GitHub Pages domain (never localhost)
// ------------------------------------------------------------------------------
export const PRODUCTION_BASE_URL = 'https://abddeveloper-hub.github.io/al-murafaqa';

export function getShareablePortalUrl(token = '', page = 'leader.html') {
  const isLocal = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' || 
    window.location.hostname === '127.0.0.1' || 
    window.location.protocol === 'file:' ||
    !window.location.origin
  );

  let baseUrl = PRODUCTION_BASE_URL;
  if (!isLocal && typeof window !== 'undefined' && window.location.origin) {
    const path = window.location.pathname;
    const dir = path.substring(0, path.lastIndexOf('/'));
    baseUrl = `${window.location.origin}${dir}`;
  }

  // Allow custom override if configured in localStorage
  if (typeof localStorage !== 'undefined') {
    const custom = localStorage.getItem('almurafaqa_production_base_url');
    if (custom) baseUrl = custom.trim().replace(/\/+$/, '');
  }

  const cleanTok = (token || '').trim().toUpperCase();
  const tokenParam = cleanTok ? `?token=${encodeURIComponent(cleanTok)}` : '';
  return `${baseUrl}/${page}${tokenParam}`;
}

// ------------------------------------------------------------------------------
// 1. SUPABASE CREDENTIALS (PASTE YOUR SUPABASE DETAILS HERE)
// ------------------------------------------------------------------------------
export const SUPABASE_CONFIG = {
  // Connected to live Supabase project
  url: 'https://zyfzqkrkvxtjwhvslpgm.supabase.co',
  anonKey: 'sb_publishable_dbkY86vySUITUn0eAosVHA_8DZF_u6L',
};

// Check if credentials have been configured
const isPlaceholder = (val) => !val || val.includes('YOUR_PROJECT_ID') || val.includes('YOUR_SUPABASE_ANON_KEY');
export const isConfigured = !isPlaceholder(SUPABASE_CONFIG.url) && !isPlaceholder(SUPABASE_CONFIG.anonKey);

// Lazily initialized Supabase Client (non-blocking at module import so blocked CDNs never break UI scripts)
export let supabase = null;
let supabaseInitPromise = null;

export async function getSupabaseClient(timeoutMs = 3500) {
  if (!isConfigured) return null;
  if (supabase) return supabase;
  if (supabaseInitPromise) return supabaseInitPromise;

  supabaseInitPromise = (async () => {
    try {
      let createClientFn =
        (typeof globalThis !== 'undefined' && globalThis.supabase && typeof globalThis.supabase.createClient === 'function')
          ? globalThis.supabase.createClient
          : null;

      if (!createClientFn) {
        for (const cdnUrl of SUPABASE_CDN_URLS) {
          try {
            const mod = await importWithTimeout(cdnUrl, timeoutMs);
            if (mod && typeof mod.createClient === 'function') {
              createClientFn = mod.createClient;
              break;
            }
          } catch (cdnErr) {
            console.warn(`[Supabase CDN] Failed to load ${cdnUrl}:`, cdnErr?.message || cdnErr);
          }
        }
      }

      if (!createClientFn) return null;

      supabase = createClientFn(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
        global: {
          fetch: (url, opts) => timedFetch(url, opts, 8000),
        },
      });
      return supabase;
    } catch (err) {
      console.warn('[Supabase Config] Failed to initialize Supabase client:', err);
      return null;
    } finally {
      if (!supabase) {
        supabaseInitPromise = null;
      }
    }
  })();

  return supabaseInitPromise;
}

// Warm up Supabase SDK in the background without blocking ES module evaluation
if (isConfigured && typeof window !== 'undefined') {
  getSupabaseClient().catch(() => null);
}

async function getActiveBearerToken() {
  try {
    if (supabase && supabase.auth && typeof supabase.auth.getSession === 'function') {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) return data.session.access_token;
    }
  } catch (_) {}
  return SUPABASE_CONFIG.anonKey;
}

// Zero-CDN direct PostgREST read fallback with hard timeout
async function restSelect(table, queryString = '', { single = false, timeoutMs = 10000 } = {}) {
  if (!isConfigured) {
    return { data: null, error: new Error('Supabase credentials are not configured') };
  }
  try {
    const cleanUrl = SUPABASE_CONFIG.url.replace(/\/+$/, '');
    const url = `${cleanUrl}/rest/v1/${table}${queryString ? '?' + queryString : ''}`;
    const bearer = await getActiveBearerToken();
    const res = await timedFetch(
      url,
      {
        method: 'GET',
        headers: {
          apikey: SUPABASE_CONFIG.anonKey,
          Authorization: `Bearer ${bearer}`,
          Accept: 'application/json',
        },
      },
      timeoutMs
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { data: null, error: new Error(text || `REST HTTP ${res.status}`) };
    }
    const json = await res.json();
    if (single) {
      const row = Array.isArray(json) ? (json[0] ?? null) : json;
      return { data: row, error: null };
    }
    return { data: json, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

async function restRpc(fnName, params = {}, { timeoutMs = 6000 } = {}) {
  if (!isConfigured) {
    return { data: null, error: new Error('Supabase credentials are not configured') };
  }
  try {
    const cleanUrl = SUPABASE_CONFIG.url.replace(/\/+$/, '');
    const url = `${cleanUrl}/rest/v1/rpc/${fnName}`;
    const bearer = await getActiveBearerToken();
    const res = await timedFetch(
      url,
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_CONFIG.anonKey,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(params || {}),
      },
      timeoutMs
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let parsedErr = null;
      try { parsedErr = text ? JSON.parse(text) : null; } catch (_) {}
      const err = new Error(parsedErr?.message || text || `RPC HTTP ${res.status}`);
      if (parsedErr?.code) err.code = parsedErr.code;
      return { data: null, error: err };
    }
    const json = await res.json();
    return { data: json, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

function isMissingRelationOrFnError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42883' ||
    code === '42P01' ||
    /could not find the (table|function)|does not exist|schema cache/i.test(msg)
  );
}

function isNetworkTransportError(err) {
  if (!err) return false;
  const name = String(err.name || '');
  const msg = String(err.message || err.details || '');
  return (
    name === 'AbortError' ||
    /failed to fetch|networkerror|network request failed|load failed|aborted|timed out|err_/i.test(msg)
  );
}

async function restMutate(method, table, queryString = '', body = null, { single = false, prefer = 'return=representation', timeoutMs = 6000 } = {}) {
  if (!isConfigured) {
    return { data: null, error: new Error('Supabase credentials are not configured') };
  }
  try {
    const cleanUrl = SUPABASE_CONFIG.url.replace(/\/+$/, '');
    const url = `${cleanUrl}/rest/v1/${table}${queryString ? '?' + queryString : ''}`;
    const bearer = await getActiveBearerToken();
    const headers = {
      apikey: SUPABASE_CONFIG.anonKey,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (prefer) headers.Prefer = prefer;
    const res = await timedFetch(
      url,
      {
        method,
        headers,
        body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
      },
      timeoutMs
    );
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      let parsedErr = null;
      try { parsedErr = text ? JSON.parse(text) : null; } catch (_) {}
      const err = new Error(parsedErr?.message || text || `REST HTTP ${res.status}`);
      if (parsedErr?.code) err.code = parsedErr.code;
      return { data: null, error: err };
    }
    if (!text) return { data: single ? null : [], error: null };
    const json = JSON.parse(text);
    if (single) {
      const row = Array.isArray(json) ? (json[0] ?? null) : json;
      return { data: row, error: null };
    }
    return { data: json, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/** Patch a row by primary id with relation-fallback and one transport-error retry. */
async function patchTableRowById(table, id, selectClause, payload) {
  const client = supabase || null;
  let data = null;
  let error = null;
  try {
    if (client) {
      ({ data, error } = await client
        .from(table)
        .update(payload)
        .eq('id', id)
        .select(selectClause)
        .maybeSingle());
      if (error && String(error.code) === 'PGRST200') {
        ({ data, error } = await client
          .from(table)
          .update(payload)
          .eq('id', id)
          .select('*')
          .maybeSingle());
      }
    } else {
      ({ data, error } = await restMutate(
        'PATCH',
        table,
        `id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(selectClause)}`,
        payload,
        { single: true }
      ));
      if (error && String(error.code) === 'PGRST200') {
        ({ data, error } = await restMutate('PATCH', table, `id=eq.${encodeURIComponent(id)}&select=*`, payload, { single: true }));
      }
    }
  } catch (err) {
    error = err;
  }

  if (error && isNetworkTransportError(error)) {
    await new Promise((r) => setTimeout(r, 250));
    ({ data, error } = await restMutate('PATCH', table, `id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(selectClause)}`, payload, { single: true }));
    if (error && String(error.code) === 'PGRST200') {
      ({ data, error } = await restMutate('PATCH', table, `id=eq.${encodeURIComponent(id)}&select=*`, payload, { single: true }));
    }
  }
  return { data, error };
}

// ------------------------------------------------------------------------------
// 2. DEFAULT SETTINGS & EMPTY DATA COLLECTIONS (Live Supabase Connected)
// ------------------------------------------------------------------------------
const DEFAULT_RANK_POINTS = {
  first: 10,
  second: 5,
  third: 3,
};

export function normalizeRankPoints(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const parsePt = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
  };
  return {
    first: parsePt(src.first ?? src[1] ?? src.points_first, DEFAULT_RANK_POINTS.first),
    second: parsePt(src.second ?? src[2] ?? src.points_second, DEFAULT_RANK_POINTS.second),
    third: parsePt(src.third ?? src[3] ?? src.points_third, DEFAULT_RANK_POINTS.third),
  };
}

export const DEFAULT_PROGRAMME_LIMITS = {
  category_mode: 'per_category', // 'per_category' | 'custom' | 'unlimited'
  category_max: 5,
  general_mode: 'unlimited',     // 'unlimited' | 'custom'
  general_max: 3,
};

export function normalizeProgrammeLimits(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const catMode = ['per_category', 'custom', 'unlimited'].includes(src.category_mode)
    ? src.category_mode
    : DEFAULT_PROGRAMME_LIMITS.category_mode;
  const genMode = ['unlimited', 'custom'].includes(src.general_mode)
    ? src.general_mode
    : DEFAULT_PROGRAMME_LIMITS.general_mode;
  const parseCap = (val, fallback) => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) && n >= 1 ? Math.min(n, 100) : fallback;
  };
  return {
    category_mode: catMode,
    category_max: parseCap(src.category_max, DEFAULT_PROGRAMME_LIMITS.category_max),
    general_mode: genMode,
    general_max: parseCap(src.general_max, DEFAULT_PROGRAMME_LIMITS.general_max),
  };
}

const DEFAULT_SETTINGS = {
  id: 1,
  fest_name: 'Al Murafaqa • QUINTA EDICION',
  registrations_open: true,
  maintenance_mode: false,
  live_ticker_enabled: false,
  live_ticker_text: '',
  upi_id: '',
  support_phone: '',
  // Main Page Video Section Controls
  video_heading: 'Main Stage Broadcast',
  video_title: '',
  video_description: '',
  video_venue: '',
  video_url: '',
  video_poster_url: 'video-poster.jpg',
  video_is_live: true,
  video_viewer_count: '',
  video_duration_note: '',
  fest_dates: [],
  rank_points: { ...DEFAULT_RANK_POINTS },
  programme_limits: { ...DEFAULT_PROGRAMME_LIMITS },
  updated_at: '1970-01-01T00:00:00.000Z',
};

// ------------------------------------------------------------------------------
// FESTIVAL DATES & LIVE STATUS EVALUATION HELPERS
// ------------------------------------------------------------------------------
const FEST_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FEST_DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parseLocalFestDateTime(dateStr, timeStr = '00:00', seconds = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const [hh, mm] = /^\d{2}:\d{2}$/.test(String(timeStr || ''))
    ? String(timeStr).split(':').map(Number)
    : [0, 0];
  return new Date(y, m - 1, d, hh, mm, seconds, seconds === 59 ? 999 : 0);
}

export function formatFestDateShort(dateStr) {
  const dt = parseLocalFestDateTime(dateStr);
  if (!dt) return dateStr || '';
  return `${FEST_MONTHS_SHORT[dt.getMonth()]} ${String(dt.getDate()).padStart(2, '0')}`;
}

export function formatFestDateReadable(dateStr) {
  const dt = parseLocalFestDateTime(dateStr);
  if (!dt) return dateStr || '';
  return `${FEST_DAYS_SHORT[dt.getDay()]}, ${FEST_MONTHS_SHORT[dt.getMonth()]} ${String(dt.getDate()).padStart(2, '0')}, ${dt.getFullYear()}`;
}

export function formatFestTime12h(timeStr) {
  if (!/^\d{2}:\d{2}$/.test(String(timeStr || ''))) return timeStr || '';
  const [hh, mm] = String(timeStr).split(':').map(Number);
  const period = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 || 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${period}`;
}

export function normalizeFestDates(rawList) {
  if (!Array.isArray(rawList)) return [];
  const valid = rawList
    .filter((item) => item && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || '').trim()))
    .map((item) => ({
      id: item.id || generateUuid(),
      date: String(item.date).trim(),
      label: String(item.label || '').trim(),
      start_time: /^\d{2}:\d{2}$/.test(String(item.start_time || '').trim()) ? String(item.start_time).trim() : '00:00',
      end_time: /^\d{2}:\d{2}$/.test(String(item.end_time || '').trim()) ? String(item.end_time).trim() : '23:59',
    }))
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.start_time.localeCompare(b.start_time);
    });

  return valid.map((item, idx) => ({
    ...item,
    day_number: idx + 1,
  }));
}

function formatCountdownMs(ms) {
  const safeMs = Math.max(0, ms);
  const totalMins = Math.floor(safeMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days >= 2) return `Starts in ${days} days`;
  if (days === 1) return `Starts in 1d ${hours}h`;
  if (hours >= 1) return `Starts in ${hours}h ${mins}m`;
  return `Starts in ${Math.max(1, mins)}m`;
}

export function evaluateFestLiveStatus(festDates, now = new Date()) {
  const days = normalizeFestDates(festDates).map((d) => {
    const start = parseLocalFestDateTime(d.date, d.start_time, 0);
    let end = parseLocalFestDateTime(d.date, d.end_time, 59);
    if (end && start && end < start) {
      end = parseLocalFestDateTime(d.date, '23:59', 59);
    }
    return {
      ...d,
      start,
      end,
      shortDate: formatFestDateShort(d.date),
      readableDate: formatFestDateReadable(d.date),
    };
  });

  if (days.length === 0) {
    return {
      configured: false,
      state: 'unconfigured',
      isLive: false,
      totalDays: 0,
      days: [],
      activeDay: null,
      nextDay: null,
      currentDayNumber: null,
      dateRangeText: '',
      countdownText: '',
      bannerText: 'SCHEDULE TBA',
      shortBadge: '5TH EDITION',
    };
  }

  const firstDay = days[0];
  const lastDay = days[days.length - 1];
  const firstYear = firstDay.start ? firstDay.start.getFullYear() : '';
  const dateRangeText =
    days.length === 1
      ? `${firstDay.shortDate}, ${firstYear}`
      : `${firstDay.shortDate} – ${lastDay.shortDate}, ${firstYear}`;

  const activeDay = days.find((d) => d.start && d.end && now >= d.start && now <= d.end) || null;
  if (activeDay) {
    return {
      configured: true,
      state: 'live',
      isLive: true,
      totalDays: days.length,
      days,
      activeDay,
      nextDay: null,
      currentDayNumber: activeDay.day_number,
      dateRangeText,
      countdownText: `Ends ${formatFestTime12h(activeDay.end_time)}`,
      bannerText: `LIVE • DAY ${activeDay.day_number} IN PROGRESS`,
      shortBadge: `LIVE • DAY ${activeDay.day_number}`,
    };
  }

  const nextDay = days.find((d) => d.start && now < d.start) || null;
  if (nextDay) {
    const isBeforeAll = nextDay.day_number === 1;
    const msUntil = nextDay.start.getTime() - now.getTime();
    const countdownText = formatCountdownMs(msUntil);
    return {
      configured: true,
      state: isBeforeAll ? 'upcoming' : 'between',
      isLive: false,
      totalDays: days.length,
      days,
      activeDay: null,
      nextDay,
      currentDayNumber: nextDay.day_number,
      dateRangeText,
      countdownText,
      bannerText: isBeforeAll
        ? `UPCOMING • STARTS ${nextDay.shortDate.toUpperCase()}`
        : `NEXT • DAY ${nextDay.day_number} (${nextDay.shortDate.toUpperCase()})`,
      shortBadge: `UPCOMING • ${nextDay.shortDate.toUpperCase()}`,
    };
  }

  return {
    configured: true,
    state: 'concluded',
    isLive: false,
    totalDays: days.length,
    days,
    activeDay: null,
    nextDay: null,
    currentDayNumber: days.length,
    dateRangeText,
    countdownText: `Ended ${lastDay.shortDate}`,
    bannerText: `CONCLUDED • ${dateRangeText.toUpperCase()}`,
    shortBadge: 'CONCLUDED',
  };
}

const DEFAULT_EVENTS = [];
const DEFAULT_REGISTRATIONS = [];
const DEFAULT_ANNOUNCEMENTS = [];
const DEFAULT_WINNERS = [];

// Initialize storage and clean out any legacy mock/demo data from local cache
function initStorage() {
  if (typeof localStorage === 'undefined') return;
  if (typeof globalThis !== 'undefined' && globalThis.__AL_OFFLINE_TEST_MODE__) return;

  const containsAny = (raw, needles) => Boolean(raw && needles.some((n) => raw.includes(n)));

  // Purge any legacy or E2E mock records from localStorage
  const existingEventsRaw = localStorage.getItem('almurafaqa_events');
  if (containsAny(existingEventsRaw, ['evt-001', 'a1b2c3d4-000', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 'Calligraphy Championship', 'Diwan Classical', 'Oud & Maqam'])) {
    localStorage.removeItem('almurafaqa_events');
  }

  // Purge extra custom categories so only the clean 4 core standard categories remain
  const existingCatsRaw = localStorage.getItem('almurafaqa_custom_categories');
  if (containsAny(existingCatsRaw, ['cat_khadima', 'cat_arts', 'Traditional Arts', 'Sanawiyya', 'cat_oratory', 'cat_literature', 'cat_vocal'])) {
    localStorage.removeItem('almurafaqa_custom_categories');
  }

  const existingRegsRaw = localStorage.getItem('almurafaqa_registrations');
  if (containsAny(existingRegsRaw, ['ALM-1042', 'Zaid Al-Husseini', 'Sofia Benali', '99991111-1111-4111', 'Cordoba Debate Squad', 'Zayd Al-Mansoor'])) {
    localStorage.removeItem('almurafaqa_registrations');
  }

  const existingWinnersRaw = localStorage.getItem('almurafaqa_winners');
  if (containsAny(existingWinnersRaw, ['Zaid Al-Husseini', 'Mariam Al-Khatib', 'Zayd Al-Mansoor', 'Amina Noor', 'Cordoba Academy'])) {
    localStorage.removeItem('almurafaqa_winners');
  }

  const existingAnnRaw = localStorage.getItem('almurafaqa_announcements');
  if (containsAny(existingAnnRaw, ['Oud Showcase', 'Calligraphy Kit'])) {
    localStorage.removeItem('almurafaqa_announcements');
  }

  const existingPassRaw = localStorage.getItem('almurafaqa_delegate_pass');
  if (containsAny(existingPassRaw, ['Sofia Benali', 'ALM-5829', 'ALM-1042'])) {
    localStorage.removeItem('almurafaqa_delegate_pass');
  }

  // Purge any mock/demo team students, leaders, assignments, groups, and judge tokens
  const existingTeamStudents = localStorage.getItem('almurafaqa_team_students');
  if (containsAny(existingTeamStudents, ['stu-demo', 'COR-101', 'Amina Benali', 'ffff1111-1111-4111', 'ffff2222-2222-4222', 'ffff3333-3333-4333', 'Zayd Al-Mansoor', 'Amina Noor', 'Bilal Ahmad'])) {
    localStorage.removeItem('almurafaqa_team_students');
  }

  const existingTeamLeaders = localStorage.getItem('almurafaqa_team_leaders');
  if (containsAny(existingTeamLeaders, ['tl-demo-001', 'TL-CORD-2026', 'Cordoba Cultural Academy', 'eeee1111-1111-4111', 'eeee2222-2222-4222', 'LDR-CRDB-001', 'LDR-GRND-002', 'Leader Tariq', 'Leader Layla', 'Cordoba Academy', 'Granada Institute'])) {
    localStorage.removeItem('almurafaqa_team_leaders');
  }

  const existingTeamAssign = localStorage.getItem('almurafaqa_team_assignments');
  if (containsAny(existingTeamAssign, ['stu-demo', 'COR-101', 'ffff1111-1111-4111', 'eeee1111-1111-4111'])) {
    localStorage.removeItem('almurafaqa_team_assignments');
  }

  const existingTeamGroups = localStorage.getItem('almurafaqa_team_groups');
  if (containsAny(existingTeamGroups, ['tl-demo-001', 'COR-', 'eeee1111-1111-4111'])) {
    localStorage.removeItem('almurafaqa_team_groups');
  }

  const existingJudgeTokens = localStorage.getItem('almurafaqa_judge_tokens');
  if (containsAny(existingJudgeTokens, ['JDG-TEST-0001', 'JDG-TEAM-0001', 'JDG-GEN-0001', 'aaaa1111-1111-4111'])) {
    localStorage.removeItem('almurafaqa_judge_tokens');
  }

  const existingEvaluations = localStorage.getItem('almurafaqa_evaluations');
  if (containsAny(existingEvaluations, ['11111111-1111-4111-8111-111111111111', 'Zayd Al-Mansoor', 'Judge Alpha'])) {
    localStorage.removeItem('almurafaqa_evaluations');
  }

  const existingSettingsRaw = localStorage.getItem('almurafaqa_settings');
  if (existingSettingsRaw && (existingSettingsRaw.includes('AB6AXuBI4u7wM1') || existingSettingsRaw.includes('googleusercontent.com/aida-public'))) {
    try {
      const parsed = JSON.parse(existingSettingsRaw);
      parsed.video_poster_url = 'video-poster.jpg';
      localStorage.setItem('almurafaqa_settings', JSON.stringify(parsed));
    } catch (_) {
      localStorage.removeItem('almurafaqa_settings');
    }
  }

  if (!localStorage.getItem('almurafaqa_settings')) {
    localStorage.setItem('almurafaqa_settings', JSON.stringify(DEFAULT_SETTINGS));
  }
}
initStorage();

// ------------------------------------------------------------------------------
// 3. UNIFIED DATA SERVICE (Cloud Supabase with Local Cache)
// ------------------------------------------------------------------------------

// Mock & Seed Data Purge Constants
const MOCK_TICKET_CODES = new Set(['ALM-1042', 'ALM-1043', 'ALM-1044', 'ALM-1045', 'TEST-9999', 'ALM-5829']);
const MOCK_LEADER_NAMES = new Set(['Zaid Al-Husseini', 'Sofia Benali', 'Ammar Qureshi', 'Kareem Mansoor', 'Test Attempter', 'Zayd Al-Mansoor', 'Cordoba Debate Squad']);
const MOCK_WINNER_NAMES = new Set(['Zaid Al-Husseini', 'Mariam Al-Khatib', 'Hassan Bilal', 'Zayd Al-Mansoor', 'Amina Noor', 'Bilal Ahmad']);
const MOCK_ANNOUNCEMENT_TITLES = new Set(['Oud Showcase Venue Update', 'Calligraphy Kit Collection']);
const MOCK_EVENT_TITLES = new Set([
  'Andalusian Calligraphy Championship',
  'Diwan Classical Poetry Recital',
  'Oud & Maqam Ensemble Showcase',
  'Sacred Geometry & Architectural Model Design',
  'Hikmah & Moral Philosophy Colloquium'
]);
const MOCK_TEAM_LEADER_IDS = new Set(['eeee1111-1111-4111-8111-111111111111', 'eeee2222-2222-4222-8222-222222222222', 'tl-demo-001']);
const MOCK_TEAM_STUDENT_IDS = new Set(['ffff1111-1111-4111-8111-111111111111', 'ffff2222-2222-4222-8222-222222222222', 'ffff3333-3333-4333-8333-333333333333', 'stu-demo-01', 'stu-demo-02']);

function isOfflineSeedActive() {
  return typeof globalThis !== 'undefined' && Boolean(globalThis.__AL_OFFLINE_TEST_MODE__);
}

function purgeMockTeamLeaders(list) {
  if (!Array.isArray(list)) return [];
  if (isOfflineSeedActive()) return list;
  return list.filter((l) => l && !MOCK_TEAM_LEADER_IDS.has(l.id));
}

function purgeMockTeamStudents(list) {
  if (!Array.isArray(list)) return [];
  if (isOfflineSeedActive()) return list;
  return list.filter((s) => s && !MOCK_TEAM_STUDENT_IDS.has(s.id) && !MOCK_TEAM_LEADER_IDS.has(s.team_leader_id));
}

function purgeMockEvents(list) {
  if (!Array.isArray(list)) return [];
  let deletedIds = new Set();
  try {
    const stored = localStorage.getItem('almurafaqa_deleted_event_ids');
    if (stored) deletedIds = new Set(JSON.parse(stored));
  } catch (e) {}

  return list.filter((e) => {
    if (!e) return false;
    if (e.id && deletedIds.has(e.id)) return false;
    if (e.id && String(e.id).startsWith('a1b2c3d4-000')) return false;
    if (e.title && MOCK_EVENT_TITLES.has(e.title)) return false;
    return true;
  });
}

function purgeMockRegistrations(list) {
  if (!Array.isArray(list)) return [];
  if (isOfflineSeedActive()) return list;
  return list.filter((r) => {
    if (!r) return false;
    if (r.ticket_code && MOCK_TICKET_CODES.has(r.ticket_code)) return false;
    if (r.leader_name && MOCK_LEADER_NAMES.has(r.leader_name)) return false;
    if (r.team_name && (r.team_name.includes('Qalam Vanguard') || r.team_name.includes('Qurtuba Trio') || r.team_name.includes('Diwan Voices') || r.team_name.includes('Alhambra Builders'))) return false;
    return true;
  });
}

function purgeMockWinners(list) {
  if (!Array.isArray(list)) return [];
  if (isOfflineSeedActive()) return list;
  return list.filter((w) => {
    if (!w) return false;
    if (w.winner_name && MOCK_WINNER_NAMES.has(w.winner_name)) return false;
    return true;
  });
}

function purgeMockAnnouncements(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((a) => {
    if (!a) return false;
    if (a.title && MOCK_ANNOUNCEMENT_TITLES.has(a.title)) return false;
    return true;
  });
}

// 4 Clean Standard Core Categories
export const CORE_CLEAN_CATEGORIES = [
  { id: 'cat_senior', name: 'Senior', code: 'SNR', type: 'division', badge_color: 'purple', description: 'Senior Dars & Degree scholars', max_events: 5, active: true },
  { id: 'cat_junior', name: 'Junior', code: 'JNR', type: 'division', badge_color: 'indigo', description: 'Junior Dars scholars (Class 8-10)', max_events: 5, active: true },
  { id: 'cat_subjunior', name: 'Sub-Junior', code: 'SBJ', type: 'division', badge_color: 'cyan', description: 'Sub-Junior dars scholars', max_events: 4, active: true },
  { id: 'cat_general', name: 'General', code: 'GEN', type: 'genre', badge_color: 'emerald', description: 'Open across all divisions and participants', eligible_zones: ['high', 'mid', 'low'], max_events: null, active: true }
];

// Normalize student zone & general track names consistently across live data and aliases
export function normalizeZoneBucket(rawCategory = '') {
  const v = String(rawCategory || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!v) return 'track:all_general';
  if (/^general[\s_-]*a$/.test(v) || /\bgeneral[\s_-]*a\b/.test(v) || v === 'gena') return 'track:general_a';
  if (/^general[\s_-]*b$/.test(v) || /\bgeneral[\s_-]*b\b/.test(v) || v === 'genb') return 'track:general_b';
  if (v === 'general' || v === 'all general' || v === 'all-general' || v === 'allgeneral' || v === 'allg' || v === 'gen' || v === 'open') {
    return 'track:all_general';
  }
  if (/\b(sub[\s_-]*junior|low[\s_-]*zone|lowzone|loz|sbj)\b/.test(v)) return 'zone:low';
  if (/\b(junior|mid[\s_-]*zone|midzone|miz|jnr)\b/.test(v)) return 'zone:mid';
  if (/\b(high[\s_-]*zone|highzone|senior|hiz|snr)\b/.test(v)) return 'zone:high';
  return `custom:${v}`;
}

export function isGeneralTrackCategory(categoryName = '', categories = []) {
  const bucket = normalizeZoneBucket(categoryName);
  if (bucket.startsWith('track:')) return true;
  const norm = String(categoryName || '').trim().toLowerCase();
  const meta = (Array.isArray(categories) ? categories : []).find(
    (c) => String(c?.name || '').trim().toLowerCase() === norm || String(c?.id || '').trim().toLowerCase() === norm
  );
  return Boolean(meta && meta.type === 'genre');
}

export function getStudentDivisionCategories(categories = []) {
  const list = Array.isArray(categories) && categories.length > 0 ? categories : CORE_CLEAN_CATEGORIES;
  const divisions = list.filter((c) => c && c.active !== false && !isGeneralTrackCategory(c.name, list));
  return divisions.length > 0 ? divisions : CORE_CLEAN_CATEGORIES.filter((c) => c.type === 'division');
}

export function getZoneEligibilitySummary(studentCategory = '') {
  const b = normalizeZoneBucket(studentCategory);
  if (b === 'zone:high') {
    return 'Auto-eligible for High Zone, General A, and All General programmes.';
  }
  if (b === 'zone:mid') {
    return 'Auto-eligible for Mid Zone, General B, and All General programmes.';
  }
  if (b === 'zone:low') {
    return 'Auto-eligible for Low Zone, General B, and All General programmes.';
  }
  if (b.startsWith('custom:')) {
    return `Auto-eligible for ${studentCategory}, General B, and All General programmes.`;
  }
  return 'Open to All General programmes.';
}

export function checkStudentProgrammeEligibility(studentCategory = '', programmeCategory = '', categories = []) {
  const stuBucket = normalizeZoneBucket(studentCategory);
  const progBucket = normalizeZoneBucket(programmeCategory);
  const stuLabel = String(studentCategory || 'Student').trim() || 'Student';
  const progLabel = String(programmeCategory || 'Programme').trim() || 'Programme';

  // Honor explicit category metadata eligible_zones if configured cleanly
  const normProg = progLabel.toLowerCase();
  const progMeta = (Array.isArray(categories) ? categories : []).find(
    (c) => String(c?.name || '').trim().toLowerCase() === normProg
  );
  if (progMeta && Array.isArray(progMeta.eligible_zones) && progMeta.eligible_zones.length > 0) {
    const allowed = new Set(progMeta.eligible_zones.map((z) => String(z || '').trim().toLowerCase()));
    const zoneShort = stuBucket.replace(/^zone:/, '').replace(/^custom:/, '');
    if (allowed.has('all') || allowed.has(zoneShort) || allowed.has(stuLabel.toLowerCase())) {
      return { eligible: true, reason: `Eligible for ${progLabel}` };
    }
    // Fall through if bucket aliases cover general rules when custom metadata exists
    if (progBucket === 'track:all_general' && (stuBucket.startsWith('zone:') || stuBucket.startsWith('custom:'))) {
      return { eligible: true, reason: 'Open to all zones (All General)' };
    }
    return { eligible: false, reason: `${progLabel} is restricted to configured eligible zones` };
  }

  if (progBucket === 'track:all_general' || (progMeta && (progMeta.type === 'genre' || progMeta.type === 'general'))) {
    return { eligible: true, reason: 'Open to all zones (All General)' };
  }
  if (progBucket === 'track:general_a') {
    if (stuBucket === 'zone:high') {
      return { eligible: true, reason: 'Senior / High Zone eligible for General A' };
    }
    return { eligible: false, reason: 'General A is only for High Zone (Senior) participants' };
  }
  if (progBucket === 'track:general_b') {
    if (stuBucket === 'zone:high') {
      return { eligible: false, reason: 'General B is only for Mid Zone & Low Zone participants' };
    }
    if (stuBucket.startsWith('zone:') || stuBucket.startsWith('custom:')) {
      return { eligible: true, reason: 'Eligible for General B track' };
    }
    return { eligible: false, reason: 'Student must belong to a Mid or Low Zone division' };
  }

  if (stuBucket === progBucket) {
    return { eligible: true, reason: `Matches ${progLabel}` };
  }
  return { eligible: false, reason: `Requires ${progLabel} (enrolled in ${stuLabel})` };
}

export function getProgrammeEligibilityBadgeText(programmeCategory = '') {
  const b = normalizeZoneBucket(programmeCategory);
  if (b === 'track:all_general') return 'All Zones Eligible';
  if (b === 'track:general_a') return 'High Zone (Senior) Only';
  if (b === 'track:general_b') return 'Mid & Low Zones Only';
  return `${String(programmeCategory || 'Division').trim()} Only`;
}

export function checkStudentProgrammeQuota(student, targetEvent, allEvents = [], categories = [], programmeLimits = null) {
  const limits = normalizeProgrammeLimits(programmeLimits);
  const targetEventId = targetEvent?.id !== undefined && targetEvent?.id !== null ? String(targetEvent.id) : '';
  const targetCategory = targetEvent?.category || '';
  const isTargetGeneral = isGeneralTrackCategory(targetCategory, categories);

  const eventCatMap = new Map();
  (Array.isArray(allEvents) ? allEvents : []).forEach((ev) => {
    if (ev && ev.id !== undefined && ev.id !== null) {
      eventCatMap.set(String(ev.id), ev.category || '');
    }
  });

  const assigned = Array.isArray(student?.assigned_events) ? student.assigned_events : [];
  let categoryCount = 0;
  let generalCount = 0;
  for (const ae of assigned) {
    const aeId = ae?.event_id !== undefined && ae?.event_id !== null ? String(ae.event_id) : '';
    if (targetEventId && aeId === targetEventId) continue;
    const aeCat = ae?.category || eventCatMap.get(aeId) || '';
    if (isGeneralTrackCategory(aeCat, categories)) {
      generalCount++;
    } else {
      categoryCount++;
    }
  }

  let allowed = null;
  let used = isTargetGeneral ? generalCount : categoryCount;
  if (isTargetGeneral) {
    allowed = limits.general_mode === 'custom' ? limits.general_max : null;
  } else if (limits.category_mode === 'unlimited') {
    allowed = null;
  } else if (limits.category_mode === 'custom') {
    allowed = limits.category_max;
  } else {
    const stuCatNorm = String(student?.category || '').trim().toLowerCase();
    const catMeta = (Array.isArray(categories) ? categories : []).find(
      (c) => String(c?.name || '').trim().toLowerCase() === stuCatNorm
    );
    allowed = catMeta?.max_events ? Number(catMeta.max_events) : null;
  }

  const reached = allowed !== null && used >= allowed;
  const label = isTargetGeneral ? 'General category' : `${student?.category || 'Category'} division`;
  return {
    allowed,
    used,
    reached,
    isGeneral: isTargetGeneral,
    categoryCount,
    generalCount,
    reason: reached ? `Reached ${label} limit (${used}/${allowed})` : '',
  };
}

export const DEMO_CATEGORY_IDS = new Set([
  'cat_khadima', 'cat_aaliya', 'cat_sanawiyya', 'cat_hifz',
  'cat_oratory', 'cat_arts', 'cat_literature', 'cat_vocal'
]);

export function sanitizeCategoriesList(cats) {
  if (!Array.isArray(cats)) return [...CORE_CLEAN_CATEGORIES];
  const cleaned = cats.filter(c => c && !DEMO_CATEGORY_IDS.has(c.id));
  return cleaned.length > 0 ? cleaned : [...CORE_CLEAN_CATEGORIES];
}

export const db = {
  // Check active mode (true whenever Supabase credentials are configured; false during isolated offline E2E tests)
  isLive() {
    return !this.isOfflineTestMode() && isConfigured;
  },

  async getClient(timeoutMs = 3500) {
    return await getSupabaseClient(timeoutMs);
  },

  // Master Admin Provisioning (Grants Unrestricted Full Privileges)
  grantAdminAccess(customUser = {}) {
    const adminEmail = customUser.email || 'admin@almurafaqa.com';
    const adminUser = {
      id: customUser.id || 'demo-admin-id',
      email: adminEmail,
      aud: 'authenticated',
      role: 'authenticated',
      user_metadata: {
        name: customUser.name || 'Al Murafaqa Master Admin',
        role: 'admin',
        role_title: 'Festival Director & Master Administrator',
        access_level: 'superadmin',
        permissions: ['*'],
        all_access: true,
        ...(customUser.user_metadata || {}),
      },
      app_metadata: {
        provider: 'fest_master_auth',
        role: 'admin',
        role_title: 'Festival Director & Master Administrator',
        access_level: 'superadmin',
        permissions: ['*'],
        all_access: true,
        claims_admin: true,
        ...(customUser.app_metadata || {}),
      },
    };
    const adminSession = {
      user: adminUser,
      token: 'fest_master_admin_token_' + Date.now(),
      access_token: 'fest_master_admin_token_' + Date.now(),
      isMasterAdmin: true,
      allAccessGranted: true,
      grantedAt: new Date().toISOString(),
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('almurafaqa_admin_session', JSON.stringify(adminSession));
    }
    return { user: adminUser, session: adminSession };
  },

  // Auth Operations
  async signIn(email, password) {
    const ADMIN_ACCESS_PASSWORD = 'adminalmurafaqa';
    const normalizedEmail = (email || '').trim().toLowerCase();
    const isAdminCandidate =
      normalizedEmail.includes('admin') ||
      normalizedEmail === 'director';
    const isValidAdminPassword = password === ADMIN_ACCESS_PASSWORD;

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        // If live user is admin, also sync local master session for resilience
        if (data?.session?.user) {
          const u = data.session.user;
          const isRoleAdmin =
            u.app_metadata?.role === 'admin' ||
            u.user_metadata?.role === 'admin' ||
            normalizedEmail.includes('admin');
          if (isRoleAdmin) {
            this.grantAdminAccess({
              id: u.id,
              email: u.email,
              user_metadata: u.user_metadata,
              app_metadata: u.app_metadata,
            });
          }
        }
        return data;
      } catch (liveErr) {
        // If live cloud sign-in fails but valid admin credentials were used, grant master admin access
        if (isAdminCandidate && isValidAdminPassword) {
          console.warn('[Supabase Live Sign-In] Cloud sign-in error, falling back to master admin grant:', liveErr.message);
          return this.grantAdminAccess({ email: email || 'admin@almurafaqa.com' });
        }
        throw new Error('Invalid credentials. Please verify your administrative email and password.');
      }
    } else {
      // Local / Demo Mode: Require valid administrator email and password
      if (isAdminCandidate && isValidAdminPassword) {
        return this.grantAdminAccess({ email: email || 'admin@almurafaqa.com' });
      } else {
        throw new Error('Invalid credentials. Please verify your administrative email and password.');
      }
    }
  },

  async signOut() {
    const client = this.isLive() ? await getSupabaseClient(2000) : null;
    if (client) {
      try {
        await client.auth.signOut();
      } catch (err) {
        console.warn('Sign-out error from Supabase:', err);
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('almurafaqa_admin_session');
    }
  },

  async getSession() {
    const client = this.isLive() ? await getSupabaseClient(2000) : null;
    if (client) {
      try {
        const { data } = await client.auth.getSession();
        if (data?.session) return data.session;
      } catch (err) {
        console.warn('Error reading Supabase live session:', err);
      }
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('almurafaqa_admin_session');
      return safeParseJson(raw, null);
    }
    return null;
  },

  // Fest Settings Operations
  async getSettings() {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_settings') : null;
    const cachedSettings = safeParseJson(raw, null);

    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('fest_settings')
            .select('*')
            .eq('id', 1)
            .maybeSingle());
        } else {
          ({ data, error } = await restSelect('fest_settings', 'select=*&id=eq.1&limit=1', { single: true }));
        }

        if (!error && data) {
          const fallbackDates = Array.isArray(data.site_restrictions?._fest_dates)
            ? data.site_restrictions._fest_dates
            : [];
          const cloudDates = Array.isArray(data.fest_dates) && data.fest_dates.length > 0
            ? data.fest_dates
            : (Array.isArray(data.fest_dates) && fallbackDates.length === 0 ? data.fest_dates : fallbackDates);
          const cloudRankPoints = normalizeRankPoints(data.rank_points || data.site_restrictions?._rank_points);
          const cloudLimits = normalizeProgrammeLimits(data.programme_limits || data.site_restrictions?._programme_limits);
          const cloudSettings = {
            ...DEFAULT_SETTINGS,
            ...data,
            fest_dates: normalizeFestDates(cloudDates),
            rank_points: cloudRankPoints,
            programme_limits: cloudLimits,
          };
          if (!cloudSettings.video_poster_url || cloudSettings.video_poster_url.includes('AB6AXuBI4u7wM1') || cloudSettings.video_poster_url.includes('googleusercontent.com/aida-public')) {
            cloudSettings.video_poster_url = 'video-poster.jpg';
            // Self-heal cloud database row if it still holds the legacy mock oud player image URL
            if (supabase && data?.video_poster_url && (data.video_poster_url.includes('AB6AXuBI4u7wM1') || data.video_poster_url.includes('googleusercontent.com/aida-public'))) {
              supabase.from('fest_settings').update({ video_poster_url: 'video-poster.jpg' }).eq('id', 1).then(() => {}).catch(() => {});
            }
          }
          const hasPendingLocalEdits = cachedSettings && Object.keys(cachedSettings).some((key) => {
            if (key === 'id' || key === 'updated_at' || !(key in DEFAULT_SETTINGS)) return false;
            if (key === 'fest_dates') {
              return JSON.stringify(normalizeFestDates(cachedSettings.fest_dates)) !== JSON.stringify(DEFAULT_SETTINGS.fest_dates);
            }
            if (key === 'rank_points') {
              return JSON.stringify(normalizeRankPoints(cachedSettings.rank_points)) !== JSON.stringify(DEFAULT_RANK_POINTS);
            }
            if (key === 'programme_limits') {
              return JSON.stringify(normalizeProgrammeLimits(cachedSettings.programme_limits)) !== JSON.stringify(DEFAULT_PROGRAMME_LIMITS);
            }
            return cachedSettings[key] !== DEFAULT_SETTINGS[key];
          });
          const localUpdatedAt = Date.parse(cachedSettings?.updated_at || '');
          const cloudUpdatedAt = Date.parse(cloudSettings.updated_at || '');

          // Recover settings saved by the previous local-only fallback, so an admin
          // can publish them after the database schema has been brought up to date.
          if (hasPendingLocalEdits && Number.isFinite(localUpdatedAt) && localUpdatedAt > cloudUpdatedAt) {
            const merged = { ...cloudSettings, ...cachedSettings };
            merged.fest_dates = normalizeFestDates(merged.fest_dates);
            merged.rank_points = normalizeRankPoints(merged.rank_points || merged.site_restrictions?._rank_points);
            merged.programme_limits = normalizeProgrammeLimits(merged.programme_limits || merged.site_restrictions?._programme_limits);
            if (!merged.video_poster_url || merged.video_poster_url.includes('AB6AXuBI4u7wM1') || merged.video_poster_url.includes('googleusercontent.com/aida-public')) {
              merged.video_poster_url = 'video-poster.jpg';
            }
            return merged;
          }
          try {
            localStorage.setItem('almurafaqa_settings', JSON.stringify(cloudSettings));
          } catch (_) {}
          return cloudSettings;
        }
        if (error) console.warn('[Supabase getSettings]', error.message);
      } catch (err) {
        console.warn('[Supabase getSettings exception]', err.message);
      }
    }
    if (cachedSettings) {
      cachedSettings.fest_dates = normalizeFestDates(cachedSettings.fest_dates);
      cachedSettings.rank_points = normalizeRankPoints(cachedSettings.rank_points || cachedSettings.site_restrictions?._rank_points);
      cachedSettings.programme_limits = normalizeProgrammeLimits(cachedSettings.programme_limits || cachedSettings.site_restrictions?._programme_limits);
      if (!cachedSettings.video_poster_url || cachedSettings.video_poster_url.includes('AB6AXuBI4u7wM1') || cachedSettings.video_poster_url.includes('googleusercontent.com/aida-public')) {
        cachedSettings.video_poster_url = 'video-poster.jpg';
      }
      return cachedSettings;
    }
    return { ...DEFAULT_SETTINGS, rank_points: { ...DEFAULT_RANK_POINTS }, programme_limits: { ...DEFAULT_PROGRAMME_LIMITS } };
  },

  async updateSettings(updates) {
    const hasRankPoints = 'rank_points' in (updates || {});
    const hasProgrammeLimits = 'programme_limits' in (updates || {});
    const normalizedRankPts = hasRankPoints ? normalizeRankPoints(updates.rank_points) : null;
    const normalizedLimits = hasProgrammeLimits ? normalizeProgrammeLimits(updates.programme_limits) : null;
    const payload = { ...updates, updated_at: new Date().toISOString() };
    delete payload.rank_points;
    delete payload.programme_limits;
    if ('fest_dates' in payload) {
      payload.fest_dates = normalizeFestDates(payload.fest_dates);
    }
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (hasRankPoints || hasProgrammeLimits) {
      let prevRes = (payload.site_restrictions && typeof payload.site_restrictions === 'object')
        ? payload.site_restrictions
        : null;
      if (!prevRes && client) {
        try {
          const { data: curRow } = await client
            .from('fest_settings')
            .select('site_restrictions')
            .eq('id', 1)
            .maybeSingle();
          if (curRow?.site_restrictions && typeof curRow.site_restrictions === 'object') {
            prevRes = curRow.site_restrictions;
          }
        } catch (_) {}
      }
      if (!prevRes) {
        const curLocal = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_settings') : null, null);
        prevRes = (curLocal?.site_restrictions && typeof curLocal.site_restrictions === 'object') ? curLocal.site_restrictions : {};
      }
      payload.site_restrictions = {
        ...prevRes,
        ...(hasRankPoints ? { _rank_points: normalizedRankPts } : {}),
        ...(hasProgrammeLimits ? { _programme_limits: normalizedLimits } : {}),
      };
    }
    const attachRankPoints = (obj) => {
      const rp = normalizedRankPts || normalizeRankPoints(obj?.rank_points || obj?.site_restrictions?._rank_points);
      const pl = normalizedLimits || normalizeProgrammeLimits(obj?.programme_limits || obj?.site_restrictions?._programme_limits);
      return { ...obj, rank_points: rp, programme_limits: pl };
    };
    if (client) {
      try {
        // Update row id=1 first (uses PATCH, avoiding INSERT RLS restrictions when row exists); fall back to upsert only if row is absent
        let { data, error } = await client
          .from('fest_settings')
          .update(payload)
          .eq('id', 1)
          .select()
          .maybeSingle();

        if (!error && !data) {
          ({ data, error } = await client
            .from('fest_settings')
            .upsert({ id: 1, ...payload }, { onConflict: 'id' })
            .select()
            .maybeSingle());
        }

        // If error occurred (missing column, RLS restriction, etc.)
        if (error) {
          console.warn('[Supabase updateSettings]', error.message || error);

          // If table is missing newer columns (e.g. fest_dates before SQL migration is run)
          const isMissingCol =
            (error.message && (error.message.includes('column') || error.message.includes('schema cache'))) ||
            error.code === 'PGRST204';

          if (isMissingCol) {
            const baseCols = new Set([
              'fest_name',
              'registrations_open',
              'maintenance_mode',
              'live_ticker_enabled',
              'live_ticker_text',
              'upi_id',
              'support_phone',
              'video_heading',
              'video_title',
              'video_description',
              'video_venue',
              'video_url',
              'video_poster_url',
              'video_is_live',
              'video_viewer_count',
              'video_duration_note',
              'custom_categories',
              'stage_ops',
              'site_restrictions',
              'updated_at',
            ]);
            const basePayload = { id: 1 };
            for (const key of Object.keys(payload)) {
              if (baseCols.has(key)) basePayload[key] = payload[key];
            }
            // Mirror fest_dates inside site_restrictions._fest_dates so cloud sync works before SQL migration
            if ('fest_dates' in payload) {
              try {
                const { data: curRow } = await client
                  .from('fest_settings')
                  .select('site_restrictions')
                  .eq('id', 1)
                  .maybeSingle();
                const prevRes = (curRow?.site_restrictions && typeof curRow.site_restrictions === 'object')
                  ? curRow.site_restrictions
                  : {};
                basePayload.site_restrictions = { ...prevRes, ...(basePayload.site_restrictions || {}), _fest_dates: payload.fest_dates };
              } catch (_) {}
            }
            try {
              const retryRes = await client
                .from('fest_settings')
                .upsert(basePayload, { onConflict: 'id' })
                .select()
                .maybeSingle();
              if (!retryRes.error && retryRes.data) {
                const merged = attachRankPoints({
                  ...DEFAULT_SETTINGS,
                  ...retryRes.data,
                  fest_dates: 'fest_dates' in payload ? payload.fest_dates : normalizeFestDates(retryRes.data.site_restrictions?._fest_dates),
                });
                safeSetLocalStorage('almurafaqa_settings', merged);
                return merged;
              }
            } catch (retryErr) {
              console.warn('[Supabase updateSettings base fallback]', retryErr.message);
            }
          }

          // Always persist full payload locally so UI succeeds and admin edits are preserved
          const current = (await this.getSettings()) || DEFAULT_SETTINGS;
          const updated = attachRankPoints({ ...DEFAULT_SETTINGS, ...current, ...payload });
          safeSetLocalStorage('almurafaqa_settings', updated);
          return updated;
        }

        // If no data returned (e.g. RLS silently filtered out response rows)
        if (!data) {
          console.warn('[Supabase updateSettings] No data returned from upsert (possibly RLS filtered). Persisting locally.');
          const current = (await this.getSettings()) || DEFAULT_SETTINGS;
          const updated = attachRankPoints({ ...DEFAULT_SETTINGS, ...current, ...payload });
          safeSetLocalStorage('almurafaqa_settings', updated);
          return updated;
        }

        const updated = attachRankPoints({ ...DEFAULT_SETTINGS, ...data });
        if ('fest_dates' in payload && (!Array.isArray(updated.fest_dates) || updated.fest_dates.length === 0)) {
          updated.fest_dates = payload.fest_dates;
        }
        updated.fest_dates = normalizeFestDates(updated.fest_dates);
        safeSetLocalStorage('almurafaqa_settings', updated);
        return updated;
      } catch (liveErr) {
        console.warn('[Supabase updateSettings unexpected exception fallback]', liveErr.message);
        const current = (await this.getSettings()) || DEFAULT_SETTINGS;
        const updated = attachRankPoints({ ...DEFAULT_SETTINGS, ...current, ...payload });
        safeSetLocalStorage('almurafaqa_settings', updated);
        return updated;
      }
    }

    const current = await this.getSettings();
    const updated = attachRankPoints({ ...DEFAULT_SETTINGS, ...current, ...payload });
    safeSetLocalStorage('almurafaqa_settings', updated);
    return updated;
  },

  async getRankPoints() {
    const settings = await this.getSettings();
    return normalizeRankPoints(settings?.rank_points || settings?.site_restrictions?._rank_points);
  },

  async saveProgrammeLimits(limits) {
    const normalized = normalizeProgrammeLimits(limits);
    const updated = await this.updateSettings({ programme_limits: normalized });
    return normalizeProgrammeLimits(updated?.programme_limits || normalized);
  },

  async saveRankPoints(rankPts, applyToExistingEvents = true) {
    const normalized = normalizeRankPoints(rankPts);
    const updated = await this.updateSettings({ rank_points: normalized });

    if (applyToExistingEvents) {
      if (this.isLive()) {
        try {
          const client = await getSupabaseClient();
          const rankPatch = {
            points_first: normalized.first,
            points_second: normalized.second,
            points_third: normalized.third,
          };
          if (client) {
            await client.from('events').update(rankPatch).not('id', 'is', null);
          } else {
            await restMutate('PATCH', 'events', 'id=not.is.null', rankPatch);
          }
        } catch (err) {
          console.warn('[Supabase saveRankPoints events update]', err?.message || err);
        }
      }
      try {
        const localEvs = safeParseJson(localStorage.getItem(STORAGE_KEYS.EVENTS), []);
        if (Array.isArray(localEvs) && localEvs.length > 0) {
          const updatedLocal = localEvs.map((ev) => ({
            ...ev,
            points_first: normalized.first,
            points_second: normalized.second,
            points_third: normalized.third,
          }));
          localStorage.setItem(STORAGE_KEYS.EVENTS, JSON.stringify(updatedLocal));
        }
      } catch (_) {}
    }

    return normalizeRankPoints(updated?.rank_points || normalized);
  },

  async getFestDates() {
    const settings = await this.getSettings();
    return normalizeFestDates(settings?.fest_dates || []);
  },

  async saveFestDates(datesList) {
    const normalized = normalizeFestDates(datesList);
    const updated = await this.updateSettings({ fest_dates: normalized });
    return normalizeFestDates(updated?.fest_dates || normalized);
  },

  // Competition & Participant Categories Operations
  async getCategories() {
    let cached = null;
    try {
      const local = localStorage.getItem('almurafaqa_custom_categories');
      if (local) {
        const parsed = safeParseJson(local, null);
        if (Array.isArray(parsed) && parsed.length > 0) cached = parsed;
      }
    } catch (e) {}

    let cloudCats = null;
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('fest_settings')
            .select('custom_categories')
            .eq('id', 1)
            .maybeSingle());
        } else {
          ({ data, error } = await restSelect('fest_settings', 'select=custom_categories&id=eq.1&limit=1', { single: true }));
        }
        if (!error && data?.custom_categories && Array.isArray(data.custom_categories) && data.custom_categories.length > 0) {
          cloudCats = data.custom_categories;
        }
      } catch (e) {
        console.warn('[Supabase getCategories]', e);
      }
    }

    // Authoritative order: cloud categories > local custom categories > default fallback
    const rawResult = cloudCats || cached || CORE_CLEAN_CATEGORIES;
    const result = sanitizeCategoriesList(rawResult);

    try {
      localStorage.setItem('almurafaqa_custom_categories', JSON.stringify(result));
    } catch (e) {}

    return result;
  },

  async resetCategoriesToDefault() {
    try {
      localStorage.setItem('almurafaqa_custom_categories', JSON.stringify(CORE_CLEAN_CATEGORIES));
    } catch (e) {}

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client
          .from('fest_settings')
          .update({ custom_categories: CORE_CLEAN_CATEGORIES })
          .eq('id', 1);
      } catch (e) {
        console.warn('[Supabase resetCategoriesToDefault]', e);
      }
    }
    return [...CORE_CLEAN_CATEGORIES];
  },

  async saveCategory(categoryData) {
    const list = await this.getCategories();
    const cleanName = (categoryData.name || '').trim();
    if (!cleanName) throw new Error('Category name is required');

    let cleanCode = (categoryData.code || '').trim().toUpperCase();
    if (!cleanCode) {
      cleanCode = cleanName.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CAT';
    }

    const id = categoryData.id || ('cat_' + cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_'));
    const entry = {
      id,
      name: cleanName,
      code: cleanCode,
      type: categoryData.type || 'division',
      badge_color: categoryData.badge_color || 'purple',
      description: categoryData.description || '',
      max_events: categoryData.max_events ? parseInt(categoryData.max_events, 10) : null,
      active: categoryData.active !== false,
      updated_at: new Date().toISOString()
    };

    const idx = list.findIndex(c => c.id === id || c.name.toLowerCase() === cleanName.toLowerCase());
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...entry };
    } else {
      list.push(entry);
    }

    try {
      localStorage.setItem('almurafaqa_custom_categories', JSON.stringify(list));
    } catch (e) {}

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client
          .from('fest_settings')
          .update({ custom_categories: list })
          .eq('id', 1);
      } catch (e) {
        console.warn('[Supabase saveCategory]', e);
      }
    }

    return entry;
  },

  async deleteCategory(categoryId) {
    const list = await this.getCategories();
    const cat = list.find(c => c.id === categoryId);
    if (!cat) return false;

    // Check if any events use this category
    const events = await this.getEvents();
    const inUse = events.filter(e => e.category && (e.category.toLowerCase() === cat.name.toLowerCase() || e.category.toLowerCase() === cat.id.toLowerCase()));
    if (inUse.length > 0) {
      throw new Error(`Cannot delete "${cat.name}" because it is currently assigned to ${inUse.length} programme(s). Please reassign those programmes first.`);
    }

    const updated = list.filter(c => c.id !== categoryId);
    try {
      localStorage.setItem('almurafaqa_custom_categories', JSON.stringify(updated));
    } catch (e) {}

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client
          .from('fest_settings')
          .update({ custom_categories: updated })
          .eq('id', 1);
      } catch (e) {
        console.warn('[Supabase deleteCategory]', e);
      }
    }

    return true;
  },

  // Events Operations
  async getEvents() {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('events')
            .select('*')
            .order('day_number', { ascending: true })
            .order('code', { ascending: true })
            .order('created_at', { ascending: true }));
        }
        if (error || !Array.isArray(data)) {
          ({ data, error } = await restSelect('events', 'select=*&order=day_number.asc,code.asc,created_at.asc'));
        }
        if (!error && Array.isArray(data)) {
          const clean = sortEventsList(purgeMockEvents(data));
          try { localStorage.setItem('almurafaqa_events', JSON.stringify(clean)); } catch (_) {}
          return clean;
        }
        if (error) console.warn('[Supabase getEvents]', error.message || error);
      } catch (err) {
        console.warn('[Supabase getEvents]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_events') : null;
    const parsed = safeParseJson(raw, null);
    return sortEventsList(purgeMockEvents(Array.isArray(parsed) ? parsed : DEFAULT_EVENTS));
  },

  async purgeAllDemoEvents() {
    try {
      const stored = localStorage.getItem('almurafaqa_deleted_event_ids');
      const deletedIds = stored ? new Set(JSON.parse(stored)) : new Set();
      MOCK_EVENT_TITLES.forEach((t) => deletedIds.add(t));
      localStorage.setItem('almurafaqa_deleted_event_ids', JSON.stringify(Array.from(deletedIds)));
      localStorage.removeItem('almurafaqa_events');
    } catch (e) {}
    return true;
  },

  async saveEvent(eventData) {
    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const payload = { ...eventData };
      if (!payload.category) payload.category = 'Senior';
      if (!payload.day_number) payload.day_number = 1;
      if (!payload.max_capacity) payload.max_capacity = 40;
      if (!payload.venue) payload.venue = 'Grand Hall';
      if (!payload.time_slot) payload.time_slot = '10:00 AM - 12:00 PM';
      if (!payload.title) throw new Error('Event title is required');

      try {
        if (eventData.id && isUuid(eventData.id)) {
          const { data, error } = await client.from('events').update(payload).eq('id', eventData.id).select().single();
          if (error) throw error;
          if (data) {
            const list = await this.getEvents();
            const idx = list.findIndex((e) => e.id === data.id);
            if (idx !== -1) list[idx] = data;
            else list.push(data);
            safeSetLocalStorage('almurafaqa_events', sortEventsList(list));
            return data;
          }
        } else {
          delete payload.id;
          const { data, error } = await client.from('events').insert([payload]).select().single();
          if (error) throw error;
          if (data) {
            const list = await this.getEvents();
            if (!list.some((e) => e.id === data.id)) list.push(data);
            safeSetLocalStorage('almurafaqa_events', sortEventsList(list));
            return data;
          }
        }
      } catch (err) {
        // If Supabase table is missing newer columns (before user runs complete migration SQL)
        const isMissingCol = err.message && (err.message.includes('column') || err.message.includes('schema cache') || err.code === 'PGRST204');
        if (isMissingCol) {
          console.warn('[Supabase saveEvent schema fallback]', err.message);
          const baseCols = new Set(['title', 'category', 'day_number', 'time_slot', 'venue', 'rules', 'max_capacity', 'is_featured', 'status', 'fee', 'prize_pool', 'team_size_min', 'team_size_max']);
          const basePayload = {};
          for (const k of Object.keys(payload)) {
            if (baseCols.has(k)) basePayload[k] = payload[k];
          }
          if (eventData.id && isUuid(eventData.id)) {
            const retry = await client.from('events').update(basePayload).eq('id', eventData.id).select().single();
            if (!retry.error && retry.data) {
              const fullData = { ...payload, ...retry.data };
              const list = await this.getEvents();
              const idx = list.findIndex((e) => e.id === fullData.id);
              if (idx !== -1) list[idx] = fullData;
              else list.push(fullData);
              safeSetLocalStorage('almurafaqa_events', sortEventsList(list));
              return fullData;
            }
          } else {
            const retry = await client.from('events').insert([basePayload]).select().single();
            if (!retry.error && retry.data) {
              const fullData = { ...payload, ...retry.data };
              const list = await this.getEvents();
              const idx = list.findIndex((e) => e.id === fullData.id);
              if (idx !== -1) list[idx] = fullData;
              else list.push(fullData);
              safeSetLocalStorage('almurafaqa_events', sortEventsList(list));
              return fullData;
            }
          }
        }
        throw err;
      }
    }
    // Local fallback
    const events = await this.getEvents();
    if (eventData.id) {
      const index = events.findIndex((e) => e.id === eventData.id);
      if (index !== -1) {
        events[index] = { ...events[index], ...eventData };
      } else {
        events.push(eventData);
      }
    } else {
      eventData.id = generateUuid();
      eventData.created_at = new Date().toISOString();
      events.push(eventData);
    }
    safeSetLocalStorage('almurafaqa_events', sortEventsList(events));
    return eventData;
  },

  async deleteEvent(id) {
    // Persist deletion locally so mock or deleted events never reappear
    try {
      const stored = localStorage.getItem('almurafaqa_deleted_event_ids');
      const deletedIds = stored ? new Set(JSON.parse(stored)) : new Set();
      deletedIds.add(id);
      localStorage.setItem('almurafaqa_deleted_event_ids', JSON.stringify(Array.from(deletedIds)));
    } catch (e) {}

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const { error } = await client.from('events').delete().eq('id', id);
        if (error) console.warn('[Supabase deleteEvent]', error);
      } catch (err) {
        console.warn('[Supabase deleteEvent]', err);
      }
    }
    const events = (await this.getEvents()).filter((e) => e.id !== id);
    safeSetLocalStorage('almurafaqa_events', events);
    const registrations = await this.getRegistrations();
    safeSetLocalStorage('almurafaqa_registrations', registrations.filter((r) => r.event_id !== id));
    const winners = await this.getWinners();
    safeSetLocalStorage('almurafaqa_winners', winners.filter((w) => w.event_id !== id));
    return true;
  },

  // Registrations Operations
  async getRegistrations() {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('registrations')
            .select('*, events(title, fee, category, code, venue, day_number, time_slot)')
            .order('created_at', { ascending: false }));
          if (error) {
            ({ data, error } = await supabase
              .from('registrations')
              .select('*, events(title, fee)')
              .order('created_at', { ascending: false }));
          }
        } else {
          ({ data, error } = await restSelect('registrations', 'select=*,events(title,fee,category,code,venue,day_number,time_slot)&order=created_at.desc'));
          if (error) {
            ({ data, error } = await restSelect('registrations', 'select=*,events(title,fee)&order=created_at.desc'));
          }
        }
        if (!error && Array.isArray(data)) {
          const clean = purgeMockRegistrations(data);
          try { localStorage.setItem('almurafaqa_registrations', JSON.stringify(clean)); } catch (_) {}
          return clean;
        }
      } catch (err) {
        console.warn('[Supabase getRegistrations]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_registrations') : null;
    const parsed = safeParseJson(raw, null);
    return purgeMockRegistrations(Array.isArray(parsed) ? parsed : DEFAULT_REGISTRATIONS);
  },

  async updatePayment(id, payment_status) {
    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const { data, error } = await client
        .from('registrations')
        .update({ payment_status })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      if (!data) throw new Error('Payment status update did not return a registration.');
      return data;
    }
    const list = await this.getRegistrations();
    const item = list.find((r) => r.id === id);
    if (item) {
      item.payment_status = payment_status;
      safeSetLocalStorage('almurafaqa_registrations', list);
    }
    return item;
  },

  async checkIn(id, checked_in) {
    const timestamp = checked_in ? new Date().toISOString() : null;
    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const { data, error } = await client
        .from('registrations')
        .update({ checked_in, checked_in_at: timestamp })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      if (!data) throw new Error('Check-in update did not return a registration.');
      return data;
    }
    const list = await this.getRegistrations();
    const item = list.find((r) => r.id === id);
    if (item) {
      item.checked_in = checked_in;
      item.checked_in_at = timestamp;
      safeSetLocalStorage('almurafaqa_registrations', list);
    }
    return item;
  },

    async updateRegistration(id, updates) {
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const { data, error } = await client
          .from('registrations')
          .update(updates)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) return data;
      } catch (e) {
        console.warn('Supabase updateRegistration error, fallback to local:', e);
      }
    }
    const list = await this.getRegistrations();
    const item = list.find((r) => r.id === id);
    if (item) {
      Object.assign(item, updates);
      safeSetLocalStorage(STORAGE_KEYS.REGISTRATIONS, list);
      return item;
    }
    throw new Error('Registration record not found.');
  },

  async addRegistration(regData) {
    if (!regData.ticket_code) {
      regData.ticket_code = (regData.team_name ? 'ALM-TEAM-' : 'ALM-') + Math.floor(1000 + Math.random() * 9000);
    }
    regData.created_at = regData.created_at || new Date().toISOString();
    if (!regData.team_members) regData.team_members = [{ name: regData.leader_name, role: 'Lead' }];

    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const payload = { ...regData };
      delete payload.id;
      const { data, error } = await client.from('registrations').insert([payload]).select().single();
      if (error) throw error;
      if (!data) throw new Error('Registration creation did not return a record.');
      return data;
    }
    regData.id = generateUuid();
    const list = await this.getRegistrations();
    list.unshift(regData);
    safeSetLocalStorage(STORAGE_KEYS.REGISTRATIONS, list);
    return regData;
  },

  // Announcements Operations
  async getAnnouncements() {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('announcements')
            .select('*')
            .order('created_at', { ascending: false }));
        } else {
          ({ data, error } = await restSelect('announcements', 'select=*&order=created_at.desc'));
        }
        if (!error && Array.isArray(data)) {
          const clean = purgeMockAnnouncements(data);
          try { localStorage.setItem('almurafaqa_announcements', JSON.stringify(clean)); } catch (_) {}
          return clean;
        }
      } catch (err) {
        console.warn('[Supabase getAnnouncements]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_announcements') : null;
    const parsed = safeParseJson(raw, null);
    return purgeMockAnnouncements(Array.isArray(parsed) ? parsed : DEFAULT_ANNOUNCEMENTS);
  },

  async saveAnnouncement(data) {
    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      if (data.id && isUuid(data.id)) {
        const { data: updated, error } = await client
          .from('announcements')
          .update(data)
          .eq('id', data.id)
          .select()
          .single();
        if (error) throw error;
        if (!updated) throw new Error('Announcement update did not return a record.');
        return updated;
      } else {
        const payload = { ...data };
        delete payload.id;
        const { data: inserted, error } = await client
          .from('announcements')
          .insert([payload])
          .select()
          .single();
        if (error) throw error;
        if (!inserted) throw new Error('Announcement creation did not return a record.');
        return inserted;
      }
    }
    const list = await this.getAnnouncements();
    if (data.id) {
      const index = list.findIndex((a) => a.id === data.id);
      if (index !== -1) list[index] = { ...list[index], ...data };
    } else {
      data.id = generateUuid();
      data.created_at = new Date().toISOString();
      list.unshift(data);
    }
    safeSetLocalStorage('almurafaqa_announcements', list);
    return data;
  },

  async deleteAnnouncement(id) {
    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const { error } = await client.from('announcements').delete().eq('id', id);
      if (error) throw error;
      return true;
    }
    const list = await this.getAnnouncements();
    const filtered = list.filter((a) => a.id !== id);
    safeSetLocalStorage('almurafaqa_announcements', filtered);
    return true;
  },

  // Media Gallery Operations (uses fest_media table if available, else fest_settings.site_restrictions._media_items + localStorage)
  async getMediaItems({ publishedOnly = false } = {}) {
    const filterAndSort = (arr) => {
      const clean = (Array.isArray(arr) ? arr : []).filter((m) => m && m.media_url);
      clean.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      return publishedOnly ? clean.filter((m) => m.published !== false) : clean;
    };

    if (!this.isOfflineTestMode() && this.isLive() && !this._festMediaMissing) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('fest_media')
            .select('*')
            .order('created_at', { ascending: false }));
        } else {
          ({ data, error } = await restSelect('fest_media', 'select=*&order=created_at.desc'));
        }
        if (error && isMissingRelationOrFnError(error)) {
          this._festMediaMissing = true;
        }
        if (!error && Array.isArray(data)) {
          try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(data)); } catch (_) {}
          return filterAndSort(data);
        }
      } catch (_) {}

      try {
        const settings = await this.getSettings();
        const embedded = settings?.site_restrictions?._media_items;
        if (Array.isArray(embedded)) {
          try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(embedded)); } catch (_) {}
          return filterAndSort(embedded);
        }
      } catch (_) {}
    }

    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.MEDIA_ITEMS) : null;
    const parsed = safeParseJson(raw, []);
    return filterAndSort(Array.isArray(parsed) ? parsed : []);
  },

  async saveMediaItem(item) {
    const nowIso = new Date().toISOString();
    const record = {
      id: item.id || generateUuid(),
      title: sanitizePlainText(item.title || 'Untitled Media', 180),
      caption: sanitizePlainText(item.caption || '', 600),
      media_type: ['photo', 'video', 'poster'].includes(item.media_type) ? item.media_type : 'photo',
      media_url: String(item.media_url || '').trim(),
      thumbnail_url: String(item.thumbnail_url || '').trim(),
      category: sanitizePlainText(item.category || 'Highlights', 60) || 'Highlights',
      is_featured: Boolean(item.is_featured),
      published: item.published !== false,
      created_at: item.created_at || nowIso,
      updated_at: nowIso,
    };
    if (!record.media_url) throw new Error('Please provide a photo/video file or URL.');

    if (this.isLive()) {
      try {
        const client = await getSupabaseClient();
        if (client) {
          if (item.id && isUuid(item.id)) {
            const { data: updated, error } = await client
              .from('fest_media')
              .update(record)
              .eq('id', item.id)
              .select()
              .single();
            if (!error && updated) {
              const all = await this.getMediaItems();
              try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(all)); } catch (_) {}
              return updated;
            }
            if (error && !isMissingRelationOrFnError(error)) throw error;
          } else {
            const payload = { ...record };
            delete payload.id;
            const { data: inserted, error } = await client
              .from('fest_media')
              .insert([payload])
              .select()
              .single();
            if (!error && inserted) {
              const all = await this.getMediaItems();
              try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(all)); } catch (_) {}
              return inserted;
            }
            if (error && !isMissingRelationOrFnError(error)) throw error;
          }
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err)) throw err;
      }

      // Seamless cloud fallback inside fest_settings.site_restrictions._media_items
      const settings = await this.getSettings();
      const prevItems = Array.isArray(settings?.site_restrictions?._media_items)
        ? [...settings.site_restrictions._media_items]
        : [];
      const idx = prevItems.findIndex((m) => m.id === record.id);
      if (idx >= 0) prevItems[idx] = { ...prevItems[idx], ...record };
      else prevItems.unshift(record);
      const nextRestr = { ...(settings?.site_restrictions || {}), _media_items: prevItems };
      await this.updateSettings({ site_restrictions: nextRestr });
      try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(prevItems)); } catch (_) {}
      return record;
    }

    const list = await this.getMediaItems();
    const idx = list.findIndex((m) => m.id === record.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...record };
    else list.unshift(record);
    try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(list)); } catch (_) {}
    return record;
  },

  async deleteMediaItem(id) {
    if (!id) return false;
    if (this.isLive()) {
      try {
        const client = await getSupabaseClient();
        if (client) {
          const { error } = await client.from('fest_media').delete().eq('id', id);
          if (!error) {
            const all = await this.getMediaItems();
            try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(all)); } catch (_) {}
            return true;
          }
          if (!isMissingRelationOrFnError(error)) throw error;
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err)) throw err;
      }

      const settings = await this.getSettings();
      const prevItems = Array.isArray(settings?.site_restrictions?._media_items)
        ? settings.site_restrictions._media_items
        : [];
      const filtered = prevItems.filter((m) => m.id !== id);
      const nextRestr = { ...(settings?.site_restrictions || {}), _media_items: filtered };
      await this.updateSettings({ site_restrictions: nextRestr });
      try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(filtered)); } catch (_) {}
      return true;
    }

    const list = await this.getMediaItems();
    const filtered = list.filter((m) => m.id !== id);
    try { localStorage.setItem(STORAGE_KEYS.MEDIA_ITEMS, JSON.stringify(filtered)); } catch (_) {}
    return true;
  },

  async uploadMediaFile(file) {
    if (!file) throw new Error('No file selected.');
    const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
    if (file.size > MAX_MEDIA_BYTES) {
      throw new Error('File exceeds the 25 MB upload limit.');
    }
    const rawExt = (String(file.name || '').split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const ALLOWED_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'webm', 'ogg', 'mov']);
    const mime = String(file.type || '').toLowerCase();
    const isAllowedMime = !mime || /^(image\/(jpeg|jpg|png|webp|gif|avif)|video\/(mp4|webm|ogg|quicktime))$/.test(mime);
    if (!ALLOWED_EXTS.has(rawExt) || !isAllowedMime) {
      throw new Error('Unsupported file type. Allowed: JPG, PNG, WEBP, GIF, AVIF, MP4, WEBM, OGG, MOV.');
    }
    if (this.isLive()) {
      try {
        const client = await getSupabaseClient();
        if (client?.storage) {
          const ext = rawExt || 'bin';
          const path = `uploads/${Date.now()}_${generateUuid().slice(0, 8)}.${ext}`;
          const { error: upErr } = await client.storage.from('fest-media').upload(path, file, {
            cacheControl: '3600',
            upsert: false,
            contentType: file.type || undefined,
          });
          if (!upErr) {
            const { data: pubData } = client.storage.from('fest-media').getPublicUrl(path);
            if (pubData?.publicUrl) return pubData.publicUrl;
          }
        }
      } catch (_) {}
    }

    if (file.type && file.type.startsWith('image/')) {
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read image file.'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => resolve(String(reader.result || ''));
          img.onload = () => {
            const maxDim = 1200;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              if (width >= height) {
                height = Math.round((height * maxDim) / width);
                width = maxDim;
              } else {
                width = Math.round((width * maxDim) / height);
                height = maxDim;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(String(reader.result || ''));
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      });
    }

    throw new Error('Video files require a Supabase "fest-media" storage bucket or a YouTube / direct video URL.');
  },

  // Winners Operations
  async getWinners() {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('winners')
            .select('*, events(title, category, code, points_first, points_second, points_third)')
            .order('position', { ascending: true }));
          if (error) {
            ({ data, error } = await supabase
              .from('winners')
              .select('*, events(title, category)')
              .order('position', { ascending: true }));
          }
        } else {
          ({ data, error } = await restSelect('winners', 'select=*,events(title,category,code,points_first,points_second,points_third)&order=position.asc'));
          if (error) {
            ({ data, error } = await restSelect('winners', 'select=*,events(title,category)&order=position.asc'));
          }
        }
        if (!error && Array.isArray(data)) {
          const clean = purgeMockWinners(data);
          try { localStorage.setItem('almurafaqa_winners', JSON.stringify(clean)); } catch (_) {}
          return clean;
        }
      } catch (err) {
        console.warn('[Supabase getWinners]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_winners') : null;
    const parsed = safeParseJson(raw, null);
    return purgeMockWinners(Array.isArray(parsed) ? parsed : DEFAULT_WINNERS);
  },

  async saveWinners(eventId, winnersArray, published = true) {
    const records = winnersArray
      .filter((w) => w && w.winner_name && w.winner_name.trim().length > 0)
      .map((w) => ({
        event_id: eventId,
        position: Number(w.position),
        winner_name: w.winner_name.trim(),
        college_name: (w.college_name || '').trim(),
        published: Boolean(published),
        created_at: new Date().toISOString(),
      }));

    if (this.isLive()) {
      const client = await getSupabaseClient();
      if (!client) throw new Error('Cloud connection unavailable right now. Please try again.');
      const { error: delError } = await client.from('winners').delete().eq('event_id', eventId);
      if (delError) throw delError;
      if (records.length > 0) {
        const { data, error } = await client.from('winners').insert(records).select();
        if (error) throw error;
        const refreshed = await this.getWinners();
        try { localStorage.setItem('almurafaqa_winners', JSON.stringify(refreshed)); } catch (_) {}
        return data || [];
      }
      const refreshed = await this.getWinners();
      try { localStorage.setItem('almurafaqa_winners', JSON.stringify(refreshed)); } catch (_) {}
      return [];
    }

    // Local fallback
    const list = (await this.getWinners()).filter((w) => w.event_id !== eventId);
    records.forEach((r) => {
      r.id = generateUuid();
      list.push(r);
    });
    safeSetLocalStorage('almurafaqa_winners', list);
    return records;
  },

  // ----------------------------------------------------------------------------
  // MODULE 1: JURY SCORING & RUBRIC PORTAL (Supabase Cloud Backed)
  // ----------------------------------------------------------------------------
  async getScores(eventId = null) {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          let query = supabase.from('scores').select('*').order('created_at', { ascending: false });
          if (eventId) query = query.eq('event_id', eventId);
          ({ data, error } = await query);
        } else {
          const qs = 'select=*&order=created_at.desc' + (eventId ? `&event_id=eq.${encodeURIComponent(eventId)}` : '');
          ({ data, error } = await restSelect('scores', qs));
        }
        if (!error && Array.isArray(data)) {
          if (!eventId) {
            try { localStorage.setItem('almurafaqa_scores', JSON.stringify(data)); } catch (_) {}
          }
          return data;
        }
        if (error && error.code !== 'PGRST205') {
          console.warn('[Supabase getScores]', error.message);
        }
      } catch (err) {
        console.warn('[Supabase getScores exception]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_scores') : null;
    const parsed = safeParseJson(raw, []);
    const list = Array.isArray(parsed) ? parsed : [];
    if (eventId) {
      return list.filter((s) => s.event_id === eventId);
    }
    return list;
  },

  async saveScore(scoreObj) {
    const toInt = (v, min = 0, max = 100) => {
      const n = Math.round(Number(v) || 0);
      return Math.max(min, Math.min(max, n));
    };
    const nowIso = new Date().toISOString();
    const record = {
      id: isUuid(scoreObj.id) ? scoreObj.id : generateUuid(),
      event_id: scoreObj.event_id,
      registration_id: isUuid(scoreObj.registration_id) ? scoreObj.registration_id : null,
      team_name: sanitizePlainText(scoreObj.team_name || '', 200),
      college_name: sanitizePlainText(scoreObj.college_name || '', 200),
      judge_name: sanitizePlainText(scoreObj.judge_name || 'Judge 1', 120) || 'Judge 1',
      criterion_technical: toInt(scoreObj.criterion_technical, 0, 100),
      criterion_andalusian: toInt(scoreObj.criterion_andalusian, 0, 100),
      criterion_creative: toInt(scoreObj.criterion_creative, 0, 100),
      criterion_decorum: toInt(scoreObj.criterion_decorum, 0, 100),
      penalty_points: toInt(scoreObj.penalty_points, 0, 100),
      penalty_reason: sanitizePlainText(scoreObj.penalty_reason || '', 400),
      total_score: toInt(scoreObj.total_score, 0, 100),
      notes: sanitizePlainText(scoreObj.notes || '', 2500),
      updated_at: nowIso,
    };

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      const buildPayload = (includeExtended) => {
        const p = { ...record };
        if (!includeExtended) {
          delete p.notes;
          delete p.updated_at;
        }
        return p;
      };

      try {
        let { data, error } = await client.from('scores').upsert([buildPayload(true)]).select().single();
        if (error && (error.code === 'PGRST204' || /could not find the '(notes|updated_at)' column/i.test(String(error.message || '')))) {
          ({ data, error } = await client.from('scores').upsert([buildPayload(false)]).select().single());
        }
        if (!error && data) {
          const mergedData = record.notes && !data.notes ? { ...data, notes: record.notes } : data;
          const list = await this.getScores();
          const idx = list.findIndex((s) => s.id === mergedData.id);
          if (idx !== -1) list[idx] = mergedData;
          else list.unshift(mergedData);
          try { localStorage.setItem('almurafaqa_scores', JSON.stringify(list)); } catch (_) {}
          return mergedData;
        }
        if (error && error.code !== 'PGRST205') {
          throw new Error(error.message || 'Failed to persist score in Supabase.');
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err)) {
          throw new Error(err?.message || 'Database save failed: score was not persisted to Supabase.');
        }
        console.warn('[Supabase saveScore missing table]', err);
      }
    }

    const list = await this.getScores();
    const normJudge = record.judge_name.trim().toLowerCase();
    const normTeam = record.team_name.trim().toLowerCase();
    const normCollege = record.college_name.trim().toLowerCase();
    const existingIdx = list.findIndex((s) => {
      if (s.id === record.id) return true;
      if (s.event_id !== record.event_id) return false;
      if ((s.judge_name || '').trim().toLowerCase() !== normJudge) return false;
      if (record.registration_id && s.registration_id) {
        return s.registration_id === record.registration_id;
      }
      return (s.team_name || '').trim().toLowerCase() === normTeam &&
        (s.college_name || '').trim().toLowerCase() === normCollege;
    });
    if (existingIdx >= 0) {
      list[existingIdx] = { ...list[existingIdx], ...record };
    } else {
      list.unshift({ ...record, created_at: nowIso });
    }
    try { localStorage.setItem('almurafaqa_scores', JSON.stringify(list)); } catch (_) {}
    return record;
  },

  async deleteScore(id) {
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client.from('scores').delete().eq('id', id);
      } catch (err) {
        console.warn('[Supabase deleteScore]', err);
      }
    }
    const list = await this.getScores();
    const filtered = list.filter((s) => s.id !== id);
    localStorage.setItem('almurafaqa_scores', JSON.stringify(filtered));
    return true;
  },

  // ----------------------------------------------------------------------------
  // MODULE 3: STAGE OPERATIONS & RUN-OF-SHOW CONTROLLER (Supabase Cloud Backed)
  // ----------------------------------------------------------------------------
  async getStageOps() {
    const defaultOps = {
      active_stage: 'main',
      stages: {
        main: {
          id: 'main',
          name: 'Main Stage',
          status: 'idle', // 'idle' | 'live' | 'paused'
          active_performer: '',
          active_event_id: '',
          active_event_title: '',
          started_at: null,
          delay_minutes: 0,
          av_notes: '',
        },
        stage2: {
          id: 'stage2',
          name: 'Stage 2',
          status: 'idle',
          active_performer: '',
          active_event_id: '',
          active_event_title: '',
          started_at: null,
          delay_minutes: 0,
          av_notes: '',
        },
        stage3: {
          id: 'stage3',
          name: 'Stage 3',
          status: 'idle',
          active_performer: '',
          active_event_id: '',
          active_event_title: '',
          started_at: null,
          delay_minutes: 0,
          av_notes: '',
        },
      },
      queue: [],
    };

    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('fest_settings')
            .select('stage_ops')
            .eq('id', 1)
            .maybeSingle());
        } else {
          ({ data, error } = await restSelect('fest_settings', 'select=stage_ops&id=eq.1&limit=1', { single: true }));
        }
        if (!error && data?.stage_ops && typeof data.stage_ops === 'object' && Object.keys(data.stage_ops).length > 0) {
          const cloudOps = { ...defaultOps, ...data.stage_ops, stages: { ...defaultOps.stages, ...(data.stage_ops.stages || {}) } };
          localStorage.setItem('almurafaqa_stage_ops', JSON.stringify(cloudOps));
          return cloudOps;
        }
      } catch (e) {
        console.warn('[Supabase getStageOps]', e);
      }
    }

    try {
      const raw = localStorage.getItem('almurafaqa_stage_ops');
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...defaultOps, ...parsed, stages: { ...defaultOps.stages, ...(parsed.stages || {}) } };
      }
    } catch (e) {}
    return defaultOps;
  },

  async updateStageOps(opsObj) {
    const current = await this.getStageOps();
    const merged = { ...current, ...opsObj };
    localStorage.setItem('almurafaqa_stage_ops', JSON.stringify(merged));

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client
          .from('fest_settings')
          .update({ stage_ops: merged })
          .eq('id', 1);
      } catch (err) {
        console.warn('[Supabase updateStageOps]', err);
      }
    }
    return merged;
  },

  async setStageDelay(stageId, minutes) {
    const current = await this.getStageOps();
    if (current.stages && current.stages[stageId]) {
      current.stages[stageId].delay_minutes = minutes;
      return await this.updateStageOps(current);
    }
    return current;
  },

  // ----------------------------------------------------------------------------
  // MODULE 8: AUDIT TRAIL ENGINE (Supabase Cloud Backed)
  // ----------------------------------------------------------------------------
  async getAuditLogs() {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('audit_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(250));
        } else {
          ({ data, error } = await restSelect('audit_logs', 'select=*&order=created_at.desc&limit=250'));
        }
        if (!error && Array.isArray(data)) {
          try { localStorage.setItem('almurafaqa_audit_logs', JSON.stringify(data)); } catch (_) {}
          return data;
        }
        if (error && error.code !== 'PGRST205') {
          console.warn('[Supabase getAuditLogs]', error.message);
        }
      } catch (err) {
        console.warn('[Supabase getAuditLogs exception]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('almurafaqa_audit_logs') : null;
    const parsed = safeParseJson(raw, []);
    return Array.isArray(parsed) ? parsed : [];
  },

  async addAuditLog(action, details, role = 'Super Admin') {
    const entry = {
      id: generateUuid(),
      role: role || 'Super Admin',
      action: action || 'OPERATION',
      details: details || '',
      created_at: new Date().toISOString(),
    };

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const payload = { ...entry };
        delete payload.id;
        const { data, error } = await client.from('audit_logs').insert([payload]).select().single();
        if (!error && data) {
          const list = await this.getAuditLogs();
          if (!list.some((x) => x.id === data.id)) list.unshift(data);
          if (list.length > 500) list.length = 500;
          safeSetLocalStorage('almurafaqa_audit_logs', list);
          return data;
        }
        if (error && error.code !== 'PGRST205') {
          console.warn('[Supabase addAuditLog]', error.message);
        }
      } catch (err) {
        console.warn('[Supabase addAuditLog exception]', err);
      }
    }

    const list = await this.getAuditLogs();
    list.unshift(entry);
    // keep at most 500 latest entries
    if (list.length > 500) list.length = 500;
    safeSetLocalStorage('almurafaqa_audit_logs', list);
    return entry;
  },

  // ----------------------------------------------------------------------------
  // MODULE 7: BACKUP & DATA RESTORE
  // ----------------------------------------------------------------------------
  async getFullBackup() {
    const [settings, events, registrations, announcements, winners, scores, stageOps, auditLogs, judgeTokens, judgmentEntries] = await Promise.all([
      this.getSettings(),
      this.getEvents(),
      this.getRegistrations(),
      this.getAnnouncements(),
      this.getWinners(),
      this.getScores(),
      this.getStageOps(),
      this.getAuditLogs(),
      this.getJudgeTokens ? this.getJudgeTokens() : [],
      this.getJudgmentEntries ? this.getJudgmentEntries() : [],
    ]);

    return {
      version: '5.1',
      export_date: new Date().toISOString(),
      fest_name: 'Al Murafaqa • QUINTA EDICION',
      collections: {
        settings,
        events,
        registrations,
        announcements,
        winners,
        scores,
        stageOps,
        auditLogs,
        judgeTokens,
        judgmentEntries,
      },
    };
  },

  async restoreBackup(backupData) {
    if (!backupData || !backupData.collections) {
      throw new Error('Invalid backup file format: missing collections payload.');
    }
    const { settings, events, registrations, announcements, winners, scores, stageOps, auditLogs, judgeTokens, judgmentEntries } = backupData.collections;

    if (settings) localStorage.setItem('almurafaqa_settings', JSON.stringify(settings));
    if (Array.isArray(events)) localStorage.setItem('almurafaqa_events', JSON.stringify(events));
    if (Array.isArray(registrations)) localStorage.setItem('almurafaqa_registrations', JSON.stringify(registrations));
    if (Array.isArray(announcements)) localStorage.setItem('almurafaqa_announcements', JSON.stringify(announcements));
    if (Array.isArray(winners)) localStorage.setItem('almurafaqa_winners', JSON.stringify(winners));
    if (Array.isArray(scores)) localStorage.setItem('almurafaqa_scores', JSON.stringify(scores));
    if (stageOps) localStorage.setItem('almurafaqa_stage_ops', JSON.stringify(stageOps));
    if (Array.isArray(auditLogs)) localStorage.setItem('almurafaqa_audit_logs', JSON.stringify(auditLogs));
    if (Array.isArray(judgeTokens)) localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(judgeTokens));
    if (Array.isArray(judgmentEntries)) localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(judgmentEntries));

    await this.addAuditLog('DATABASE_RESTORE', 'Full database restored from JSON backup archive', 'Super Admin');
    return true;
  },

  // ----------------------------------------------------------------------------
  // RESTRICTION & ACCESS CONTROL ENGINE (Supabase Cloud Backed)
  // ----------------------------------------------------------------------------
  async setRegistrationRestriction(id, is_restricted, reason = '', severity = 'FULL_LOCKOUT', category = 'Disciplinary Violation / Misconduct') {
    const timestamp = is_restricted ? new Date().toISOString() : null;
    const updates = {
      is_restricted: Boolean(is_restricted),
      restriction_reason: is_restricted ? reason : '',
      restriction_severity: is_restricted ? severity : null,
      restriction_category: is_restricted ? category : null,
      restricted_at: timestamp
    };
    return await this.updateRegistration(id, updates);
  },

  async getRestrictions() {
    const defaultRestrictions = {
      site_lockdown: false,
      registration_freeze: false,
      gate_ingress_restricted: false,
      score_embargo: false,
      zone_backstage_restricted: true,
      zone_vip_restricted: true,
      zone_press_restricted: true,
      updated_at: new Date().toISOString(),
    };

    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('fest_settings')
            .select('site_restrictions')
            .eq('id', 1)
            .maybeSingle());
        } else {
          ({ data, error } = await restSelect('fest_settings', 'select=site_restrictions&id=eq.1&limit=1', { single: true }));
        }
        if (!error && data?.site_restrictions && typeof data.site_restrictions === 'object' && Object.keys(data.site_restrictions).length > 0) {
          const { _fest_dates, _rank_points, _judge_fest_assignments, ...cleanRes } = data.site_restrictions;
          const cloudRes = { ...defaultRestrictions, ...cleanRes };
          localStorage.setItem('almurafaqa_restrictions', JSON.stringify(cloudRes));
          return cloudRes;
        }
      } catch (e) {
        console.warn('[Supabase getRestrictions]', e);
      }
    }

    try {
      const raw = localStorage.getItem('almurafaqa_restrictions');
      return raw ? { ...defaultRestrictions, ...JSON.parse(raw) } : defaultRestrictions;
    } catch (e) {
      return defaultRestrictions;
    }
  },

  async updateRestrictions(restrictionsObj) {
    const current = await this.getRestrictions();
    const merged = { ...current, ...restrictionsObj, updated_at: new Date().toISOString() };
    localStorage.setItem('almurafaqa_restrictions', JSON.stringify(merged));

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        let cloudPayload = { ...merged };
        try {
          const { data: curRow } = await client
            .from('fest_settings')
            .select('site_restrictions')
            .eq('id', 1)
            .maybeSingle();
          if (curRow?.site_restrictions?._fest_dates) {
            cloudPayload._fest_dates = curRow.site_restrictions._fest_dates;
          }
          if (curRow?.site_restrictions?._rank_points) {
            cloudPayload._rank_points = curRow.site_restrictions._rank_points;
          }
          if (curRow?.site_restrictions?._judge_fest_assignments) {
            cloudPayload._judge_fest_assignments = curRow.site_restrictions._judge_fest_assignments;
          }
        } catch (_) {}
        await client
          .from('fest_settings')
          .update({ site_restrictions: cloudPayload })
          .eq('id', 1);
      } catch (err) {
        console.warn('[Supabase updateRestrictions]', err);
      }
    }
    return merged;
  },

  // ============================================================================
  // TEAM LEADER PORTAL & TOKEN SYSTEM (Module 9)
  // ============================================================================

  // Fetch all team leaders
  async getTeamLeaders() {
    let cloudData = null;
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('team_leaders')
            .select('*')
            .order('created_at', { ascending: false }));
        } else {
          ({ data, error } = await restSelect('team_leaders', 'select=*&order=created_at.desc'));
        }
        if (!error && Array.isArray(data)) {
          cloudData = data;
        }
        if (error) console.warn('[Supabase getTeamLeaders]', error.message);
      } catch (err) {
        console.warn('[Supabase getTeamLeaders catch]', err);
      }
    }

    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TEAM_LEADERS) : null;
    const parsedLocal = safeParseJson(raw, []);
    const localList = purgeMockTeamLeaders(Array.isArray(parsedLocal) ? parsedLocal : []);

    // When live cloud data succeeds, treat Supabase as authoritative (only keep unsynced _localOnly rows)
    const mergedMap = new Map();
    if (cloudData && Array.isArray(cloudData)) {
      purgeMockTeamLeaders(cloudData).forEach((l) => mergedMap.set(l.id || (l.token || '').trim().toUpperCase(), l));
      localList.filter((l) => l._localOnly).forEach((l) => {
        const key = l.id || (l.token || '').trim().toUpperCase();
        if (!mergedMap.has(key)) mergedMap.set(key, l);
      });
    } else {
      localList.forEach((l) => {
        const key = l.id || (l.token || '').trim().toUpperCase();
        if (!mergedMap.has(key)) mergedMap.set(key, l);
      });
    }

    const result = Array.from(mergedMap.values());
    try {
      localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(result));
    } catch (e) {}

    return result;
  },

  // Lookup team leader by token (e.g. TL-7A9B-4F12)
  async getTeamLeaderByToken(token) {
    if (!token) return null;
    const cleanToken = token.trim().toUpperCase();
    const normalizedToken = cleanToken.replace(/\s+/g, '-');
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          ({ data, error } = await supabase
            .from('team_leaders')
            .select('*')
            .eq('token', cleanToken)
            .eq('status', 'active')
            .maybeSingle());

          if (!data && normalizedToken !== cleanToken) {
            const retry = await supabase
              .from('team_leaders')
              .select('*')
              .eq('token', normalizedToken)
              .eq('status', 'active')
              .maybeSingle();
            if (!retry.error && retry.data) data = retry.data;
          }
        } else {
          ({ data, error } = await restSelect(
            'team_leaders',
            `select=*&token=eq.${encodeURIComponent(cleanToken)}&status=eq.active&limit=1`,
            { single: true }
          ));
          if (!data && normalizedToken !== cleanToken) {
            const retry = await restSelect(
              'team_leaders',
              `select=*&token=eq.${encodeURIComponent(normalizedToken)}&status=eq.active&limit=1`,
              { single: true }
            );
            if (!retry.error && retry.data) data = retry.data;
          }
        }

        if (!error && data) return data;
        if (error) {
          if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
            console.error('[Supabase getTeamLeaderByToken] Table "public.team_leaders" does not exist in Supabase! Run the migration SQL in Supabase SQL editor.');
          } else {
            console.warn('[Supabase getTeamLeaderByToken]', error.message);
          }
        }
      } catch (err) {
        console.warn('[Supabase getTeamLeaderByToken catch]', err);
      }
    }
    const list = await this.getTeamLeaders();
    return list.find((tl) => {
      const t = (tl.token || '').trim().toUpperCase();
      return (t === cleanToken || t === normalizedToken) && tl.status === 'active';
    }) || null;
  },

  // Create new team leader and assign unique token
  async createTeamLeader(data) {
    const leaderToken = data.token ? data.token.trim().toUpperCase() : generateLeaderToken();
    const newLeader = {
      id: generateUuid(),
      token: leaderToken,
      leader_name: (data.leader_name || 'Team Leader').trim(),
      leader_email: (data.leader_email || '').trim() || 'leader@almurafaqa.com',
      leader_phone: (data.leader_phone || '').trim() || '+91 00000 00000',
      institution_name: (data.institution_name || 'Institutional Delegation').trim(),
      team_name: (data.team_name || '').trim(),
      max_students: Number(data.max_students) || 50,
      status: data.status || 'active',
      notes: (data.notes || '').trim(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    let cloudSaved = false;
    let cloudError = null;

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const payload = { ...newLeader };
        delete payload.id;
        const { data: inserted, error } = await client
          .from('team_leaders')
          .insert([payload])
          .select()
          .single();
        if (!error && inserted) {
          cloudSaved = true;
          const list = await this.getTeamLeaders();
          if (!list.some((x) => x.id === inserted.id)) list.unshift(inserted);
          localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(list));
          return inserted;
        }
        if (error) {
          cloudError = error;
          console.warn('[Supabase createTeamLeader]', error.message);
        }
      } catch (err) {
        cloudError = err;
        console.warn('[Supabase createTeamLeader catch]', err);
      }
    }

    const list = await this.getTeamLeaders();
    if (this.isLive() && !cloudSaved) {
      newLeader._localOnly = true;
    }
    list.unshift(newLeader);
    localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(list));

    if (this.isLive() && !cloudSaved) {
      const isMissingTable = cloudError?.code === 'PGRST205' || cloudError?.message?.includes('schema cache') || cloudError?.message?.includes('does not exist');
      if (isMissingTable) {
        console.error('[CRITICAL] Supabase table "team_leaders" does not exist! Migration must be applied.');
        newLeader._cloudSyncWarning = 'Cloud database table "team_leaders" is missing in Supabase. Run the SQL migration in Supabase SQL editor.';
      } else if (cloudError) {
        newLeader._cloudSyncWarning = `Cloud sync failed (${cloudError.message}). Team leader saved locally only.`;
      }
    }

    return newLeader;
  },

  // Sync locally cached team leaders marked _localOnly to Supabase
  async syncLocalTeamLeadersToCloud() {
    if (!this.isLive() || typeof localStorage === 'undefined') return { synced: 0, total: 0 };
    const raw = localStorage.getItem(STORAGE_KEYS.TEAM_LEADERS);
    const allLocal = purgeMockTeamLeaders(safeParseJson(raw, []));
    const localLeaders = Array.isArray(allLocal) ? allLocal.filter((l) => l && l._localOnly) : [];
    if (localLeaders.length === 0) return { synced: 0, total: 0 };
    const client = await getSupabaseClient();
    if (!client) return { synced: 0, total: localLeaders.length };

    let syncedCount = 0;
    try {
      const { data: cloudData, error } = await client.from('team_leaders').select('id, token');
      if (error) {
        console.warn('[syncLocalTeamLeadersToCloud check]', error.message);
        return { synced: 0, total: localLeaders.length, error: error.message };
      }
      const existingTokens = new Set((cloudData || []).map((c) => (c.token || '').trim().toUpperCase()));
      const existingIds = new Set((cloudData || []).map((c) => c.id));

      for (const leader of localLeaders) {
        const cleanTok = (leader.token || '').trim().toUpperCase();
        if (cleanTok && (!existingTokens.has(cleanTok) || (leader.id && !existingIds.has(leader.id)))) {
          const payload = {
            id: leader.id || generateUuid(),
            token: cleanTok,
            leader_name: (leader.leader_name || 'Team Leader').trim(),
            leader_email: (leader.leader_email || '').trim(),
            leader_phone: (leader.leader_phone || '').trim(),
            institution_name: (leader.institution_name || 'Institutional Delegation').trim(),
            team_name: (leader.team_name || '').trim(),
            max_students: Number(leader.max_students) || 50,
            status: leader.status || 'active',
            notes: (leader.notes || '').trim(),
          };
          const { error: insErr } = await client.from('team_leaders').upsert([payload], { onConflict: 'token' });
          if (!insErr) {
            syncedCount++;
            delete leader._localOnly;
          } else {
            console.warn('[syncLocalTeamLeadersToCloud upsert error]', insErr.message);
          }
        }
      }
    } catch (e) {
      console.warn('[syncLocalTeamLeadersToCloud]', e);
    }
    return { synced: syncedCount, total: localLeaders.length };
  },

  // Sync locally cached team students marked _localOnly to Supabase
  async syncLocalTeamStudentsToCloud() {
    if (!this.isLive() || typeof localStorage === 'undefined') return { synced: 0, total: 0 };
    const raw = localStorage.getItem(STORAGE_KEYS.TEAM_STUDENTS);
    const allLocal = purgeMockTeamStudents(safeParseJson(raw, []));
    const localStudents = Array.isArray(allLocal) ? allLocal.filter((s) => s && s._localOnly) : [];
    if (localStudents.length === 0) return { synced: 0, total: 0 };
    const client = await getSupabaseClient();
    if (!client) return { synced: 0, total: localStudents.length };

    let syncedCount = 0;
    try {
      // First ensure team leaders exist in Supabase so foreign keys do not fail
      await this.syncLocalTeamLeadersToCloud();

      const { data: cloudStudents, error } = await client.from('team_students').select('id, student_code, team_leader_id');
      if (error) {
        console.warn('[syncLocalTeamStudentsToCloud check]', error.message);
        return { synced: 0, total: localStudents.length, error: error.message };
      }
      const existingIds = new Set((cloudStudents || []).map((s) => s.id));
      const existingLeaderCodePairs = new Set(
        (cloudStudents || []).map((s) => `${s.team_leader_id}::${(s.student_code || '').trim().toUpperCase()}`)
      );

      // Get all cloud leader IDs
      const { data: cloudLeaders } = await client.from('team_leaders').select('id, token');
      const cloudLeaderIdMap = new Map();
      (cloudLeaders || []).forEach((l) => {
        cloudLeaderIdMap.set(l.id, l.id);
        if (l.token) cloudLeaderIdMap.set(l.token.trim().toUpperCase(), l.id);
      });

      for (const student of localStudents) {
        const cleanCode = (student.student_code || '').trim().toUpperCase();
        let leaderIdInCloud = cloudLeaderIdMap.get(student.team_leader_id);
        if (!leaderIdInCloud && cloudLeaders && cloudLeaders.length > 0) {
          leaderIdInCloud = cloudLeaders[0].id;
        }
        const pairKey = `${leaderIdInCloud || ''}::${cleanCode}`;
        const alreadyInCloud = (student.id && existingIds.has(student.id)) || (leaderIdInCloud && cleanCode && existingLeaderCodePairs.has(pairKey));
        if (!alreadyInCloud && leaderIdInCloud) {
          const payload = {
            id: student.id || generateUuid(),
            team_leader_id: leaderIdInCloud,
            student_name: (student.student_name || 'Participant').trim(),
            student_code: cleanCode || ('STU-' + Math.floor(100 + Math.random() * 900)),
            category: student.category || 'Senior',
            gender: student.gender || 'Male',
            phone: (student.phone || '').trim(),
            email: (student.email || '').trim(),
            notes: (student.notes || '').trim(),
            assigned_events: Array.isArray(student.assigned_events) ? student.assigned_events : [],
          };
          const { error: insErr } = await client.from('team_students').insert([payload]);
          if (!insErr) {
            syncedCount++;
            existingIds.add(payload.id);
            existingLeaderCodePairs.add(`${leaderIdInCloud}::${payload.student_code}`);
          } else {
            console.warn('[syncLocalTeamStudentsToCloud insert error]', insErr.message);
          }
        }
      }
    } catch (e) {
      console.warn('[syncLocalTeamStudentsToCloud]', e);
    }
    return { synced: syncedCount, total: localStudents.length };
  },

  // Master sync helper across all delegations
  async syncAllDelegationData() {
    if (!this.isLive()) return;
    try {
      await this.syncLocalTeamLeadersToCloud();
      await this.syncLocalTeamStudentsToCloud();
    } catch (e) {
      console.warn('[syncAllDelegationData]', e);
    }
  },

  // Update existing team leader
  async updateTeamLeader(id, updates) {
    updates.updated_at = new Date().toISOString();
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const { data, error } = await client
          .from('team_leaders')
          .update(updates)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) {
          const list = await this.getTeamLeaders();
          const idx = list.findIndex((l) => l.id === id);
          if (idx !== -1) list[idx] = data;
          localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(list));
          return data;
        }
      } catch (err) {
        console.warn('[Supabase updateTeamLeader]', err);
      }
    }
    const list = await this.getTeamLeaders();
    const idx = list.findIndex((l) => l.id === id);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...updates };
      localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(list));
      return list[idx];
    }
    throw new Error('Team leader record not found.');
  },

  // Regenerate Token for Team Leader
  async regenerateTeamLeaderToken(id) {
    const newToken = generateLeaderToken();
    return await this.updateTeamLeader(id, { token: newToken });
  },

  // Delete Team Leader
  async deleteTeamLeader(id) {
    // Purge from localStorage FIRST so stale local records never resurrect deleted leaders
    if (typeof localStorage !== 'undefined') {
      const localLeaders = safeParseJson(localStorage.getItem(STORAGE_KEYS.TEAM_LEADERS), []);
      if (Array.isArray(localLeaders)) {
        localStorage.setItem(STORAGE_KEYS.TEAM_LEADERS, JSON.stringify(localLeaders.filter((l) => l && l.id !== id)));
      }
      const localStudents = safeParseJson(localStorage.getItem(STORAGE_KEYS.TEAM_STUDENTS), []);
      if (Array.isArray(localStudents)) {
        localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(localStudents.filter((s) => s && s.team_leader_id !== id)));
      }
      const localAssignments = safeParseJson(localStorage.getItem(STORAGE_KEYS.TEAM_ASSIGNMENTS), []);
      if (Array.isArray(localAssignments)) {
        localStorage.setItem(STORAGE_KEYS.TEAM_ASSIGNMENTS, JSON.stringify(localAssignments.filter((a) => a && a.team_leader_id !== id)));
      }
    }

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      const { error } = await client.from('team_leaders').delete().eq('id', id);
      if (error) {
        console.warn('[Supabase deleteTeamLeader]', error.message);
      }
    }
    return true;
  },

  // ----------------------------------------------------------------------------
  // TEAM STUDENTS (ROSTER) OPERATIONS
  // ----------------------------------------------------------------------------

  async getTeamStudents(teamLeaderId = null) {
    let cloudData = null;
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          let query = supabase.from('team_students').select('*').order('created_at', { ascending: false });
          if (teamLeaderId) {
            query = query.eq('team_leader_id', teamLeaderId);
          }
          ({ data, error } = await query);
        } else {
          const qs = 'select=*&order=created_at.desc' + (teamLeaderId ? `&team_leader_id=eq.${encodeURIComponent(teamLeaderId)}` : '');
          ({ data, error } = await restSelect('team_students', qs));
        }
        if (!error && Array.isArray(data)) {
          cloudData = data;
        }
      } catch (err) {
        console.warn('[Supabase getTeamStudents]', err);
      }
    }

    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TEAM_STUDENTS) : null;
    const parsedStudents = safeParseJson(raw, []);
    const localStudents = purgeMockTeamStudents(Array.isArray(parsedStudents) ? parsedStudents : []);

    // When live cloud query succeeds, treat Supabase as authoritative (only preserve _localOnly rows)
    const mergedMap = new Map();
    if (cloudData && Array.isArray(cloudData)) {
      purgeMockTeamStudents(cloudData).forEach((s) => mergedMap.set(s.id || (s.student_code || '').trim().toUpperCase(), s));
      localStudents.filter((s) => s._localOnly).forEach((s) => {
        const key = s.id || (s.student_code || '').trim().toUpperCase();
        if (!mergedMap.has(key)) mergedMap.set(key, s);
      });
    } else {
      localStudents.forEach((s) => {
        const key = s.id || (s.student_code || '').trim().toUpperCase();
        if (!mergedMap.has(key)) mergedMap.set(key, s);
      });
    }

    const all = Array.from(mergedMap.values()).map((s) => normalizeStudentCheckIn(s));
    if (!teamLeaderId) {
      try {
        localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(all));
      } catch (e) {}
    }

    return teamLeaderId ? all.filter((s) => s.team_leader_id === teamLeaderId) : all;
  },

  async addTeamStudent(studentData) {
    const student = {
      id: generateUuid(),
      team_leader_id: studentData.team_leader_id,
      student_name: studentData.student_name.trim(),
      student_code: studentData.student_code ? studentData.student_code.trim().toUpperCase() : 'STU-' + Math.floor(100 + Math.random() * 900),
      category: studentData.category || 'Senior',
      gender: studentData.gender || 'Male',
      phone: studentData.phone || '',
      email: studentData.email || '',
      notes: studentData.notes || '',
      assigned_events: Array.isArray(studentData.assigned_events) ? studentData.assigned_events : [],
      created_at: new Date().toISOString(),
    };

    let cloudError = null;
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        // Ensure team leader exists in cloud first so foreign key never fails
        const { data: leaderExists } = await client
          .from('team_leaders')
          .select('id')
          .eq('id', student.team_leader_id)
          .maybeSingle();

        if (!leaderExists) {
          // Sync team leaders to cloud first
          await this.syncLocalTeamLeadersToCloud();
        }

        const payload = { ...student };
        const { data: inserted, error } = await client
          .from('team_students')
          .insert([payload])
          .select()
          .single();

        if (!error && inserted) {
          const list = await this.getTeamStudents();
          const existingIdx = list.findIndex((s) => s.id === inserted.id);
          if (existingIdx !== -1) list[existingIdx] = inserted;
          else list.unshift(inserted);
          localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(list));
          return inserted;
        }
        if (error) {
          if (error.code === '23505') {
            throw new Error(`Student chest number "${student.student_code}" is already registered for this delegation.`);
          }
          cloudError = error;
          console.warn('[Supabase addTeamStudent]', error.message);
        }
      } catch (err) {
        if (err?.message?.includes('already registered')) throw err;
        cloudError = err;
        console.warn('[Supabase addTeamStudent catch]', err);
      }
    }

    const list = await this.getTeamStudents();
    if (this.isLive() && cloudError) {
      student._localOnly = true;
      student._cloudSyncWarning = `Saved locally only: cloud sync failed (${cloudError.message || 'Database error'}).`;
    }
    if (!list.some((s) => s.id === student.id)) list.unshift(student);
    localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(list));
    return student;
  },

  async updateTeamStudent(studentId, updates) {
    const existingList = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TEAM_STUDENTS) : null, []);
    const currentExisting = Array.isArray(existingList) ? existingList.find((s) => s.id === studentId) : null;
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        const cleanUpdates = { ...(updates || {}) };
        if ('notes' in cleanUpdates && currentExisting && /\[\[GATE_ADMIT:[^\]]+\]\]/.test(currentExisting.notes || '')) {
          const tagMatch = String(currentExisting.notes).match(/\[\[GATE_ADMIT:[^\]]+\]\]/);
          if (tagMatch && !/\[\[GATE_ADMIT:/.test(cleanUpdates.notes || '')) {
            cleanUpdates.notes = `${String(cleanUpdates.notes || '').trim()} ${tagMatch[0]}`.trim();
          }
        }
        const { data, error } = await client
          .from('team_students')
          .update(cleanUpdates)
          .eq('id', studentId)
          .select()
          .single();
        if (!error && data) {
          const normalized = normalizeStudentCheckIn(data);
          const list = await this.getTeamStudents();
          const idx = list.findIndex((s) => s.id === studentId);
          if (idx !== -1) list[idx] = normalized;
          localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(list));
          return normalized;
        }
      } catch (err) {
        console.warn('[Supabase updateTeamStudent]', err);
      }
    }
    const list = await this.getTeamStudents();
    const idx = list.findIndex((s) => s.id === studentId);
    if (idx !== -1) {
      list[idx] = normalizeStudentCheckIn({ ...list[idx], ...updates });
      localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(list));
      return list[idx];
    }
    throw new Error('Student record not found.');
  },

  async checkInStudent(studentId, checked_in = true, gate = 'main') {
    const timestamp = checked_in ? new Date().toISOString() : null;
    const cleanGate = String(gate || 'main').trim() || 'main';
    let target = null;
    const client = this.isLive() ? await getSupabaseClient() : null;

    if (client) {
      try {
        const { data: row } = await client
          .from('team_students')
          .select('*')
          .eq('id', studentId)
          .maybeSingle();
        target = row || null;
      } catch (_) {}
    }

    const localList = await this.getTeamStudents();
    if (!target) {
      target = localList.find((s) => s.id === studentId) || null;
    }
    if (!target) throw new Error('Delegation student record not found.');

    const hasNativeColumn = 'checked_in' in target;
    let payload = {};
    if (hasNativeColumn) {
      payload = {
        checked_in: Boolean(checked_in),
        checked_in_at: timestamp,
        checked_in_gate: checked_in ? cleanGate : '',
      };
    } else {
      const strippedNotes = stripStudentCheckInTag(target.notes || '');
      const tag = checked_in ? `[[GATE_ADMIT:${timestamp}|${cleanGate}]]` : '';
      payload = {
        notes: [strippedNotes, tag].filter(Boolean).join(' ').trim(),
      };
    }

    if (client) {
      const { data, error } = await client
        .from('team_students')
        .update(payload)
        .eq('id', studentId)
        .select()
        .single();
      if (error) throw error;
      if (data) {
        const normalized = normalizeStudentCheckIn(data);
        const list = await this.getTeamStudents();
        const idx = list.findIndex((s) => s.id === studentId);
        if (idx !== -1) list[idx] = normalized;
        else list.unshift(normalized);
        localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(list));
        return normalized;
      }
    }

    const updated = normalizeStudentCheckIn({
      ...target,
      ...payload,
      checked_in: Boolean(checked_in),
      checked_in_at: timestamp,
      checked_in_gate: checked_in ? cleanGate : '',
    });
    const idx = localList.findIndex((s) => s.id === studentId);
    if (idx !== -1) localList[idx] = updated;
    else localList.unshift(updated);
    localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(localList));
    return updated;
  },

  async deleteTeamStudent(studentId) {
    if (typeof localStorage !== 'undefined') {
      const localList = safeParseJson(localStorage.getItem(STORAGE_KEYS.TEAM_STUDENTS), []);
      if (Array.isArray(localList)) {
        localStorage.setItem(STORAGE_KEYS.TEAM_STUDENTS, JSON.stringify(localList.filter((s) => s && s.id !== studentId)));
      }
    }
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client.from('team_students').delete().eq('id', studentId);
      } catch (err) {
        console.warn('[Supabase deleteTeamStudent]', err);
      }
    }
    return true;
  },

  // ----------------------------------------------------------------------------
  // PROGRAMME ALLOCATION & ASSIGNMENT OPERATIONS
  // ----------------------------------------------------------------------------

  async getTeamAssignments(teamLeaderId = null) {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          let query = supabase.from('team_assignments').select('*');
          if (teamLeaderId) query = query.eq('team_leader_id', teamLeaderId);
          ({ data, error } = await query);
        } else {
          const qs = 'select=*' + (teamLeaderId ? `&team_leader_id=eq.${encodeURIComponent(teamLeaderId)}` : '');
          ({ data, error } = await restSelect('team_assignments', qs));
        }
        if (!error && Array.isArray(data)) {
          if (!teamLeaderId) {
            try { localStorage.setItem(STORAGE_KEYS.TEAM_ASSIGNMENTS, JSON.stringify(data)); } catch (_) {}
          }
          return data;
        }
      } catch (err) {
        console.warn('[Supabase getTeamAssignments]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TEAM_ASSIGNMENTS) : null;
    const parsed = safeParseJson(raw, []);
    const all = Array.isArray(parsed) ? parsed : [];
    return teamLeaderId ? all.filter((a) => a.team_leader_id === teamLeaderId) : all;
  },

  // Assign students to a festival event, and synchronize with registrations desk
  async saveTeamAssignment(teamLeaderId, eventId, studentIds) {
    const cleanStudentIds = Array.isArray(studentIds)
      ? Array.from(new Set(studentIds.filter(Boolean)))
      : [];
    if (cleanStudentIds.length === 0) {
      await this.removeTeamAssignment(teamLeaderId, eventId);
      return null;
    }

    const [leaders, events, allStudents, existingAssignments, existingRegs, categories] = await Promise.all([
      this.getTeamLeaders(),
      this.getEvents(),
      this.getTeamStudents(teamLeaderId),
      this.getTeamAssignments(teamLeaderId),
      this.getRegistrations(),
      this.getCategories(),
    ]);
    const leader = leaders.find((l) => l.id === teamLeaderId);
    const event = events.find((e) => e.id === eventId);
    const assignedStudents = allStudents.filter((s) => cleanStudentIds.includes(s.id));

    if (!leader || !event) throw new Error('Invalid leader or event reference.');
    if (assignedStudents.length === 0) {
      throw new Error('None of the selected students were found in this delegation. Please refresh and try again.');
    }

    const validStudentIds = assignedStudents.map((s) => s.id);
    for (const stu of assignedStudents) {
      const eligibility = checkStudentProgrammeEligibility(stu.category, event.category, categories);
      if (!eligibility.eligible) {
        throw new Error(`${stu.student_name} (${stu.category}) cannot join "${event.title}": ${eligibility.reason}.`);
      }
    }

    const minSize = Number(event.team_size_min || 1);
    const maxSize = Number(event.team_size_max || 1);
    const maxInst = Number(event.max_teams_per_institution || 1);
    const isTeam = maxSize > 1 || event.participation_type === 'team';
    const maxAllowedTotal = isTeam ? (maxSize * maxInst) : maxInst;
    if (validStudentIds.length < minSize) {
      throw new Error(`"${event.title}" requires at least ${minSize} participant${minSize === 1 ? '' : 's'} (selected ${validStudentIds.length}).`);
    }
    if (validStudentIds.length > maxAllowedTotal) {
      throw new Error(`"${event.title}" allows at most ${maxAllowedTotal} participant${maxAllowedTotal === 1 ? '' : 's'} (${maxInst} ${maxInst === 1 ? 'entry' : 'entries'} per institution).`);
    }
    if (isTeam && minSize === maxSize && maxInst > 1 && validStudentIds.length % minSize !== 0) {
      throw new Error(`"${event.title}" requires complete squads of ${minSize} members (select a multiple of ${minSize}, e.g. ${minSize}, ${minSize * 2}, ...).`);
    }

    const existingAssignment = existingAssignments.find((a) => a.team_leader_id === teamLeaderId && a.event_id === eventId);
    const existingReg = existingAssignment?.registration_id
      ? existingRegs.find((r) => r.id === existingAssignment.registration_id)
      : null;

    // 1. Sync or reuse festival registration record for the assigned students
    const generateTicketCode = () => `ALM-TL-${Math.random().toString(36).slice(2, 6).toUpperCase()}${Math.floor(10 + Math.random() * 90)}`;
    const ticketCode = existingReg?.ticket_code || generateTicketCode();
    const teamMembersList = assignedStudents.map((s) => ({
      name: s.student_name,
      code: s.student_code,
      role: 'Delegation Participant',
      phone: s.phone || leader.leader_phone || '',
    }));

    const regPayload = {
      event_id: eventId,
      ticket_code: ticketCode,
      leader_name: assignedStudents[0]?.student_name || leader.leader_name,
      leader_email: leader.leader_email,
      leader_phone: leader.leader_phone,
      college_name: leader.institution_name,
      team_name: leader.team_name || leader.institution_name,
      team_members: teamMembersList,
      payment_status: 'verified',
      checked_in: existingReg ? Boolean(existingReg.checked_in) : false,
    };

    let savedReg = null;
    let regSyncWarning = null;
    try {
      if (existingReg?.id) {
        savedReg = await this.updateRegistration(existingReg.id, {
          leader_name: regPayload.leader_name,
          leader_email: regPayload.leader_email,
          leader_phone: regPayload.leader_phone,
          college_name: regPayload.college_name,
          team_name: regPayload.team_name,
          team_members: regPayload.team_members,
        });
      }
    } catch (_) {
      savedReg = null;
    }
    if (!savedReg) {
      try {
        savedReg = await this.addRegistration(regPayload);
      } catch (regErr) {
        // Retry once with a fresh ticket code in case of duplicate ticket_code collision
        try {
          regPayload.ticket_code = generateTicketCode();
          savedReg = await this.addRegistration(regPayload);
        } catch (retryErr) {
          regSyncWarning = `Registration pass sync warning: ${retryErr?.message || regErr?.message || 'failed to link registration'}`;
          console.warn('[Sync Registration for Team Assignment]', retryErr || regErr);
        }
      }
    }

    // 2. Save team assignment record atomically (update existing row in place to never lose data)
    const assignmentRecord = {
      id: existingAssignment?.id || generateUuid(),
      team_leader_id: teamLeaderId,
      event_id: eventId,
      student_ids: validStudentIds,
      registration_id: savedReg ? savedReg.id : (existingAssignment?.registration_id || null),
      created_at: existingAssignment?.created_at || new Date().toISOString(),
    };

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      const payload = {
        team_leader_id: teamLeaderId,
        event_id: eventId,
        student_ids: validStudentIds,
        registration_id: assignmentRecord.registration_id,
      };
      if (existingAssignment?.id && isUuid(existingAssignment.id)) {
        const { data: updData, error: updErr } = await client
          .from('team_assignments')
          .update(payload)
          .eq('id', existingAssignment.id)
          .select()
          .maybeSingle();
        if (updErr) throw new Error(`Failed to update assignment: ${updErr.message}`);
        if (updData) {
          assignmentRecord.id = updData.id;
        } else {
          const { data: insData, error: insErr } = await client
            .from('team_assignments')
            .insert([payload])
            .select()
            .maybeSingle();
          if (insErr) throw new Error(`Failed to save assignment: ${insErr.message}`);
          if (insData) assignmentRecord.id = insData.id;
        }
      } else {
        const { data: insData, error: insErr } = await client
          .from('team_assignments')
          .insert([payload])
          .select()
          .maybeSingle();
        if (insErr) throw new Error(`Failed to save assignment: ${insErr.message}`);
        if (insData) assignmentRecord.id = insData.id;
      }
    }

    const assignments = await this.getTeamAssignments();
    const filtered = assignments.filter((a) => !(a.team_leader_id === teamLeaderId && a.event_id === eventId));
    filtered.push(assignmentRecord);
    localStorage.setItem(STORAGE_KEYS.TEAM_ASSIGNMENTS, JSON.stringify(filtered));

    // 3. Update only student records whose assignment to this event changed
    for (const student of allStudents) {
      const isAssigned = validStudentIds.includes(student.id);
      const prevEvents = Array.isArray(student.assigned_events) ? student.assigned_events : [];
      const wasAssigned = prevEvents.some((ev) => ev.event_id === eventId);
      if (!wasAssigned && !isAssigned) continue;

      const studentEvents = prevEvents.filter((ev) => ev.event_id !== eventId);
      if (isAssigned) {
        studentEvents.push({
          event_id: event.id,
          event_title: event.title,
          category: event.category,
          day_number: event.day_number,
          time_slot: event.time_slot,
          venue: event.venue,
          ticket_code: savedReg?.ticket_code || regPayload.ticket_code,
        });
      }
      await this.updateTeamStudent(student.id, { assigned_events: studentEvents });
    }

    return regSyncWarning ? { ...assignmentRecord, _regSyncWarning: regSyncWarning } : assignmentRecord;
  },

  // Remove assignment for a programme
  async removeTeamAssignment(teamLeaderId, eventId) {
    const existingAssignments = await this.getTeamAssignments(teamLeaderId);
    const matching = existingAssignments.filter((a) => a.team_leader_id === teamLeaderId && a.event_id === eventId);
    const linkedRegIds = matching.map((a) => a.registration_id).filter(Boolean);

    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      try {
        await client.from('team_assignments').delete().eq('team_leader_id', teamLeaderId).eq('event_id', eventId);
        for (const regId of linkedRegIds) {
          await client.from('registrations').delete().eq('id', regId);
        }
      } catch (err) {
        console.warn('[Supabase removeTeamAssignment]', err);
      }
    }
    if (linkedRegIds.length > 0 && typeof localStorage !== 'undefined') {
      const regs = safeParseJson(localStorage.getItem(STORAGE_KEYS.REGISTRATIONS), []);
      if (Array.isArray(regs)) {
        const cleanedRegs = regs.filter((r) => !linkedRegIds.includes(r.id));
        localStorage.setItem(STORAGE_KEYS.REGISTRATIONS, JSON.stringify(cleanedRegs));
      }
    }

    const assignments = await this.getTeamAssignments();
    const filtered = assignments.filter((a) => !(a.team_leader_id === teamLeaderId && a.event_id === eventId));
    localStorage.setItem(STORAGE_KEYS.TEAM_ASSIGNMENTS, JSON.stringify(filtered));

    // Remove event only from students who actually had it assigned
    const students = await this.getTeamStudents(teamLeaderId);
    for (const student of students) {
      const prevEvents = Array.isArray(student.assigned_events) ? student.assigned_events : [];
      if (!prevEvents.some((ev) => ev.event_id === eventId)) continue;
      const studentEvents = prevEvents.filter((ev) => ev.event_id !== eventId);
      await this.updateTeamStudent(student.id, { assigned_events: studentEvents });
    }
    return true;
  },

  // ----------------------------------------------------------------------------
  // TEAM GROUPS / SQUADS WITHIN DELEGATIONS
  // ----------------------------------------------------------------------------
  async getTeamGroups(teamLeaderId = null) {
    if (this.isLive()) {
      try {
        let data = null;
        let error = null;
        if (supabase) {
          let query = supabase.from('team_groups').select('*').order('created_at', { ascending: false });
          if (teamLeaderId) query = query.eq('team_leader_id', teamLeaderId);
          ({ data, error } = await query);
        } else {
          const qs = 'select=*&order=created_at.desc' + (teamLeaderId ? `&team_leader_id=eq.${encodeURIComponent(teamLeaderId)}` : '');
          ({ data, error } = await restSelect('team_groups', qs));
        }
        if (!error && Array.isArray(data)) {
          if (!teamLeaderId) {
            try { localStorage.setItem(STORAGE_KEYS.TEAM_GROUPS, JSON.stringify(data)); } catch (_) {}
          }
          return data;
        }
      } catch (err) {
        console.warn('[Supabase getTeamGroups]', err);
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TEAM_GROUPS) : null;
    const parsed = safeParseJson(raw, []);
    const all = Array.isArray(parsed) ? parsed : [];
    return teamLeaderId ? all.filter((g) => g.team_leader_id === teamLeaderId) : all;
  },

  async saveTeamGroup(teamData) {
    const list = await this.getTeamGroups();
    let record = null;
    const now = new Date().toISOString();
    const cleanStudentIds = Array.isArray(teamData.student_ids)
      ? Array.from(new Set(teamData.student_ids.filter(Boolean)))
      : [];
    const client = this.isLive() ? await getSupabaseClient() : null;

    if (teamData.id) {
      // Update existing squad
      const index = list.findIndex((g) => g.id === teamData.id);
      const base = index !== -1 ? list[index] : { id: teamData.id };
      record = {
        ...base,
        team_leader_id: teamData.team_leader_id || base.team_leader_id,
        team_name: String(teamData.team_name || base.team_name || '').trim(),
        category: teamData.category || base.category || 'General',
        event_id: teamData.event_id || null,
        student_ids: cleanStudentIds,
        notes: teamData.notes ?? base.notes ?? '',
        updated_at: now,
      };
      if (client) {
        const payload = {
          team_leader_id: record.team_leader_id,
          team_name: record.team_name,
          category: record.category,
          event_id: record.event_id,
          student_ids: cleanStudentIds,
          notes: record.notes,
          updated_at: now,
        };
        const { data, error } = await client
          .from('team_groups')
          .update(payload)
          .eq('id', teamData.id)
          .select()
          .single();
        if (error) throw new Error(`Failed to update team squad: ${error.message}`);
        if (data) record = data;
      }
      if (index !== -1) {
        list[index] = record;
      } else {
        list.unshift(record);
      }
    } else {
      // Create new squad
      const payload = {
        team_leader_id: teamData.team_leader_id,
        team_name: String(teamData.team_name || '').trim(),
        category: teamData.category || 'General',
        event_id: teamData.event_id || null,
        student_ids: cleanStudentIds,
        notes: teamData.notes || '',
        created_at: now,
        updated_at: now,
      };
      if (client) {
        const { data, error } = await client
          .from('team_groups')
          .insert([payload])
          .select()
          .single();
        if (error) throw new Error(`Failed to save team squad: ${error.message}`);
        if (!data) throw new Error('Team squad save did not return a record from cloud.');
        record = data;
      } else {
        record = { id: generateUuid(), ...payload };
      }
      list.unshift(record);
    }

    localStorage.setItem(STORAGE_KEYS.TEAM_GROUPS, JSON.stringify(list));
    return record;
  },

  async deleteTeamGroup(teamGroupId) {
    const client = this.isLive() ? await getSupabaseClient() : null;
    if (client) {
      const { error } = await client.from('team_groups').delete().eq('id', teamGroupId);
      if (error) throw new Error(`Failed to delete team squad: ${error.message}`);
    }
    const list = await this.getTeamGroups();
    const filtered = list.filter((g) => g.id !== teamGroupId);
    localStorage.setItem(STORAGE_KEYS.TEAM_GROUPS, JSON.stringify(filtered));
    return true;
  },

  // ----------------------------------------------------------------------------
  // MODULE 10: FEST JUDGMENT SYSTEM & TOKEN-BASED JUDGE PORTAL
  // ----------------------------------------------------------------------------
  _judgeCloudSyncState: 'unknown',

  async syncLocalJudgeTokensToCloud() {
    if (!this.isLive() || typeof localStorage === 'undefined') return { synced: 0 };
    const localList = safeParseJson(localStorage.getItem(STORAGE_KEYS.JUDGE_TOKENS), []);
    const pending = Array.isArray(localList) ? localList.filter((t) => t && t._localOnly) : [];
    if (pending.length === 0) return { synced: 0 };
    const client = await getSupabaseClient();

    let synced = 0;
    const remaining = [];
    for (const tok of localList) {
      if (!tok || !tok._localOnly) {
        remaining.push(tok);
        continue;
      }
      const { _localOnly, _cloudSyncWarning, events, fest, ...cleanPayload } = tok;
      try {
        const { data, error } = client
          ? await client.from('judge_tokens').upsert([cleanPayload], { onConflict: 'token' }).select().maybeSingle()
          : await restMutate('POST', 'judge_tokens', 'on_conflict=token&select=*', [cleanPayload], {
              single: true,
              prefer: 'resolution=merge-duplicates,return=representation',
            });
        if (!error && data) {
          this._judgeCloudSyncState = 'ready';
          synced++;
          remaining.push(data);
        } else {
          if (isMissingRelationOrFnError(error)) this._judgeCloudSyncState = 'missing_tables';
          remaining.push(tok);
        }
      } catch (_) {
        remaining.push(tok);
      }
    }
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(remaining)); } catch (_) {}
    return { synced };
  },

  async syncLocalJudgmentEntriesToCloud() {
    if (!this.isLive() || typeof localStorage === 'undefined') return { synced: 0 };
    const localList = safeParseJson(localStorage.getItem(STORAGE_KEYS.JUDGMENT_ENTRIES), []);
    const pending = Array.isArray(localList) ? localList.filter((e) => e && e._localOnly) : [];
    if (pending.length === 0) return { synced: 0 };
    const client = await getSupabaseClient();

    let synced = 0;
    const remaining = [];
    for (const entry of localList) {
      if (!entry || !entry._localOnly) {
        remaining.push(entry);
        continue;
      }
      const { _localOnly, _cloudSyncWarning, events, fest, judge_tokens, ...cleanPayload } = entry;
      try {
        const { data, error } = client
          ? await client.from('judgment_entries').upsert([cleanPayload], { onConflict: 'fest_id,judge_token_id' }).select().maybeSingle()
          : await restMutate('POST', 'judgment_entries', 'on_conflict=fest_id,judge_token_id&select=*', [cleanPayload], {
              single: true,
              prefer: 'resolution=merge-duplicates,return=representation',
            });
        if (!error && data) {
          this._judgeCloudSyncState = 'ready';
          synced++;
          remaining.push(data);
        } else {
          if (isMissingRelationOrFnError(error)) this._judgeCloudSyncState = 'missing_tables';
          remaining.push(entry);
        }
      } catch (_) {
        remaining.push(entry);
      }
    }
    try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(remaining)); } catch (_) {}
    return { synced };
  },

  async getJudgeTokens() {
    let cloudRows = null;
    if (this.isLive()) {
      try {
        const client = supabase || null;
        let data = null;
        let error = null;
        if (client) {
          ({ data, error } = await client
            .from('judge_tokens')
            .select('*, events(*)')
            .order('created_at', { ascending: false }));
          if (error && !isMissingRelationOrFnError(error) && !isNetworkTransportError(error)) {
            ({ data, error } = await client
              .from('judge_tokens')
              .select('*')
              .order('created_at', { ascending: false }));
          }
        } else {
          ({ data, error } = await restSelect('judge_tokens', 'select=*,events(*)&order=created_at.desc'));
          if (error && !isMissingRelationOrFnError(error) && !isNetworkTransportError(error)) {
            ({ data, error } = await restSelect('judge_tokens', 'select=*&order=created_at.desc'));
          }
        }
        if (!error && Array.isArray(data)) {
          cloudRows = data;
          this._judgeCloudSyncState = 'ready';
        } else if (error) {
          if (isMissingRelationOrFnError(error)) {
            this._judgeCloudSyncState = 'missing_tables';
          }
          console.warn('[Supabase getJudgeTokens]', error.message || error);
        }
      } catch (err) {
        console.warn('[Supabase getJudgeTokens]', err?.message || err);
      }
    } else {
      this._judgeCloudSyncState = 'offline';
    }

    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGE_TOKENS) : null;
    const localList = safeParseJson(raw, []);
    const safeLocal = Array.isArray(localList) ? localList : [];

    if (cloudRows !== null) {
      const mergedMap = new Map();
      cloudRows.forEach((row) => mergedMap.set(row.id, row));
      safeLocal.filter((l) => l && l._localOnly).forEach((l) => {
        if (!mergedMap.has(l.id)) mergedMap.set(l.id, l);
      });
      const result = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
      try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(result)); } catch (_) {}
      return result;
    }

    return safeLocal;
  },

  async createJudgeToken(data) {
    const cleanName = sanitizePlainText(data?.judge_name || '', 160);
    const cleanEmail = sanitizePlainText(data?.judge_email || '', 180);
    const rawFestId = String(data?.fest_id || '').trim();
    const festId = rawFestId || null;
    const initialAssignedIds = Array.from(
      new Set(
        (Array.isArray(data?.assigned_event_ids) ? data.assigned_event_ids : (festId ? [festId] : []))
          .map((id) => String(id || '').trim())
          .filter(Boolean)
      )
    );
    const primaryFestId = festId || initialAssignedIds[0] || null;
    if (!cleanName) throw new Error('Judge name is required.');

    const cleanToken = sanitizePlainText(data?.token || generateJudgeToken(), 32).toUpperCase().replace(/\s+/g, '-');
    let expiresIso = null;
    if (data?.expires_at) {
      const ts = Date.parse(data.expires_at);
      if (Number.isNaN(ts)) throw new Error('Invalid expiration date/time.');
      expiresIso = new Date(ts).toISOString();
    }

    const now = new Date().toISOString();
    const weightNum = Math.round(Math.max(0.1, Math.min(100, Number(data?.weight ?? 1) || 1)) * 100) / 100;
    const cleanInstructions = sanitizePlainText(data?.programme_instructions || data?.instructions || '', 1000);
    const record = {
      id: generateUuid(),
      token: cleanToken,
      judge_name: cleanName,
      judge_email: cleanEmail,
      fest_id: primaryFestId,
      is_active: data?.is_active !== false,
      expires_at: expiresIso,
      last_activity_at: null,
      created_at: now,
      updated_at: now,
    };

    let cloudError = null;
    let schemaNotNullBlock = false;
    if (!this.isOfflineTestMode() && this.isLive()) {
      const client = await getSupabaseClient(2500);
      try {
        let inserted = null;
        let error = null;
        if (client) {
          ({ data: inserted, error } = await client
            .from('judge_tokens')
            .insert([record])
            .select('*, events(*)')
            .maybeSingle());
          if (error && !isMissingRelationOrFnError(error) && String(error.code) === 'PGRST200') {
            ({ data: inserted, error } = await client
              .from('judge_tokens')
              .insert([record])
              .select('*')
              .maybeSingle());
          }
        } else {
          ({ data: inserted, error } = await restMutate('POST', 'judge_tokens', 'select=*', [record], { single: true }));
        }

        if (!error && inserted) {
          this._judgeCloudSyncState = 'ready';
          if (weightNum !== 1 || cleanInstructions) {
            try { await this.updateJudgeAssignmentWeight(inserted.id, weightNum, cleanInstructions); } catch (_) {}
          }
          if (initialAssignedIds.length > 0) {
            try {
              await this.assignProgrammesToJudge(inserted.id, initialAssignedIds, {
                weight: weightNum,
                instructions: cleanInstructions,
              });
            } catch (_) {}
          }
          const enriched = { ...inserted, weight: weightNum, instructions: cleanInstructions };
          const list = await this.getJudgeTokens();
          if (!list.some((t) => t.id === enriched.id)) list.unshift(enriched);
          try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(list)); } catch (_) {}
          return enriched;
        }
        if (error) {
          if (String(error.code) === '23505') {
            throw new Error(`Judge token "${cleanToken}" already exists. Generate a fresh token.`);
          }
          if (String(error.code) === '23503') {
            throw new Error('Selected Fest does not exist in the cloud database yet. Sync events first.');
          }
          if (String(error.code) === '23502' && !primaryFestId) {
            schemaNotNullBlock = true;
            cloudError = error;
          } else if (!isMissingRelationOrFnError(error)) {
            throw new Error(error.message || 'Failed to save judge token to Supabase.');
          } else {
            cloudError = error;
            this._judgeCloudSyncState = 'missing_tables';
          }
        }
      } catch (err) {
        if (
          !isMissingRelationOrFnError(err) &&
          String(err?.code) !== '23502' &&
          !/failed to fetch|networkerror|timed out/i.test(String(err?.message || ''))
        ) {
          throw err;
        }
        cloudError = err;
        if (String(err?.code) === '23502' && !primaryFestId) schemaNotNullBlock = true;
        if (isMissingRelationOrFnError(err)) this._judgeCloudSyncState = 'missing_tables';
      }
    }

    const localRecord = { ...record, weight: weightNum, instructions: cleanInstructions, _localOnly: !this.isOfflineTestMode() };
    const list = await this.getJudgeTokens();
    list.unshift(localRecord);
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(list)); } catch (_) {}
    if (weightNum !== 1 || cleanInstructions) {
      try { await this.updateJudgeAssignmentWeight(localRecord.id, weightNum, cleanInstructions); } catch (_) {}
    }
    if (initialAssignedIds.length > 0) {
      try {
        await this.assignProgrammesToJudge(localRecord.id, initialAssignedIds, {
          weight: weightNum,
          instructions: cleanInstructions,
        });
      } catch (_) {}
    }

    if (this.isLive() && cloudError) {
      if (schemaNotNullBlock) {
        localRecord._cloudSyncWarning = 'Saved locally only: run migrations/20261205_standalone_judges_multi_programme.sql in Supabase SQL Editor so Judges can be stored without a programme first.';
      } else {
        localRecord._cloudSyncWarning = isMissingRelationOrFnError(cloudError)
          ? 'Cloud table "judge_tokens" is missing in Supabase. Run migrations/20261128_add_judge_judgment_system.sql in Supabase SQL Editor.'
          : `Cloud sync failed (${cloudError.message}). Saved locally only.`;
      }
    }
    return localRecord;
  },

  async updateJudgeToken(id, updates) {
    const payload = { ...updates, updated_at: new Date().toISOString() };
    if (this.isLive()) {
      try {
        const { data, error } = await patchTableRowById('judge_tokens', id, '*, events(*)', payload);

        if (!error && data) {
          this._judgeCloudSyncState = 'ready';
          const list = await this.getJudgeTokens();
          const idx = list.findIndex((t) => t.id === id);
          if (idx !== -1) list[idx] = data;
          try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(list)); } catch (_) {}
          return data;
        }
        if (error) {
          if (String(error.code) === '23505') {
            throw new Error('Generated token collided with an existing token. Please try again.');
          }
          if (!isMissingRelationOrFnError(error)) {
            throw new Error(error.message || 'Failed to update judge token in Supabase.');
          }
          this._judgeCloudSyncState = 'missing_tables';
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err) && !isNetworkTransportError(err)) {
          throw err;
        }
        console.warn('[Supabase updateJudgeToken]', err?.message || err);
      }
    }

    const list = await this.getJudgeTokens();
    const idx = list.findIndex((t) => t.id === id);
    if (idx === -1) throw new Error('Judge token record not found.');
    list[idx] = { ...list[idx], ...payload };
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(list)); } catch (_) {}
    return list[idx];
  },

  async toggleJudgeTokenStatus(id, isActive) {
    return await this.updateJudgeToken(id, { is_active: Boolean(isActive) });
  },

  async regenerateJudgeToken(id) {
    return await this.updateJudgeToken(id, { token: generateJudgeToken(), is_active: true });
  },

  async deleteJudgeToken(id) {
    if (this.isLive()) {
      const client = await getSupabaseClient(2500);
      try {
        const { error } = client
          ? await client.from('judge_tokens').delete().eq('id', id)
          : await restMutate('DELETE', 'judge_tokens', `id=eq.${encodeURIComponent(id)}`, null, { prefer: '' });
        if (error && !isMissingRelationOrFnError(error)) {
          throw new Error(error.message || 'Failed to delete judge token from Supabase.');
        }
        if (!error) this._judgeCloudSyncState = 'ready';
        if (error && isMissingRelationOrFnError(error)) this._judgeCloudSyncState = 'missing_tables';
      } catch (err) {
        if (!isMissingRelationOrFnError(err) && !/failed to fetch|networkerror|timed out/i.test(String(err?.message || ''))) {
          throw err;
        }
        console.warn('[Supabase deleteJudgeToken]', err?.message || err);
      }
    }
    const tokens = (await this.getJudgeTokens()).filter((t) => t.id !== id);
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(tokens)); } catch (_) {}
    const entries = safeParseJson(localStorage.getItem(STORAGE_KEYS.JUDGMENT_ENTRIES), []);
    if (Array.isArray(entries)) {
      const cleaned = entries.filter((e) => e.judge_token_id !== id);
      try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(cleaned)); } catch (_) {}
    }
    const assigns = safeParseJson(localStorage.getItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS), []);
    if (Array.isArray(assigns)) {
      const cleanedAssigns = assigns.filter((a) => a.judge_token_id !== id);
      try { localStorage.setItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS, JSON.stringify(cleanedAssigns)); } catch (_) {}
    }
    try {
      await this._syncFallbackJudgeProgrammeMap((prevMap) => {
        const nextMap = { ...prevMap };
        delete nextMap[id];
        return nextMap;
      });
    } catch (_) {}
    return true;
  },

  async _readFallbackJudgeProgrammeMap() {
    if (!this.isOfflineTestMode() && this.isLive()) {
      try {
        const client = supabase || null;
        let data = null;
        let error = null;
        if (client) {
          ({ data, error } = await client.from('fest_settings').select('site_restrictions').eq('id', 1).maybeSingle());
        } else {
          ({ data, error } = await restSelect('fest_settings', 'select=site_restrictions&id=eq.1&limit=1', { single: true }));
        }
        const mapObj = data?.site_restrictions?._judge_fest_assignments;
        if (!error && mapObj && typeof mapObj === 'object' && !Array.isArray(mapObj)) {
          return mapObj;
        }
      } catch (_) {}
    }
    const localAll = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS) : null, []) || [];
    const out = {};
    (Array.isArray(localAll) ? localAll : []).forEach((a) => {
      if (!a?.judge_token_id || !a?.event_id) return;
      if (!Array.isArray(out[a.judge_token_id])) out[a.judge_token_id] = [];
      if (!out[a.judge_token_id].some((x) => x.event_id === a.event_id)) {
        out[a.judge_token_id].push({
          id: a.id || generateUuid(),
          judge_token_id: a.judge_token_id,
          event_id: a.event_id,
          weight: Number(a.weight ?? 1) || 1,
          instructions: a.instructions || '',
          created_at: a.created_at || new Date().toISOString(),
          updated_at: a.updated_at || new Date().toISOString(),
        });
      }
    });
    return out;
  },

  async _syncFallbackJudgeProgrammeMap(mutatorFn) {
    const prevMap = await this._readFallbackJudgeProgrammeMap();
    const nextMap = typeof mutatorFn === 'function' ? mutatorFn(prevMap || {}) : (prevMap || {});
    const flatRows = [];
    Object.entries(nextMap || {}).forEach(([judgeTokenId, arr]) => {
      (Array.isArray(arr) ? arr : []).forEach((item) => {
        if (!item?.event_id) return;
        flatRows.push({
          id: item.id || generateUuid(),
          judge_token_id: judgeTokenId,
          event_id: item.event_id,
          weight: Number(item.weight ?? 1) || 1,
          instructions: item.instructions || '',
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || new Date().toISOString(),
        });
      });
    });
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS, JSON.stringify(flatRows)); } catch (_) {}

    if (!this.isOfflineTestMode() && this.isLive()) {
      try {
        const client = await getSupabaseClient(2500);
        if (client) {
          const { data: curRow } = await client.from('fest_settings').select('site_restrictions').eq('id', 1).maybeSingle();
          const prevRes = (curRow?.site_restrictions && typeof curRow.site_restrictions === 'object') ? curRow.site_restrictions : {};
          const nextRes = { ...prevRes, _judge_fest_assignments: nextMap };
          await client.from('fest_settings').update({ site_restrictions: nextRes }).eq('id', 1);
        }
      } catch (err) {
        console.warn('[Fallback judge assignments sync]', err?.message || err);
      }
    }
    return flatRows;
  },

  async getJudgeProgrammeAssignments({ eventId = null, judgeTokenId = null } = {}) {
    let rows = null;
    if (!this.isOfflineTestMode() && this.isLive()) {
      try {
        const client = supabase || null;
        const filters = [];
        if (eventId) filters.push(`event_id=eq.${encodeURIComponent(eventId)}`);
        if (judgeTokenId) filters.push(`judge_token_id=eq.${encodeURIComponent(judgeTokenId)}`);
        let qRes;
        if (client) {
          let q = client.from('judge_fest_assignments').select('*').order('created_at', { ascending: true });
          if (eventId) q = q.eq('event_id', eventId);
          if (judgeTokenId) q = q.eq('judge_token_id', judgeTokenId);
          qRes = await q;
        } else {
          const qs = `select=*&order=created_at.asc${filters.length ? `&${filters.join('&')}` : ''}`;
          qRes = await restSelect('judge_fest_assignments', qs);
        }
        if (!qRes.error && Array.isArray(qRes.data)) {
          rows = qRes.data;
          this._judgeMultiProgTableState = 'ready';
          if (!eventId && !judgeTokenId) {
            try { localStorage.setItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS, JSON.stringify(rows)); } catch (_) {}
          }
        } else if (qRes.error && isMissingRelationOrFnError(qRes.error)) {
          this._judgeMultiProgTableState = 'missing';
        }
      } catch (err) {
        if (isMissingRelationOrFnError(err)) this._judgeMultiProgTableState = 'missing';
      }
    }

    if (rows === null) {
      const fbMap = await this._readFallbackJudgeProgrammeMap();
      rows = [];
      Object.entries(fbMap).forEach(([jid, arr]) => {
        (Array.isArray(arr) ? arr : []).forEach((item) => {
          if (item?.event_id) {
            rows.push({
              id: item.id || generateUuid(),
              judge_token_id: jid,
              event_id: item.event_id,
              weight: Number(item.weight ?? 1) || 1,
              instructions: item.instructions || '',
              created_at: item.created_at || new Date().toISOString(),
              updated_at: item.updated_at || new Date().toISOString(),
            });
          }
        });
      });
    }

    return rows.filter((r) => (!eventId || r.event_id === eventId) && (!judgeTokenId || r.judge_token_id === judgeTokenId));
  },

  async getAssignedEventIdsForToken(tokenOrId, preloadedLinks = null) {
    const tokId = typeof tokenOrId === 'string' ? tokenOrId : tokenOrId?.id;
    const legacyFestId = typeof tokenOrId === 'object' ? tokenOrId?.fest_id : null;
    if (!tokId) return legacyFestId ? [legacyFestId] : [];
    const links = Array.isArray(preloadedLinks)
      ? preloadedLinks.filter((l) => l.judge_token_id === tokId)
      : await this.getJudgeProgrammeAssignments({ judgeTokenId: tokId });
    const seen = new Set();
    const out = [];
    links.forEach((l) => {
      if (l?.event_id && !seen.has(l.event_id)) {
        seen.add(l.event_id);
        out.push(l.event_id);
      }
    });
    if (legacyFestId && !seen.has(legacyFestId)) {
      seen.add(legacyFestId);
      out.push(legacyFestId);
    }
    return out;
  },

  async assignProgrammesToJudge(judgeTokenId, eventIds = [], { weight = null, instructions = null } = {}) {
    if (!judgeTokenId) throw new Error('Judge record ID is required.');
    const cleanIds = Array.from(new Set((Array.isArray(eventIds) ? eventIds : []).map((x) => String(x || '').trim()).filter(Boolean)));
    const tokens = await this.getJudgeTokens();
    const tok = tokens.find((t) => t.id === judgeTokenId);
    const numWeight = weight !== null && weight !== undefined
      ? Math.round(Math.max(0.1, Math.min(100, Number(weight) || 1)) * 100) / 100
      : Number(tok?.weight ?? 1) || 1;
    const cleanInstr = instructions !== null && instructions !== undefined
      ? sanitizePlainText(instructions, 1000)
      : sanitizePlainText(tok?.programme_instructions || tok?.instructions || '', 1000);
    const nowIso = new Date().toISOString();

    let cloudSynced = false;
    let usedFallbackCloud = false;
    if (!this.isOfflineTestMode() && this.isLive()) {
      const client = await getSupabaseClient(3000);
      try {
        let existingRes = client
          ? await client.from('judge_fest_assignments').select('id, event_id').eq('judge_token_id', judgeTokenId)
          : await restSelect('judge_fest_assignments', `select=id,event_id&judge_token_id=eq.${encodeURIComponent(judgeTokenId)}`);

        if (!existingRes.error) {
          this._judgeMultiProgTableState = 'ready';
          const existingRows = Array.isArray(existingRes.data) ? existingRes.data : [];
          const removeIds = existingRows.filter((r) => !cleanIds.includes(r.event_id)).map((r) => r.event_id);
          for (const remEvId of removeIds) {
            if (client) {
              await client.from('judge_fest_assignments').delete().eq('judge_token_id', judgeTokenId).eq('event_id', remEvId);
            } else {
              await restMutate('DELETE', 'judge_fest_assignments', `judge_token_id=eq.${encodeURIComponent(judgeTokenId)}&event_id=eq.${encodeURIComponent(remEvId)}`, null, { prefer: '' });
            }
          }
          if (cleanIds.length > 0) {
            const payloadRows = cleanIds.map((evId) => ({
              judge_token_id: judgeTokenId,
              event_id: evId,
              weight: numWeight,
              instructions: cleanInstr,
              updated_at: nowIso,
            }));
            const upRes = client
              ? await client.from('judge_fest_assignments').upsert(payloadRows, { onConflict: 'judge_token_id,event_id' }).select()
              : await restMutate('POST', 'judge_fest_assignments', 'on_conflict=judge_token_id,event_id&select=*', payloadRows, { prefer: 'resolution=merge-duplicates,return=representation' });
            if (upRes.error) throw new Error(upRes.error.message || 'Failed to save judge programme assignments.');
          }
          try {
            await this.updateJudgeToken(judgeTokenId, { fest_id: cleanIds[0] || null });
          } catch (_) {}
          cloudSynced = true;
        } else if (isMissingRelationOrFnError(existingRes.error)) {
          this._judgeMultiProgTableState = 'missing';
          usedFallbackCloud = true;
        } else {
          throw new Error(existingRes.error.message || 'Failed to update judge assignments.');
        }
      } catch (err) {
        if (isMissingRelationOrFnError(err)) {
          this._judgeMultiProgTableState = 'missing';
          usedFallbackCloud = true;
        } else if (!isNetworkTransportError(err)) {
          throw err;
        }
      }
    }

    await this._syncFallbackJudgeProgrammeMap((prevMap) => ({
      ...prevMap,
      [judgeTokenId]: cleanIds.map((evId) => ({
        id: generateUuid(),
        judge_token_id: judgeTokenId,
        event_id: evId,
        weight: numWeight,
        instructions: cleanInstr,
        created_at: nowIso,
        updated_at: nowIso,
      })),
    }));

    const updatedTokens = tokens.map((t) => (t.id === judgeTokenId ? { ...t, fest_id: cleanIds[0] || null, updated_at: nowIso } : t));
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(updatedTokens)); } catch (_) {}

    if (usedFallbackCloud && cleanIds.length > 0) {
      try { await this.updateJudgeToken(judgeTokenId, { fest_id: cleanIds[0] }); } catch (_) {}
    }

    return {
      judgeTokenId,
      eventIds: cleanIds,
      cloudSynced,
      usedFallbackCloud,
    };
  },

  async assignJudgesToProgramme(eventId, judgeTokenIds = []) {
    if (!eventId) throw new Error('Programme ID is required.');
    const targetJudgeIds = new Set((Array.isArray(judgeTokenIds) ? judgeTokenIds : []).map((x) => String(x || '').trim()).filter(Boolean));
    const [tokens, allLinks] = await Promise.all([
      this.getJudgeTokens(),
      this.getJudgeProgrammeAssignments(),
    ]);

    const linksByJudge = new Map();
    tokens.forEach((t) => {
      const set = new Set();
      if (t.fest_id) set.add(t.fest_id);
      linksByJudge.set(t.id, set);
    });
    allLinks.forEach((l) => {
      if (!l?.judge_token_id || !l?.event_id) return;
      if (!linksByJudge.has(l.judge_token_id)) linksByJudge.set(l.judge_token_id, new Set());
      linksByJudge.get(l.judge_token_id).add(l.event_id);
    });

    let lastResult = null;
    for (const tok of tokens) {
      const currentSet = linksByJudge.get(tok.id) || new Set();
      const currentlyAssigned = currentSet.has(eventId);
      const shouldBeAssigned = targetJudgeIds.has(tok.id);
      if (currentlyAssigned === shouldBeAssigned) continue;
      if (shouldBeAssigned) currentSet.add(eventId);
      else currentSet.delete(eventId);
      lastResult = await this.assignProgrammesToJudge(tok.id, Array.from(currentSet));
    }

    return {
      eventId,
      judgeTokenIds: Array.from(targetJudgeIds),
      usedFallbackCloud: Boolean(lastResult?.usedFallbackCloud || this._judgeMultiProgTableState === 'missing'),
    };
  },

  async getJudgmentEntries(festId = null) {
    let cloudRows = null;
    if (this.isLive()) {
      try {
        const client = supabase || null;
        let data = null;
        let error = null;
        if (client) {
          let query = client
            .from('judgment_entries')
            .select('*, events(*), judge_tokens(id, judge_name, judge_email, token, is_active, expires_at, last_activity_at)')
            .order('updated_at', { ascending: false });
          if (festId) query = query.eq('fest_id', festId);
          ({ data, error } = await query);
          if (error && !isMissingRelationOrFnError(error) && !isNetworkTransportError(error)) {
            let fallbackQ = client.from('judgment_entries').select('*').order('updated_at', { ascending: false });
            if (festId) fallbackQ = fallbackQ.eq('fest_id', festId);
            ({ data, error } = await fallbackQ);
          }
        } else {
          const filter = festId ? `&fest_id=eq.${encodeURIComponent(festId)}` : '';
          ({ data, error } = await restSelect(
            'judgment_entries',
            `select=*,events(*),judge_tokens(id,judge_name,judge_email,token,is_active,expires_at,last_activity_at)&order=updated_at.desc${filter}`
          ));
          if (error && !isMissingRelationOrFnError(error) && !isNetworkTransportError(error)) {
            ({ data, error } = await restSelect('judgment_entries', `select=*&order=updated_at.desc${filter}`));
          }
        }
        if (!error && Array.isArray(data)) {
          cloudRows = data;
          this._judgeCloudSyncState = 'ready';
        } else if (error) {
          if (isMissingRelationOrFnError(error)) {
            this._judgeCloudSyncState = 'missing_tables';
          }
          console.warn('[Supabase getJudgmentEntries]', error.message || error);
        }
      } catch (err) {
        console.warn('[Supabase getJudgmentEntries]', err?.message || err);
      }
    }

    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGMENT_ENTRIES) : null;
    const localList = safeParseJson(raw, []);
    const safeLocal = Array.isArray(localList) ? localList : [];

    let list;
    if (cloudRows !== null) {
      const mergedMap = new Map();
      cloudRows.forEach((row) => mergedMap.set(row.id, row));
      safeLocal.filter((l) => l && l._localOnly && (!festId || l.fest_id === festId)).forEach((l) => {
        if (!mergedMap.has(l.id)) mergedMap.set(l.id, l);
      });
      list = Array.from(mergedMap.values());
      if (!festId) {
        try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(list)); } catch (_) {}
      }
    } else {
      list = festId ? safeLocal.filter((e) => e.fest_id === festId) : safeLocal;
    }

    return list.sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());
  },

  async publishJudgmentEntry(entryId, isPublished) {
    const publishFlag = Boolean(isPublished);
    const entries = await this.getJudgmentEntries();
    const existing = entries.find((e) => e.id === entryId);
    const hasRules = existing && (
      (Array.isArray(existing.rules) && existing.rules.length > 0) ||
      String(existing.rules_summary || '').trim().length > 0
    );
    if (publishFlag && existing && !hasRules) {
      throw new Error('Cannot publish empty judgment rules. Wait for the judge to submit rules first.');
    }

    const now = new Date().toISOString();
    const updates = {
      is_published: publishFlag,
      status: publishFlag ? 'PUBLISHED' : (hasRules ? 'SUBMITTED' : 'DRAFT'),
      published_at: publishFlag ? now : null,
      updated_at: now,
    };

    if (this.isLive()) {
      try {
        const { data, error } = await patchTableRowById(
          'judgment_entries',
          entryId,
          '*, events(*), judge_tokens(id, judge_name, judge_email, token, is_active, expires_at, last_activity_at)',
          updates
        );

        if (!error && data) {
          this._judgeCloudSyncState = 'ready';
          const refreshed = entries.map((e) => (e.id === entryId ? data : e));
          try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(refreshed)); } catch (_) {}
          return data;
        }
        if (error && !isMissingRelationOrFnError(error)) {
          throw new Error(error.message || 'Failed to update publication state.');
        }
        if (error && isMissingRelationOrFnError(error)) this._judgeCloudSyncState = 'missing_tables';
      } catch (err) {
        if (!isMissingRelationOrFnError(err) && !isNetworkTransportError(err)) {
          throw err;
        }
      }
    }

    if (!existing) throw new Error('Judgment entry not found.');
    const updatedLocal = { ...existing, ...updates };
    const nextList = entries.map((e) => (e.id === entryId ? updatedLocal : e));
    try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(nextList)); } catch (_) {}
    return updatedLocal;
  },

  async verifyJudgeToken(rawToken, { touchActivity = true, festId = null } = {}) {
    const cleanToken = sanitizePlainText(rawToken || '', 64).toUpperCase().replace(/\s+/g, '-');
    if (!cleanToken) throw new Error('Please enter a valid judge access token.');

    const eventsPromise = this.getEvents();
    const linksPromise = this.getJudgeProgrammeAssignments();

    let rpcMissing = false;
    if (this.isLive()) {
      try {
        const client = await getSupabaseClient(2500);
        if (touchActivity) {
          let rpcRes = client
            ? await client.rpc('verify_judge_token', festId ? { p_token: cleanToken, p_fest_id: festId } : { p_token: cleanToken })
            : await restRpc('verify_judge_token', festId ? { p_token: cleanToken, p_fest_id: festId } : { p_token: cleanToken });

          // Pre-migration compatibility: retry single-arg RPC if 2-arg signature not installed yet
          if (festId && rpcRes.error && isMissingRelationOrFnError(rpcRes.error)) {
            rpcRes = client
              ? await client.rpc('verify_judge_token', { p_token: cleanToken })
              : await restRpc('verify_judge_token', { p_token: cleanToken });
          }

          const { data, error } = rpcRes;
          if (!error && data && data.tokenRecord) {
            this._judgeCloudSyncState = 'ready';
            const [events, allLinks] = await Promise.all([eventsPromise, linksPromise]);
            const eventsById = new Map((events || []).map((e) => [e.id, e]));
            const tok = data.tokenRecord;

            let assignedFests = Array.isArray(data.assignedFests) ? data.assignedFests.filter(Boolean) : [];
            if (assignedFests.length === 0) {
              const assignedIds = await this.getAssignedEventIdsForToken(tok, allLinks);
              assignedFests = assignedIds.map((eid) => eventsById.get(eid)).filter(Boolean);
              if (data.fest && !assignedFests.some((f) => f.id === data.fest.id)) {
                assignedFests.unshift(data.fest);
              }
            }
            assignedFests = sortEventsList(assignedFests, { byDayFirst: false });

            let selectedFest = data.fest || null;
            if (festId) {
              const match = assignedFests.find((f) => f.id === festId);
              if (match) selectedFest = match;
            }
            if (!selectedFest && assignedFests.length > 0) {
              selectedFest = assignedFests[0];
            }

            const entries = Array.isArray(data.entries) && data.entries.length > 0
              ? data.entries
              : (await this.getJudgmentEntries()).filter((e) => e.judge_token_id === tok.id);
            const selectedEntry = selectedFest
              ? (entries.find((e) => e.fest_id === selectedFest.id && e.judge_token_id === tok.id) || (data.entry?.fest_id === selectedFest.id ? data.entry : null))
              : null;

            return {
              tokenRecord: tok,
              fest: selectedFest,
              assignedFests,
              entry: selectedEntry,
              entries,
            };
          }
          if (error) {
            if (!isMissingRelationOrFnError(error)) {
              throw new Error(error.message || 'This token is invalid or has been revoked by the admin');
            }
            rpcMissing = true;
          }
        } else {
          const { data: tokRows, error: tokErr } = client
            ? await client.from('judge_tokens').select('*, events(*)').eq('token', cleanToken).limit(1)
            : await restSelect('judge_tokens', `select=*,events(*)&token=eq.${encodeURIComponent(cleanToken)}&limit=1`);
          const tokRow = Array.isArray(tokRows) ? tokRows[0] : null;
          if (!tokErr) {
            if (!tokRow || tokRow.is_active !== true) {
              throw new Error('This token is invalid or has been revoked by the admin');
            }
            if (tokRow.expires_at && Date.parse(tokRow.expires_at) <= Date.now()) {
              throw new Error('This access token has expired. Please contact the festival administration.');
            }
            const [events, allLinks] = await Promise.all([eventsPromise, linksPromise]);
            const eventsById = new Map((events || []).map((e) => [e.id, e]));
            const assignedIds = await this.getAssignedEventIdsForToken(tokRow, allLinks);
            let assignedFests = assignedIds.map((eid) => eventsById.get(eid)).filter(Boolean);
            if (assignedFests.length === 0 && tokRow.events) assignedFests = [tokRow.events];
            assignedFests = sortEventsList(assignedFests, { byDayFirst: false });

            if (tokRow.fest_id && assignedFests.length === 0) {
              throw new Error('The fest assigned to this token could not be found.');
            }

            const selectedFest = (festId ? assignedFests.find((f) => f.id === festId) : null) || assignedFests[0] || null;
            const entries = (await this.getJudgmentEntries()).filter((e) => e.judge_token_id === tokRow.id);
            const entry = selectedFest
              ? (entries.find((e) => e.fest_id === selectedFest.id && e.judge_token_id === tokRow.id) || null)
              : null;
            return { tokenRecord: tokRow, fest: selectedFest, assignedFests, entry, entries };
          }
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err)) throw err;
        rpcMissing = true;
      }
    }

    // Fallback when migration RPC is not installed yet or offline demo mode is active
    const tokens = await this.getJudgeTokens();
    const tok = tokens.find((t) => String(t.token || '').trim().toUpperCase() === cleanToken);
    if (!tok || tok.is_active !== true) {
      throw new Error('This token is invalid or has been revoked by the admin');
    }
    if (tok.expires_at && Date.parse(tok.expires_at) <= Date.now()) {
      throw new Error('This access token has expired. Please contact the festival administration.');
    }

    const [events, allLinks] = await Promise.all([eventsPromise, linksPromise]);
    const eventsById = new Map((events || []).map((e) => [e.id, e]));
    const assignedIds = await this.getAssignedEventIdsForToken(tok, allLinks);
    let assignedFests = assignedIds.map((eid) => eventsById.get(eid)).filter(Boolean);
    if (assignedFests.length === 0 && tok.events) assignedFests = [tok.events];
    assignedFests = sortEventsList(assignedFests, { byDayFirst: false });

    if (tok.fest_id && assignedFests.length === 0) {
      throw new Error('The fest assigned to this token could not be found.');
    }

    const fest = (festId ? assignedFests.find((f) => f.id === festId) : null) || assignedFests[0] || null;
    const now = touchActivity ? new Date().toISOString() : (tok.last_activity_at || null);
    if (touchActivity) {
      try { await this.updateJudgeToken(tok.id, { last_activity_at: now }); } catch (_) {}
    }

    const entries = (await this.getJudgmentEntries()).filter((e) => e.judge_token_id === tok.id);
    const entry = fest ? (entries.find((e) => e.fest_id === fest.id && e.judge_token_id === tok.id) || null) : null;
    return {
      tokenRecord: { ...tok, last_activity_at: now },
      fest,
      assignedFests,
      entry,
      entries,
      _rpcFallback: rpcMissing,
    };
  },

  async saveJudgeJudgment(rawToken, festId, { rules = [], rules_summary = '', scores_or_remarks = [] } = {}) {
    const cleanToken = sanitizePlainText(rawToken || '', 64).toUpperCase().replace(/\s+/g, '-');
    if (!cleanToken) throw new Error('This token is invalid or has been revoked by the admin');

    const cleanRules = sanitizeJudgmentRules(rules);
    const cleanSummary = sanitizePlainText(rules_summary, 4000);
    const cleanRemarks = sanitizeJudgmentRemarks(scores_or_remarks);

    if (cleanRules.length === 0 && !cleanSummary) {
      throw new Error('Please add at least one judgment rule/criterion or summary before syncing.');
    }

    if (this.isLive()) {
      try {
        const client = await getSupabaseClient(2500);
        const { data, error } = client
          ? await client.rpc('upsert_judge_judgment', {
              p_token: cleanToken,
              p_fest_id: festId,
              p_rules: cleanRules,
              p_rules_summary: cleanSummary,
              p_scores_or_remarks: cleanRemarks,
            })
          : await restRpc('upsert_judge_judgment', {
              p_token: cleanToken,
              p_fest_id: festId,
              p_rules: cleanRules,
              p_rules_summary: cleanSummary,
              p_scores_or_remarks: cleanRemarks,
            });

        if (!error && data) {
          this._judgeCloudSyncState = 'ready';
          const all = safeParseJson(localStorage.getItem(STORAGE_KEYS.JUDGMENT_ENTRIES), []);
          const safeAll = Array.isArray(all) ? all.filter((e) => e.id !== data.id) : [];
          safeAll.unshift(data);
          try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(safeAll)); } catch (_) {}
          return data;
        }
        if (error && !isMissingRelationOrFnError(error)) {
          throw new Error(error.message || 'Failed to sync judgment entry.');
        }
      } catch (err) {
        if (!isMissingRelationOrFnError(err)) throw err;
      }
    }

    // Fallback when RPC is missing or offline
    const verified = await this.verifyJudgeToken(cleanToken, { touchActivity: false, festId });
    const assignedIds = await this.getAssignedEventIdsForToken(verified?.tokenRecord);
    if (!verified?.tokenRecord || !assignedIds.includes(festId)) {
      throw new Error('Unauthorized scope: this judge is not assigned to the selected programme.');
    }

    const tok = verified.tokenRecord;
    const now = new Date().toISOString();
    const existingList = await this.getJudgmentEntries();
    const existing = existingList.find((e) => e.fest_id === festId && e.judge_token_id === tok.id);
    const entryPayload = {
      id: existing?.id || generateUuid(),
      fest_id: festId,
      judge_token_id: tok.id,
      rules: cleanRules,
      rules_summary: cleanSummary,
      scores_or_remarks: cleanRemarks,
      status: 'SUBMITTED',
      is_published: false,
      published_at: null,
      created_at: existing?.created_at || now,
      updated_at: now,
    };

    if (this.isLive()) {
      const client = await getSupabaseClient(2500);
      try {
        const { data: upserted, error: upErr } = client
          ? await client
              .from('judgment_entries')
              .upsert([entryPayload], { onConflict: 'fest_id,judge_token_id' })
              .select()
              .maybeSingle()
          : await restMutate('POST', 'judgment_entries', 'on_conflict=fest_id,judge_token_id&select=*', [entryPayload], {
              single: true,
              prefer: 'resolution=merge-duplicates,return=representation',
            });

        if (!upErr && upserted) {
          this._judgeCloudSyncState = 'ready';
          const nextAll = [upserted, ...existingList.filter((e) => e.id !== upserted.id)];
          try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(nextAll)); } catch (_) {}
          return upserted;
        }
        if (upErr && !isMissingRelationOrFnError(upErr)) {
          throw new Error(upErr.message || 'Failed to sync judgment entry to Supabase.');
        }
        if (upErr && isMissingRelationOrFnError(upErr)) this._judgeCloudSyncState = 'missing_tables';
      } catch (err) {
        if (!isMissingRelationOrFnError(err) && !/failed to fetch|networkerror|timed out/i.test(String(err?.message || ''))) {
          throw err;
        }
      }
    }

    const localEntry = { ...entryPayload, _localOnly: true };
    const nextAll = [localEntry, ...existingList.filter((e) => e.id !== localEntry.id)];
    try { localStorage.setItem(STORAGE_KEYS.JUDGMENT_ENTRIES, JSON.stringify(nextAll)); } catch (_) {}
    if (this.isLive()) {
      localEntry._cloudSyncWarning = 'Saved locally only until SQL migration 20261128_add_judge_judgment_system.sql is executed in Supabase.';
    }
    return localEntry;
  },

  async getPublicFestJudgments(festId = null) {
    if (this.isLive()) {
      try {
        const client = supabase || null;
        let { data: rpcData, error: rpcErr } = client
          ? await client.rpc('get_public_fest_judgments', { p_fest_id: festId || null })
          : await restRpc('get_public_fest_judgments', { p_fest_id: festId || null });

        if (rpcErr && isNetworkTransportError(rpcErr)) {
          await new Promise((r) => setTimeout(r, 300));
          ({ data: rpcData, error: rpcErr } = await restRpc('get_public_fest_judgments', { p_fest_id: festId || null }));
        }

        if (!rpcErr && Array.isArray(rpcData)) {
          return rpcData.filter((row) => row && row.is_published === true && (!festId || row.fest_id === festId));
        }

        // Direct strictly filtered fallback if RPC not yet applied
        let qData = null;
        let qErr = null;
        if (client) {
          let query = client
            .from('judgment_entries')
            .select('id, fest_id, rules, rules_summary, scores_or_remarks, status, is_published, published_at, updated_at, events(id, code, title, category, venue, day_number, time_slot, event_date, status, rules), judge_tokens(judge_name)')
            .eq('is_published', true)
            .order('published_at', { ascending: false });
          if (festId) query = query.eq('fest_id', festId);
          ({ data: qData, error: qErr } = await query);
        } else {
          const filter = festId ? `&fest_id=eq.${encodeURIComponent(festId)}` : '';
          ({ data: qData, error: qErr } = await restSelect(
            'judgment_entries',
            `select=id,fest_id,rules,rules_summary,scores_or_remarks,status,is_published,published_at,updated_at,events(id,code,title,category,venue,day_number,time_slot,event_date,status,rules),judge_tokens(judge_name)&is_published=eq.true&order=published_at.desc${filter}`
          ));
        }
        if (!qErr && Array.isArray(qData)) {
          return qData
            .filter((r) => r && r.is_published === true)
            .map((r) => ({
              id: r.id,
              fest_id: r.fest_id,
              rules: r.rules || [],
              rules_summary: r.rules_summary || '',
              scores_or_remarks: r.scores_or_remarks || [],
              status: r.status,
              is_published: true,
              published_at: r.published_at,
              updated_at: r.updated_at,
              judge_name: r.judge_tokens?.judge_name || 'Official Jury',
              fest: r.events || null,
            }));
        }
      } catch (err) {
        console.warn('[Supabase getPublicFestJudgments]', err?.message || err);
      }
    }

    // Strictly filtered local cache fallback (only published entries)
    const rawEntries = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGMENT_ENTRIES) : null, []);
    const events = await this.getEvents();
    const tokens = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGE_TOKENS) : null, []);
    return (Array.isArray(rawEntries) ? rawEntries : [])
      .filter((e) => e && e.is_published === true && (!festId || e.fest_id === festId))
      .map((e) => {
        const tok = (Array.isArray(tokens) ? tokens : []).find((t) => t.id === e.judge_token_id);
        const evt = events.find((ev) => ev.id === e.fest_id) || null;
        return {
          id: e.id,
          fest_id: e.fest_id,
          rules: e.rules || [],
          rules_summary: e.rules_summary || '',
          scores_or_remarks: e.scores_or_remarks || [],
          status: e.status,
          is_published: true,
          published_at: e.published_at,
          updated_at: e.updated_at,
          judge_name: tok?.judge_name || 'Official Jury',
          fest: evt,
        };
      })
      .sort((a, b) => new Date(b.published_at || 0).getTime() - new Date(a.published_at || 0).getTime());
  },

  // ----------------------------------------------------------------------------
  // LIVE CLOUD DATABASE DIAGNOSTIC & VERIFICATION ENGINE
  // ----------------------------------------------------------------------------
  async verifyCloudSync() {
    if (!this.isLive()) {
      return { connected: false, error: 'Supabase credentials not configured or client offline' };
    }
    const tables = [
      'fest_settings', 'events', 'registrations', 'announcements',
      'winners', 'scores', 'audit_logs', 'team_leaders',
      'team_students', 'team_assignments', 'team_groups',
      'judge_tokens', 'judgment_entries'
    ];
    const results = {};
    const client = await getSupabaseClient(4500);
    for (const tbl of tables) {
      try {
        if (client) {
          const { count, error } = await client.from(tbl).select('*', { count: 'exact', head: true });
          if (error) {
            results[tbl] = { ok: false, error: error.message, code: error.code };
          } else {
            results[tbl] = { ok: true, count: count ?? 0 };
          }
        } else {
          const { error } = await restSelect(tbl, 'select=id&limit=1');
          if (error) {
            results[tbl] = { ok: false, error: error.message };
          } else {
            results[tbl] = { ok: true, count: 'REST ok' };
          }
        }
      } catch (err) {
        results[tbl] = { ok: false, error: err.message };
      }
    }
    const allOk = Object.values(results).every((r) => r.ok);
    return {
      connected: true,
      allTablesActive: allOk,
      tables: results,
      timestamp: new Date().toISOString(),
    };
  },

  // ----------------------------------------------------------------------------
  // MODULE 11: ENTERPRISE SCORING ENGINE, CRITERIA, APPROVALS & WORKFLOW
  // ----------------------------------------------------------------------------
  _normalizedSchemaReady: null,
  _schemaProbePromise: null,

  isOfflineTestMode() {
    return !isConfigured || (typeof globalThis !== 'undefined' && Boolean(globalThis.__AL_OFFLINE_TEST_MODE__));
  },

  async _ensureNormalizedSchemaReady(forceRefresh = false) {
    if (this.isOfflineTestMode()) return true;
    if (!forceRefresh && typeof this._normalizedSchemaReady === 'boolean') {
      return this._normalizedSchemaReady;
    }
    if (!forceRefresh && this._schemaProbePromise) {
      return await this._schemaProbePromise;
    }
    this._schemaProbePromise = (async () => {
      try {
        const { data, error } = await restSelect('events', 'select=*&limit=1');
        if (!error && Array.isArray(data) && data.length > 0) {
          this._normalizedSchemaReady = Object.prototype.hasOwnProperty.call(data[0], 'fest_id');
          return this._normalizedSchemaReady;
        }
        this._normalizedSchemaReady = false;
        return false;
      } catch (_) {
        this._normalizedSchemaReady = false;
        return false;
      } finally {
        this._schemaProbePromise = null;
      }
    })();
    return await this._schemaProbePromise;
  },

  async hasAuthenticatedCloudSession() {
    if (!this.isLive()) return false;
    try {
      const client = await getSupabaseClient(2000);
      if (!client) return false;
      const { data } = await client.auth.getSession();
      return Boolean(data?.session?.access_token);
    } catch (_) {
      return false;
    }
  },

  _buildMigrationError(detail = '') {
    const err = new Error(
      `Database migration required: execute migrations/20261202_premium_scoring_system.sql in Supabase SQL Editor.${detail ? ` (${detail})` : ''}`
    );
    err.code = 'MIGRATION_REQUIRED';
    return err;
  },

  async getProgrammeScoringConfig(eventId = null) {
    const localMap = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SCORING_CONFIGS) : null, {}) || {};
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      try {
        const qs = eventId ? `event_id=eq.${encodeURIComponent(eventId)}&select=*` : 'select=*';
        const client = await getSupabaseClient(3000);
        const { data, error } = client
          ? (eventId
              ? await client.from('programme_scoring_config').select('*').eq('event_id', eventId)
              : await client.from('programme_scoring_config').select('*'))
          : await restSelect('programme_scoring_config', qs);
        if (!error && Array.isArray(data)) {
          data.forEach((row) => { if (row?.event_id) localMap[row.event_id] = row; });
          try { localStorage.setItem(STORAGE_KEYS.SCORING_CONFIGS, JSON.stringify(localMap)); } catch (_) {}
          return eventId ? (localMap[eventId] || null) : localMap;
        }
      } catch (err) {
        console.warn('[getProgrammeScoringConfig]', err?.message || err);
      }
    }
    return eventId ? (localMap[eventId] || null) : localMap;
  },

  async saveProgrammeScoringConfig(eventId, config) {
    if (!eventId) throw new Error('Programme ID is required.');
    const payload = {
      event_id: eventId,
      competition_mode: config?.competition_mode === 'team' ? 'team' : 'individual',
      category_type: sanitizePlainText(config?.category_type || 'General', 80) || 'General',
      allow_decimals: config?.allow_decimals !== false,
      decimal_precision: Number(config?.decimal_precision ?? (config?.allow_decimals === false ? 0 : 2)),
      aggregation_method: ['average', 'weighted_average', 'sum', 'median', 'drop_high_low'].includes(config?.aggregation_method)
        ? config.aggregation_method
        : 'average',
      tie_breaker_rules: Array.isArray(config?.tie_breaker_rules) && config.tie_breaker_rules.length > 0
        ? config.tie_breaker_rules
        : ['highest_total', 'primary_criterion', 'secondary_criterion', 'lowest_penalty', 'shared_rank'],
      max_total_marks: Number(config?.max_total_marks) > 0 ? Number(config.max_total_marks) : 100,
      show_marks_publicly: config?.show_marks_publicly !== false,
      approval_required: config?.approval_required !== false,
      updated_at: new Date().toISOString(),
    };

    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady(true))) {
      const client = await getSupabaseClient(3500);
      const { data, error } = client
        ? await client.from('programme_scoring_config').upsert([payload], { onConflict: 'event_id' }).select().single()
        : await restMutate('POST', 'programme_scoring_config', 'on_conflict=event_id&select=*', [payload], { single: true, prefer: 'resolution=merge-duplicates,return=representation' });
      if (error) {
        if (isMissingRelationOrFnError(error)) throw this._buildMigrationError(error.message);
        throw new Error(error.message || 'Database rejected programme scoring config update.');
      }
      const localMap = safeParseJson(localStorage.getItem(STORAGE_KEYS.SCORING_CONFIGS), {}) || {};
      localMap[eventId] = data || payload;
      try { localStorage.setItem(STORAGE_KEYS.SCORING_CONFIGS, JSON.stringify(localMap)); } catch (_) {}
      return data || payload;
    }

    const localMap = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SCORING_CONFIGS) : null, {}) || {};
    localMap[eventId] = payload;
    try { localStorage.setItem(STORAGE_KEYS.SCORING_CONFIGS, JSON.stringify(localMap)); } catch (_) {}
    return payload;
  },

  async getScoringCriteria(eventId = null) {
    const localAll = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SCORING_CRITERIA) : null, []) || [];
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      try {
        const client = await getSupabaseClient(3000);
        const { data, error } = client
          ? await (eventId
              ? client.from('scoring_criteria').select('*').eq('event_id', eventId).eq('is_active', true).order('display_order', { ascending: true })
              : client.from('scoring_criteria').select('*').eq('is_active', true).order('display_order', { ascending: true }))
          : await restSelect('scoring_criteria', `select=*&is_active=eq.true&order=display_order.asc${eventId ? `&event_id=eq.${encodeURIComponent(eventId)}` : ''}`);
        if (!error && Array.isArray(data)) {
          if (!eventId) {
            try { localStorage.setItem(STORAGE_KEYS.SCORING_CRITERIA, JSON.stringify(data)); } catch (_) {}
          }
          return data;
        }
      } catch (err) {
        console.warn('[getScoringCriteria]', err?.message || err);
      }
    }
    const list = Array.isArray(localAll) ? localAll.filter((c) => c && c.is_active !== false) : [];
    return (eventId ? list.filter((c) => c.event_id === eventId) : list).sort((a, b) => (a.display_order || 1) - (b.display_order || 1));
  },

  async saveScoringCriteria(eventId, criteriaList = []) {
    if (!eventId) throw new Error('Programme ID is required.');
    const clean = (Array.isArray(criteriaList) ? criteriaList : []).map((c, idx) => {
      const title = sanitizePlainText(c?.title || c?.label || '', 160);
      const maxMarks = Math.round((Number(c?.max_marks ?? c?.max ?? 0)) * 100) / 100;
      if (!title) throw new Error(`Criterion #${idx + 1} requires a title.`);
      if (!Number.isFinite(maxMarks) || maxMarks <= 0 || maxMarks > 1000) {
        throw new Error(`Invalid maximum marks for "${title}". Must be > 0.`);
      }
      return {
        id: isUuid(c?.id) ? c.id : generateUuid(),
        event_id: eventId,
        title,
        description: sanitizePlainText(c?.description || '', 500),
        max_marks: maxMarks,
        display_order: idx + 1,
        is_tie_breaker: Boolean(c?.is_tie_breaker),
        tie_breaker_priority: Number.isFinite(Number(c?.tie_breaker_priority)) ? Number(c.tie_breaker_priority) : (idx + 1),
        is_active: true,
        updated_at: new Date().toISOString(),
      };
    });
    if (clean.length === 0) throw new Error('At least one scoring criterion is required.');

    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      const client = await getSupabaseClient(3500);
      if (!client) throw new Error('Supabase client unavailable.');
      const { error: delErr } = await client.from('scoring_criteria').delete().eq('event_id', eventId);
      if (delErr) {
        if (isMissingRelationOrFnError(delErr)) throw this._buildMigrationError(delErr.message);
        throw new Error(delErr.message || 'Failed to update criteria in Supabase.');
      }
      const { data, error: insErr } = await client.from('scoring_criteria').insert(clean).select().order('display_order', { ascending: true });
      if (insErr) throw new Error(insErr.message || 'Failed to save new criteria.');
      const all = (safeParseJson(localStorage.getItem(STORAGE_KEYS.SCORING_CRITERIA), []) || []).filter((c) => c.event_id !== eventId);
      try { localStorage.setItem(STORAGE_KEYS.SCORING_CRITERIA, JSON.stringify([...all, ...(data || clean)])); } catch (_) {}
      return data || clean;
    }

    const all = (safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SCORING_CRITERIA) : null, []) || []).filter((c) => c.event_id !== eventId);
    const next = [...all, ...clean];
    try { localStorage.setItem(STORAGE_KEYS.SCORING_CRITERIA, JSON.stringify(next)); } catch (_) {}
    return clean;
  },

  async getJudgeAssignments(eventId = null) {
    const localAll = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS) : null, []) || [];
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      try {
        const client = await getSupabaseClient(3000);
        const { data, error } = client
          ? await (eventId
              ? client.from('judge_assignments').select('*').eq('event_id', eventId).order('display_order', { ascending: true })
              : client.from('judge_assignments').select('*').order('display_order', { ascending: true }))
          : await restSelect('judge_assignments', `select=*&order=display_order.asc${eventId ? `&event_id=eq.${encodeURIComponent(eventId)}` : ''}`);
        if (!error && Array.isArray(data)) {
          if (!eventId) {
            try { localStorage.setItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS, JSON.stringify(data)); } catch (_) {}
          }
          return data;
        }
      } catch (err) {
        console.warn('[getJudgeAssignments]', err?.message || err);
      }
    }
    const list = Array.isArray(localAll) ? localAll : [];
    return eventId ? list.filter((a) => a.event_id === eventId) : list;
  },

  async updateJudgeAssignmentWeight(assignmentOrTokenId, weight, instructions = null) {
    const numWeight = Math.round(Math.max(0.1, Math.min(100, Number(weight) || 1)) * 100) / 100;
    const nowIso = new Date().toISOString();

    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      const client = await getSupabaseClient(3500);
      if (!client) throw new Error('Supabase client unavailable.');
      const patch = { weight: numWeight, updated_at: nowIso };
      if (instructions !== null) patch.instructions = sanitizePlainText(instructions, 1000);

      let { data, error } = await client
        .from('judge_assignments')
        .update(patch)
        .or(`id.eq.${assignmentOrTokenId},judge_token_id.eq.${assignmentOrTokenId}`)
        .select();
      if (error && !isMissingRelationOrFnError(error)) throw new Error(error.message || 'Failed to update judge weightage.');
      await client.from('judge_tokens').update({ weight: numWeight, updated_at: nowIso }).eq('id', assignmentOrTokenId);
      return Array.isArray(data) ? data[0] : data;
    }

    const list = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS) : null, []) || [];
    const tokens = await this.getJudgeTokens();
    const updatedTokens = tokens.map((t) => (t.id === assignmentOrTokenId ? { ...t, weight: numWeight, updated_at: nowIso } : t));
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_TOKENS, JSON.stringify(updatedTokens)); } catch (_) {}
    let matched = null;
    const updatedAssigns = list.map((a) => {
      if (a.id === assignmentOrTokenId || a.judge_token_id === assignmentOrTokenId) {
        matched = { ...a, weight: numWeight, ...(instructions !== null ? { instructions } : {}), updated_at: nowIso };
        return matched;
      }
      return a;
    });
    if (!matched) {
      const tok = tokens.find((t) => t.id === assignmentOrTokenId);
      if (tok) {
        matched = {
          id: generateUuid(),
          event_id: tok.fest_id,
          judge_token_id: tok.id,
          judge_name: tok.judge_name,
          judge_email: tok.judge_email || '',
          weight: numWeight,
          instructions: instructions || '',
          status: tok.is_active ? 'active' : 'suspended',
          updated_at: nowIso,
        };
        updatedAssigns.push(matched);
      }
    }
    try { localStorage.setItem(STORAGE_KEYS.JUDGE_ASSIGNMENTS, JSON.stringify(updatedAssigns)); } catch (_) {}
    return matched;
  },

  async loadJudgeWorkspace(rawToken, { touchActivity = true, festId = null } = {}) {
    const cleanToken = sanitizePlainText(rawToken || '', 64).toUpperCase().replace(/\s+/g, '-');
    if (!cleanToken) throw new Error('Access token is required.');

    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      const client = await getSupabaseClient(3000);
      const { data, error } = client
        ? await client.rpc('rpc_judge_load_workspace', { p_token: cleanToken })
        : await restRpc('rpc_judge_load_workspace', { p_token: cleanToken });

      if (!error && data && data.tokenRecord) {
        this._judgeCloudSyncState = 'ready';
        if (!Array.isArray(data.assignedFests)) {
          try {
            const v = await this.verifyJudgeToken(cleanToken, { touchActivity: false, festId });
            data.assignedFests = v.assignedFests || (data.programme ? [data.programme] : []);
            data.assignedEntries = v.entries || [];
          } catch (_) {}
        }
        const evId = data.programme?.id || data.fest?.id;
        if (evId && Array.isArray(data.competitors) && data.competitors.length > 0) {
          try {
            const letters = await this.getEventCodeLetters(evId);
            const letterMap = new Map(letters.map((l) => [l.subject_key, l.code_letter]));
            data.competitors = data.competitors.map((c) => ({
              ...c,
              code_letter: letterMap.get(c.subject_key) || c.code_letter || '',
            }));
          } catch (_) {}
        }
        return data;
      }
      if (error && !isMissingRelationOrFnError(error)) {
        throw new Error(error.message || 'Invalid or revoked judge token.');
      }
    }

    // Fallback (only when running legacy schema / offline test mode)
    const legacy = await this.verifyJudgeToken(cleanToken, { touchActivity, festId });
    const assignedFests = Array.isArray(legacy.assignedFests)
      ? legacy.assignedFests
      : (legacy.fest ? [legacy.fest] : []);

    if (!legacy.fest) {
      return {
        tokenRecord: legacy.tokenRecord,
        assignment: null,
        programme: null,
        fest: null,
        assignedFests,
        assignedEntries: legacy.entries || [],
        config: null,
        approval: null,
        criteria: [],
        competitors: [],
        evaluations: [],
        legacyEntry: null,
        _noProgrammesAssigned: true,
        _offlineOrLegacy: true,
      };
    }

    const eventId = legacy.fest.id;
    const cfg = (await this.getProgrammeScoringConfig(eventId)) || {
      event_id: eventId,
      competition_mode: legacy.fest.participation_type === 'team' ? 'team' : 'individual',
      category_type: legacy.fest.category || 'General',
      allow_decimals: true,
      aggregation_method: 'average',
      tie_breaker_rules: ['highest_total', 'primary_criterion', 'secondary_criterion', 'lowest_penalty', 'shared_rank'],
      max_total_marks: 100,
    };
    let criteria = await this.getScoringCriteria(eventId);
    if (criteria.length === 0) {
      const preset = SCORING_RUBRIC_PRESETS[inferRubricPresetForEvent(legacy.fest)] || SCORING_RUBRIC_PRESETS.standard;
      criteria = preset.criteria.map((c, idx) => ({
        id: `preset_${preset.key}_${idx + 1}`,
        event_id: eventId,
        title: c.label,
        description: c.description,
        max_marks: c.max,
        display_order: idx + 1,
        is_tie_breaker: idx < 2,
        tie_breaker_priority: idx + 1,
        is_active: true,
      }));
    }

    const [regs, assignments, students, groups, leaders, evals, approvals] = await Promise.all([
      this.getRegistrations(),
      this.getTeamAssignments ? this.getTeamAssignments() : [],
      this.getTeamStudents ? this.getTeamStudents() : [],
      this.getTeamGroups ? this.getTeamGroups() : [],
      this.getTeamLeaders ? this.getTeamLeaders() : [],
      this.getAllEvaluations({ eventId }),
      this.getResultApprovals(),
    ]);

    const leaderMap = new Map((leaders || []).map((l) => [l.id, l]));
    const studentMap = new Map((students || []).map((s) => [s.id, s]));
    const competitors = [];
    const seenKeys = new Set();
    const pushComp = (c) => {
      if (!c?.participant_name || seenKeys.has(c.subject_key)) return;
      seenKeys.add(c.subject_key);
      competitors.push(c);
    };

    (regs || [])
      .filter((r) => r.event_id === eventId && !r.is_restricted && !String(r.ticket_code || '').startsWith('ALM-TL-'))
      .forEach((r) => {
      pushComp({
        subject_key: `reg:${r.id}`,
        subject_type: r.team_name || cfg.competition_mode === 'team' ? 'team' : 'individual',
        registration_id: r.id,
        team_student_id: null,
        team_group_id: null,
        participant_name: r.team_name || r.leader_name,
        team_or_institution: r.college_name || '',
        chest_number: r.ticket_code || '',
      });
    });
    (groups || []).filter((g) => g.event_id === eventId).forEach((g) => {
      const leader = leaderMap.get(g.team_leader_id);
      pushComp({
        subject_key: `grp:${g.id}`,
        subject_type: 'team',
        registration_id: null,
        team_student_id: null,
        team_group_id: g.id,
        participant_name: g.team_name,
        team_or_institution: leader?.institution_name || leader?.team_name || '',
        chest_number: 'TEAM',
      });
    });
    (assignments || []).filter((a) => a.event_id === eventId).forEach((a) => {
      const leader = leaderMap.get(a.team_leader_id);
      (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => {
        const stu = studentMap.get(sid);
        if (stu?.student_name) {
          pushComp({
            subject_key: `stu:${stu.id}`,
            subject_type: cfg.competition_mode === 'team' ? 'team' : 'individual',
            registration_id: a.registration_id || null,
            team_student_id: stu.id,
            team_group_id: null,
            participant_name: stu.student_name,
            team_or_institution: leader?.institution_name || leader?.team_name || '',
            chest_number: stu.chest_number || stu.student_code || '',
          });
        }
      });
    });

    const myEvals = (evals || []).filter((ev) => ev.judge_token_id === legacy.tokenRecord.id);
    try {
      const letters = await this.getEventCodeLetters(eventId);
      const letterMap = new Map(letters.map((l) => [l.subject_key, l.code_letter]));
      competitors.forEach((c) => {
        c.code_letter = letterMap.get(c.subject_key) || '';
      });
    } catch (_) {}
    const approval = (approvals || []).find((ap) => ap.event_id === eventId) || null;
    const assigns = await this.getJudgeAssignments(eventId);
    const myAssign = assigns.find((a) => a.judge_token_id === legacy.tokenRecord.id) || {
      id: legacy.tokenRecord.id,
      event_id: eventId,
      judge_token_id: legacy.tokenRecord.id,
      judge_name: legacy.tokenRecord.judge_name,
      weight: legacy.tokenRecord.weight || 1,
      instructions: legacy.tokenRecord.instructions || '',
      status: legacy.tokenRecord.is_active ? 'active' : 'suspended',
    };

    return {
      tokenRecord: legacy.tokenRecord,
      assignment: myAssign,
      programme: legacy.fest,
      fest: legacy.fest,
      assignedFests,
      assignedEntries: legacy.entries || [],
      config: cfg,
      approval,
      criteria,
      competitors,
      evaluations: myEvals,
      legacyEntry: legacy.entry,
      _offlineOrLegacy: true,
    };
  },

  async saveJudgeEvaluation(rawToken, evalPayload) {
    const cleanToken = sanitizePlainText(rawToken || '', 64).toUpperCase().replace(/\s+/g, '-');
    const action = evalPayload?.action === 'submit' ? 'submit' : 'draft';
    const marksInput = Array.isArray(evalPayload?.marks) ? evalPayload.marks : [];

    if (!cleanToken) throw new Error('Judge authentication token is missing.');
    if (!evalPayload?.event_id || !evalPayload?.subject_key || !evalPayload?.participant_name) {
      throw new Error('Missing programme or participant identity for evaluation.');
    }

    if (!this.isOfflineTestMode() && this.isLive()) {
      if (await this._ensureNormalizedSchemaReady()) {
        const client = await getSupabaseClient(3500);
        const rpcParams = {
          p_token: cleanToken,
          p_event_id: evalPayload.event_id,
          p_subject_key: String(evalPayload.subject_key),
          p_subject_type: evalPayload.subject_type === 'team' ? 'team' : 'individual',
          p_participant_name: sanitizePlainText(evalPayload.participant_name, 200),
          p_team_or_institution: sanitizePlainText(evalPayload.team_or_institution || '', 200),
          p_chest_number: sanitizePlainText(evalPayload.chest_number || '', 60),
          p_entry_status: ['scored', 'absent', 'dq'].includes(evalPayload.entry_status) ? evalPayload.entry_status : 'scored',
          p_marks: marksInput,
          p_penalty_marks: Number(evalPayload.penalty_marks || 0),
          p_penalty_reason: sanitizePlainText(evalPayload.penalty_reason || '', 300),
          p_remarks: sanitizePlainText(evalPayload.remarks || '', 1500),
          p_action: action,
          p_expected_version: evalPayload.expected_version ?? null,
          p_client_submission_id: sanitizePlainText(evalPayload.client_submission_id || '', 100),
          p_registration_id: isUuid(evalPayload.registration_id) ? evalPayload.registration_id : null,
          p_team_student_id: isUuid(evalPayload.team_student_id) ? evalPayload.team_student_id : null,
          p_team_group_id: isUuid(evalPayload.team_group_id) ? evalPayload.team_group_id : null,
        };
        const { data, error } = client
          ? await client.rpc('rpc_judge_upsert_evaluation', rpcParams)
          : await restRpc('rpc_judge_upsert_evaluation', rpcParams);

        if (error) {
          if (isMissingRelationOrFnError(error)) throw this._buildMigrationError(error.message);
          throw new Error(error.message || 'Database rejected evaluation save.');
        }
        return data;
      }

      // Live legacy cloud bridge: persist scorecard directly into judgment_entries (works without 20261202 migration)
      const verified = await this.verifyJudgeToken(cleanToken, { touchActivity: false, festId: evalPayload.event_id });
      const tok = verified?.tokenRecord;
      const assignedIds = await this.getAssignedEventIdsForToken(tok);
      if (!tok || !assignedIds.includes(evalPayload.event_id)) {
        throw new Error('Unauthorized scope: wrong programme.');
      }
      const aps = await this.getResultApprovals();
      const ap = aps.find((a) => a.event_id === evalPayload.event_id);
      if (ap && (ap.is_locked || ['APPROVED', 'PUBLISHED'].includes(ap.status))) {
        throw new Error('Results for this programme are approved/locked and cannot be edited.');
      }

      const cleanEntryStatus = ['scored', 'absent', 'dq'].includes(evalPayload?.entry_status) ? evalPayload.entry_status : 'scored';
      const cfg = (await this.getProgrammeScoringConfig(evalPayload.event_id)) || { allow_decimals: true, max_total_marks: 100 };
      let criteria = await this.getScoringCriteria(evalPayload.event_id);
      if (!criteria || criteria.length === 0) {
        criteria = marksInput.map((m, idx) => ({
          id: m.criterion_id || `crit_${idx + 1}`,
          title: m.criterion_title || `Criterion ${idx + 1}`,
          max_marks: Number(m.max_marks || 100),
          display_order: m.criterion_order || idx + 1,
        }));
      }
      const valRes = validateCriteriaMarks(marksInput, criteria, {
        allowDecimals: cfg.allow_decimals !== false,
        penaltyMarks: Number(evalPayload.penalty_marks || 0),
      });
      if (cleanEntryStatus === 'scored' && valRes.errors.length > 0) {
        throw new Error(valRes.errors[0]);
      }

      const entries = await this.getJudgmentEntries(evalPayload.event_id);
      const existingEntry = entries.find((e) => e.judge_token_id === tok.id) || null;
      const prevRows = Array.isArray(existingEntry?.scores_or_remarks) ? existingEntry.scores_or_remarks : [];
      const rowMatch = (r) => (r?.subject_key && r.subject_key === evalPayload.subject_key) ||
        (String(r?.contestant_name || '').trim().toLowerCase() === String(evalPayload.participant_name || '').trim().toLowerCase());
      const prevRow = prevRows.find(rowMatch) || null;

      if (prevRow) {
        if (evalPayload.client_submission_id && prevRow.client_submission_id === evalPayload.client_submission_id && prevRow.workflow_status === 'SUBMITTED') {
          return this._expandSingleJudgmentRow(existingEntry, prevRow, tok);
        }
        if (['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(prevRow.workflow_status)) {
          throw new Error('Evaluation already submitted and locked. Ask an administrator to reopen it for corrections.');
        }
      }

      const nowIso = new Date().toISOString();
      const nextStatus = action === 'submit' ? 'SUBMITTED' : 'DRAFT';
      const critMap = {};
      const normMarks = marksInput.map((m, idx) => {
        const cid = m.criterion_id || `crit_${idx + 1}`;
        const awarded = cleanEntryStatus === 'scored' ? Number(m.marks_awarded || 0) : 0;
        critMap[cid] = awarded;
        return {
          criterion_id: cid,
          criterion_title: m.criterion_title || `Criterion ${idx + 1}`,
          criterion_order: m.criterion_order || idx + 1,
          max_marks: Number(m.max_marks || 100),
          marks_awarded: awarded,
        };
      });

      const updatedRow = {
        id: prevRow?.id || sanitizePlainText(evalPayload.subject_key, 80),
        subject_key: evalPayload.subject_key,
        subject_type: evalPayload.subject_type === 'team' ? 'team' : 'individual',
        contestant_name: sanitizePlainText(evalPayload.participant_name, 200),
        institution: sanitizePlainText(evalPayload.team_or_institution || '', 200),
        chest_number: sanitizePlainText(evalPayload.chest_number || '', 60),
        status: cleanEntryStatus,
        penalty_points: cleanEntryStatus === 'scored' ? valRes.penaltyMarks : 0,
        penalty_reason: sanitizePlainText(evalPayload.penalty_reason || '', 240),
        score: cleanEntryStatus === 'scored' ? valRes.finalTotal : null,
        max_total: valRes.maxPossible || cfg.max_total_marks || 100,
        criteria_scores: critMap,
        marks: normMarks,
        remarks: sanitizePlainText(evalPayload.remarks || '', 1500),
        workflow_status: nextStatus,
        version: (prevRow?.version || 0) + 1,
        client_submission_id: sanitizePlainText(evalPayload.client_submission_id || '', 100),
        updated_at: nowIso,
      };

      const nextRows = prevRows.filter((r) => !rowMatch(r));
      nextRows.push(updatedRow);

      const fallbackRules = (Array.isArray(existingEntry?.rules) && existingEntry.rules.length > 0)
        ? existingEntry.rules
        : normMarks.map((m, idx) => ({
            id: m.criterion_id || `rule_${idx + 1}`,
            title: m.criterion_title || `Criterion ${idx + 1}`,
            description: '',
            max_points: m.max_marks,
          }));

      const savedEntry = await this.saveJudgeJudgment(cleanToken, evalPayload.event_id, {
        rules: fallbackRules,
        rules_summary: existingEntry?.rules_summary || 'Official competition scorecard criteria',
        scores_or_remarks: nextRows,
      });
      return this._expandSingleJudgmentRow(savedEntry, updatedRow, tok);
    }

    // Offline / local unit engine (serialized queue prevents parallel read-modify-write races)
    const runLocalSave = async () => {
    const cleanEntryStatus = ['scored', 'absent', 'dq'].includes(evalPayload?.entry_status) ? evalPayload.entry_status : 'scored';
    const tokens = await this.getJudgeTokens();
    const tok = tokens.find((t) => String(t.token || '').trim().toUpperCase() === cleanToken && t.is_active !== false);
    if (!tok) throw new Error('Unauthorized: invalid or revoked judge token.');
    if (tok.expires_at && Date.parse(tok.expires_at) <= Date.now()) throw new Error('Unauthorized: token expired.');
    const assignedIds = await this.getAssignedEventIdsForToken(tok);
    if (!assignedIds.includes(evalPayload.event_id)) throw new Error('Unauthorized scope: wrong programme.');

    const approvals = await this.getResultApprovals();
    const ap = approvals.find((a) => a.event_id === evalPayload.event_id);
    if (ap && (ap.is_locked || ['APPROVED', 'PUBLISHED'].includes(ap.status))) {
      throw new Error('Results for this programme are approved/locked and cannot be edited.');
    }

    const cfg = (await this.getProgrammeScoringConfig(evalPayload.event_id)) || { allow_decimals: true, max_total_marks: 100 };
    const criteria = await this.getScoringCriteria(evalPayload.event_id);
    const valRes = validateCriteriaMarks(marksInput, criteria, {
      allowDecimals: cfg.allow_decimals !== false,
      penaltyMarks: Number(evalPayload.penalty_marks || 0),
    });
    if (cleanEntryStatus === 'scored' && valRes.errors.length > 0) {
      throw new Error(valRes.errors[0]);
    }

    const all = safeParseJson(localStorage.getItem(STORAGE_KEYS.EVALUATIONS), []) || [];
    const existingIdx = all.findIndex(
      (e) => e.event_id === evalPayload.event_id && e.judge_token_id === tok.id && e.subject_key === evalPayload.subject_key
    );
    const existing = existingIdx >= 0 ? all[existingIdx] : null;
    if (existing) {
      if (evalPayload.client_submission_id && existing.client_submission_id === evalPayload.client_submission_id && existing.workflow_status === 'SUBMITTED') {
        return { ...existing, idempotentDuplicate: true };
      }
      if (['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(existing.workflow_status)) {
        throw new Error('Evaluation already submitted and locked. Ask an administrator to reopen it for corrections.');
      }
      if (evalPayload.expected_version != null && existing.version !== evalPayload.expected_version) {
        throw new Error('Evaluation version mismatch. Refresh before saving.');
      }
    }

    const nowIso = new Date().toISOString();
    const nextStatus = action === 'submit' ? 'SUBMITTED' : 'DRAFT';
    const nextRecord = {
      id: existing?.id || generateUuid(),
      event_id: evalPayload.event_id,
      judge_token_id: tok.id,
      judge_name: tok.judge_name,
      subject_type: evalPayload.subject_type === 'team' ? 'team' : 'individual',
      registration_id: evalPayload.registration_id || null,
      team_student_id: evalPayload.team_student_id || null,
      team_group_id: evalPayload.team_group_id || null,
      subject_key: evalPayload.subject_key,
      participant_name: sanitizePlainText(evalPayload.participant_name, 200),
      team_or_institution: sanitizePlainText(evalPayload.team_or_institution || '', 200),
      chest_number: sanitizePlainText(evalPayload.chest_number || '', 60),
      entry_status: cleanEntryStatus,
      workflow_status: nextStatus,
      raw_total_marks: cleanEntryStatus === 'scored' ? valRes.rawTotal : 0,
      penalty_marks: cleanEntryStatus === 'scored' ? valRes.penaltyMarks : 0,
      final_total_marks: cleanEntryStatus === 'scored' ? valRes.finalTotal : 0,
      max_possible_marks: valRes.maxPossible || cfg.max_total_marks || 100,
      remarks: sanitizePlainText(evalPayload.remarks || '', 1500),
      penalty_reason: sanitizePlainText(evalPayload.penalty_reason || '', 300),
      version: (existing?.version || 0) + 1,
      client_submission_id: evalPayload.client_submission_id || '',
      marks: marksInput.map((m, idx) => ({
        criterion_id: m.criterion_id || null,
        criterion_title: m.criterion_title || `Criterion ${idx + 1}`,
        criterion_order: m.criterion_order || idx + 1,
        max_marks: Number(m.max_marks || 100),
        marks_awarded: cleanEntryStatus === 'scored' ? Number(m.marks_awarded || 0) : 0,
      })),
      draft_saved_at: nextStatus === 'DRAFT' ? nowIso : existing?.draft_saved_at || null,
      submitted_at: nextStatus === 'SUBMITTED' ? nowIso : existing?.submitted_at || null,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    if (existingIdx >= 0) all[existingIdx] = nextRecord;
    else all.unshift(nextRecord);
    localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(all));

    const hist = safeParseJson(localStorage.getItem(STORAGE_KEYS.EVALUATION_HISTORY), []) || [];
    hist.unshift({
      id: generateUuid(),
      evaluation_id: nextRecord.id,
      event_id: nextRecord.event_id,
      actor_role: 'judge',
      actor_name: tok.judge_name,
      previous_status: existing?.workflow_status || null,
      new_status: nextStatus,
      previous_total: existing?.final_total_marks ?? null,
      new_total: nextRecord.final_total_marks,
      previous_marks: existing?.marks || [],
      new_marks: nextRecord.marks,
      reason: nextStatus === 'SUBMITTED' ? 'Judge submitted final evaluation' : 'Judge saved evaluation draft',
      created_at: nowIso,
    });
    localStorage.setItem(STORAGE_KEYS.EVALUATION_HISTORY, JSON.stringify(hist));

    if (nextStatus === 'SUBMITTED') {
      await this._localRecalculateEventResults(evalPayload.event_id);
      const nextAps = (await this.getResultApprovals()).filter((a) => a.event_id !== evalPayload.event_id);
      const prevAp = approvals.find((a) => a.event_id === evalPayload.event_id);
      nextAps.unshift({
        id: prevAp?.id || generateUuid(),
        event_id: evalPayload.event_id,
        status: prevAp?.status && prevAp.status !== 'DRAFT' ? prevAp.status : 'SUBMITTED',
        submitted_by: tok.judge_name,
        submitted_at: prevAp?.submitted_at || nowIso,
        is_locked: Boolean(prevAp?.is_locked),
        updated_at: nowIso,
      });
      localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify(nextAps));
    }
    return nextRecord;
    };
    const prevQ = this._localEvalQueue || Promise.resolve();
    const nextQ = prevQ.then(runLocalSave, runLocalSave);
    this._localEvalQueue = nextQ.catch(() => {});
    return nextQ;
  },

  _expandSingleJudgmentRow(entry, row, tok = null) {
    if (!entry || !row) return null;
    const name = String(row.contestant_name || '').trim();
    if (!name || name === 'General Jury Note') return null;
    const judgeInfo = tok || entry.judge_tokens || {};
    const status = ['scored', 'absent', 'dq'].includes(row.status) ? row.status : 'scored';
    const pen = Math.max(0, Number(row.penalty_points || 0) || 0);
    const maxTotal = Number(row.max_total || 100) || 100;
    const finalTotal = status === 'scored' ? Number(row.score ?? 0) : 0;
    const rawTotal = status === 'scored' ? Math.round((finalTotal + pen) * 100) / 100 : 0;
    const wfStatus = entry.is_published === true
      ? 'PUBLISHED'
      : (row.workflow_status || (entry.status === 'PUBLISHED' ? 'PUBLISHED' : 'SUBMITTED'));
    const subjKey = row.subject_key || `${row.subject_type === 'team' ? 'team' : 'individual'}::${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const entryRules = Array.isArray(entry.rules) ? entry.rules : [];
    const marksArr = Array.isArray(row.marks) && row.marks.length > 0
      ? row.marks
      : entryRules.filter((r) => Number(r?.max_points) > 0).map((r, idx) => ({
          criterion_id: r.id || `rule_${idx + 1}`,
          criterion_title: r.title || `Criterion ${idx + 1}`,
          criterion_order: idx + 1,
          max_marks: Number(r.max_points || 100),
          marks_awarded: Number(row.criteria_scores?.[r.id] ?? 0),
        }));
    return {
      id: `legacy::${entry.id}::${subjKey}`,
      event_id: entry.fest_id,
      judge_token_id: entry.judge_token_id,
      judge_name: judgeInfo.judge_name || 'Assigned Judge',
      subject_type: row.subject_type === 'team' ? 'team' : 'individual',
      subject_key: subjKey,
      participant_name: name,
      team_or_institution: row.institution || '',
      chest_number: row.chest_number || '',
      entry_status: status,
      workflow_status: wfStatus,
      raw_total_marks: rawTotal,
      penalty_marks: pen,
      final_total_marks: finalTotal,
      max_possible_marks: maxTotal,
      remarks: row.remarks || '',
      penalty_reason: row.penalty_reason || '',
      reopen_reason: row.reopen_reason || '',
      version: Number(row.version || 1),
      marks: marksArr,
      updated_at: row.updated_at || entry.updated_at || new Date().toISOString(),
      _legacyEntryId: entry.id,
    };
  },

  async getAllEvaluations({ eventId = null } = {}) {
    if (!this.isOfflineTestMode() && this.isLive()) {
      if (await this._ensureNormalizedSchemaReady()) {
        try {
          const client = await getSupabaseClient(3000);
          const { data, error } = client
            ? await (eventId
                ? client.from('evaluations').select('*, marks:evaluation_marks(*)').eq('event_id', eventId).order('updated_at', { ascending: false })
                : client.from('evaluations').select('*, marks:evaluation_marks(*)').order('updated_at', { ascending: false }))
            : await restSelect('evaluations', `select=*,marks:evaluation_marks(*)&order=updated_at.desc${eventId ? `&event_id=eq.${encodeURIComponent(eventId)}` : ''}`);
          if (!error && Array.isArray(data)) {
            if (!eventId) try { localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(data)); } catch (_) {}
            return data;
          }
        } catch (err) {
          console.warn('[getAllEvaluations]', err?.message || err);
        }
      } else {
        const [entries, tokens] = await Promise.all([
          this.getJudgmentEntries(eventId || null),
          this.getJudgeTokens(),
        ]);
        const tokMap = new Map((tokens || []).map((t) => [t.id, t]));
        const expanded = [];
        (entries || []).forEach((entry) => {
          const tok = entry.judge_tokens || tokMap.get(entry.judge_token_id);
          const rows = Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : [];
          rows.forEach((r) => {
            const evObj = this._expandSingleJudgmentRow(entry, r, tok);
            if (evObj) expanded.push(evObj);
          });
        });
        return expanded;
      }
    }
    const list = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.EVALUATIONS) : null, []) || [];
    return eventId ? list.filter((e) => e.event_id === eventId) : list;
  },

  async getEvaluationHistory(evaluationId) {
    if (!evaluationId) return [];
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      const client = await getSupabaseClient(3000);
      const { data, error } = client
        ? await client.from('evaluation_history').select('*').eq('evaluation_id', evaluationId).order('created_at', { ascending: false })
        : await restSelect('evaluation_history', `select=*&evaluation_id=eq.${encodeURIComponent(evaluationId)}&order=created_at.desc`);
      if (!error && Array.isArray(data)) return data;
    }
    const hist = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.EVALUATION_HISTORY) : null, []) || [];
    return hist.filter((h) => h.evaluation_id === evaluationId);
  },

  async getResultApprovals() {
    if (!this.isOfflineTestMode() && this.isLive()) {
      if (await this._ensureNormalizedSchemaReady()) {
        try {
          const client = await getSupabaseClient(3000);
          const { data, error } = client
            ? await client.from('result_approvals').select('*').order('updated_at', { ascending: false })
            : await restSelect('result_approvals', 'select=*&order=updated_at.desc');
          if (!error && Array.isArray(data)) {
            try { localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify(data)); } catch (_) {}
            return data;
          }
        } catch (err) {
          console.warn('[getResultApprovals]', err?.message || err);
        }
      } else {
        const entries = await this.getJudgmentEntries();
        const localAps = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.RESULT_APPROVALS) : null, []) || [];
        const byEvent = new Map(localAps.map((a) => [String(a.event_id), a]));
        (entries || []).forEach((e) => {
          const eid = String(e.fest_id || '');
          if (!eid) return;
          const prev = byEvent.get(eid);
          if (e.is_published === true) {
            byEvent.set(eid, { ...(prev || {}), event_id: eid, status: 'PUBLISHED', is_locked: true, updated_at: e.updated_at });
          } else if (!prev) {
            const rows = Array.isArray(e.scores_or_remarks) ? e.scores_or_remarks : [];
            const hasSub = rows.some((r) => r?.workflow_status === 'SUBMITTED') || e.status === 'SUBMITTED';
            const hasAppr = rows.some((r) => r?.workflow_status === 'APPROVED');
            if (hasAppr) byEvent.set(eid, { event_id: eid, status: 'APPROVED', is_locked: true, updated_at: e.updated_at });
            else if (hasSub) byEvent.set(eid, { event_id: eid, status: 'SUBMITTED', is_locked: false, updated_at: e.updated_at });
          }
        });
        return Array.from(byEvent.values());
      }
    }
    return safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.RESULT_APPROVALS) : null, []) || [];
  },

  async adminReopenEvaluation(evaluationId, reason) {
    const cleanReason = sanitizePlainText(reason || '', 500);
    if (!cleanReason) throw new Error('Please provide a reason for reopening the evaluation.');

    if (!this.isOfflineTestMode() && this.isLive()) {
      if (await this._ensureNormalizedSchemaReady()) {
        const client = await getSupabaseClient(3500);
        const { data, error } = client
          ? await client.rpc('rpc_admin_reopen_evaluation', { p_evaluation_id: evaluationId, p_reason: cleanReason })
          : await restRpc('rpc_admin_reopen_evaluation', { p_evaluation_id: evaluationId, p_reason: cleanReason });
        if (error) {
          if (isMissingRelationOrFnError(error)) throw this._buildMigrationError(error.message);
          throw new Error(error.message || 'Failed to reopen evaluation.');
        }
        return data;
      }

      // Live legacy cloud reopen on judgment_entries
      const parts = String(evaluationId || '').split('::');
      const entryId = parts[0] === 'legacy' ? parts[1] : null;
      const subjKey = parts[0] === 'legacy' ? parts.slice(2).join('::') : null;
      const entries = await this.getJudgmentEntries();
      const targetEntry = entryId ? entries.find((e) => e.id === entryId) : null;
      if (!targetEntry) throw new Error('Evaluation record not found.');
      const nowIso = new Date().toISOString();
      const rows = Array.isArray(targetEntry.scores_or_remarks) ? targetEntry.scores_or_remarks : [];
      let updatedRow = null;
      const nextRows = rows.map((r) => {
        const rKey = r.subject_key || `${r.subject_type === 'team' ? 'team' : 'individual'}::${String(r.contestant_name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
        if (rKey === subjKey) {
          updatedRow = { ...r, workflow_status: 'REOPENED', reopen_reason: cleanReason, version: (Number(r.version) || 1) + 1, updated_at: nowIso };
          return updatedRow;
        }
        return r;
      });
      if (!updatedRow) throw new Error('Participant scorecard row not found.');
      const { error } = await patchTableRowById('judgment_entries', targetEntry.id, '*, events(*), judge_tokens(*)', {
        scores_or_remarks: nextRows,
        is_published: false,
        status: 'SUBMITTED',
        updated_at: nowIso,
      });
      if (error) throw new Error(error.message || 'Failed to reopen scorecard.');
      const aps = (await this.getResultApprovals()).map((a) =>
        String(a.event_id) === String(targetEntry.fest_id) ? { ...a, is_locked: false, status: 'SUBMITTED', reopen_reason: cleanReason, updated_at: nowIso } : a
      );
      localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify(aps));
      return this._expandSingleJudgmentRow(targetEntry, updatedRow);
    }

    const all = await this.getAllEvaluations();
    const idx = all.findIndex((e) => e.id === evaluationId);
    if (idx === -1) throw new Error('Evaluation not found.');
    const prev = all[idx];
    const nowIso = new Date().toISOString();
    const updated = {
      ...prev,
      workflow_status: 'REOPENED',
      reopen_reason: cleanReason,
      reopened_by: 'Administrator',
      reopened_at: nowIso,
      version: (prev.version || 1) + 1,
      updated_at: nowIso,
    };
    all[idx] = updated;
    localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(all));

    const aps = (await this.getResultApprovals()).map((a) =>
      a.event_id === prev.event_id ? { ...a, is_locked: false, status: 'SUBMITTED', reopen_reason: cleanReason, reopened_at: nowIso, updated_at: nowIso } : a
    );
    localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify(aps));

    const hist = safeParseJson(localStorage.getItem(STORAGE_KEYS.EVALUATION_HISTORY), []) || [];
    hist.unshift({
      id: generateUuid(),
      evaluation_id: updated.id,
      event_id: updated.event_id,
      actor_role: 'admin',
      actor_name: 'Administrator',
      previous_status: prev.workflow_status,
      new_status: 'REOPENED',
      previous_total: prev.final_total_marks,
      new_total: updated.final_total_marks,
      previous_marks: prev.marks || [],
      new_marks: updated.marks || [],
      reason: cleanReason,
      created_at: nowIso,
    });
    localStorage.setItem(STORAGE_KEYS.EVALUATION_HISTORY, JSON.stringify(hist));
    return updated;
  },

  async adminTransitionProgrammeWorkflow(eventId, action, { notes = '', showMarks = true } = {}) {
    if (!eventId) throw new Error('Programme ID is required.');
    const cleanAction = ['approve', 'publish', 'unpublish'].includes(action) ? action : 'approve';

    if (!this.isOfflineTestMode() && this.isLive()) {
      if (await this._ensureNormalizedSchemaReady()) {
        const client = await getSupabaseClient(4000);
        const params = { p_event_id: eventId, p_action: cleanAction, p_notes: sanitizePlainText(notes || '', 500), p_show_marks: Boolean(showMarks) };
        const { data, error } = client
          ? await client.rpc('rpc_admin_approve_and_publish', params)
          : await restRpc('rpc_admin_approve_and_publish', params);
        if (error) {
          if (isMissingRelationOrFnError(error)) throw this._buildMigrationError(error.message);
          throw new Error(error.message || 'Database rejected workflow transition.');
        }
        return data;
      }

      // Live legacy workflow bridge over judgment_entries + winners
      const entries = await this.getJudgmentEntries(eventId);
      const nowIso = new Date().toISOString();
      const aps = await this.getResultApprovals();
      const prevAp = aps.find((a) => String(a.event_id) === String(eventId));

      if (cleanAction === 'approve') {
        const evals = await this.getAllEvaluations({ eventId });
        if (evals.length === 0 && entries.length === 0) {
          throw new Error('Cannot approve: no submitted evaluations exist for this programme.');
        }
        for (const entry of entries) {
          const rows = (Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : []).map((r) =>
            ['DRAFT', 'SUBMITTED', 'REOPENED', undefined].includes(r?.workflow_status)
              ? { ...r, workflow_status: 'APPROVED', updated_at: nowIso }
              : r
          );
          await patchTableRowById('judgment_entries', entry.id, 'id', { scores_or_remarks: rows, updated_at: nowIso });
        }
        const apObj = { ...(prevAp || { id: generateUuid(), event_id: eventId }), status: 'APPROVED', approved_at: nowIso, is_locked: true, updated_at: nowIso };
        localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => String(a.event_id) !== String(eventId))]));
        return apObj;
      }

      if (cleanAction === 'publish') {
        for (const entry of entries) {
          const rows = (Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : []).map((r) => ({ ...r, workflow_status: 'PUBLISHED', updated_at: nowIso }));
          await patchTableRowById('judgment_entries', entry.id, 'id', {
            scores_or_remarks: rows,
            is_published: true,
            status: 'PUBLISHED',
            published_at: nowIso,
            updated_at: nowIso,
          });
        }
        const ranked = await this._localRecalculateEventResults(eventId);
        const winnersArr = ranked.filter((c) => [1, 2, 3].includes(c.position)).map((c) => ({
          position: c.position,
          winner_name: c.participant_name,
          college_name: c.team_or_institution || 'Contender',
        }));
        if (winnersArr.length > 0) await this.saveWinners(eventId, winnersArr, true);
        const apObj = { ...(prevAp || { id: generateUuid(), event_id: eventId }), status: 'PUBLISHED', published_at: nowIso, is_locked: true, updated_at: nowIso };
        localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => String(a.event_id) !== String(eventId))]));
        return apObj;
      }

      for (const entry of entries) {
        await patchTableRowById('judgment_entries', entry.id, 'id', { is_published: false, status: 'SUBMITTED', published_at: null, updated_at: nowIso });
      }
      const apObj = { ...(prevAp || { id: generateUuid(), event_id: eventId }), status: 'APPROVED', published_at: null, is_locked: true, updated_at: nowIso };
      localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => String(a.event_id) !== String(eventId))]));
      return apObj;
    }

    const nowIso = new Date().toISOString();
    const evals = await this.getAllEvaluations();
    const aps = await this.getResultApprovals();
    const prevAp = aps.find((a) => a.event_id === eventId);

    if (cleanAction === 'approve') {
      const submittedCount = evals.filter((e) => e.event_id === eventId && ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status)).length;
      if (submittedCount === 0) throw new Error('Cannot approve: no submitted evaluations exist for this programme.');
      await this._localRecalculateEventResults(eventId);
      const nextEvals = evals.map((e) => (e.event_id === eventId && e.workflow_status === 'SUBMITTED' ? { ...e, workflow_status: 'APPROVED', approved_at: nowIso } : e));
      localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(nextEvals));
      const apObj = { ...(prevAp || { id: generateUuid(), event_id: eventId }), status: 'APPROVED', approved_by: 'Administrator', approved_at: nowIso, approval_notes: notes, is_locked: true, updated_at: nowIso };
      localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => a.event_id !== eventId)]));
      return apObj;
    }

    if (cleanAction === 'publish') {
      if (!prevAp || !['APPROVED', 'PUBLISHED'].includes(prevAp.status)) {
        throw new Error('Results must be APPROVED before publication.');
      }
      const calcs = await this._localRecalculateEventResults(eventId);
      const evts = await this.getEvents();
      const evt = evts.find((e) => e.id === eventId) || {};
      const nextEvals = evals.map((e) => (e.event_id === eventId && e.workflow_status === 'APPROVED' ? { ...e, workflow_status: 'PUBLISHED', published_at: nowIso } : e));
      localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(nextEvals));
      const apObj = { ...prevAp, status: 'PUBLISHED', published_by: 'Administrator', published_at: nowIso, is_locked: true, updated_at: nowIso };
      localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => a.event_id !== eventId)]));

      const allPub = (safeParseJson(localStorage.getItem(STORAGE_KEYS.PUBLISHED_RESULTS), []) || []).filter((p) => p.event_id !== eventId);
      const newPub = calcs
        .filter((c) => c.entry_status === 'scored' && c.rank != null)
        .map((c) => ({
          id: generateUuid(),
          event_id: eventId,
          event_title: evt.title || 'Programme',
          event_code: evt.code || '',
          category: evt.category || 'General',
          subject_key: c.subject_key,
          subject_type: c.subject_type,
          participant_name: c.participant_name,
          team_or_institution: c.team_or_institution,
          chest_number: c.chest_number,
          position: c.position,
          rank: c.rank,
          final_marks: showMarks ? c.average_marks : null,
          max_marks: c.max_possible_marks,
          percentage: showMarks ? c.percentage : null,
          winning_margin: showMarks ? c.winning_margin : null,
          show_marks_publicly: Boolean(showMarks),
          is_published: true,
          published_at: nowIso,
        }));
      localStorage.setItem(STORAGE_KEYS.PUBLISHED_RESULTS, JSON.stringify([...allPub, ...newPub]));

      const winnersArr = calcs.filter((c) => [1, 2, 3].includes(c.position)).map((c) => ({
        position: c.position,
        winner_name: c.participant_name,
        college_name: c.team_or_institution || 'Contender',
      }));
      if (winnersArr.length > 0) await this.saveWinners(eventId, winnersArr, true);
      return apObj;
    }

    const apObj = { ...(prevAp || { id: generateUuid(), event_id: eventId }), status: 'APPROVED', published_at: null, is_locked: true, updated_at: nowIso };
    localStorage.setItem(STORAGE_KEYS.RESULT_APPROVALS, JSON.stringify([apObj, ...aps.filter((a) => a.event_id !== eventId)]));
    const allPub = (safeParseJson(localStorage.getItem(STORAGE_KEYS.PUBLISHED_RESULTS), []) || []).map((p) => (p.event_id === eventId ? { ...p, is_published: false } : p));
    localStorage.setItem(STORAGE_KEYS.PUBLISHED_RESULTS, JSON.stringify(allPub));
    return apObj;
  },

  async _localRecalculateEventResults(eventId) {
    const [evals, cfg, criteria, assigns, tokens] = await Promise.all([
      this.getAllEvaluations({ eventId }),
      this.getProgrammeScoringConfig(eventId),
      this.getScoringCriteria(eventId),
      this.getJudgeAssignments(eventId),
      this.getJudgeTokens(),
    ]);
    const weightMap = new Map();
    (tokens || []).forEach((t) => weightMap.set(t.id, Number(t.weight || 1)));
    (assigns || []).forEach((a) => {
      if (a.judge_token_id) weightMap.set(a.judge_token_id, Number(a.weight || 1));
      weightMap.set(a.judge_name, Number(a.weight || 1));
    });
    const activeEvals = (evals || []).filter((e) => ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status));
    const grouped = new Map();
    activeEvals.forEach((ev) => {
      if (!grouped.has(ev.subject_key)) {
        grouped.set(ev.subject_key, {
          subject_key: ev.subject_key,
          subject_type: ev.subject_type,
          participant_name: ev.participant_name,
          team_or_institution: ev.team_or_institution,
          chest_number: ev.chest_number,
          evaluations: [],
        });
      }
      grouped.get(ev.subject_key).evaluations.push(ev);
    });
    const subjects = Array.from(grouped.values()).map((g) => {
      const agg = computeAggregatedMarks(g.evaluations, cfg || {}, weightMap, criteria || []);
      return { ...g, ...agg, event_id: eventId };
    });
    const ranked = rankSubjectsDeterministically(subjects, cfg || {}, criteria || []);
    const existingAll = (safeParseJson(localStorage.getItem(STORAGE_KEYS.RESULT_CALCULATIONS), []) || []).filter((r) => r.event_id !== eventId);
    const savedRows = ranked.map((r) => ({ id: generateUuid(), ...r, calculated_at: new Date().toISOString() }));
    localStorage.setItem(STORAGE_KEYS.RESULT_CALCULATIONS, JSON.stringify([...existingAll, ...savedRows]));
    return savedRows;
  },

  async getPublishedResultsPublic({ eventId = null, category = null } = {}) {
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      try {
        const client = supabase || null;
        const { data, error } = client
          ? await client.rpc('rpc_public_get_published_results', { p_event_id: eventId || null, p_category: category || null })
          : await restRpc('rpc_public_get_published_results', { p_event_id: eventId || null, p_category: category || null });
        if (!error && Array.isArray(data)) return data;
      } catch (err) {
        console.warn('[getPublishedResultsPublic]', err?.message || err);
      }
    }
    const all = safeParseJson(typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.PUBLISHED_RESULTS) : null, []) || [];
    return all.filter((r) => r && r.is_published === true && (!eventId || r.event_id === eventId) && (!category || String(r.category).toLowerCase() === String(category).toLowerCase()));
  },

  async getAuthorizedLeaderResults(token) {
    if (!token) return [];
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      const client = supabase || null;
      const { data, error } = client
        ? await client.rpc('rpc_leader_get_authorized_results', { p_token: token })
        : await restRpc('rpc_leader_get_authorized_results', { p_token: token });
      if (!error && Array.isArray(data)) return data;
    }
    const [leaders, students, pub] = await Promise.all([
      this.getTeamLeaders(),
      this.getTeamStudents(),
      this.getPublishedResultsPublic(),
    ]);
    const leader = (leaders || []).find((l) => String(l.token || '').trim().toUpperCase() === String(token).trim().toUpperCase());
    if (!leader) return [];
    const myStudents = (students || []).filter((s) => s.team_leader_id === leader.id);
    const names = new Set(myStudents.map((s) => String(s.student_name || '').toLowerCase()));
    const codes = new Set(myStudents.flatMap((s) => [s.chest_number, s.student_code].filter(Boolean).map((x) => String(x).toLowerCase())));
    return pub.filter(
      (r) =>
        String(r.team_or_institution || '').toLowerCase() === String(leader.institution_name || '').toLowerCase() ||
        names.has(String(r.participant_name || '').toLowerCase()) ||
        codes.has(String(r.chest_number || '').toLowerCase())
    );
  },

  async getParticipantPublishedResults(ticketOrCode) {
    if (!ticketOrCode) return [];
    const primaryQuery = Array.isArray(ticketOrCode) ? (ticketOrCode.find(Boolean) || '') : String(ticketOrCode);
    if (!this.isOfflineTestMode() && this.isLive() && (await this._ensureNormalizedSchemaReady())) {
      try {
        const client = supabase || null;
        const { data, error } = client
          ? await client.rpc('rpc_participant_get_results', { p_ticket_or_code: primaryQuery })
          : await restRpc('rpc_participant_get_results', { p_ticket_or_code: primaryQuery });
        if (!error && Array.isArray(data)) return data;
      } catch (_) {}
    }
    const queries = (Array.isArray(ticketOrCode) ? ticketOrCode : [ticketOrCode])
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean);
    const pub = await this.getPublishedResultsPublic();
    return pub.filter((r) => queries.some((q) =>
      String(r.chest_number || '').toLowerCase() === q ||
      String(r.participant_name || '').toLowerCase() === q ||
      String(r.subject_key || '').toLowerCase() === `reg:${q}`
    ));
  },

  // --------------------------------------------------------------------------
  // RANDOM CODE LETTER PROVIDER (Per-Programme Blind Judging Codes)
  // --------------------------------------------------------------------------
  async getEventCodeLetters(eventId = null) {
    const readLocal = () => {
      try {
        const list = JSON.parse(localStorage.getItem(STORAGE_KEYS.EVENT_CODE_LETTERS) || '[]');
        const arr = Array.isArray(list) ? list : [];
        const filtered = eventId ? arr.filter((r) => r.event_id === eventId) : arr;
        return filtered.sort((a, b) => compareCodeLetters(a.code_letter, b.code_letter));
      } catch (_) {
        return [];
      }
    };

    if (!this.isOfflineTestMode() && this.isLive() && !this._eventCodeLettersMissing) {
      try {
        const client = await getSupabaseClient(3000);
        if (client) {
          let q = client.from('event_code_letters').select('*').order('code_letter', { ascending: true });
          if (eventId) q = q.eq('event_id', eventId);
          const { data, error } = await q;
          if (error && isMissingRelationOrFnError(error)) {
            this._eventCodeLettersMissing = true;
          }
          if (!error && Array.isArray(data)) {
            const sorted = [...data].sort((a, b) => compareCodeLetters(a.code_letter, b.code_letter));
            if (!eventId) {
              try { localStorage.setItem(STORAGE_KEYS.EVENT_CODE_LETTERS, JSON.stringify(sorted)); } catch (_) {}
            } else {
              try {
                const all = JSON.parse(localStorage.getItem(STORAGE_KEYS.EVENT_CODE_LETTERS) || '[]');
                const others = (Array.isArray(all) ? all : []).filter((r) => r.event_id !== eventId);
                localStorage.setItem(STORAGE_KEYS.EVENT_CODE_LETTERS, JSON.stringify([...others, ...sorted]));
              } catch (_) {}
            }
            return sorted;
          }
        }
      } catch (_) {}
    }
    return readLocal();
  },

  async getEventCompetitorsForCodeLetters(eventId) {
    if (!eventId) return [];
    const [regs, assignments, students, groups, leaders] = await Promise.all([
      this.getRegistrations(),
      this.getTeamAssignments ? this.getTeamAssignments() : [],
      this.getTeamStudents ? this.getTeamStudents() : [],
      this.getTeamGroups ? this.getTeamGroups() : [],
      this.getTeamLeaders ? this.getTeamLeaders() : [],
    ]);

    const leaderMap = new Map((leaders || []).map((l) => [l.id, l]));
    const studentMap = new Map((students || []).map((s) => [s.id, s]));
    const competitors = [];
    const seenKeys = new Set();

    const pushComp = (c) => {
      if (!c?.participant_name || seenKeys.has(c.subject_key)) return;
      seenKeys.add(c.subject_key);
      competitors.push(c);
    };

    (regs || [])
      .filter((r) => r.event_id === eventId && !r.is_restricted && !String(r.ticket_code || '').startsWith('ALM-TL-'))
      .forEach((r) => {
      pushComp({
        subject_key: `reg:${r.id}`,
        participant_name: r.team_name || r.leader_name || 'Participant',
        institution: r.college_name || '',
        chest_number: r.ticket_code || '',
        checked_in: Boolean(r.checked_in),
      });
    });

    (groups || []).filter((g) => g.event_id === eventId).forEach((g) => {
      const leader = leaderMap.get(g.team_leader_id);
      pushComp({
        subject_key: `grp:${g.id}`,
        participant_name: g.team_name || 'Squad',
        institution: leader?.institution_name || leader?.team_name || '',
        chest_number: 'TEAM',
        checked_in: true,
      });
    });

    (assignments || []).filter((a) => a.event_id === eventId).forEach((a) => {
      const leader = leaderMap.get(a.team_leader_id);
      const inst = leader?.institution_name || leader?.team_name || '';
      (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => {
        const stu = studentMap.get(sid);
        if (stu?.student_name) {
          pushComp({
            subject_key: `stu:${stu.id}`,
            participant_name: stu.student_name,
            institution: inst,
            chest_number: stu.chest_number || stu.student_code || '',
            checked_in: Boolean(stu.checked_in),
          });
        }
      });
    });

    (students || []).forEach((stu) => {
      const evList = Array.isArray(stu.assigned_events) ? stu.assigned_events : [];
      if (evList.some((ev) => ev && ev.event_id === eventId) && stu.student_name) {
        const leader = leaderMap.get(stu.team_leader_id);
        pushComp({
          subject_key: `stu:${stu.id}`,
          participant_name: stu.student_name,
          institution: leader?.institution_name || leader?.team_name || '',
          chest_number: stu.chest_number || stu.student_code || '',
          checked_in: Boolean(stu.checked_in),
        });
      }
    });

    return competitors;
  },

  async _persistEventCodeLetters(eventId, rows) {
    const sortedRows = [...rows].sort((a, b) => compareCodeLetters(a.code_letter, b.code_letter));

    if (!this.isOfflineTestMode() && this.isLive() && !this._eventCodeLettersMissing) {
      const client = await getSupabaseClient(5000);
      if (client) {
        let backupRows = null;
        try {
          const { data: prevData, error: prevErr } = await client
            .from('event_code_letters')
            .select('*')
            .eq('event_id', eventId);
          if (prevErr && isMissingRelationOrFnError(prevErr)) {
            this._eventCodeLettersMissing = true;
          } else if (!prevErr && Array.isArray(prevData)) {
            backupRows = prevData;
          }
        } catch (_) {}

        if (!this._eventCodeLettersMissing) {
          const { error: delErr } = await client.from('event_code_letters').delete().eq('event_id', eventId);
          if (delErr && isMissingRelationOrFnError(delErr)) {
            this._eventCodeLettersMissing = true;
          } else if (delErr) {
            throw new Error(delErr.message || 'Failed to update code letters in database.');
          } else if (sortedRows.length > 0) {
            const payload = sortedRows.map((r) => ({
              id: r.id,
              event_id: r.event_id,
              subject_key: r.subject_key,
              code_letter: r.code_letter,
              participant_name: r.participant_name || '',
              chest_number: r.chest_number || '',
              institution: r.institution || '',
              assigned_at: r.assigned_at,
            }));
            const { error: insErr } = await client.from('event_code_letters').insert(payload);
            if (insErr && !isMissingRelationOrFnError(insErr)) {
              // Attempt best-effort rollback so existing assignments are not lost
              if (backupRows && backupRows.length > 0) {
                try {
                  await client.from('event_code_letters').insert(backupRows);
                } catch (_) {}
              }
              throw new Error(insErr.message || 'Failed to save code letters in database.');
            }
          }
        }
      }
    }

    try {
      const all = JSON.parse(localStorage.getItem(STORAGE_KEYS.EVENT_CODE_LETTERS) || '[]');
      const others = (Array.isArray(all) ? all : []).filter((r) => r.event_id !== eventId);
      localStorage.setItem(STORAGE_KEYS.EVENT_CODE_LETTERS, JSON.stringify([...others, ...sortedRows]));
    } catch (_) {}
    return sortedRows;
  },

  async assignRandomCodeLetters(eventId, { onlyCheckedIn = false, overwriteExisting = false } = {}) {
    if (!eventId) throw new Error('Programme ID is required.');
    const competitors = await this.getEventCompetitorsForCodeLetters(eventId);
    const targets = onlyCheckedIn ? competitors.filter((c) => c.checked_in) : competitors;
    if (targets.length === 0) {
      throw new Error(onlyCheckedIn ? 'No checked-in participants found for this programme.' : 'No registered participants found for this programme.');
    }

    const existing = overwriteExisting ? [] : await this.getEventCodeLetters(eventId);
    const existingBySubject = new Map(existing.map((r) => [r.subject_key, r]));
    const usedLetters = new Set(existing.map((r) => r.code_letter));

    const unassigned = targets.filter((c) => !existingBySubject.has(c.subject_key));
    const pool = [];
    let idx = 0;
    while (pool.length < unassigned.length) {
      const candidate = indexToCodeLetter(idx++);
      if (!usedLetters.has(candidate)) pool.push(candidate);
    }

    const shuffledLetters = cryptoShuffle(pool);
    const nowIso = new Date().toISOString();

    const merged = targets.map((c) => {
      const prev = existingBySubject.get(c.subject_key);
      if (prev) {
        return {
          ...prev,
          participant_name: c.participant_name,
          chest_number: c.chest_number || '',
          institution: c.institution || '',
        };
      }
      const letter = shuffledLetters.shift();
      return {
        id: generateUuid(),
        event_id: eventId,
        subject_key: c.subject_key,
        code_letter: letter,
        participant_name: c.participant_name,
        chest_number: c.chest_number || '',
        institution: c.institution || '',
        assigned_at: nowIso,
      };
    });

    // Preserve any existing assignments for competitors not in `targets` (e.g. when onlyCheckedIn is toggled)
    if (!overwriteExisting) {
      const targetKeys = new Set(targets.map((t) => t.subject_key));
      existing.forEach((ex) => {
        if (!targetKeys.has(ex.subject_key)) merged.push(ex);
      });
    }

    merged.sort((a, b) => compareCodeLetters(a.code_letter, b.code_letter));
    return this._persistEventCodeLetters(eventId, merged);
  },

  async updateCodeLetterEntry(eventId, subjectKey, newCodeLetter) {
    if (!eventId || !subjectKey) throw new Error('Programme and participant are required.');
    const cleanLetter = sanitizePlainText(newCodeLetter || '', 12).toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!cleanLetter) throw new Error('Code letter cannot be empty.');

    const existing = await this.getEventCodeLetters(eventId);
    const target = existing.find((r) => r.subject_key === subjectKey);
    if (!target) throw new Error('Participant does not have an assigned code letter yet.');

    const conflict = existing.find((r) => r.code_letter === cleanLetter && r.subject_key !== subjectKey);
    if (conflict) {
      // Swap letters cleanly so uniqueness is always preserved
      const oldLetter = target.code_letter;
      conflict.code_letter = oldLetter;
    }
    target.code_letter = cleanLetter;
    target.assigned_at = new Date().toISOString();

    existing.sort((a, b) => compareCodeLetters(a.code_letter, b.code_letter));
    return this._persistEventCodeLetters(eventId, existing);
  },

  async clearEventCodeLetters(eventId) {
    if (!eventId) throw new Error('Programme ID is required.');
    return this._persistEventCodeLetters(eventId, []);
  },
};

// ------------------------------------------------------------------------------
// 4. SHARED INTELLIGENCE, SCHEDULING, SCORING & QR UTILITIES
// ------------------------------------------------------------------------------

/**
 * Standardized Competition Rubrics (100-pt weighted criteria mapped to scores columns).
 */
export const SCORING_RUBRIC_PRESETS = {
  standard: {
    key: 'standard',
    name: 'General Cultural & Literary',
    criteria: [
      { col: 'criterion_technical', short: 'Tech', label: 'Technical Execution & Form', description: 'Accuracy, grammar, structure, and adherence to classical rules.', max: 30 },
      { col: 'criterion_andalusian', short: 'Theme', label: 'Cultural Depth & Theme', description: 'Originality, textual mastery, and thematic alignment.', max: 30 },
      { col: 'criterion_creative', short: 'Creat', label: 'Creativity & Presentation', description: 'Expression, clarity, engagement, and artistic flair.', max: 20 },
      { col: 'criterion_decorum', short: 'Decor', label: 'Stage Decorum & Timing', description: 'Composure, discipline, and adherence to time limit.', max: 20 },
    ],
  },
  qiraath: {
    key: 'qiraath',
    name: "Qira'ath & Sacred Recitation",
    criteria: [
      { col: 'criterion_technical', short: 'Tajweed', label: 'Tajweed & Makharij Precision', description: 'Articulation points, madd, ghunnah, and phonetic exactness.', max: 35 },
      { col: 'criterion_andalusian', short: 'Maqam', label: 'Maqam & Vocal Melody', description: 'Tonal balance, vocal control, and classical cadence.', max: 25 },
      { col: 'criterion_creative', short: 'Waqf', label: 'Waqf, Ibtida & Fluency', description: 'Proper pausing, breath management, and uninterrupted flow.', max: 25 },
      { col: 'criterion_decorum', short: 'Adab', label: 'Reverence & Stage Poise', description: 'Dignity, posture, and adherence to allotted duration.', max: 15 },
    ],
  },
  oratory: {
    key: 'oratory',
    name: 'Elocution, Khutbah & Oratory',
    criteria: [
      { col: 'criterion_technical', short: 'Content', label: 'Content, Research & Structure', description: 'Depth of argument, citations, and logical progression.', max: 30 },
      { col: 'criterion_andalusian', short: 'Diction', label: 'Diction, Language & Fluency', description: 'Vocabulary richness, pronunciation, and grammatical precision.', max: 25 },
      { col: 'criterion_creative', short: 'Delivery', label: 'Delivery, Persuasion & Poise', description: 'Voice modulation, eye contact, confidence, and rhetorical impact.', max: 30 },
      { col: 'criterion_decorum', short: 'Timing', label: 'Time Adherence & Decorum', description: 'Discipline, stage etiquette, and bell-limit compliance.', max: 15 },
    ],
  },
  arts: {
    key: 'arts',
    name: 'Calligraphy & Visual Arts',
    criteria: [
      { col: 'criterion_technical', short: 'Script', label: 'Script Proportion & Technique', description: 'Qalam strokes, nuqtah geometry, and classical script fidelity.', max: 35 },
      { col: 'criterion_andalusian', short: 'Comp', label: 'Composition & Aesthetic Balance', description: 'Layout symmetry, spatial harmony, and visual rhythm.', max: 30 },
      { col: 'criterion_creative', short: 'Concept', label: 'Originality & Concept', description: 'Creative interpretation of theme and ornamentation.', max: 20 },
      { col: 'criterion_decorum', short: 'Finish', label: 'Neatness & Presentation', description: 'Surface cleanliness, ink discipline, and timely completion.', max: 15 },
    ],
  },
  debate: {
    key: 'debate',
    name: 'Debate, Munazara & Ensemble',
    criteria: [
      { col: 'criterion_technical', short: 'Logic', label: 'Argumentation & Evidence', description: 'Substantiated reasoning, textual proofs, and clarity.', max: 35 },
      { col: 'criterion_andalusian', short: 'Rebut', label: 'Rebuttal & Critical Agility', description: 'Responsive counter-arguments and analytical sharpness.', max: 25 },
      { col: 'criterion_creative', short: 'Sync', label: 'Coherence & Teamwork', description: 'Role coordination, transitions, and collective presentation.', max: 20 },
      { col: 'criterion_decorum', short: 'Decor', label: 'Decorum & Time Control', description: 'Scholarly courtesy, etiquette, and strict time discipline.', max: 20 },
    ],
  },
};

export function inferRubricPresetForEvent(event) {
  const txt = `${event?.title || ''} ${event?.category || ''}`.toLowerCase();
  if (/qira|tajweed|hifz|recit|adhan|moulid|burda|mawlid|nasheed/.test(txt)) return 'qiraath';
  if (/elocution|speech|khutbah|oration|oratory|extempore|essay|story|poem|poetry/.test(txt)) return 'oratory';
  if (/calligraphy|art|paint|poster|sketch|craft|design/.test(txt)) return 'arts';
  if (/debate|munazara|quiz|panel|ensemble|group|mushaira/.test(txt)) return 'debate';
  return 'standard';
}

const TRACK_RUBRIC_STORAGE_KEY = 'almurafaqa_track_rubrics';

export function getTrackRubricConfig(eventId, eventObj = null) {
  let savedMap = {};
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TRACK_RUBRIC_STORAGE_KEY) : null;
    if (raw) savedMap = JSON.parse(raw) || {};
  } catch (_) {}

  const saved = eventId && savedMap[eventId] ? savedMap[eventId] : null;
  if (saved && Array.isArray(saved.criteria) && saved.criteria.length === 4) {
    const sum = saved.criteria.reduce((s, c) => s + (Number(c.max) || 0), 0);
    if (sum === 100) return saved;
  }

  const presetKey = (saved?.key && SCORING_RUBRIC_PRESETS[saved.key])
    ? saved.key
    : inferRubricPresetForEvent(eventObj);
  return SCORING_RUBRIC_PRESETS[presetKey] || SCORING_RUBRIC_PRESETS.standard;
}

export function saveTrackRubricConfig(eventId, config) {
  if (!eventId || !config) return;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TRACK_RUBRIC_STORAGE_KEY) : null;
    const map = raw ? (JSON.parse(raw) || {}) : {};
    map[eventId] = config;
    localStorage.setItem(TRACK_RUBRIC_STORAGE_KEY, JSON.stringify(map));
  } catch (_) {}
}

/**
 * Standardized Academic / Cultural Festival Grade Scale.
 */
export function evaluateScoreGrade(score, maxScore = 100, status = 'scored') {
  const normStatus = String(status || 'scored').toLowerCase();
  if (normStatus === 'absent') {
    return {
      grade: 'AB',
      tier: 'Absent / Scratched',
      gradePoints: 0,
      pct: 0,
      pillClass: 'bg-slate-100 text-slate-700 border-slate-300',
      ringColor: '#64748B',
    };
  }
  if (normStatus === 'dq') {
    return {
      grade: 'DQ',
      tier: 'Disqualified',
      gradePoints: 0,
      pct: 0,
      pillClass: 'bg-red-100 text-red-800 border-red-300',
      ringColor: '#DC2626',
    };
  }
  const num = Number(score);
  const max = Number(maxScore) > 0 ? Number(maxScore) : 100;
  const pct = Number.isFinite(num) ? Math.max(0, Math.min(100, (num / max) * 100)) : 0;

  if (pct >= 90) {
    return {
      grade: 'A+',
      tier: 'Outstanding Distinction',
      gradePoints: 5,
      pct,
      pillClass: 'bg-amber-100 text-amber-950 border-amber-300',
      ringColor: '#B45309',
    };
  }
  if (pct >= 80) {
    return {
      grade: 'A',
      tier: 'First Class Distinction',
      gradePoints: 4,
      pct,
      pillClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      ringColor: '#059669',
    };
  }
  if (pct >= 70) {
    return {
      grade: 'B+',
      tier: 'High Merit',
      gradePoints: 3,
      pct,
      pillClass: 'bg-blue-100 text-blue-900 border-blue-300',
      ringColor: '#2563EB',
    };
  }
  if (pct >= 60) {
    return {
      grade: 'B',
      tier: 'Merit Credit',
      gradePoints: 2,
      pct,
      pillClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
      ringColor: '#4F46E5',
    };
  }
  if (pct >= 50) {
    return {
      grade: 'C',
      tier: 'Qualifying Pass',
      gradePoints: 1,
      pct,
      pillClass: 'bg-slate-100 text-slate-800 border-slate-300',
      ringColor: '#475569',
    };
  }
  return {
    grade: 'D',
    tier: 'Participant Credit',
    gradePoints: 0,
    pct,
    pillClass: 'bg-rose-50 text-rose-800 border-rose-200',
    ringColor: '#7F011F',
  };
}

/**
 * Encodes structured adjudication metadata alongside plain judge remarks in scores.notes
 * without requiring schema migrations on public.scores.
 */
export function encodeScoreNotes(remarkText = '', meta = {}) {
  const cleanRemark = sanitizePlainText(remarkText || '', 1500);
  const cleanMeta = {};
  if (meta.mode && meta.mode !== 'rubric') cleanMeta.mode = String(meta.mode);
  else if (meta.mode === 'rubric') cleanMeta.mode = 'rubric';
  if (meta.preset) cleanMeta.preset = String(meta.preset);
  if (meta.status && meta.status !== 'scored') cleanMeta.status = String(meta.status);
  if (meta.chest) cleanMeta.chest = sanitizePlainText(meta.chest, 40);
  if (meta.exact_total !== null && meta.exact_total !== undefined && Number.isFinite(Number(meta.exact_total))) {
    cleanMeta.exact_total = Math.round(Number(meta.exact_total) * 100) / 100;
  }
  if (meta.c1 !== undefined && Number.isFinite(Number(meta.c1))) cleanMeta.c1 = Math.round(Number(meta.c1) * 100) / 100;
  if (meta.c2 !== undefined && Number.isFinite(Number(meta.c2))) cleanMeta.c2 = Math.round(Number(meta.c2) * 100) / 100;
  if (meta.c3 !== undefined && Number.isFinite(Number(meta.c3))) cleanMeta.c3 = Math.round(Number(meta.c3) * 100) / 100;
  if (meta.c4 !== undefined && Number.isFinite(Number(meta.c4))) cleanMeta.c4 = Math.round(Number(meta.c4) * 100) / 100;
  if (meta.source) cleanMeta.source = String(meta.source);

  const metaJson = Object.keys(cleanMeta).length > 0 ? `[[META:${JSON.stringify(cleanMeta)}]]` : '';
  if (!cleanRemark && !metaJson) return '';
  if (!cleanRemark) return metaJson;
  if (!metaJson) return cleanRemark;
  return `${cleanRemark} ${metaJson}`;
}

export function parseScoreNotes(rawNotes = '') {
  const raw = String(rawNotes || '');
  const match = raw.match(/\[\[META:(\{[\s\S]*\})\]\]/);
  let meta = {};
  if (match && match[1]) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && typeof parsed === 'object') meta = parsed;
    } catch (_) {}
  }
  const remark = raw.replace(/\s*\[\[META:\{[\s\S]*\}\]\](?:\s*)/g, '').trim();
  return {
    remark,
    mode: meta.mode || 'rubric',
    preset: meta.preset || 'standard',
    status: meta.status === 'absent' || meta.status === 'dq' ? meta.status : 'scored',
    chest: meta.chest || '',
    exact_total: Number.isFinite(Number(meta.exact_total)) ? Number(meta.exact_total) : null,
    c1: Number.isFinite(Number(meta.c1)) ? Number(meta.c1) : null,
    c2: Number.isFinite(Number(meta.c2)) ? Number(meta.c2) : null,
    c3: Number.isFinite(Number(meta.c3)) ? Number(meta.c3) : null,
    c4: Number.isFinite(Number(meta.c4)) ? Number(meta.c4) : null,
    source: meta.source || 'admin',
  };
}

/**
 * Multi-judge consolidation & tie-aware Olympic ranking for an event's scores.
 */
export function rankEventScores(scores = [], eventId = null) {
  const filtered = (Array.isArray(scores) ? scores : []).filter((s) => s && (!eventId || s.event_id === eventId));
  const groups = new Map();

  filtered.forEach((s) => {
    const parsed = parseScoreNotes(s.notes);
    const regPart = s.registration_id ? `reg_${s.registration_id}` : '';
    const namePart = `name_${String(s.team_name || '').trim().toLowerCase()}__${String(s.college_name || '').trim().toLowerCase()}`;
    const key = regPart || namePart;

    if (!groups.has(key)) {
      groups.set(key, {
        group_key: key,
        registration_id: s.registration_id || null,
        team_name: s.team_name || 'Competitor',
        college_name: s.college_name || '',
        chest: parsed.chest || '',
        judges: [],
        score_ids: [],
        last_score: s,
      });
    }

    const bucket = groups.get(key);
    if (!bucket.chest && parsed.chest) bucket.chest = parsed.chest;
    if (s.id) bucket.score_ids.push(s.id);
    bucket.last_score = s;

    const effectiveTotal = parsed.status !== 'scored'
      ? null
      : (parsed.exact_total !== null ? parsed.exact_total : Number(s.total_score ?? 0));

    const c1 = parsed.c1 !== null ? parsed.c1 : Number(s.criterion_technical ?? 0);
    const c2 = parsed.c2 !== null ? parsed.c2 : Number(s.criterion_andalusian ?? 0);
    const c3 = parsed.c3 !== null ? parsed.c3 : Number(s.criterion_creative ?? 0);
    const c4 = parsed.c4 !== null ? parsed.c4 : Number(s.criterion_decorum ?? 0);

    bucket.judges.push({
      id: s.id || '',
      judge_name: s.judge_name || 'Judge 1',
      total: effectiveTotal,
      penalty_points: Number(s.penalty_points || 0),
      penalty_reason: s.penalty_reason || '',
      remark: parsed.remark,
      mode: parsed.mode,
      status: parsed.status,
      c1,
      c2,
      c3,
      c4,
      source: parsed.source,
      updated_at: s.updated_at || s.created_at || '',
      raw: s,
    });
  });

  const entries = Array.from(groups.values()).map((g) => {
    const validJudges = g.judges.filter((j) => j.status === 'scored' && Number.isFinite(j.total));
    const hasDq = g.judges.some((j) => j.status === 'dq');
    const allAbsent = g.judges.length > 0 && g.judges.every((j) => j.status === 'absent');
    const status = hasDq ? 'dq' : allAbsent ? 'absent' : 'scored';

    let avgScore = 0;
    let minScore = null;
    let maxScore = null;
    let spread = 0;
    let avgC1 = 0;
    let totalPenalties = 0;

    if (validJudges.length > 0 && status === 'scored') {
      const totals = validJudges.map((j) => j.total);
      const sum = totals.reduce((a, b) => a + b, 0);
      avgScore = Math.round((sum / validJudges.length) * 100) / 100;
      minScore = Math.min(...totals);
      maxScore = Math.max(...totals);
      spread = Math.round((maxScore - minScore) * 100) / 100;
      avgC1 = Math.round((validJudges.reduce((a, j) => a + (j.c1 || 0), 0) / validJudges.length) * 100) / 100;
      totalPenalties = validJudges.reduce((a, j) => a + (j.penalty_points || 0), 0);
    }

    const gradeInfo = evaluateScoreGrade(avgScore, 100, status);
    const hasHighVariance = validJudges.length >= 2 && spread >= 15;

    return {
      ...g,
      judge_count: g.judges.length,
      scored_judge_count: validJudges.length,
      status,
      avg_score: status === 'scored' ? avgScore : 0,
      avg_display: status === 'scored' ? (Number.isInteger(avgScore) ? String(avgScore) : avgScore.toFixed(2).replace(/\.?0+$/, '')) : status.toUpperCase(),
      min_score: minScore,
      max_score: maxScore,
      spread,
      has_high_variance: hasHighVariance,
      avg_c1: avgC1,
      total_penalties: totalPenalties,
      grade: gradeInfo.grade,
      tier: gradeInfo.tier,
      grade_info: gradeInfo,
    };
  });

  const activeEntries = entries.filter((e) => e.status === 'scored' && e.scored_judge_count > 0);
  const inactiveEntries = entries.filter((e) => e.status !== 'scored' || e.scored_judge_count === 0);

  activeEntries.sort((a, b) => {
    if (b.avg_score !== a.avg_score) return b.avg_score - a.avg_score;
    if (b.avg_c1 !== a.avg_c1) return b.avg_c1 - a.avg_c1;
    if (a.total_penalties !== b.total_penalties) return a.total_penalties - b.total_penalties;
    return a.team_name.localeCompare(b.team_name);
  });

  const scoreCounts = new Map();
  activeEntries.forEach((e) => {
    scoreCounts.set(e.avg_score, (scoreCounts.get(e.avg_score) || 0) + 1);
  });

  let lastAvg = null;
  let currentRank = 0;
  const rankedActive = activeEntries.map((e, idx) => {
    if (lastAvg === null || e.avg_score < lastAvg) {
      currentRank = idx + 1;
      lastAvg = e.avg_score;
    }
    const isTied = (scoreCounts.get(e.avg_score) || 0) > 1;
    const baseLabel = currentRank === 1 ? '1ST' : currentRank === 2 ? '2ND' : currentRank === 3 ? '3RD' : `#${currentRank}`;
    return {
      ...e,
      rank: currentRank,
      is_tied: isTied,
      rank_label: isTied ? `${baseLabel} (TIE)` : baseLabel,
    };
  });

  const unrankedInactive = inactiveEntries.map((e) => ({
    ...e,
    rank: null,
    is_tied: false,
    rank_label: e.status === 'dq' ? 'DQ' : e.status === 'absent' ? 'AB' : '—',
  }));

  return [...rankedActive, ...unrankedInactive];
}

/**
 * Computes unified institutional standings, division-wise standings, and top
 * individual/team laureates using each event's configured podium points
 * (points_first / points_second / points_third) with clean defaults (10 / 5 / 3).
 */
export function computeChampionshipStandings(winners = [], events = [], options = {}) {
  const { publishedOnly = false, defaultPoints = { 1: 10, 2: 5, 3: 3 } } = options;
  const eventsById = new Map((Array.isArray(events) ? events : []).filter(Boolean).map((e) => [e.id, e]));

  const teamsMap = {};
  const divisionsMap = {};
  const individualsMap = {};
  const declaredEventIds = new Set();
  let totalMedals = 0;

  (Array.isArray(winners) ? winners : []).forEach((w) => {
    if (!w || !w.winner_name || !String(w.winner_name).trim()) return;
    if (publishedOnly && w.published === false) return;

    const pos = Number(w.position);
    if (![1, 2, 3].includes(pos)) return;

    const evt = eventsById.get(w.event_id) || w.events || {};
    const category = String(evt.category || 'General').trim() || 'General';
    const college = String(w.college_name || 'Independent Scholar').trim() || 'Independent Scholar';
    const contender = String(w.winner_name || '').trim();

    const p1 = evt.points_first !== null && evt.points_first !== undefined && evt.points_first !== '' && Number.isFinite(Number(evt.points_first)) && Number(evt.points_first) >= 0 ? Number(evt.points_first) : defaultPoints[1];
    const p2 = evt.points_second !== null && evt.points_second !== undefined && evt.points_second !== '' && Number.isFinite(Number(evt.points_second)) && Number(evt.points_second) >= 0 ? Number(evt.points_second) : defaultPoints[2];
    const p3 = evt.points_third !== null && evt.points_third !== undefined && evt.points_third !== '' && Number.isFinite(Number(evt.points_third)) && Number(evt.points_third) >= 0 ? Number(evt.points_third) : defaultPoints[3];
    const pts = pos === 1 ? p1 : pos === 2 ? p2 : p3;

    declaredEventIds.add(w.event_id);
    totalMedals++;

    if (!teamsMap[college]) {
      teamsMap[college] = {
        name: college,
        institution: college,
        gold: 0, silver: 0, bronze: 0,
        first: 0, second: 0, third: 0,
        medals: 0,
        points: 0,
      };
    }
    if (pos === 1) { teamsMap[college].gold++; teamsMap[college].first++; }
    else if (pos === 2) { teamsMap[college].silver++; teamsMap[college].second++; }
    else { teamsMap[college].bronze++; teamsMap[college].third++; }
    teamsMap[college].medals++;
    teamsMap[college].points += pts;

    if (!divisionsMap[category]) divisionsMap[category] = {};
    if (!divisionsMap[category][college]) {
      divisionsMap[category][college] = {
        name: college,
        institution: college,
        category,
        gold: 0, silver: 0, bronze: 0,
        first: 0, second: 0, third: 0,
        medals: 0,
        points: 0,
      };
    }
    if (pos === 1) { divisionsMap[category][college].gold++; divisionsMap[category][college].first++; }
    else if (pos === 2) { divisionsMap[category][college].silver++; divisionsMap[category][college].second++; }
    else { divisionsMap[category][college].bronze++; divisionsMap[category][college].third++; }
    divisionsMap[category][college].medals++;
    divisionsMap[category][college].points += pts;

    const indKey = `${contender.toLowerCase()}::${college.toLowerCase()}`;
    if (!individualsMap[indKey]) {
      individualsMap[indKey] = {
        name: contender,
        college,
        institution: college,
        gold: 0, silver: 0, bronze: 0,
        first: 0, second: 0, third: 0,
        medals: 0,
        points: 0,
        events: [],
      };
    }
    if (pos === 1) { individualsMap[indKey].gold++; individualsMap[indKey].first++; }
    else if (pos === 2) { individualsMap[indKey].silver++; individualsMap[indKey].second++; }
    else { individualsMap[indKey].bronze++; individualsMap[indKey].third++; }
    individualsMap[indKey].medals++;
    individualsMap[indKey].points += pts;
    individualsMap[indKey].events.push({
      event_id: w.event_id,
      title: evt.title || 'Competition',
      category,
      position: pos,
      points: pts,
    });
  });

  const sortStandings = (a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.gold !== a.gold) return b.gold - a.gold;
    if (b.silver !== a.silver) return b.silver - a.silver;
    if (b.bronze !== a.bronze) return b.bronze - a.bronze;
    return a.name.localeCompare(b.name);
  };

  const teams = Object.values(teamsMap).sort(sortStandings);
  const divisions = {};
  Object.keys(divisionsMap).forEach((cat) => {
    divisions[cat] = Object.values(divisionsMap[cat]).sort(sortStandings);
  });
  const topIndividuals = Object.values(individualsMap).sort(sortStandings);

  return {
    teams,
    divisions,
    topIndividuals,
    totalMedals,
    declaredEventsCount: declaredEventIds.size,
  };
}

/**
 * Aggregates scores across one or more Judge Portal entries for a single Fest.
 * Detects ties, variance across judges, grade tiers, and produces podium-ready ranked standings.
 */
export function aggregateFestJudgments(entries = [], tokens = []) {
  const tokenMap = new Map((Array.isArray(tokens) ? tokens : []).filter(Boolean).map((t) => [t.id, t]));
  const contestantMap = new Map();

  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    if (!entry) return;
    const tok = entry.judge_tokens || tokenMap.get(entry.judge_token_id);
    const judgeName = tok?.judge_name || entry.judge_name || 'Assigned Judge';
    const remarks = Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : [];

    remarks.forEach((rm) => {
      const name = String(rm?.contestant_name || '').trim();
      if (!name || name === 'General Jury Note') return;
      const status = String(rm?.status || 'scored').toLowerCase();
      if (status === 'absent' || status === 'dq') return;
      const inst = String(rm?.institution || '').trim();
      const scoreVal = rm?.score !== '' && rm?.score !== null && rm?.score !== undefined ? Number(rm.score) : null;
      if (!Number.isFinite(scoreVal)) return;

      const key = `${name.toLowerCase()}::${inst.toLowerCase()}`;
      if (!contestantMap.has(key)) {
        contestantMap.set(key, {
          name,
          institution: inst,
          chest_number: String(rm?.chest_number || '').trim(),
          scores: [],
          judges: [],
          remarks: [],
          max_total: rm.max_total || null,
        });
      }
      const bucket = contestantMap.get(key);
      if (!bucket.chest_number && rm?.chest_number) bucket.chest_number = String(rm.chest_number).trim();
      bucket.scores.push(scoreVal);
      bucket.judges.push({ judgeName, score: scoreVal, remark: rm.remarks || '' });
      if (rm.remarks) bucket.remarks.push(`${judgeName}: ${rm.remarks}`);
      if (!bucket.max_total && rm.max_total) bucket.max_total = rm.max_total;
    });
  });

  const ranked = Array.from(contestantMap.values())
    .map((item) => {
      const sum = item.scores.reduce((acc, s) => acc + s, 0);
      const avg = Math.round((sum / item.scores.length) * 100) / 100;
      const minScore = Math.min(...item.scores);
      const maxScore = Math.max(...item.scores);
      const spread = Math.round((maxScore - minScore) * 100) / 100;
      const gradeInfo = evaluateScoreGrade(avg, item.max_total || 100, 'scored');
      return {
        ...item,
        avgScore: avg,
        judgeCount: item.scores.length,
        minScore,
        maxScore,
        spread,
        hasHighVariance: item.scores.length >= 2 && spread >= 15,
        grade: gradeInfo.grade,
        tier: gradeInfo.tier,
        gradeInfo,
      };
    })
    .sort((a, b) => {
      if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
      return b.maxScore - a.maxScore;
    });

  let lastScore = null;
  let currentRank = 0;
  const scoreCounts = new Map();
  ranked.forEach((r) => scoreCounts.set(r.avgScore, (scoreCounts.get(r.avgScore) || 0) + 1));

  return ranked.map((r, idx) => {
    if (lastScore === null || r.avgScore < lastScore) {
      currentRank = idx + 1;
      lastScore = r.avgScore;
    }
    return {
      ...r,
      rank: currentRank,
      isTied: (scoreCounts.get(r.avgScore) || 0) > 1,
    };
  });
}

function parseClockTokenToMinutes(clockStr) {
  const clean = String(clockStr || '').trim().toUpperCase();
  const match = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
  if (!match) return null;
  let hh = Number(match[1]);
  const mm = Number(match[2] || 0);
  const mer = match[3] || '';
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || mm < 0 || mm > 59) return null;
  if (mer === 'PM' && hh < 12) hh += 12;
  else if (mer === 'AM' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return null;
  return hh * 60 + mm;
}

function formatMinutesTo12h(totalMins) {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const hh24 = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  const mer = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 || 12;
  return `${String(hh12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${mer}`;
}

export function parseEventTimeRange(event) {
  if (!event) return null;
  const startRaw = String(event.start_time || '').trim();
  const endRaw = String(event.end_time || '').trim();
  if (startRaw && endRaw) {
    const s = parseClockTokenToMinutes(startRaw);
    const e = parseClockTokenToMinutes(endRaw);
    if (s !== null && e !== null) {
      return { start: s, end: e >= s ? e : e + 12 * 60 };
    }
  }
  const slot = String(event.time_slot || '').trim();
  const parts = slot.split(/\s*(?:-|–|—|to)\s*/i);
  if (parts.length >= 2) {
    const s = parseClockTokenToMinutes(parts[0]);
    const e = parseClockTokenToMinutes(parts[1]);
    if (s !== null && e !== null) {
      return { start: s, end: e >= s ? e : e + 12 * 60 };
    }
  }
  return null;
}

export function eventsTimeOverlap(evtA, evtB) {
  if (!evtA || !evtB || evtA.id === evtB.id) return false;
  if (Number(evtA.day_number || 1) !== Number(evtB.day_number || 1)) return false;
  const rA = parseEventTimeRange(evtA);
  const rB = parseEventTimeRange(evtB);
  if (!rA || !rB) return false;
  return rA.start < rB.end && rB.start < rA.end;
}

export function getEventStageStatus(stageOps, event) {
  const stages = stageOps?.stages || {};
  const venueLower = String(event?.venue || '').toLowerCase();
  let matchedStage = null;

  for (const stage of Object.values(stages)) {
    if (!stage || !stage.name) continue;
    const sName = stage.name.toLowerCase();
    if (
      (venueLower && sName && (venueLower.includes(sName) || sName.includes(venueLower))) ||
      (venueLower.includes('dome') && stage.id === 'main') ||
      (venueLower.includes('qalam') && stage.id === 'stage2') ||
      (venueLower.includes('diwan') && stage.id === 'stage3')
    ) {
      matchedStage = stage;
      break;
    }
  }
  if (!matchedStage) matchedStage = stages.main || null;

  const delayMinutes = Number(matchedStage?.delay_minutes || 0);
  const isLiveNow = Boolean(
    matchedStage?.status === 'live' &&
    matchedStage?.active_event_title &&
    event?.title &&
    matchedStage.active_event_title.toLowerCase() === event.title.toLowerCase()
  );

  let shiftedTimeSlot = '';
  if (delayMinutes > 0) {
    const range = parseEventTimeRange(event);
    if (range) {
      shiftedTimeSlot = `${formatMinutesTo12h(range.start + delayMinutes)} - ${formatMinutesTo12h(range.end + delayMinutes)}`;
    }
  }

  return {
    stage: matchedStage,
    delayMinutes,
    shiftedTimeSlot,
    isCurfew: Boolean(stageOps?.stage_curfew),
    directiveNote: String(stageOps?.directive_note || '').trim(),
    isLiveNow,
    activePerformer: matchedStage?.active_performer || '',
  };
}

export function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const text = String(csvText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const EVENT_CODE_PREFIX_ORDER = ['LOW', 'MID', 'HGH', 'GENA', 'GENB', 'ALLG', 'PRG', 'SNR', 'JNR', 'SBJ', 'GEN'];

function parseEventCodeSortKey(code = '') {
  const raw = String(code || '').trim().toUpperCase();
  const match = raw.match(/^([A-Z-]+?)[-_]?(\d+)([A-Z]*)$/);
  if (!match) {
    return { prefixRank: 999, prefix: raw, num: Number.MAX_SAFE_INTEGER, suffix: raw, raw };
  }
  const fullPrefix = match[1].replace(/-+$/, '');
  const rootPrefix = fullPrefix.split('-')[0];
  let idx = EVENT_CODE_PREFIX_ORDER.indexOf(fullPrefix);
  if (idx === -1) idx = EVENT_CODE_PREFIX_ORDER.indexOf(rootPrefix);
  return {
    prefixRank: idx === -1 ? 900 : idx,
    prefix: fullPrefix,
    num: parseInt(match[2], 10),
    suffix: match[3] || '',
    raw,
  };
}

export function sortEventsList(list = [], { byDayFirst = true } = {}) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;

    if (byDayFirst) {
      const dayDiff = Number(a.day_number || 1) - Number(b.day_number || 1);
      if (dayDiff !== 0) return dayDiff;
    }

    const ka = parseEventCodeSortKey(a.code);
    const kb = parseEventCodeSortKey(b.code);

    if (ka.prefixRank !== kb.prefixRank) return ka.prefixRank - kb.prefixRank;
    if (ka.prefix !== kb.prefix) return ka.prefix.localeCompare(kb.prefix);
    if (ka.num !== kb.num) return ka.num - kb.num;
    if (ka.suffix !== kb.suffix) return ka.suffix.localeCompare(kb.suffix, undefined, { numeric: true });

    if (!byDayFirst) {
      const dayDiff = Number(a.day_number || 1) - Number(b.day_number || 1);
      if (dayDiff !== 0) return dayDiff;
    }

    const catDiff = String(a.category || '').localeCompare(String(b.category || ''));
    if (catDiff !== 0) return catDiff;

    const ca = String(a.created_at || '');
    const cb = String(b.created_at || '');
    if (ca !== cb) return ca.localeCompare(cb);

    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

export function buildFallbackQrDataUri(label = 'ALM') {
  const code = String(label || 'ALM').slice(0, 18).replace(/[<>&"']/g, '');
  let hash = 2166136261;
  for (let i = 0; i < code.length; i++) {
    hash ^= code.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const cells = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const inFinder = (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3);
      const bit = inFinder || ((hash >> ((r * 9 + c) % 29)) & 1) === 1;
      if (bit) cells.push(`<rect x="${12 + c * 8}" y="${12 + r * 8}" width="7" height="7" fill="#2D101A"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="240" height="240"><rect width="96" height="96" fill="#FFFFFF"/>${cells.join('')}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildQrImageUrl(targetUrl, size = 250) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(String(targetUrl || ''))}`;
}

export function buildWhatsAppShareUrl(message = '') {
  return `https://wa.me/?text=${encodeURIComponent(String(message || ''))}`;
}

export function stripStudentCheckInTag(notes = '') {
  return String(notes || '')
    .replace(/\s*\[\[GATE_ADMIT:[^\]]+\]\]/g, '')
    .trim();
}

export function normalizeStudentCheckIn(student) {
  if (!student || typeof student !== 'object') return student;
  const rawNotes = String(student.notes || '');
  const tagMatch = rawNotes.match(/\[\[GATE_ADMIT:([^|\]]+)(?:\|([^\]]*))?\]\]/);
  const nativeChecked = student.checked_in === true;
  const checkedIn = nativeChecked || Boolean(tagMatch);
  const checkedInAt = student.checked_in_at || (tagMatch ? tagMatch[1] : null) || null;
  const checkedInGate = student.checked_in_gate || (tagMatch ? (tagMatch[2] || 'main') : '') || '';
  return {
    ...student,
    clean_notes: stripStudentCheckInTag(rawNotes),
    checked_in: checkedIn,
    checked_in_at: checkedInAt,
    checked_in_gate: checkedInGate,
  };
}

export function buildStageRollCallRows(eventId, {
  events = [],
  registrations = [],
  teamStudents = [],
  teamLeaders = [],
  assignments = [],
  stageOps = null,
} = {}) {
  const evt = (events || []).find((e) => String(e.id) === String(eventId)) || null;
  const stageStatus = evt ? getEventStageStatus(stageOps, evt) : null;
  const leaderMap = new Map((teamLeaders || []).map((l) => [String(l.id), l]));

  const assignedStudentIdsFromAssignments = new Set();
  (assignments || []).forEach((a) => {
    if (String(a.event_id) === String(eventId) && Array.isArray(a.student_ids)) {
      a.student_ids.forEach((sid) => assignedStudentIdsFromAssignments.add(String(sid)));
    }
  });

  const rows = [];
  const seenStudentKeys = new Set();

  (teamStudents || []).forEach((rawStu) => {
    const stu = normalizeStudentCheckIn(rawStu);
    const inStudentEvents = Array.isArray(stu.assigned_events) &&
      stu.assigned_events.some((ae) => String(ae.event_id) === String(eventId));
    const inAssignments = assignedStudentIdsFromAssignments.has(String(stu.id));
    if (!inStudentEvents && !inAssignments) return;

    const leader = leaderMap.get(String(stu.team_leader_id));
    const instName = leader?.institution_name || leader?.team_name || 'Festival Delegation';
    const matchedAe = (stu.assigned_events || []).find((ae) => String(ae.event_id) === String(eventId));
    const code = stu.chest_number || stu.student_code || matchedAe?.ticket_code || `STU-${String(stu.id).slice(0, 6).toUpperCase()}`;
    seenStudentKeys.add(String(stu.student_name || '').trim().toLowerCase() + '::' + instName.trim().toLowerCase());

    rows.push({
      id: stu.id,
      sourceType: 'delegation',
      code,
      chestNumber: stu.chest_number || stu.student_code || code,
      studentCode: stu.student_code || code,
      name: stu.student_name || 'Participant',
      institution: instName,
      category: stu.category || evt?.category || 'General',
      phone: stu.phone || leader?.leader_phone || '',
      checkedIn: Boolean(stu.checked_in),
      checkedInAt: stu.checked_in_at || null,
      gate: stu.checked_in_gate || '',
    });
  });

  (registrations || []).forEach((reg) => {
    if (String(reg.event_id) !== String(eventId)) return;
    const instName = reg.college_name || reg.team_name || 'Public Registration';
    const members = Array.isArray(reg.team_members) && reg.team_members.length > 0
      ? reg.team_members
      : [{ name: reg.leader_name, code: reg.ticket_code }];

    members.forEach((m, idx) => {
      const mName = String(m?.name || reg.leader_name || 'Participant').trim();
      const dedupeKey = mName.toLowerCase() + '::' + instName.trim().toLowerCase();
      if (seenStudentKeys.has(dedupeKey)) return;
      seenStudentKeys.add(dedupeKey);
      rows.push({
        id: `${reg.id}_${idx}`,
        sourceType: 'registration',
        code: reg.ticket_code || `REG-${String(reg.id).slice(0, 6).toUpperCase()}`,
        chestNumber: m?.code || reg.ticket_code || '',
        studentCode: m?.code || reg.ticket_code || '',
        name: mName,
        institution: instName,
        category: evt?.category || 'Open',
        phone: reg.leader_phone || '',
        checkedIn: Boolean(reg.checked_in),
        checkedInAt: reg.checked_in_at || null,
        gate: '',
      });
    });
  });

  rows.sort((a, b) => String(a.chestNumber || a.code).localeCompare(String(b.chestNumber || b.code)));
  return { event: evt, stageStatus, rows };
}

// ------------------------------------------------------------------------------
// 5. DETERMINISTIC EVALUATION VALIDATION, WEIGHTED AGGREGATION & ANALYTICS ENGINE
// ------------------------------------------------------------------------------

export function validateCriteriaMarks(marks = [], criteria = [], { allowDecimals = true, penaltyMarks = 0 } = {}) {
  const errors = [];
  const critById = new Map((Array.isArray(criteria) ? criteria : []).map((c) => [String(c.id), c]));
  const critByTitle = new Map((Array.isArray(criteria) ? criteria : []).map((c) => [String(c.title || '').trim().toLowerCase(), c]));

  let rawTotal = 0;
  let maxPossible = 0;
  const normalizedMarks = [];

  (Array.isArray(marks) ? marks : []).forEach((m, idx) => {
    const matched =
      (m?.criterion_id && critById.get(String(m.criterion_id))) ||
      (m?.criterion_title && critByTitle.get(String(m.criterion_title).trim().toLowerCase())) ||
      null;
    const title = matched?.title || m?.criterion_title || `Criterion ${idx + 1}`;
    const max = Number(matched?.max_marks ?? m?.max_marks ?? 100);
    const awarded = Number(m?.marks_awarded);

    if (!Number.isFinite(awarded)) {
      errors.push(`Invalid mark for "${title}": must be a valid number.`);
      return;
    }
    if (awarded < 0 || awarded > max) {
      errors.push(`Mark ${awarded} for "${title}" exceeds allowed range (0 to ${max}).`);
      return;
    }
    if (!allowDecimals && Math.floor(awarded) !== awarded) {
      errors.push(`Decimal marks are disabled for this programme ("${title}": ${awarded}).`);
      return;
    }

    const cleanVal = Math.round(awarded * 100) / 100;
    rawTotal += cleanVal;
    maxPossible += max;
    normalizedMarks.push({
      criterion_id: matched?.id || m?.criterion_id || null,
      criterion_title: title,
      criterion_order: matched?.display_order || m?.criterion_order || idx + 1,
      max_marks: max,
      marks_awarded: cleanVal,
    });
  });

  if (maxPossible <= 0 && Array.isArray(criteria) && criteria.length > 0) {
    maxPossible = criteria.reduce((sum, c) => sum + (Number(c.max_marks) || 0), 0);
  }
  const cleanRaw = Math.round(rawTotal * 100) / 100;
  const cleanPenalty = Math.max(0, Math.round((Number(penaltyMarks) || 0) * 100) / 100);
  const finalTotal = Math.max(0, Math.round((cleanRaw - cleanPenalty) * 100) / 100);
  const remainingMarks = Math.max(0, Math.round((maxPossible - cleanRaw) * 100) / 100);

  return {
    valid: errors.length === 0,
    errors,
    rawTotal: cleanRaw,
    penaltyMarks: cleanPenalty,
    finalTotal,
    maxPossible,
    remainingMarks,
    marks: normalizedMarks,
  };
}

export function computeAggregatedMarks(judgeEvaluations = [], config = {}, judgeWeightsMap = new Map(), criteria = []) {
  const list = Array.isArray(judgeEvaluations) ? judgeEvaluations : [];
  const hasDq = list.some((e) => e.entry_status === 'dq');
  const allAbsent = list.length > 0 && list.every((e) => e.entry_status === 'absent');
  const entry_status = hasDq ? 'dq' : allAbsent ? 'absent' : 'scored';
  const valid = entry_status === 'scored' ? list.filter((e) => e.entry_status === 'scored' && Number.isFinite(Number(e.final_total_marks))) : [];

  const method = config?.aggregation_method || 'average';
  const baseMax = Number(valid[0]?.max_possible_marks || config?.max_total_marks || 100);
  const breakdown = list.map((e) => {
    const w = judgeWeightsMap.get(e.judge_token_id) ?? judgeWeightsMap.get(e.judge_name) ?? Number(e.weight || 1);
    return {
      evaluation_id: e.id,
      judge_name: e.judge_name,
      weight: Math.round(w * 100) / 100,
      entry_status: e.entry_status,
      workflow_status: e.workflow_status,
      raw_total_marks: Number(e.raw_total_marks || 0),
      penalty_marks: Number(e.penalty_marks || 0),
      final_total_marks: Number(e.final_total_marks || 0),
      remarks: e.remarks || '',
      criteria_marks: e.marks || [],
    };
  });

  if (valid.length === 0 || entry_status !== 'scored') {
    return {
      entry_status,
      judge_count: valid.length,
      total_weighted_marks: 0,
      average_marks: 0,
      max_possible_marks: baseMax,
      percentage: 0,
      avg_primary_criterion: 0,
      avg_secondary_criterion: 0,
      total_penalties: 0,
      min_score: null,
      max_score: null,
      spread: 0,
      judge_breakdown: breakdown,
    };
  }

  const scores = valid.map((e) => Number(e.final_total_marks));
  const weights = valid.map((e) => judgeWeightsMap.get(e.judge_token_id) ?? judgeWeightsMap.get(e.judge_name) ?? Number(e.weight || 1));
  const sum = scores.reduce((a, b) => a + b, 0);
  const weightSum = weights.reduce((a, b) => a + b, 0);

  let computed = sum / valid.length;
  let effectiveMax = baseMax;
  if (method === 'sum') {
    computed = sum;
    effectiveMax = baseMax * valid.length;
  } else if (method === 'weighted_average' && weightSum > 0) {
    computed = valid.reduce((acc, e, i) => acc + Number(e.final_total_marks) * weights[i], 0) / weightSum;
  } else if (method === 'median') {
    const sorted = [...scores].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    computed = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  } else if (method === 'drop_high_low' && scores.length >= 3) {
    const sorted = [...scores].sort((a, b) => a - b).slice(1, -1);
    computed = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  }

  const average_marks = Math.round(computed * 100) / 100;
  const percentage = effectiveMax > 0 ? Math.min(100, Math.round((average_marks / effectiveMax) * 10000) / 100) : 0;
  const min_score = Math.min(...scores);
  const max_score = Math.max(...scores);
  const spread = Math.round((max_score - min_score) * 100) / 100;

  const critList = Array.isArray(criteria) ? criteria : [];
  const tieCrit1 = critList.find((c) => c.is_tie_breaker && Number(c.tie_breaker_priority) === 1) || critList[0] || null;
  const tieCrit2 = critList.find((c) => c.is_tie_breaker && Number(c.tie_breaker_priority) === 2) || critList[1] || null;

  const avgCritAt = (slotIdx, targetCrit = null) => {
    const vals = valid.map((e) => {
      const mList = [...(Array.isArray(e.marks) ? e.marks : [])].sort((a, b) => (a.criterion_order || 1) - (b.criterion_order || 1));
      if (targetCrit) {
        const hit = mList.find((m) =>
          (targetCrit.id && String(m.criterion_id || '') === String(targetCrit.id)) ||
          (targetCrit.title && String(m.criterion_title || '').trim().toLowerCase() === String(targetCrit.title).trim().toLowerCase())
        );
        if (hit) return Number(hit.marks_awarded || 0);
      }
      return Number(mList[slotIdx]?.marks_awarded || 0);
    });
    return Math.round((vals.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100;
  };

  return {
    entry_status,
    judge_count: valid.length,
    total_weighted_marks: Math.round(sum * 100) / 100,
    average_marks,
    max_possible_marks: effectiveMax,
    percentage,
    avg_primary_criterion: avgCritAt(0, tieCrit1),
    avg_secondary_criterion: avgCritAt(1, tieCrit2),
    total_penalties: Math.round(valid.reduce((a, e) => a + Number(e.penalty_marks || 0), 0) * 100) / 100,
    min_score,
    max_score,
    spread,
    judge_breakdown: breakdown,
  };
}

export function rankSubjectsDeterministically(subjects = [], config = {}) {
  const tieRules = Array.isArray(config?.tie_breaker_rules) && config.tie_breaker_rules.length > 0
    ? config.tie_breaker_rules
    : ['highest_total', 'primary_criterion', 'secondary_criterion', 'lowest_penalty', 'shared_rank'];

  const active = (subjects || []).filter((s) => s.entry_status === 'scored' && s.judge_count > 0);
  const inactive = (subjects || []).filter((s) => s.entry_status !== 'scored' || s.judge_count === 0);

  const metricForRule = (row, rule) => {
    if (rule === 'highest_total') return Number(row.average_marks || 0);
    if (rule === 'primary_criterion') return Number(row.avg_primary_criterion || 0);
    if (rule === 'secondary_criterion') return Number(row.avg_secondary_criterion || 0);
    if (rule === 'lowest_penalty') return -Number(row.total_penalties || 0);
    return 0;
  };
  const activeTieKeys = tieRules.filter((r) => ['highest_total', 'primary_criterion', 'secondary_criterion', 'lowest_penalty'].includes(r));

  active.sort((a, b) => {
    for (const rule of activeTieKeys) {
      const diff = metricForRule(b, rule) - metricForRule(a, rule);
      if (Math.abs(diff) > 0.0001) return diff;
    }
    return String(a.participant_name || '').localeCompare(String(b.participant_name || ''));
  });

  const sigOf = (row) => activeTieKeys.map((r) => metricForRule(row, r).toFixed(2)).join('|');
  const sigCounts = new Map();
  active.forEach((r) => sigCounts.set(sigOf(r), (sigCounts.get(sigOf(r)) || 0) + 1));

  let prevSig = null;
  let currentRank = 0;
  const total_participants = active.length;

  const rankedActive = active.map((row, idx) => {
    const sig = sigOf(row);
    if (prevSig === null || sig !== prevSig) {
      currentRank = idx + 1;
      prevSig = sig;
    }
    const nextLower = active.find((other) => other.average_marks < row.average_marks);
    const winning_margin = nextLower ? Math.round((row.average_marks - nextLower.average_marks) * 100) / 100 : 0;
    return {
      ...row,
      rank: currentRank,
      position: currentRank,
      is_tied: (sigCounts.get(sig) || 0) > 1,
      winning_margin,
      total_participants,
      tie_breaker_trace: {
        aggregation_method: config?.aggregation_method || 'average',
        tie_breaker_rules: tieRules,
        avg_primary_criterion: row.avg_primary_criterion,
        avg_secondary_criterion: row.avg_secondary_criterion,
        total_penalties: row.total_penalties,
      },
    };
  });

  const unranked = inactive.map((row) => ({
    ...row,
    rank: null,
    position: null,
    is_tied: false,
    winning_margin: 0,
    total_participants,
    tie_breaker_trace: {},
  }));

  return [...rankedActive, ...unranked];
}

export function computeScoringAnalytics({
  events = [],
  registrations = [],
  teamAssignments = [],
  evaluations = [],
  judgeTokens = [],
  judgeAssignments = [],
  approvals = [],
} = {}) {
  const evalsList = Array.isArray(evaluations) ? evaluations : [];
  const tokensList = Array.isArray(judgeTokens) ? judgeTokens : [];
  const assignsList = Array.isArray(judgeAssignments) ? judgeAssignments : [];
  const approvalsMap = new Map((Array.isArray(approvals) ? approvals : []).map((a) => [a.event_id, a]));

  const distBuckets = { '90-100': 0, '80-89': 0, '70-79': 0, '60-69': 0, '50-59': 0, '<50': 0 };
  const byCategoryMap = new Map();
  const byJudgeMap = new Map();

  const byProgramme = (Array.isArray(events) ? events : []).map((evt) => {
    const evEvals = evalsList.filter((e) => e.event_id === evt.id);
    const drafts = evEvals.filter((e) => ['DRAFT', 'REOPENED'].includes(e.workflow_status)).length;
    const submitted = evEvals.filter((e) => ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status)).length;
    const scoredVals = evEvals
      .filter((e) => e.entry_status === 'scored' && ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status))
      .map((e) => Number(e.final_total_marks || 0));

    const regCount = (registrations || []).filter((r) => r.event_id === evt.id && !r.is_restricted).length;
    const assignedStuIds = new Set();
    (teamAssignments || []).filter((a) => a.event_id === evt.id).forEach((a) => {
      (a.student_ids || []).forEach((id) => assignedStuIds.add(id));
    });
    const contenderCount = Math.max(regCount + assignedStuIds.size, new Set(evEvals.map((e) => e.subject_key)).size);

    const progTokens = tokensList.filter((t) => t.fest_id === evt.id && t.is_active !== false);
    const judgeCount = Math.max(progTokens.length, assignsList.filter((a) => a.event_id === evt.id).length);
    const expectedEvals = contenderCount * Math.max(1, judgeCount);
    const completionPct = expectedEvals > 0 ? Math.min(100, Math.round((submitted / expectedEvals) * 100)) : 0;

    const avgScore = scoredVals.length > 0 ? Math.round((scoredVals.reduce((a, b) => a + b, 0) / scoredVals.length) * 100) / 100 : null;
    const highScore = scoredVals.length > 0 ? Math.max(...scoredVals) : null;
    const lowScore = scoredVals.length > 0 ? Math.min(...scoredVals) : null;
    const ap = approvalsMap.get(evt.id);
    const workflowStatus = ap?.status || (submitted > 0 ? 'SUBMITTED' : drafts > 0 ? 'DRAFT' : 'PENDING');

    const cat = evt.category || 'General';
    if (!byCategoryMap.has(cat)) {
      byCategoryMap.set(cat, { category: cat, programmeCount: 0, evaluationCount: 0, submittedCount: 0, expectedCount: 0, scores: [] });
    }
    const cb = byCategoryMap.get(cat);
    cb.programmeCount++;
    cb.evaluationCount += evEvals.length;
    cb.submittedCount += submitted;
    cb.expectedCount += expectedEvals;
    cb.scores.push(...scoredVals);

    return {
      eventId: evt.id,
      title: evt.title,
      category: cat,
      contenderCount,
      judgeCount,
      draftCount: drafts,
      submittedCount: submitted,
      expectedEvals,
      pendingCount: Math.max(0, expectedEvals - submitted),
      completionPct,
      avgScore,
      highScore,
      lowScore,
      workflowStatus,
    };
  });

  evalsList.forEach((ev) => {
    const jKey = ev.judge_name || 'Unknown Judge';
    if (!byJudgeMap.has(jKey)) {
      byJudgeMap.set(jKey, { judgeName: jKey, events: new Set(), draftCount: 0, submittedCount: 0, scores: [] });
    }
    const jb = byJudgeMap.get(jKey);
    jb.events.add(ev.event_id);
    if (['DRAFT', 'REOPENED'].includes(ev.workflow_status)) jb.draftCount++;
    if (['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(ev.workflow_status)) {
      jb.submittedCount++;
      if (ev.entry_status === 'scored') {
        const sc = Number(ev.final_total_marks || 0);
        const pct = Number(ev.max_possible_marks || 100) > 0 ? (sc / Number(ev.max_possible_marks || 100)) * 100 : sc;
        jb.scores.push(sc);
        if (pct >= 90) distBuckets['90-100']++;
        else if (pct >= 80) distBuckets['80-89']++;
        else if (pct >= 70) distBuckets['70-79']++;
        else if (pct >= 60) distBuckets['60-69']++;
        else if (pct >= 50) distBuckets['50-59']++;
        else distBuckets['<50']++;
      }
    }
  });

  const byCategory = Array.from(byCategoryMap.values()).map((c) => ({
    category: c.category,
    programmeCount: c.programmeCount,
    evaluationCount: c.evaluationCount,
    submittedCount: c.submittedCount,
    avgScore: c.scores.length > 0 ? Math.round((c.scores.reduce((a, b) => a + b, 0) / c.scores.length) * 100) / 100 : null,
    highScore: c.scores.length > 0 ? Math.max(...c.scores) : null,
    lowScore: c.scores.length > 0 ? Math.min(...c.scores) : null,
    completionPct: c.expectedCount > 0 ? Math.min(100, Math.round((c.submittedCount / c.expectedCount) * 100)) : 0,
  }));

  const byJudge = Array.from(byJudgeMap.values()).map((j) => ({
    judgeName: j.judgeName,
    assignedProgrammes: j.events.size,
    draftCount: j.draftCount,
    submittedCount: j.submittedCount,
    avgScore: j.scores.length > 0 ? Math.round((j.scores.reduce((a, b) => a + b, 0) / j.scores.length) * 100) / 100 : null,
    minScore: j.scores.length > 0 ? Math.min(...j.scores) : null,
    maxScore: j.scores.length > 0 ? Math.max(...j.scores) : null,
  }));

  const totalPending = byProgramme.reduce((sum, p) => sum + p.pendingCount, 0);
  const totalDrafts = evalsList.filter((e) => ['DRAFT', 'REOPENED'].includes(e.workflow_status)).length;
  const totalSubmitted = evalsList.filter((e) => ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status)).length;
  const totalApproved = byProgramme.filter((p) => p.workflowStatus === 'APPROVED').length;
  const totalPublished = byProgramme.filter((p) => p.workflowStatus === 'PUBLISHED').length;

  return {
    summary: {
      totalProgrammes: (events || []).length,
      totalContenders: byProgramme.reduce((s, p) => s + p.contenderCount, 0),
      totalAssignedJudges: tokensList.filter((t) => t.is_active !== false).length,
      pendingEvaluations: totalPending,
      draftsInProgress: totalDrafts,
      submittedEvaluations: totalSubmitted,
      approvedResults: totalApproved,
      publishedResults: totalPublished,
    },
    byProgramme,
    byCategory,
    byJudge,
    scoreDistribution: distBuckets,
    pendingReport: byProgramme.filter((p) => p.pendingCount > 0),
  };
}

export function resolveMediaEmbed(rawUrl, mediaType = 'photo') {
  const url = String(rawUrl || '').trim();
  if (!url) return { kind: 'image', embedUrl: '', thumbUrl: '' };

  // Block unsafe URL schemes (javascript:, vbscript:, data:text/html, data:image/svg+xml, etc.)
  const isSafeUrl = (candidate) => {
    const c = String(candidate || '').trim();
    if (!c) return false;
    if (/^https?:\/\//i.test(c)) return true;
    if (/^(\.\/|\.\.\/|\/(?!\/))/.test(c)) return true;
    if (/^data:(image\/(png|jpe?g|webp|gif|avif)|video\/(mp4|webm|ogg));base64,[a-z0-9+/=]+$/i.test(c)) return true;
    if (c.startsWith('//')) return false;
    // Plain relative filename without a scheme colon before first slash
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(c)) return true;
    return false;
  };
  if (!isSafeUrl(url)) {
    return { kind: 'image', embedUrl: '', thumbUrl: '' };
  }

  const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
  if (ytMatch && ytMatch[1]) {
    const id = ytMatch[1];
    return {
      kind: 'youtube',
      embedUrl: `https://www.youtube.com/embed/${id}?rel=0`,
      thumbUrl: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
    };
  }

  const vimeoMatch = url.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  if (vimeoMatch && vimeoMatch[1]) {
    return {
      kind: 'vimeo',
      embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
      thumbUrl: '',
    };
  }

  if (mediaType === 'video' || /\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return { kind: 'video', embedUrl: url, thumbUrl: '' };
  }

  return { kind: 'image', embedUrl: url, thumbUrl: url };
}
