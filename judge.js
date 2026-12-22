// ==============================================================================
// AL MURAFAQA • TOKEN-GATED JUDGE PORTAL CONTROLLER (judge.js)
// Fest-locked adjudication, spreadsheet scoring grid, live revocation checks.
// ==============================================================================

import {
  db,
  getSupabaseClient,
  sanitizePlainText,
  SCORING_RUBRIC_PRESETS,
  inferRubricPresetForEvent,
  evaluateScoreGrade,
  validateCriteriaMarks,
  generateUuid,
} from './supabase-config.js';

const SESSION_KEY = 'almurafaqa_judge_session_token';
const DRAFT_KEY_PREFIX = 'almurafaqa_judge_draft_';
const SC_DRAFT_KEY_PREFIX = 'almurafaqa_judge_eval_draft_';

let activeToken = '';
let activeTokenRecord = null;
let activeFest = null;
let activeEntry = null;
let assignedFestsList = [];
let assignedEntriesList = [];
let workspaceConfig = null;
let workspaceAssignment = null;
let workspaceApproval = null;
let workspaceCriteria = [];
let workspaceCompetitors = [];
let workspaceEvaluations = [];
let selectedSubjectKey = '';
let pendingSubmitClientSubId = '';
let advanceAfterSubmit = false;
let lastFailedSaveArgs = null;
let rulesState = [];
let remarksState = [];
let realtimeChannel = null;
let heartbeatTimer = null;
let isDirty = false;
let judgeBlindMode = false;

function getDraftStorageKey() {
  if (!activeToken || !activeFest?.id) return '';
  return `${DRAFT_KEY_PREFIX}${activeToken}_${activeFest.id}`;
}

function updateDraftStatusBadge(text, cls = 'bg-slate-100 text-slate-600') {
  const el = document.getElementById('judge-draft-status');
  if (!el) return;
  el.className = `px-2 py-0.5 rounded-full font-semibold text-[10px] ${cls}`;
  el.textContent = text;
}

function saveLocalDraft() {
  isDirty = true;
  const key = getDraftStorageKey();
  if (!key) return;
  try {
    const summaryVal = document.getElementById('judge-rules-summary')?.value || '';
    localStorage.setItem(key, JSON.stringify({
      saved_at: Date.now(),
      rules: rulesState,
      rules_summary: summaryVal,
      scores_or_remarks: remarksState
    }));
    updateDraftStatusBadge('Unsynced local draft auto-saved', 'bg-amber-100 text-amber-900');
  } catch (_) {}
}

function clearLocalDraft() {
  isDirty = false;
  const key = getDraftStorageKey();
  if (key) {
    try { localStorage.removeItem(key); } catch (_) {}
  }
  updateDraftStatusBadge('Synced with Admin', 'bg-emerald-100 text-emerald-800');
}

window.addEventListener('beforeunload', (e) => {
  if (isDirty && activeToken) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('judge-toast-container');
  if (!container) return;
  const styles = {
    success: 'bg-emerald-900 text-white border-emerald-700',
    error: 'bg-red-900 text-white border-red-700',
    warning: 'bg-amber-900 text-white border-amber-700',
    info: 'bg-slate-900 text-white border-slate-700',
  };
  const toast = document.createElement('div');
  toast.className = `px-4 py-3 rounded-xl border shadow-xl text-xs font-semibold flex items-center justify-between gap-3 ${styles[type] || styles.info}`;
  toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'opacity-70 hover:opacity-100 text-white font-bold px-1';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => toast.remove());
  toast.appendChild(closeBtn);
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

function setAuthError(message = '') {
  const box = document.getElementById('judge-auth-error');
  const txt = document.getElementById('judge-auth-error-text');
  if (!box || !txt) return;
  if (!message) {
    box.classList.add('hidden');
    return;
  }
  txt.textContent = message;
  box.classList.remove('hidden');
}

function showAuthGate(errorMsg = '') {
  activeToken = '';
  activeTokenRecord = null;
  activeFest = null;
  activeEntry = null;
  assignedFestsList = [];
  assignedEntriesList = [];
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}

  document.getElementById('view-judge-dashboard')?.classList.add('hidden');
  document.getElementById('view-judge-auth')?.classList.remove('hidden');
  setAuthError(errorMsg);
}

function updatePublicationStatusPill(entry) {
  const badge = document.getElementById('judge-pub-status-badge');
  const publicBtn = document.getElementById('btn-view-public-judgment');
  const syncedLabel = document.getElementById('judge-last-synced-label');
  if (!badge) return;

  if (entry?.is_published === true) {
    badge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-600"></span><span>Published to Public</span>';
    if (publicBtn && activeFest?.id) {
      publicBtn.href = `judgment.html?festId=${encodeURIComponent(activeFest.id)}`;
      publicBtn.classList.remove('hidden');
    }
  } else if (entry && (entry.status === 'SUBMITTED' || (Array.isArray(entry.rules) && entry.rules.length > 0) || (entry.rules_summary || '').trim())) {
    badge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 text-blue-800 border border-blue-200 text-xs font-bold';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-blue-600 animate-pulse"></span><span>Synced with Admin – Awaiting Publication</span>';
    publicBtn?.classList.add('hidden');
  } else {
    badge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 text-xs font-bold';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500"></span><span>Draft – Ready to Sync</span>';
    publicBtn?.classList.add('hidden');
  }

  if (syncedLabel) {
    syncedLabel.textContent = entry?.updated_at
      ? `Last synced: ${new Date(entry.updated_at).toLocaleString()}`
      : 'Not yet synced with Admin';
  }
}

function getScoredCriterionRules() {
  return rulesState.filter((r) => {
    const pts = Number(r.max_points);
    return Number.isFinite(pts) && pts > 0;
  });
}

function getRubricMaxTotal(scoredRules = getScoredCriterionRules()) {
  return scoredRules.reduce((sum, r) => sum + Number(r.max_points || 0), 0);
}

function computeRowTotal(row, scoredRules = getScoredCriterionRules()) {
  if (!row) return null;
  const status = String(row.status || 'scored').toLowerCase();
  if (status === 'absent' || status === 'dq') return null;
  const penalty = Math.max(0, Number(row.penalty_points || 0) || 0);
  const rubricMax = getRubricMaxTotal(scoredRules);

  if (scoredRules.length === 0) {
    if (row.score === '' || row.score === null || row.score === undefined) return null;
    const n = Number(row.score);
    return Number.isFinite(n) && n >= 0 ? Math.max(0, Math.round((n - penalty) * 100) / 100) : null;
  }
  const map = row.criteria_scores && typeof row.criteria_scores === 'object' ? row.criteria_scores : {};
  let hasAny = false;
  let sum = 0;
  scoredRules.forEach((rule) => {
    const v = map[rule.id];
    if (v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))) {
      hasAny = true;
      sum += Number(v);
    }
  });
  if (hasAny) {
    const clamped = Math.max(0, Math.min(rubricMax > 0 ? rubricMax : sum, sum - penalty));
    return Math.round(clamped * 100) / 100;
  }
  if (row.score !== '' && row.score !== null && row.score !== undefined && Number.isFinite(Number(row.score))) {
    return Math.max(0, Math.round(Number(row.score) * 100) / 100);
  }
  return null;
}

function renderAssignedProgrammeSwitcher() {
  const switcher = document.getElementById('judge-programme-switcher');
  const countPill = document.getElementById('judge-assigned-count-pill');
  const selectEl = document.getElementById('judge-assigned-fest-select');
  const pillsEl = document.getElementById('judge-assigned-pills-list');
  const scopeChip = document.getElementById('judge-scope-chip');

  const count = assignedFestsList.length;
  if (scopeChip) {
    scopeChip.textContent = count > 1 ? `${count} Assigned Programmes` : count === 1 ? 'Assigned Programme Desk' : 'Judge Account Active';
  }
  if (!switcher) return;
  if (count === 0) {
    switcher.classList.add('hidden');
    return;
  }

  switcher.classList.remove('hidden');
  if (countPill) countPill.textContent = `${count} programme${count === 1 ? '' : 's'}`;

  const entryStatusMap = new Map();
  (assignedEntriesList || []).forEach((e) => {
    if (e?.fest_id) entryStatusMap.set(e.fest_id, e);
  });

  if (selectEl) {
    selectEl.innerHTML = assignedFestsList.map((f) => {
      const hasSaved = entryStatusMap.has(f.id);
      const codeStr = f.code ? `[${f.code}] ` : '';
      return `<option value="${escapeHtml(f.id)}">${hasSaved ? '✓ ' : ''}${escapeHtml(codeStr + (f.title || 'Programme'))} (${escapeHtml(f.category || 'General')})</option>`;
    }).join('');
    if (activeFest?.id) selectEl.value = activeFest.id;
  }

  if (pillsEl) {
    pillsEl.innerHTML = assignedFestsList.map((f) => {
      const isCur = activeFest?.id === f.id;
      const ent = entryStatusMap.get(f.id);
      const isSubmitted = ent && (ent.status === 'SUBMITTED' || ent.is_published);
      const cls = isCur
        ? 'bg-indigo-700 text-white border-indigo-700 shadow-xs'
        : 'bg-slate-50 hover:bg-indigo-50 text-slate-700 border-slate-200 hover:border-indigo-300';
      return `
        <button type="button" class="btn-switch-judge-programme px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${cls}" data-fest-id="${escapeHtml(f.id)}">
          ${f.code ? `<span class="font-mono text-[10px] opacity-80">${escapeHtml(f.code)}</span>` : ''}
          <span>${escapeHtml(f.title || 'Programme')}</span>
          ${isSubmitted ? `<span class="material-symbols-outlined text-[14px] ${isCur ? 'text-emerald-200' : 'text-emerald-600'}">check_circle</span>` : ''}
        </button>
      `;
    }).join('');

    pillsEl.querySelectorAll('.btn-switch-judge-programme').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fid = btn.getAttribute('data-fest-id');
        if (fid && fid !== activeFest?.id) switchJudgeProgramme(fid);
      });
    });
  }
}

async function switchJudgeProgramme(targetFestId) {
  if (!activeToken || !targetFestId) return;
  try {
    if (isDirty) saveLocalDraft();
    selectedSubjectKey = '';
    const ws = await db.loadJudgeWorkspace(activeToken, { touchActivity: false, festId: targetFestId });
    populateWorkspace(ws);
    if (ws?.fest?.title) {
      showToast(`Switched to Programme: ${ws.fest.title}`, 'info');
    }
  } catch (err) {
    showToast('Could not switch programme: ' + (err?.message || err), 'error');
  }
}

function populateWorkspace(verified) {
  activeTokenRecord = verified.tokenRecord;
  assignedFestsList = Array.isArray(verified.assignedFests)
    ? verified.assignedFests
    : (verified.programme || verified.fest ? [verified.programme || verified.fest] : []);
  assignedEntriesList = Array.isArray(verified.assignedEntries) ? verified.assignedEntries : [];
  activeFest = verified.programme || verified.fest || assignedFestsList[0] || null;
  activeEntry = verified.legacyEntry || verified.entry || null;
  activeToken = activeTokenRecord.token;

  try { sessionStorage.setItem(SESSION_KEY, activeToken); } catch (_) {}

  document.getElementById('view-judge-auth')?.classList.add('hidden');
  document.getElementById('view-judge-dashboard')?.classList.remove('hidden');
  document.getElementById('badge-judge-token-chip').textContent = activeToken;

  renderAssignedProgrammeSwitcher();

  const emptyStateEl = document.getElementById('judge-no-programmes-state');
  const activeContainerEl = document.getElementById('judge-active-workspace-container');

  if (!activeFest) {
    emptyStateEl?.classList.remove('hidden');
    activeContainerEl?.classList.add('hidden');
    const emptyTitle = document.getElementById('judge-empty-title');
    if (emptyTitle) emptyTitle.textContent = `Welcome, ${activeTokenRecord.judge_name || 'Judge'} — No Programmes Assigned Yet`;
    document.getElementById('header-fest-title').textContent = 'Waiting for Programme Assignment';
    document.getElementById('header-judge-meta').textContent = `Judge: ${activeTokenRecord.judge_name} • Code: ${activeToken}`;
    updatePublicationStatusPill(null);
    startSessionSecurityWatch();
    return;
  }

  emptyStateEl?.classList.add('hidden');
  activeContainerEl?.classList.remove('hidden');

  workspaceConfig = verified.config || {
    event_id: activeFest.id,
    competition_mode: activeFest.participation_type === 'team' ? 'team' : 'individual',
    category_type: activeFest.category || 'General',
    allow_decimals: true,
    aggregation_method: 'average',
    max_total_marks: 100,
  };
  workspaceAssignment = verified.assignment || {
    weight: activeTokenRecord.weight || 1,
    instructions: activeTokenRecord.instructions || '',
  };
  workspaceApproval = verified.approval || null;
  workspaceCriteria = Array.isArray(verified.criteria) ? verified.criteria : [];
  workspaceCompetitors = Array.isArray(verified.competitors) ? verified.competitors : [];
  workspaceEvaluations = Array.isArray(verified.evaluations) ? verified.evaluations : [];

  const presetSel = document.getElementById('select-judge-rubric-preset');
  if (presetSel) presetSel.value = inferRubricPresetForEvent(activeFest);

  const codePart = activeFest.code ? `${activeFest.code} • ` : '';
  document.getElementById('header-fest-title').textContent = activeFest.title || 'Assigned Fest';
  document.getElementById('header-judge-meta').textContent = `Judge: ${activeTokenRecord.judge_name} • ${codePart}${activeFest.category || 'Programme'} • Venue: ${activeFest.venue || 'Main Stage'}`;
  document.getElementById('badge-judge-token-chip').textContent = activeToken;

  document.getElementById('fest-banner-title').textContent = activeFest.title || 'Assigned Fest';
  const customInstr = workspaceAssignment?.instructions || activeFest.rules || '';
  document.getElementById('fest-banner-details').textContent = `${codePart}${activeFest.category || 'Programme'} • ${workspaceConfig.competition_mode === 'team' ? 'Team Event' : 'Individual Event'} • Day ${activeFest.day_number || 1} (${activeFest.time_slot || 'TBA'}) • ${activeFest.venue || 'Main Stage'}${customInstr ? ` — Instructions: ${customInstr}` : ''}`;
  document.getElementById('fest-banner-judge').textContent = `${activeTokenRecord.judge_name}${activeTokenRecord.judge_email ? ` (${activeTokenRecord.judge_email})` : ''}`;

  const decBadge = document.getElementById('judge-config-decimals-badge');
  if (decBadge) {
    decBadge.textContent = workspaceConfig.allow_decimals !== false ? 'Decimals: Allowed' : 'Whole Marks Only';
  }
  const weightBadge = document.getElementById('judge-config-weight-badge');
  if (weightBadge) {
    weightBadge.textContent = `Weight: ${Number(workspaceAssignment?.weight || 1).toFixed(2).replace(/\.?0+$/, '')}x`;
  }
  const progLockBadge = document.getElementById('judge-sc-programme-lock-badge');
  if (progLockBadge) {
    if (workspaceApproval?.status === 'PUBLISHED') {
      progLockBadge.className = 'px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold uppercase tracking-wider';
      progLockBadge.textContent = 'Published & Locked';
    } else if (workspaceApproval?.is_locked || workspaceApproval?.status === 'APPROVED') {
      progLockBadge.className = 'px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase tracking-wider';
      progLockBadge.textContent = 'Approved & Locked';
    } else {
      progLockBadge.className = 'px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase tracking-wider';
      progLockBadge.textContent = 'Accepting Evaluations';
    }
  }

  const summaryEl = document.getElementById('judge-rules-summary');
  if (summaryEl) {
    summaryEl.value = activeEntry?.rules_summary || '';
    if (!summaryEl.dataset.draftBound) {
      summaryEl.dataset.draftBound = 'true';
      summaryEl.addEventListener('input', saveLocalDraft);
    }
  }

  let restoredDraft = null;
  try {
    const rawDraft = localStorage.getItem(getDraftStorageKey());
    if (rawDraft) {
      const parsed = JSON.parse(rawDraft);
      const serverTs = activeEntry?.updated_at ? new Date(activeEntry.updated_at).getTime() : 0;
      if (parsed && Number(parsed.saved_at || 0) > serverTs) {
        restoredDraft = parsed;
      }
    }
  } catch (_) {}

  const sourceRules = restoredDraft?.rules || activeEntry?.rules;
  const sourceRemarks = restoredDraft?.scores_or_remarks || activeEntry?.scores_or_remarks;
  if (restoredDraft && summaryEl && restoredDraft.rules_summary !== undefined) {
    summaryEl.value = restoredDraft.rules_summary;
  }

  if (Array.isArray(sourceRules) && sourceRules.length > 0) {
    rulesState = sourceRules.map((r, i) => ({
      id: r.id || `rule_${Date.now()}_${i}`,
      title: r.title || '',
      description: r.description || '',
      max_points: r.max_points ?? '',
    }));
  } else if (workspaceCriteria.some((c) => c && !String(c.id || '').startsWith('preset_'))) {
    rulesState = workspaceCriteria.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description || '',
      max_points: c.max_marks,
    }));
  } else {
    rulesState = [{ id: `rule_${Date.now()}_0`, title: '', description: '', max_points: '' }];
  }

  remarksState = Array.isArray(sourceRemarks)
    ? sourceRemarks.map((m, i) => ({
        id: m.id || `eval_${Date.now()}_${i}`,
        contestant_name: m.contestant_name || '',
        institution: m.institution || '',
        chest_number: m.chest_number || '',
        status: m.status === 'absent' || m.status === 'dq' ? m.status : 'scored',
        penalty_points: m.penalty_points ?? 0,
        penalty_reason: m.penalty_reason || '',
        score: m.score ?? '',
        max_total: m.max_total ?? null,
        criteria_scores: m.criteria_scores && typeof m.criteria_scores === 'object' ? { ...m.criteria_scores } : {},
        remarks: m.remarks || '',
      }))
    : [];

  renderRulesList();
  renderScoringGrid();
  renderScorecardCompetitorsList();
  if (!selectedSubjectKey || !workspaceCompetitors.some((c) => c.subject_key === selectedSubjectKey)) {
    const firstKey = workspaceCompetitors[0]?.subject_key || workspaceEvaluations[0]?.subject_key || '';
    if (firstKey) selectScorecardSubject(firstKey);
    else renderScorecardForm();
  } else {
    selectScorecardSubject(selectedSubjectKey);
  }
  updatePublicationStatusPill(activeEntry);
  if (restoredDraft) {
    isDirty = true;
    updateDraftStatusBadge('Restored unsynced draft', 'bg-amber-100 text-amber-900');
    showToast('Restored unsynced local scoring draft.', 'info');
  } else {
    isDirty = false;
    updateDraftStatusBadge('Synced with Admin', 'bg-emerald-100 text-emerald-800');
  }
  startSessionSecurityWatch();
}

function renderRulesList() {
  const container = document.getElementById('judge-rules-list');
  if (!container) return;

  if (rulesState.length === 0) {
    container.innerHTML = '<div class="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">No rules or criteria added yet. Click "Add Rule / Criterion" or "Load 100-Pt Rubric Preset" above.</div>';
    return;
  }

  container.innerHTML = rulesState.map((rule, idx) => `
    <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3" data-rule-idx="${idx}">
      <div class="flex items-center justify-between gap-2">
        <span class="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-bold text-[11px]">Rule / Criterion #${idx + 1}</span>
        <div class="flex items-center gap-1">
          <button type="button" class="btn-move-rule-up p-1.5 rounded-lg text-slate-500 hover:bg-white border border-transparent hover:border-slate-200 disabled:opacity-30 cursor-pointer" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move Up">
            <span class="material-symbols-outlined text-[16px]">arrow_upward</span>
          </button>
          <button type="button" class="btn-move-rule-down p-1.5 rounded-lg text-slate-500 hover:bg-white border border-transparent hover:border-slate-200 disabled:opacity-30 cursor-pointer" data-idx="${idx}" ${idx === rulesState.length - 1 ? 'disabled' : ''} title="Move Down">
            <span class="material-symbols-outlined text-[16px]">arrow_downward</span>
          </button>
          <button type="button" class="btn-remove-rule p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer" data-idx="${idx}" title="Remove Rule">
            <span class="material-symbols-outlined text-[16px]">delete</span>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div class="sm:col-span-9">
          <label class="block text-[11px] font-bold uppercase text-slate-600 mb-1">Rule or Criterion Title *</label>
          <input type="text" class="input-rule-title w-full h-10 px-3 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:border-indigo-600" data-idx="${idx}" value="${escapeHtml(rule.title)}" placeholder="e.g. Tajweed &amp; Pronunciation Accuracy"/>
        </div>
        <div class="sm:col-span-3">
          <label class="block text-[11px] font-bold uppercase text-slate-600 mb-1">Max Pts (Grid Column)</label>
          <input type="number" min="0" step="1" class="input-rule-points w-full h-10 px-3 bg-white border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-indigo-600" data-idx="${idx}" value="${escapeHtml(rule.max_points === null || rule.max_points === undefined ? '' : String(rule.max_points))}" placeholder="e.g. 30"/>
        </div>
      </div>

      <div>
        <label class="block text-[11px] font-bold uppercase text-slate-600 mb-1">Detailed Rule / Evaluation Standard</label>
        <textarea rows="2" class="input-rule-desc w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-indigo-600" data-idx="${idx}" placeholder="Describe scoring expectations, penalties, or adjudication notes...">${escapeHtml(rule.description)}</textarea>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.input-rule-title').forEach((el) => {
    el.addEventListener('input', () => {
      rulesState[Number(el.getAttribute('data-idx'))].title = el.value;
      renderScoringGridHeadersOnly();
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.input-rule-points').forEach((el) => {
    el.addEventListener('input', () => {
      rulesState[Number(el.getAttribute('data-idx'))].max_points = el.value;
      renderScoringGrid();
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.input-rule-desc').forEach((el) => {
    el.addEventListener('input', () => {
      rulesState[Number(el.getAttribute('data-idx'))].description = el.value;
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.btn-move-rule-up').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      if (idx <= 0) return;
      [rulesState[idx - 1], rulesState[idx]] = [rulesState[idx], rulesState[idx - 1]];
      renderRulesList();
      renderScoringGrid();
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.btn-move-rule-down').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      if (idx >= rulesState.length - 1) return;
      [rulesState[idx + 1], rulesState[idx]] = [rulesState[idx], rulesState[idx + 1]];
      renderRulesList();
      renderScoringGrid();
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.btn-remove-rule').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      rulesState.splice(idx, 1);
      renderRulesList();
      renderScoringGrid();
      saveLocalDraft();
    });
  });
}

function renderScoringGridHeadersOnly() {
  const scoredRules = getScoredCriterionRules();
  scoredRules.forEach((rule) => {
    const th = document.querySelector(`#judge-remarks-list th[data-rule-col="${rule.id}"] .crit-col-title`);
    if (th) th.textContent = rule.title || 'Criterion';
  });
}

function recomputeJudgeGridRanks() {
  const scoredRules = getScoredCriterionRules();
  const rubricMax = getRubricMaxTotal(scoredRules);
  const progressEl = document.getElementById('judge-grid-progress');
  const statsEl = document.getElementById('judge-grid-stats');

  const computed = remarksState.map((row, idx) => {
    const status = String(row.status || 'scored').toLowerCase();
    const tot = computeRowTotal(row, scoredRules);
    row.score = tot;
    row.max_total = rubricMax > 0 ? rubricMax : null;
    return { idx, total: tot, status };
  });

  const sortedValid = computed
    .filter((x) => x.status === 'scored' && x.total !== null)
    .sort((a, b) => b.total - a.total);

  const rankByIdx = new Map();
  const scoreCounts = new Map();
  sortedValid.forEach((item) => {
    scoreCounts.set(item.total, (scoreCounts.get(item.total) || 0) + 1);
  });
  let lastScore = null;
  let currentRank = 0;
  sortedValid.forEach((item, pos) => {
    if (lastScore === null || item.total < lastScore) {
      currentRank = pos + 1;
      lastScore = item.total;
    }
    rankByIdx.set(item.idx, currentRank);
  });

  const maxForGrade = rubricMax > 0 ? rubricMax : 100;

  computed.forEach(({ idx, total, status }) => {
    const totalCell = document.querySelector(`#judge-remarks-list .judge-row-total[data-idx="${idx}"]`);
    if (totalCell && totalCell.tagName !== 'INPUT') {
      if (status === 'absent') totalCell.textContent = 'AB';
      else if (status === 'dq') totalCell.textContent = 'DQ';
      else totalCell.textContent = total !== null ? (rubricMax > 0 ? `${total} / ${rubricMax}` : String(total)) : '—';
    }

    const gradeEl = document.querySelector(`#judge-remarks-list .judge-row-grade[data-idx="${idx}"]`);
    if (gradeEl) {
      if (status !== 'scored') {
        const g = evaluateScoreGrade(0, maxForGrade, status);
        gradeEl.textContent = g.grade;
        gradeEl.className = `judge-row-grade inline-flex px-2 py-0.5 rounded border font-mono font-bold text-[10px] ${g.pillClass}`;
      } else if (total !== null) {
        const g = evaluateScoreGrade(total, maxForGrade, 'scored');
        gradeEl.textContent = g.grade;
        gradeEl.className = `judge-row-grade inline-flex px-2 py-0.5 rounded border font-mono font-bold text-[10px] ${g.pillClass}`;
      } else {
        gradeEl.textContent = '—';
        gradeEl.className = 'judge-row-grade font-mono text-[11px] text-slate-400';
      }
    }

    const rankEl = document.querySelector(`#judge-remarks-list .judge-row-rank[data-idx="${idx}"]`);
    if (rankEl) {
      if (status === 'absent') {
        rankEl.textContent = 'AB';
        rankEl.className = 'judge-row-rank inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300 font-mono font-bold text-[10px]';
        return;
      }
      if (status === 'dq') {
        rankEl.textContent = 'DQ';
        rankEl.className = 'judge-row-rank inline-flex px-2 py-0.5 rounded bg-red-100 text-red-800 border border-red-300 font-mono font-bold text-[10px]';
        return;
      }
      const r = rankByIdx.get(idx);
      const isTied = total !== null && (scoreCounts.get(total) || 0) > 1;
      const tieSuffix = isTied ? ' (TIE)' : '';
      if (r === 1) {
        rankEl.textContent = `1ST${tieSuffix}`;
        rankEl.className = `judge-row-rank inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-200 ring-2 ring-amber-500' : 'bg-amber-100'} text-amber-900 border border-amber-300 font-mono font-bold text-[10px]`;
      } else if (r === 2) {
        rankEl.textContent = `2ND${tieSuffix}`;
        rankEl.className = `judge-row-rank inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-100 ring-2 ring-amber-400 text-amber-900' : 'bg-slate-200 text-slate-800'} border border-slate-300 font-mono font-bold text-[10px]`;
      } else if (r === 3) {
        rankEl.textContent = `3RD${tieSuffix}`;
        rankEl.className = `judge-row-rank inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-100 ring-2 ring-amber-400' : 'bg-orange-100'} text-orange-900 border border-orange-200 font-mono font-bold text-[10px]`;
      } else if (r) {
        rankEl.textContent = `#${r}${tieSuffix}`;
        rankEl.className = `judge-row-rank font-mono font-semibold text-[11px] ${isTied ? 'text-amber-700 font-bold' : 'text-slate-600'}`;
      } else {
        rankEl.textContent = '—';
        rankEl.className = 'judge-row-rank font-mono text-[11px] text-slate-400';
      }
    }
  });

  if (statsEl) {
    if (sortedValid.length > 0) {
      const mean = Math.round((sortedValid.reduce((s, x) => s + x.total, 0) / sortedValid.length) * 100) / 100;
      const high = sortedValid[0].total;
      statsEl.textContent = `Mean: ${mean} • High: ${high}`;
    } else {
      statsEl.textContent = 'Mean: — • High: —';
    }
  }

  if (progressEl) {
    const tabulatedCount = computed.filter((x) => x.status !== 'scored' || x.total !== null).length;
    progressEl.textContent = `${tabulatedCount} of ${remarksState.length} competitor(s) scored`;
  }
}

function handleGridVerticalNav(e, containerSelector) {
  if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const col = e.target.getAttribute('data-col');
  const idx = Number(e.target.getAttribute('data-idx'));
  if (!col || !Number.isFinite(idx)) return;

  const delta = e.key === 'ArrowUp' ? -1 : 1;
  const inputs = Array.from(document.querySelectorAll(`${containerSelector} [data-col="${col}"]`));
  const pos = inputs.indexOf(e.target);
  const next = pos !== -1 ? inputs[pos + delta] : null;
  if (next) {
    e.preventDefault();
    next.focus();
    next.select?.();
  }
}

function renderScoringGrid() {
  const container = document.getElementById('judge-remarks-list');
  const summaryEl = document.getElementById('judge-grid-summary');
  if (!container) return;

  const scoredRules = getScoredCriterionRules();
  const rubricMax = getRubricMaxTotal(scoredRules);
  const searchVal = (document.getElementById('judge-grid-search')?.value || '').trim().toLowerCase();

  if (summaryEl) {
    summaryEl.textContent = scoredRules.length > 0
      ? `${scoredRules.length} Rubric Columns • Max ${rubricMax} pts`
      : 'Direct Total Score Grid';
  }

  if (remarksState.length === 0) {
    container.innerHTML = '<div class="p-8 text-center text-xs text-slate-400">No competitors in scoring grid yet. Click <strong>Import Fest Competitors</strong> or <strong>Add Competitor Row</strong> above to start scoring fast.</div>';
    const progressEl = document.getElementById('judge-grid-progress');
    if (progressEl) progressEl.textContent = '0 of 0 competitor(s) scored';
    const statsEl = document.getElementById('judge-grid-stats');
    if (statsEl) statsEl.textContent = 'Mean: — • High: —';
    return;
  }

  const indexedRows = remarksState
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => {
      if (!searchVal) return true;
      return (item.contestant_name || '').toLowerCase().includes(searchVal) ||
        (item.institution || '').toLowerCase().includes(searchVal) ||
        (item.chest_number || '').toLowerCase().includes(searchVal) ||
        (item.remarks || '').toLowerCase().includes(searchVal);
    });

  if (indexedRows.length === 0) {
    container.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">No competitors match your grid filter.</div>';
    return;
  }

  const critHeadersHtml = scoredRules.map((rule) => `
    <th class="py-3 px-2.5 text-center border-l border-slate-200 min-w-[115px]" data-rule-col="${escapeHtml(rule.id)}">
      <div class="crit-col-title text-[11px] font-bold text-slate-800 truncate max-w-[130px] mx-auto" title="${escapeHtml(rule.title)}">${escapeHtml(rule.title || 'Criterion')}</div>
      <div class="text-[10px] font-mono text-indigo-700 font-bold">/ ${escapeHtml(String(rule.max_points))} pts</div>
    </th>
  `).join('');

  const rowsHtml = indexedRows.map(({ item, idx }) => {
    const status = String(item.status || 'scored').toLowerCase();
    const isScored = status === 'scored';
    const critMap = item.criteria_scores && typeof item.criteria_scores === 'object' ? item.criteria_scores : {};
    const critCellsHtml = scoredRules.map((rule) => {
      const val = critMap[rule.id] ?? '';
      return `
        <td class="py-2 px-2 border-l border-slate-200 text-center bg-white/60">
          <input
            type="number"
            min="0"
            max="${escapeHtml(String(rule.max_points))}"
            step="0.5"
            ${!isScored ? 'disabled' : ''}
            class="input-grid-crit w-20 h-9 px-2 bg-white border border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100 rounded-lg font-mono text-sm font-bold text-center text-slate-900 focus:outline-none disabled:bg-slate-100"
            data-idx="${idx}"
            data-rule-id="${escapeHtml(rule.id)}"
            data-max="${escapeHtml(String(rule.max_points))}"
            data-col="crit_${escapeHtml(rule.id)}"
            value="${escapeHtml(val === null || val === undefined ? '' : String(val))}"
            placeholder="0–${escapeHtml(String(rule.max_points))}"
          />
        </td>
      `;
    }).join('');

    const totalVal = computeRowTotal(item, scoredRules);
    const totalCellHtml = scoredRules.length > 0
      ? `<span class="judge-row-total inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 font-mono font-extrabold text-sm min-w-[78px]" data-idx="${idx}">${totalVal !== null ? `${totalVal} / ${rubricMax}` : '—'}</span>`
      : `<input type="number" min="0" step="0.5" ${!isScored ? 'disabled' : ''} class="input-rem-score judge-row-total w-24 h-9 px-2 bg-white border border-slate-300 focus:border-indigo-600 rounded-lg font-mono text-sm font-bold text-center text-slate-900 disabled:bg-slate-100" data-idx="${idx}" data-col="total" value="${escapeHtml(item.score === null || item.score === undefined ? '' : String(item.score))}" placeholder="0–100"/>`;

    return `
      <tr class="hover:bg-indigo-50/30 transition-colors">
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          <span class="judge-row-rank font-mono text-[11px] text-slate-400" data-idx="${idx}">—</span>
        </td>
        <td class="py-2 px-3 min-w-[220px]">
          <div class="flex items-center gap-1 mb-1">
            ${item.chest_number ? `<span class="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] font-bold text-slate-700 shrink-0">${escapeHtml(item.chest_number)}</span>` : ''}
            <input type="text" class="input-rem-name flex-1 h-8 px-2.5 bg-white border border-slate-200 focus:border-indigo-600 rounded-lg text-xs font-bold text-slate-900" data-idx="${idx}" data-col="name" value="${escapeHtml(item.contestant_name)}" placeholder="Competitor / Team Name"/>
          </div>
          ${judgeBlindMode
            ? `<div class="h-7 px-2.5 flex items-center bg-indigo-50/60 border border-indigo-200 rounded-lg text-[10px] font-semibold text-indigo-800">Institution Masked (Blind Mode)</div>`
            : `<input type="text" class="input-rem-inst w-full h-7 px-2.5 bg-slate-50 border border-slate-200 focus:border-indigo-600 rounded-lg text-[11px] text-slate-600" data-idx="${idx}" data-col="inst" value="${escapeHtml(item.institution)}" placeholder="Delegation / Institution"/>`}
        </td>
        ${critCellsHtml}
        <td class="py-2 px-1.5 border-l border-slate-200 text-center">
          <input type="number" min="0" max="50" step="0.5" ${!isScored ? 'disabled' : ''} class="input-rem-penalty w-14 h-9 px-1 bg-red-50/50 border border-red-200 focus:border-red-600 rounded-lg font-mono text-xs font-bold text-center text-red-700 focus:outline-none disabled:bg-slate-100" data-idx="${idx}" data-col="penalty" value="${item.penalty_points ? escapeHtml(String(item.penalty_points)) : ''}" placeholder="0"/>
        </td>
        <td class="py-2 px-3 border-l border-slate-200 text-center whitespace-nowrap">
          ${totalCellHtml}
        </td>
        <td class="py-2 px-2 border-l border-slate-200 text-center whitespace-nowrap">
          <span class="judge-row-grade font-mono text-[11px] text-slate-400" data-idx="${idx}">—</span>
        </td>
        <td class="py-2 px-1.5 border-l border-slate-200 text-center">
          <select class="input-rem-status h-9 px-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700" data-idx="${idx}" data-col="status">
            <option value="scored" ${status === 'scored' ? 'selected' : ''}>OK</option>
            <option value="absent" ${status === 'absent' ? 'selected' : ''}>AB</option>
            <option value="dq" ${status === 'dq' ? 'selected' : ''}>DQ</option>
          </select>
        </td>
        <td class="py-2 px-3 border-l border-slate-200 min-w-[165px]">
          <input type="text" class="input-rem-notes w-full h-9 px-2.5 bg-white border border-slate-200 focus:border-indigo-600 rounded-lg text-xs text-slate-800" data-idx="${idx}" data-col="notes" value="${escapeHtml(item.remarks)}" placeholder="Quick remarks..."/>
        </td>
        <td class="py-2 px-2 border-l border-slate-200 text-center whitespace-nowrap">
          <button type="button" class="btn-remove-remark p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer" data-idx="${idx}" title="Remove Row">
            <span class="material-symbols-outlined text-[16px]">delete</span>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="w-full text-left border-collapse text-xs">
      <thead class="bg-slate-100/90 text-slate-600 font-bold uppercase border-b border-slate-200">
        <tr>
          <th class="py-3 px-3 text-center w-16">Rank</th>
          <th class="py-3 px-3">Competitor / Institution</th>
          ${critHeadersHtml}
          <th class="py-3 px-1.5 text-center border-l border-slate-200 text-red-700">Pen<span class="block text-[9px] text-red-400 font-mono">-pts</span></th>
          <th class="py-3 px-3 text-center border-l border-slate-200">Total Score</th>
          <th class="py-3 px-2 text-center border-l border-slate-200">Grade</th>
          <th class="py-3 px-1.5 text-center border-l border-slate-200">Status</th>
          <th class="py-3 px-3 border-l border-slate-200">Jury Remarks</th>
          <th class="py-3 px-2 border-l border-slate-200 text-center w-12"></th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-200 bg-white">
        ${rowsHtml}
      </tbody>
    </table>
  `;

  container.querySelectorAll('.input-rem-name').forEach((el) => {
    el.addEventListener('input', () => { remarksState[Number(el.getAttribute('data-idx'))].contestant_name = el.value; saveLocalDraft(); });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.input-rem-inst').forEach((el) => {
    el.addEventListener('input', () => { remarksState[Number(el.getAttribute('data-idx'))].institution = el.value; saveLocalDraft(); });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.input-grid-crit').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.getAttribute('data-idx'));
      const ruleId = el.getAttribute('data-rule-id');
      const maxPts = Number(el.getAttribute('data-max'));
      let valStr = el.value.trim();
      if (valStr !== '') {
        let num = Number(valStr);
        if (!Number.isFinite(num) || num < 0) num = 0;
        if (Number.isFinite(maxPts) && maxPts > 0 && num > maxPts) {
          num = maxPts;
          el.value = String(maxPts);
        }
        if (!remarksState[idx].criteria_scores || typeof remarksState[idx].criteria_scores !== 'object') {
          remarksState[idx].criteria_scores = {};
        }
        remarksState[idx].criteria_scores[ruleId] = num;
      } else if (remarksState[idx].criteria_scores) {
        delete remarksState[idx].criteria_scores[ruleId];
      }
      recomputeJudgeGridRanks();
      saveLocalDraft();
    });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.input-rem-penalty').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.getAttribute('data-idx'));
      const val = Math.max(0, Math.min(50, Number(el.value) || 0));
      remarksState[idx].penalty_points = el.value.trim() === '' ? 0 : val;
      recomputeJudgeGridRanks();
      saveLocalDraft();
    });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.input-rem-score').forEach((el) => {
    el.addEventListener('input', () => {
      remarksState[Number(el.getAttribute('data-idx'))].score = el.value;
      recomputeJudgeGridRanks();
      saveLocalDraft();
    });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.input-rem-status').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number(sel.getAttribute('data-idx'));
      remarksState[idx].status = sel.value;
      if (sel.value !== 'scored') {
        remarksState[idx].score = '';
      }
      renderScoringGrid();
      saveLocalDraft();
    });
  });
  container.querySelectorAll('.input-rem-notes').forEach((el) => {
    el.addEventListener('input', () => { remarksState[Number(el.getAttribute('data-idx'))].remarks = el.value; saveLocalDraft(); });
    el.addEventListener('keydown', (e) => handleGridVerticalNav(e, '#judge-remarks-list'));
  });
  container.querySelectorAll('.btn-remove-remark').forEach((btn) => {
    btn.addEventListener('click', () => {
      remarksState.splice(Number(btn.getAttribute('data-idx')), 1);
      renderScoringGrid();
      saveLocalDraft();
    });
  });

  recomputeJudgeGridRanks();
}

let _validatingSession = false;
let _lastValidatedAt = 0;
let _storageWatchBound = false;

async function validateActiveSessionStillValid(force = false) {
  if (!activeToken || _validatingSession) return;
  const now = Date.now();
  if (!force && now - _lastValidatedAt < 4000) return;
  _validatingSession = true;
  _lastValidatedAt = now;
  try {
    const ws = await db.loadJudgeWorkspace(activeToken, { touchActivity: false, festId: activeFest?.id || null });
    const prevCount = assignedFestsList.length;
    const prevFestId = activeFest?.id || null;
    if (Array.isArray(ws?.assignedFests)) {
      assignedFestsList = ws.assignedFests;
      assignedEntriesList = Array.isArray(ws?.assignedEntries) ? ws.assignedEntries : assignedEntriesList;
      renderAssignedProgrammeSwitcher();
      if ((prevCount === 0 && assignedFestsList.length > 0) || (prevFestId && !assignedFestsList.some((f) => f.id === prevFestId))) {
        populateWorkspace(ws);
        return;
      }
    }
    if (ws?.legacyEntry || ws?.entry) {
      activeEntry = ws.legacyEntry || ws.entry;
      updatePublicationStatusPill(activeEntry);
    }
    if (Array.isArray(ws?.evaluations)) {
      workspaceEvaluations = ws.evaluations;
      workspaceApproval = ws.approval || workspaceApproval;
      workspaceCriteria = Array.isArray(ws.criteria) && ws.criteria.length > 0 ? ws.criteria : workspaceCriteria;
      renderScorecardCompetitorsList();
      if (selectedSubjectKey && !isDirty) renderScorecardForm();
    }
  } catch (err) {
    const msg = err?.message || '';
    if (/invalid|revoked|expired|unauthorized|no longer exists|could not be found/i.test(msg)) {
      showAuthGate(msg || 'This token is invalid or has been revoked by the admin');
      showToast('Session ended: your token was revoked or expired.', 'error');
    }
  } finally {
    _validatingSession = false;
  }
}

function startSessionSecurityWatch() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (!document.hidden && activeToken) {
      validateActiveSessionStillValid(true);
    }
  }, 15000);

  if (!_storageWatchBound) {
    _storageWatchBound = true;
    window.addEventListener('storage', (e) => {
      if (['almurafaqa_judge_tokens', 'almurafaqa_judgment_entries', 'almurafaqa_judge_assignments'].includes(e.key) && activeToken) {
        validateActiveSessionStillValid(false);
      }
    });
  }

  if (!realtimeChannel) {
    getSupabaseClient().then((client) => {
      if (!client || realtimeChannel) return;
      const ch = client
        .channel(`judge:token_${activeTokenRecord?.id || 'portal'}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'judge_tokens' }, (payload) => {
          if (!activeToken) return;
          const nextRow = payload?.new;
          if (
            payload?.eventType === 'UPDATE' &&
            nextRow &&
            nextRow.id === activeTokenRecord?.id &&
            nextRow.is_active === activeTokenRecord?.is_active &&
            nextRow.expires_at === activeTokenRecord?.expires_at &&
            nextRow.fest_id === activeTokenRecord?.fest_id &&
            nextRow.token === activeTokenRecord?.token
          ) {
            return;
          }
          validateActiveSessionStillValid(false);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'judgment_entries' }, () => {
          if (activeToken) validateActiveSessionStillValid(false);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'judge_fest_assignments' }, () => {
          if (activeToken) validateActiveSessionStillValid(false);
        });
      realtimeChannel = ch.subscribe();
    }).catch(() => {});
  }
}

async function authenticateWithToken(rawToken) {
  const btn = document.getElementById('btn-verify-judge-token');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-[18px]">sync</span><span>Verifying Access...</span>';
  }
  setAuthError('');

  try {
    const verified = await db.loadJudgeWorkspace(rawToken);
    populateWorkspace(verified);
    const progTitle = (verified.programme || verified.fest)?.title;
    showToast(
      progTitle ? `Authenticated for Programme: ${progTitle}` : `Welcome ${verified.tokenRecord.judge_name}! Waiting for programme assignments.`,
      'success'
    );
  } catch (err) {
    showAuthGate(err?.message || 'This token is invalid or has been revoked by the admin');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined text-[20px]">lock_open</span><span>Verify Token &amp; Open Fest Desk</span>';
    }
  }
}

async function loadFestCompetitorsIntoGrid() {
  if (!activeFest?.id) return;
  try {
    const [regs, assignments, students, leaders] = await Promise.all([
      db.getRegistrations ? db.getRegistrations() : [],
      db.getTeamAssignments ? db.getTeamAssignments() : [],
      db.getTeamStudents ? db.getTeamStudents() : [],
      db.getTeamLeaders ? db.getTeamLeaders() : [],
    ]);

    const leaderMap = new Map((leaders || []).map((l) => [l.id, l]));
    const studentMap = new Map((students || []).map((s) => [s.id, s]));
    const candidates = [];

    (regs || []).filter((r) => r.event_id === activeFest.id && !r.is_restricted).forEach((r) => {
      const cName = (r.team_name || r.leader_name || '').trim();
      if (cName) candidates.push({ name: cName, institution: r.college_name || '', chest_number: r.ticket_code || '' });
    });

    (assignments || []).filter((a) => a.event_id === activeFest.id).forEach((a) => {
      const leader = leaderMap.get(a.team_leader_id);
      const inst = leader?.institution_name || leader?.team_name || '';
      (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => {
        const stu = studentMap.get(sid);
        if (stu?.student_name) candidates.push({ name: stu.student_name.trim(), institution: inst, chest_number: stu.chest_number || stu.student_code || '' });
      });
    });

    (students || []).forEach((stu) => {
      const evList = Array.isArray(stu.assigned_events) ? stu.assigned_events : [];
      if (evList.some((ev) => ev && ev.event_id === activeFest.id) && stu.student_name) {
        const leader = leaderMap.get(stu.team_leader_id);
        candidates.push({ name: stu.student_name.trim(), institution: leader?.institution_name || leader?.team_name || '', chest_number: stu.chest_number || stu.student_code || '' });
      }
    });

    if (candidates.length === 0) {
      showToast('No registered or assigned competitors found for this Fest yet.', 'info');
      return;
    }

    let addedCount = 0;
    candidates.forEach((cand) => {
      const existing = remarksState.find(
        (x) => (x.contestant_name || '').trim().toLowerCase() === cand.name.toLowerCase()
      );
      if (!existing) {
        remarksState.push({
          id: `eval_${Date.now()}_${remarksState.length}`,
          contestant_name: cand.name,
          institution: cand.institution,
          chest_number: cand.chest_number || '',
          status: 'scored',
          penalty_points: 0,
          penalty_reason: '',
          score: '',
          max_total: null,
          criteria_scores: {},
          remarks: '',
        });
        addedCount++;
      } else if (!existing.chest_number && cand.chest_number) {
        existing.chest_number = cand.chest_number;
      }
    });

    renderScoringGrid();
    if (addedCount > 0) saveLocalDraft();
    showToast(
      addedCount > 0 ? `Imported ${addedCount} competitor(s) into the scoring grid.` : 'All registered competitors are already in the grid.',
      'info'
    );
  } catch (err) {
    showToast('Could not load competitors: ' + err.message, 'error');
  }
}

function bindEvents() {
  document.getElementById('form-judge-token-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('input-judge-token')?.value || '';
    await authenticateWithToken(val);
  });

  document.getElementById('btn-judge-logout')?.addEventListener('click', () => {
    showAuthGate('');
    showToast('Signed out from Judge Portal.', 'info');
  });

  document.getElementById('judge-assigned-fest-select')?.addEventListener('change', (e) => {
    if (e.target.value && e.target.value !== activeFest?.id) {
      switchJudgeProgramme(e.target.value);
    }
  });

  const refreshJudgeAssignments = async () => {
    if (!activeToken) return;
    await validateActiveSessionStillValid(true);
    if (assignedFestsList.length === 0) {
      showToast('No programmes assigned to your account yet.', 'info');
    } else {
      showToast(`Loaded ${assignedFestsList.length} assigned programme(s)!`, 'success');
    }
  };
  document.getElementById('btn-refresh-judge-assignments')?.addEventListener('click', refreshJudgeAssignments);
  document.getElementById('btn-refresh-judge-assignments-bar')?.addEventListener('click', refreshJudgeAssignments);

  document.getElementById('btn-judge-blind-mode')?.addEventListener('click', () => {
    judgeBlindMode = !judgeBlindMode;
    const btn = document.getElementById('btn-judge-blind-mode');
    if (btn) {
      btn.setAttribute('aria-pressed', judgeBlindMode ? 'true' : 'false');
      btn.className = judgeBlindMode
        ? 'px-3 py-2 rounded-xl bg-indigo-700 text-white border border-indigo-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer'
        : 'px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer';
      btn.innerHTML = `<span class="material-symbols-outlined text-[15px]">${judgeBlindMode ? 'visibility' : 'visibility_off'}</span><span>Blind Mode: ${judgeBlindMode ? 'ON' : 'OFF'}</span>`;
    }
    renderScoringGrid();
    if (typeof renderScorecardCompetitorsList === 'function') renderScorecardCompetitorsList();
    if (typeof renderScorecardForm === 'function') renderScorecardForm();
    showToast(judgeBlindMode ? 'Blind Mode ON: Identities and institutions masked.' : 'Blind Mode OFF: Identities and institutions visible.', 'info');
  });

  document.getElementById('btn-load-rubric-preset')?.addEventListener('click', () => {
    const presetKey = document.getElementById('select-judge-rubric-preset')?.value || 'standard';
    const preset = SCORING_RUBRIC_PRESETS[presetKey] || SCORING_RUBRIC_PRESETS.standard;
    const hasCustom = rulesState.some((r) => (r.title || '').trim().length > 0);
    if (hasCustom && !confirm(`Replace current rules with the "${preset.name}" (100 pt) rubric preset?`)) return;
    const base = Date.now();
    rulesState = preset.criteria.map((c, idx) => ({
      id: `rule_${base}_${idx + 1}`,
      title: c.label,
      description: c.description,
      max_points: c.max,
    }));
    renderRulesList();
    renderScoringGrid();
    saveLocalDraft();
    showToast(`Applied "${preset.name}" 100-pt rubric columns!`, 'success');
  });

  document.getElementById('btn-add-judge-rule')?.addEventListener('click', () => {
    rulesState.push({ id: `rule_${Date.now()}_${rulesState.length}`, title: '', description: '', max_points: '' });
    renderRulesList();
    renderScoringGrid();
    saveLocalDraft();
  });

  document.getElementById('btn-add-judge-remark')?.addEventListener('click', () => {
    remarksState.push({
      id: `eval_${Date.now()}_${remarksState.length}`,
      contestant_name: '',
      institution: '',
      chest_number: '',
      status: 'scored',
      penalty_points: 0,
      penalty_reason: '',
      score: '',
      max_total: null,
      criteria_scores: {},
      remarks: '',
    });
    renderScoringGrid();
    saveLocalDraft();
  });

  document.getElementById('btn-sort-judge-grid')?.addEventListener('click', () => {
    const scoredRules = getScoredCriterionRules();
    remarksState.sort((a, b) => {
      const ta = computeRowTotal(a, scoredRules);
      const tb = computeRowTotal(b, scoredRules);
      return (tb ?? -1) - (ta ?? -1);
    });
    renderScoringGrid();
    showToast('Grid sorted by live score rank.', 'info');
  });

  document.getElementById('judge-grid-search')?.addEventListener('input', renderScoringGrid);
  document.getElementById('btn-load-fest-competitors')?.addEventListener('click', loadFestCompetitorsIntoGrid);
  document.getElementById('btn-print-judge-sheet')?.addEventListener('click', () => window.print());
  document.getElementById('btn-print-judge-filled-grid')?.addEventListener('click', () => printJudgeScoringGrid('filled'));
  document.getElementById('btn-print-judge-blank-grid')?.addEventListener('click', () => printJudgeScoringGrid('blank'));

  document.getElementById('btn-save-sync-judgment')?.addEventListener('click', async () => {
    if (!activeToken || !activeFest?.id) return;
    const btn = document.getElementById('btn-save-sync-judgment');
    const summaryVal = sanitizePlainText(document.getElementById('judge-rules-summary')?.value || '', 4000);

    const hasValidRule = rulesState.some((r) => sanitizePlainText(r.title, 200) || sanitizePlainText(r.description, 2000));
    if (!hasValidRule && !summaryVal) {
      showToast('Please enter at least one judgment rule/criterion or general guideline before syncing.', 'warning');
      return;
    }

    const scoredRules = getScoredCriterionRules();
    const rubricMax = getRubricMaxTotal(scoredRules);
    const preparedRemarks = remarksState.map((r) => {
      const tot = computeRowTotal(r, scoredRules);
      return {
        ...r,
        score: tot,
        max_total: rubricMax > 0 ? rubricMax : null,
      };
    });

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-[18px]">sync</span><span>Syncing with Admin...</span>';
    }

    try {
      const saved = await db.saveJudgeJudgment(activeToken, activeFest.id, {
        rules: rulesState,
        rules_summary: summaryVal,
        scores_or_remarks: preparedRemarks,
      });
      activeEntry = saved;
      assignedEntriesList = [saved, ...(assignedEntriesList || []).filter((e) => e.fest_id !== activeFest.id)];
      renderAssignedProgrammeSwitcher();
      clearLocalDraft();
      updatePublicationStatusPill(saved);
      if (saved._cloudSyncWarning) {
        showToast(saved._cloudSyncWarning, 'warning');
      } else {
        showToast('Saved & synced scoring grid and rules directly to Admin Dashboard!', 'success');
      }
    } catch (err) {
      const msg = err?.message || 'Failed to sync judgment entry.';
      if (/invalid|revoked|expired|unauthorized/i.test(msg)) {
        showAuthGate(msg);
      }
      showToast(msg, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span class="material-symbols-outlined text-[18px]">cloud_upload</span><span>Save &amp; Sync to Admin</span>';
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  bindEvents();
  bindScorecardEvents();
  const params = new URLSearchParams(window.location.search);
  const urlToken = (params.get('token') || '').trim();
  const savedSessionToken = (() => {
    try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (_) { return ''; }
  })();

  const candidateToken = urlToken || savedSessionToken;
  if (candidateToken) {
    const inputEl = document.getElementById('input-judge-token');
    if (inputEl) inputEl.value = candidateToken.toUpperCase();
    await authenticateWithToken(candidateToken);
  } else {
    showAuthGate('');
  }
});

// ==============================================================================
// FOCUSED CRITERION SCORECARD & DRAFT -> SUBMIT WORKFLOW ENGINE
// ==============================================================================

function getEffectiveScorecardCriteria() {
  if (Array.isArray(workspaceCriteria) && workspaceCriteria.length > 0) {
    return workspaceCriteria;
  }
  const scoredFromRules = getScoredCriterionRules();
  if (scoredFromRules.length > 0) {
    return scoredFromRules.map((r, idx) => ({
      id: r.id,
      title: r.title || `Criterion ${idx + 1}`,
      description: r.description || '',
      max_marks: Number(r.max_points || 100),
      display_order: idx + 1,
    }));
  }
  const presetKey = inferRubricPresetForEvent(activeFest);
  const preset = SCORING_RUBRIC_PRESETS[presetKey] || SCORING_RUBRIC_PRESETS.standard;
  return preset.criteria.map((c, idx) => ({
    id: null,
    title: c.label,
    description: c.description,
    max_marks: c.max,
    display_order: idx + 1,
  }));
}

function getScorecardDraftStorageKey(subjectKey) {
  if (!activeToken || !activeFest?.id || !subjectKey) return '';
  return `${SC_DRAFT_KEY_PREFIX}${activeToken}_${activeFest.id}_${subjectKey}`;
}

function setScorecardSaveState(label, tone = 'neutral', showRetry = false) {
  const pill = document.getElementById('judge-sc-save-state');
  const retryBtn = document.getElementById('btn-judge-sc-retry-sync');
  const tones = {
    neutral: { cls: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
    saving: { cls: 'bg-blue-50 text-blue-800 border-blue-200', dot: 'bg-blue-500 animate-pulse' },
    draft: { cls: 'bg-amber-50 text-amber-900 border-amber-200', dot: 'bg-amber-500' },
    saved: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-600' },
    error: { cls: 'bg-rose-50 text-rose-800 border-rose-300', dot: 'bg-rose-600' },
  };
  const cfg = tones[tone] || tones.neutral;
  if (pill) {
    pill.className = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold ${cfg.cls}`;
    pill.innerHTML = `<span class="w-2 h-2 rounded-full ${cfg.dot}"></span><span>${escapeHtml(label)}</span>`;
  }
  if (retryBtn) {
    retryBtn.classList.toggle('hidden', !showRetry);
  }
}

function renderScorecardCompetitorsList() {
  const box = document.getElementById('judge-sc-competitors-list');
  if (!box) return;
  const query = (document.getElementById('judge-sc-search')?.value || '').trim().toLowerCase();

  const evalByKey = new Map((workspaceEvaluations || []).map((e) => [e.subject_key, e]));
  const combined = [...(workspaceCompetitors || [])];
  (workspaceEvaluations || []).forEach((ev) => {
    if (!combined.some((c) => c.subject_key === ev.subject_key)) {
      combined.push({
        subject_key: ev.subject_key,
        subject_type: ev.subject_type || 'individual',
        registration_id: ev.registration_id || null,
        team_student_id: ev.team_student_id || null,
        team_group_id: ev.team_group_id || null,
        participant_name: ev.participant_name,
        team_or_institution: ev.team_or_institution || '',
        chest_number: ev.chest_number || '',
      });
    }
  });

  const filtered = combined.filter((c) => {
    if (!query) return true;
    if (judgeBlindMode) {
      if (c.code_letter) return c.code_letter.toLowerCase().includes(query);
      return (c.participant_name || '').toLowerCase().includes(query);
    }
    return (c.code_letter || '').toLowerCase().includes(query) ||
      (c.participant_name || '').toLowerCase().includes(query) ||
      (c.team_or_institution || '').toLowerCase().includes(query) ||
      (c.chest_number || '').toLowerCase().includes(query);
  });

  if (filtered.length === 0) {
    box.innerHTML = query
      ? '<div class="p-4 text-center text-xs text-slate-400 bg-white border border-dashed border-slate-200 rounded-xl">No matching contenders found.</div>'
      : '<div class="p-4 text-center text-xs text-slate-400 bg-white border border-dashed border-slate-200 rounded-xl">No participants/teams yet. Click "+ Add Contender" above to evaluate a contender.</div>';
    return;
  }

  box.innerHTML = filtered.map((c) => {
    const ev = evalByKey.get(c.subject_key);
    const status = ev?.workflow_status || 'PENDING';
    const isSelected = c.subject_key === selectedSubjectKey;
    const badgeMap = {
      DRAFT: 'bg-amber-100 text-amber-900',
      REOPENED: 'bg-orange-100 text-orange-900',
      SUBMITTED: 'bg-blue-100 text-blue-900',
      APPROVED: 'bg-emerald-100 text-emerald-900',
      PUBLISHED: 'bg-purple-100 text-purple-900',
      PENDING: 'bg-slate-100 text-slate-500',
    };
    const instDisp = judgeBlindMode ? 'Masked (Blind Mode)' : (c.team_or_institution || 'Participant');
    const codeBadge = c.code_letter
      ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-mono font-extrabold text-[10px] shrink-0">Code ${escapeHtml(c.code_letter)}</span>`
      : '';
    const titleDisp = (judgeBlindMode && c.code_letter) ? 'Blind Contender' : c.participant_name;
    return `
      <button type="button" class="btn-sc-select-subject w-full text-left p-3 rounded-xl border transition-all cursor-pointer ${
        isSelected ? 'bg-indigo-50 border-indigo-500 shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'
      }" data-subject-key="${escapeHtml(c.subject_key)}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            ${codeBadge}
            <span class="font-bold text-xs text-slate-900 truncate">${escapeHtml(titleDisp)}</span>
          </div>
          <span class="px-1.5 py-0.5 rounded font-extrabold text-[9px] uppercase shrink-0 ${badgeMap[status] || badgeMap.PENDING}">${escapeHtml(status)}</span>
        </div>
        <div class="flex items-center justify-between gap-2 mt-1 text-[10px] text-slate-500">
          <span class="truncate">${!judgeBlindMode && c.chest_number ? `<span class="font-mono font-bold text-slate-700 mr-1">${escapeHtml(c.chest_number)}</span>` : ''}${escapeHtml(instDisp)}</span>
          ${ev && ev.workflow_status !== 'PENDING' ? `<span class="font-mono font-bold text-indigo-800 shrink-0">${escapeHtml(String(ev.final_total_marks))}/${escapeHtml(String(ev.max_possible_marks || 100))}</span>` : ''}
        </div>
      </button>
    `;
  }).join('');

  box.querySelectorAll('.btn-sc-select-subject').forEach((btn) => {
    btn.addEventListener('click', () => selectScorecardSubject(btn.getAttribute('data-subject-key') || ''));
  });
}

function printJudgeScoringGrid(mode = 'filled') {
  const container = document.getElementById('judge-print-grid-container');
  if (!container) return;

  const isBlank = mode === 'blank';
  const criteria = typeof getEffectiveScorecardCriteria === 'function' ? getEffectiveScorecardCriteria() : [];
  const evalByKey = new Map((workspaceEvaluations || []).map((e) => [e.subject_key, e]));
  const rowsSource = (workspaceCompetitors && workspaceCompetitors.length > 0)
    ? workspaceCompetitors
    : (remarksState || []).map((r, i) => ({
        subject_key: `legacy-${i}`,
        chest_number: r.chest_number || `#${i + 1}`,
        participant_name: r.contender || 'Contender',
        team_or_institution: r.institution || '',
        _legacyRow: r,
      }));

  const toNormalCase = (str) => String(str || '').trim().toLowerCase().replace(/\b([a-z])/g, (_, c) => c.toUpperCase());

  const maxTotal = criteria.reduce((sum, c) => sum + Number(c.max_marks || 0), 0) || 100;
  const progCode = activeFest?.code ? `[${activeFest.code}] ` : '';
  const judgeName = toNormalCase(activeJudge?.judge_name || activeJudge?.name || 'Adjudicator');

  const criteriaHeaders = criteria.map((c) => `
    <th style="width: 96px; text-align: center; vertical-align: middle; line-height: 1.25; padding: 5px 4px; overflow-wrap: break-word;">
      <div style="font-weight: 700; font-size: 9.5px;">${escapeHtml(c.name || c.title || 'Criterion')}</div>
      <div style="font-weight: 500; font-size: 8.5px; color: #475569; margin-top: 2px;">(Max ${Number(c.max_marks || 0)})</div>
    </th>
  `).join('');

  const bodyRows = rowsSource.length === 0
    ? `<tr><td colspan="${criteria.length + 7}" style="text-align: center; padding: 18px; color: #64748B;">No contenders loaded for this programme yet.</td></tr>`
    : rowsSource.map((comp, idx) => {
        const ev = evalByKey.get(comp.subject_key);
        const marksMap = new Map((Array.isArray(ev?.marks) ? ev.marks : []).map((m) => [m.criterion_id || m.name, m]));

        const criterionCells = criteria.map((c) => {
          if (isBlank) return '<td style="height: 36px; text-align: center; vertical-align: middle;"></td>';
          const m = marksMap.get(c.id) || marksMap.get(c.name) || (comp._legacyRow?.criteria_marks?.[c.id] !== undefined ? { mark: comp._legacyRow.criteria_marks[c.id] } : null);
          const val = m && m.mark !== undefined && m.mark !== null && m.mark !== '' ? m.mark : '—';
          return `<td style="height: 36px; text-align: center; font-family: monospace; font-weight: 700; vertical-align: middle;">${escapeHtml(String(val))}</td>`;
        }).join('');

        const penaltyVal = isBlank ? '' : (ev?.penalty_marks ? `-${ev.penalty_marks}` : '0');
        const totalVal = isBlank ? '' : (ev && ev.workflow_status !== 'PENDING' ? `${ev.final_total_marks ?? '—'}` : '—');
        const remarksVal = isBlank ? '' : (ev?.remarks || comp._legacyRow?.remark || '');

        const printChest = judgeBlindMode
          ? (comp.code_letter ? `CODE ${comp.code_letter}` : '—')
          : (comp.code_letter ? `${comp.code_letter} • ${comp.chest_number || '—'}` : (comp.chest_number || '—'));
        const printName = judgeBlindMode
          ? (comp.code_letter ? `Code ${comp.code_letter}` : 'Blind Contender')
          : toNormalCase(comp.participant_name || 'Contender');
        const printInst = judgeBlindMode
          ? 'Masked (Blind Mode)'
          : toNormalCase(comp.team_or_institution || '—');

        return `
          <tr style="height: 36px;">
            <td style="text-align: center; font-weight: 700; vertical-align: middle;">${idx + 1}</td>
            <td style="font-family: monospace; font-weight: 700; text-align: center; white-space: nowrap; vertical-align: middle;">${escapeHtml(printChest)}</td>
            <td style="font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle;">${escapeHtml(printName)}</td>
            <td style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle;">${escapeHtml(printInst)}</td>
            ${criterionCells}
            <td style="height: 36px; text-align: center; font-family: monospace; vertical-align: middle;">${escapeHtml(String(penaltyVal))}</td>
            <td style="height: 36px; text-align: center; font-family: monospace; font-weight: 800; vertical-align: middle;">${escapeHtml(String(totalVal))}</td>
            <td style="height: 36px; vertical-align: middle;">${escapeHtml(remarksVal)}</td>
          </tr>
        `;
      }).join('');

  container.innerHTML = `
    <style>@page { size: A4 landscape; margin: 10mm; }</style>
    <div style="font-family: Inter, sans-serif; color: #0F172A;">
      <div style="display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0F172A; padding-bottom: 8px; margin-bottom: 10px;">
        <div>
          <div style="font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #7F011F;">
            Al Murafaqa • QUINTA EDICION • ${isBlank ? 'Blank Paper Adjudication Grid' : 'Official Jury Scoring Grid'}
          </div>
          <h1 style="font-size: 17px; font-weight: 800; margin: 2px 0 0;">${escapeHtml(progCode + (activeFest?.title || 'Programme'))}</h1>
          <div style="font-size: 11px; color: #475569; margin-top: 2px;">
            Category: <strong>${escapeHtml(toNormalCase(activeFest?.category || 'General'))}</strong> • Venue: <strong>${escapeHtml(toNormalCase(activeFest?.venue || 'Stage'))}</strong>
          </div>
        </div>
        <div style="text-align: right; font-size: 11px; color: #334155;">
          <div>Judge: <strong>${escapeHtml(judgeName)}</strong></div>
          <div>Printed: <strong>${escapeHtml(new Date().toLocaleString())}</strong></div>
        </div>
      </div>

      <table style="width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11px;">
        <thead>
          <tr style="height: 44px;">
            <th style="width: 30px; text-align: center; vertical-align: middle; font-size: 9.5px;">#</th>
            <th style="width: 58px; text-align: center; vertical-align: middle; font-size: 9.5px;">Code</th>
            <th style="width: 165px; vertical-align: middle; font-size: 9.5px;">Contender / Squad</th>
            <th style="width: 128px; vertical-align: middle; font-size: 9.5px;">Team / School</th>
            ${criteriaHeaders}
            <th style="width: 64px; text-align: center; vertical-align: middle; font-size: 9.5px;">Penalty</th>
            <th style="width: 64px; text-align: center; vertical-align: middle; font-size: 9.5px;">Total<br/><span style="font-weight: 500; font-size: 8.5px;">(/${maxTotal})</span></th>
            <th style="vertical-align: middle; font-size: 9.5px;">Remarks</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
        </tbody>
      </table>

      <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-top: 28px; padding-top: 12px; border-top: 1px solid #CBD5E1; font-size: 11px;">
        <div>
          <strong>Jury Certification:</strong> All marks recorded above reflect impartial evaluation per Al Murafaqa rules.
        </div>
        <div style="display: flex; gap: 36px;">
          <div style="text-align: center; min-width: 160px;">
            <div style="height: 28px; border-bottom: 1px solid #475569; margin-bottom: 4px;"></div>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase;">Adjudicator Signature</span>
          </div>
          <div style="text-align: center; min-width: 160px;">
            <div style="height: 28px; border-bottom: 1px solid #475569; margin-bottom: 4px;"></div>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase;">Chief Tabulator</span>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.classList.add('printing-judge-grid');
  const cleanup = () => document.body.classList.remove('printing-judge-grid');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 2500);
  window.print();
}

function getActiveSubjectObject() {
  const fromComp = (workspaceCompetitors || []).find((c) => c.subject_key === selectedSubjectKey);
  if (fromComp) return fromComp;
  const fromEval = (workspaceEvaluations || []).find((e) => e.subject_key === selectedSubjectKey);
  if (fromEval) {
    return {
      subject_key: fromEval.subject_key,
      subject_type: fromEval.subject_type || 'individual',
      registration_id: fromEval.registration_id || null,
      team_student_id: fromEval.team_student_id || null,
      team_group_id: fromEval.team_group_id || null,
      participant_name: fromEval.participant_name,
      team_or_institution: fromEval.team_or_institution || '',
      chest_number: fromEval.chest_number || '',
    };
  }
  return null;
}

function selectScorecardSubject(subjectKey) {
  selectedSubjectKey = subjectKey || '';
  renderScorecardCompetitorsList();
  renderScorecardForm();
}

function saveScorecardRecoveryDraft() {
  if (!selectedSubjectKey) return;
  const key = getScorecardDraftStorageKey(selectedSubjectKey);
  if (!key) return;
  try {
    const marks = collectScorecardMarksInput();
    localStorage.setItem(key, JSON.stringify({
      saved_at: Date.now(),
      entry_status: document.getElementById('judge-sc-entry-status')?.value || 'scored',
      penalty_marks: Number(document.getElementById('judge-sc-penalty')?.value || 0),
      penalty_reason: document.getElementById('judge-sc-penalty-reason')?.value || '',
      remarks: document.getElementById('judge-sc-remarks')?.value || '',
      marks,
    }));
    isDirty = true;
    setScorecardSaveState('Unsaved local changes', 'draft');
  } catch (_) {}
}

function clearScorecardRecoveryDraft(subjectKey) {
  const key = getScorecardDraftStorageKey(subjectKey);
  if (key) {
    try { localStorage.removeItem(key); } catch (_) {}
  }
}

function renderScorecardForm() {
  const emptyEl = document.getElementById('judge-sc-empty-state');
  const formEl = document.getElementById('judge-sc-active-form');
  const subject = getActiveSubjectObject();
  if (!subject) {
    emptyEl?.classList.remove('hidden');
    formEl?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  formEl?.classList.remove('hidden');

  const existingEval = (workspaceEvaluations || []).find((e) => e.subject_key === subject.subject_key) || null;
  const workflowStatus = existingEval?.workflow_status || 'PENDING';
  const programmeLocked = Boolean(workspaceApproval?.is_locked || ['APPROVED', 'PUBLISHED'].includes(workspaceApproval?.status));
  const isLocked = programmeLocked || ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(workflowStatus);

  // Check unsaved draft newer than server evaluation
  let recoveryDraft = null;
  if (!isLocked) {
    try {
      const raw = localStorage.getItem(getScorecardDraftStorageKey(subject.subject_key));
      if (raw) {
        const parsed = JSON.parse(raw);
        const serverTs = existingEval?.updated_at ? new Date(existingEval.updated_at).getTime() : 0;
        if (parsed && Number(parsed.saved_at || 0) >= serverTs) recoveryDraft = parsed;
      }
    } catch (_) {}
  }

  const pillText = subject.code_letter
    ? (judgeBlindMode ? `CODE ${subject.code_letter}` : `CODE ${subject.code_letter} • ${subject.chest_number || 'CONTENDER'}`)
    : (judgeBlindMode ? 'BLIND CONTENDER' : (subject.chest_number || 'CONTENDER'));
  document.getElementById('judge-sc-chest-pill').textContent = pillText;
  document.getElementById('judge-sc-type-pill').textContent = subject.subject_type === 'team' ? 'Team' : 'Individual';
  document.getElementById('judge-sc-workflow-pill').textContent = workflowStatus;
  document.getElementById('judge-sc-version-pill').textContent = `v${existingEval?.version || 1}`;
  document.getElementById('judge-sc-active-name').textContent = (judgeBlindMode && subject.code_letter)
    ? `Code ${subject.code_letter}`
    : subject.participant_name;
  document.getElementById('judge-sc-active-inst').textContent = judgeBlindMode
    ? 'Institution Masked (Blind Mode)'
    : (subject.team_or_institution || 'Festival Contender');

  const reopenBanner = document.getElementById('judge-sc-reopen-banner');
  const reopenText = document.getElementById('judge-sc-reopen-reason');
  if (workflowStatus === 'REOPENED' && existingEval?.reopen_reason) {
    reopenBanner?.classList.remove('hidden');
    if (reopenText) reopenText.textContent = existingEval.reopen_reason;
  } else {
    reopenBanner?.classList.add('hidden');
  }

  const lockedBanner = document.getElementById('judge-sc-locked-banner');
  if (lockedBanner) lockedBanner.classList.toggle('hidden', !isLocked);

  const statusSel = document.getElementById('judge-sc-entry-status');
  const penaltyEl = document.getElementById('judge-sc-penalty');
  const penaltyReasonEl = document.getElementById('judge-sc-penalty-reason');
  const remarksEl = document.getElementById('judge-sc-remarks');

  if (statusSel) {
    statusSel.value = recoveryDraft?.entry_status || existingEval?.entry_status || 'scored';
    statusSel.disabled = isLocked;
  }
  if (penaltyEl) {
    penaltyEl.value = String(recoveryDraft?.penalty_marks ?? existingEval?.penalty_marks ?? 0);
    penaltyEl.disabled = isLocked || statusSel?.value !== 'scored';
  }
  if (penaltyReasonEl) {
    penaltyReasonEl.value = recoveryDraft?.penalty_reason ?? existingEval?.penalty_reason ?? '';
    penaltyReasonEl.disabled = isLocked;
  }
  if (remarksEl) {
    remarksEl.value = recoveryDraft?.remarks ?? existingEval?.remarks ?? '';
    remarksEl.disabled = isLocked;
  }

  const criteria = getEffectiveScorecardCriteria();
  const tbody = document.getElementById('judge-sc-criteria-tbody');
  const savedMarksList = recoveryDraft?.marks || existingEval?.marks || [];
  const allowDec = workspaceConfig?.allow_decimals !== false;
  const isScored = (statusSel?.value || 'scored') === 'scored';

  if (tbody) {
    tbody.innerHTML = criteria.map((crit, idx) => {
      const matched = savedMarksList.find(
        (m) =>
          (crit.id && m.criterion_id === crit.id) ||
          String(m.criterion_title || '').trim().toLowerCase() === String(crit.title || '').trim().toLowerCase()
      );
      const val = matched?.marks_awarded ?? '';
      return `
        <tr class="hover:bg-slate-50/70">
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900">${escapeHtml(crit.title)}</div>
            ${crit.description ? `<div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(crit.description)}</div>` : ''}
          </td>
          <td class="py-3 px-4 text-right font-mono font-bold text-slate-600">${escapeHtml(String(crit.max_marks))}</td>
          <td class="py-3 px-4 text-right">
            <input
              type="number"
              min="0"
              max="${escapeHtml(String(crit.max_marks))}"
              step="${allowDec ? '0.5' : '1'}"
              ${isLocked || !isScored ? 'disabled' : ''}
              data-crit-idx="${idx}"
              data-crit-id="${escapeHtml(crit.id || '')}"
              data-crit-title="${escapeHtml(crit.title)}"
              data-crit-order="${escapeHtml(String(crit.display_order || idx + 1))}"
              data-crit-max="${escapeHtml(String(crit.max_marks))}"
              value="${val !== '' && val !== null && val !== undefined ? escapeHtml(String(val)) : ''}"
              placeholder="0 – ${escapeHtml(String(crit.max_marks))}"
              class="input-sc-criterion w-28 h-9 px-2.5 bg-slate-50 border border-slate-300 focus:bg-white focus:border-indigo-600 rounded-lg font-mono text-sm font-bold text-right text-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
            />
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.input-sc-criterion').forEach((inp) => {
      inp.addEventListener('input', () => {
        recomputeScorecardSummary();
        saveScorecardRecoveryDraft();
      });
    });
  }

  document.getElementById('btn-judge-save-draft')?.toggleAttribute('disabled', isLocked);
  document.getElementById('btn-judge-submit-eval')?.toggleAttribute('disabled', isLocked);
  document.getElementById('btn-judge-submit-next')?.toggleAttribute('disabled', isLocked);
  const quickTotalEl = document.getElementById('judge-sc-quick-total');
  if (quickTotalEl) {
    quickTotalEl.disabled = isLocked || !isScored;
    const sumSaved = savedMarksList.reduce((s, m) => s + (Number(m?.marks_awarded) || 0), 0);
    quickTotalEl.value = savedMarksList.length > 0 && isScored ? String(Math.round(sumSaved * 100) / 100) : '';
  }
  document.querySelectorAll('.btn-judge-sc-preset').forEach((btn) => {
    btn.disabled = isLocked || !isScored;
  });

  if (recoveryDraft) {
    setScorecardSaveState('Recovered local draft (unsynced)', 'draft');
  } else if (workflowStatus === 'SUBMITTED' || workflowStatus === 'APPROVED' || workflowStatus === 'PUBLISHED') {
    setScorecardSaveState(`${workflowStatus} (Locked ✓)`, 'saved');
  } else if (workflowStatus === 'DRAFT') {
    setScorecardSaveState('Draft Saved ✓', 'saved');
  } else if (workflowStatus === 'REOPENED') {
    setScorecardSaveState('Reopened — Edit & Resubmit', 'draft');
  } else {
    setScorecardSaveState('Not Saved Yet', 'neutral');
  }

  recomputeScorecardSummary();
}

function collectScorecardMarksInput() {
  return Array.from(document.querySelectorAll('#judge-sc-criteria-tbody .input-sc-criterion')).map((inp) => {
    const raw = inp.value.trim();
    return {
      criterion_id: inp.getAttribute('data-crit-id') || null,
      criterion_title: inp.getAttribute('data-crit-title') || 'Criterion',
      criterion_order: Number(inp.getAttribute('data-crit-order') || 1),
      max_marks: Number(inp.getAttribute('data-crit-max') || 100),
      marks_awarded: raw === '' ? 0 : Number(raw),
      _isBlank: raw === '',
    };
  });
}

function recomputeScorecardSummary() {
  const criteria = getEffectiveScorecardCriteria();
  const marks = collectScorecardMarksInput();
  const entryStatus = document.getElementById('judge-sc-entry-status')?.value || 'scored';
  const penalty = Number(document.getElementById('judge-sc-penalty')?.value || 0);
  const allowDecimals = workspaceConfig?.allow_decimals !== false;

  const val = validateCriteriaMarks(marks, criteria, { allowDecimals, penaltyMarks: penalty });
  const errBox = document.getElementById('judge-sc-validation-errors');
  const submitBtn = document.getElementById('btn-judge-submit-eval');
  const submitNextBtn = document.getElementById('btn-judge-submit-next');
  const draftBtn = document.getElementById('btn-judge-save-draft');

  if (entryStatus === 'scored' && !val.valid) {
    if (errBox) {
      errBox.textContent = val.errors.join(' ');
      errBox.classList.remove('hidden');
    }
    submitBtn?.setAttribute('disabled', 'true');
    submitNextBtn?.setAttribute('disabled', 'true');
    draftBtn?.setAttribute('disabled', 'true');
  } else {
    errBox?.classList.add('hidden');
    const existingEval = (workspaceEvaluations || []).find((e) => e.subject_key === selectedSubjectKey);
    const programmeLocked = Boolean(workspaceApproval?.is_locked || ['APPROVED', 'PUBLISHED'].includes(workspaceApproval?.status));
    const isLocked = programmeLocked || ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(existingEval?.workflow_status);
    if (!isLocked) {
      submitBtn?.removeAttribute('disabled');
      submitNextBtn?.removeAttribute('disabled');
      draftBtn?.removeAttribute('disabled');
    }
  }

  const maxEl = document.getElementById('judge-sc-max-total');
  const quickMaxEl = document.getElementById('judge-sc-quick-total-max');
  const quickTotalInput = document.getElementById('judge-sc-quick-total');
  const rawEl = document.getElementById('judge-sc-awarded-total');
  const remEl = document.getElementById('judge-sc-remaining-marks');
  const netEl = document.getElementById('judge-sc-net-final');
  const gradeEl = document.getElementById('judge-sc-grade-pill');

  if (maxEl) maxEl.textContent = String(val.maxPossible || 100);
  if (quickMaxEl) quickMaxEl.textContent = `/ ${val.maxPossible || 100}`;
  if (quickTotalInput) {
    quickTotalInput.max = String(val.maxPossible || 100);
    quickTotalInput.step = allowDecimals ? '0.5' : '1';
    if (document.activeElement !== quickTotalInput) {
      const hasTypedAny = marks.some((m) => !m._isBlank);
      quickTotalInput.value = entryStatus === 'scored' && hasTypedAny ? String(val.rawTotal) : '';
    }
  }
  if (rawEl) rawEl.textContent = entryStatus === 'absent' ? 'AB' : entryStatus === 'dq' ? 'DQ' : String(val.rawTotal);
  if (remEl) remEl.textContent = entryStatus === 'scored' ? `${val.remainingMarks} pts left` : '—';
  if (netEl) netEl.textContent = entryStatus === 'absent' ? 'AB' : entryStatus === 'dq' ? 'DQ' : `${val.finalTotal} / ${val.maxPossible || 100}`;
  if (gradeEl) {
    const g = evaluateScoreGrade(val.finalTotal, val.maxPossible || 100, entryStatus);
    gradeEl.textContent = g.grade;
    gradeEl.className = `ml-1.5 inline-flex px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${g.pillClass}`;
  }
  return val;
}

async function persistScorecardEvaluation(action, clientSubId = '') {
  const subject = getActiveSubjectObject();
  if (!subject || !activeToken || !activeFest?.id) return;

  const entryStatus = document.getElementById('judge-sc-entry-status')?.value || 'scored';
  const penaltyMarks = Number(document.getElementById('judge-sc-penalty')?.value || 0);
  const penaltyReason = document.getElementById('judge-sc-penalty-reason')?.value || '';
  const remarks = document.getElementById('judge-sc-remarks')?.value || '';
  const marksRaw = collectScorecardMarksInput().map(({ _isBlank, ...rest }) => rest);
  const criteria = getEffectiveScorecardCriteria();
  const validation = validateCriteriaMarks(marksRaw, criteria, {
    allowDecimals: workspaceConfig?.allow_decimals !== false,
    penaltyMarks,
  });

  if (entryStatus === 'scored' && !validation.valid) {
    showToast(validation.errors[0], 'error');
    return;
  }

  const existingEval = (workspaceEvaluations || []).find((e) => e.subject_key === subject.subject_key);
  const payload = {
    event_id: activeFest.id,
    subject_key: subject.subject_key,
    subject_type: subject.subject_type,
    registration_id: subject.registration_id,
    team_student_id: subject.team_student_id,
    team_group_id: subject.team_group_id,
    participant_name: subject.participant_name,
    team_or_institution: subject.team_or_institution,
    chest_number: subject.chest_number,
    entry_status: entryStatus,
    marks: validation.marks,
    penalty_marks: penaltyMarks,
    penalty_reason: penaltyReason,
    remarks,
    action,
    expected_version: existingEval?.version ?? null,
    client_submission_id: clientSubId || '',
  };

  setScorecardSaveState(action === 'submit' ? 'Submitting to database...' : 'Saving draft...', 'saving', false);
  const draftBtn = document.getElementById('btn-judge-save-draft');
  const submitBtn = document.getElementById('btn-judge-submit-eval');
  if (draftBtn) draftBtn.disabled = true;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const saved = await db.saveJudgeEvaluation(activeToken, payload);
    lastFailedSaveArgs = null;
    isDirty = false;
    clearScorecardRecoveryDraft(subject.subject_key);

    const idx = workspaceEvaluations.findIndex((e) => e.subject_key === saved.subject_key);
    if (idx >= 0) workspaceEvaluations[idx] = saved;
    else workspaceEvaluations.unshift(saved);

    renderScorecardCompetitorsList();
    renderScorecardForm();
    setScorecardSaveState(
      action === 'submit' ? 'Submitted ✓' : 'Draft Saved ✓',
      'saved',
      false
    );
    const savedLabel = judgeBlindMode
      ? (subject.code_letter ? `Code ${subject.code_letter}` : 'Blind Contender')
      : subject.participant_name;
    showToast(
      action === 'submit'
        ? `Evaluation submitted for "${savedLabel}"!`
        : `Draft saved for "${savedLabel}".`,
      'success'
    );
  } catch (err) {
    lastFailedSaveArgs = { action, clientSubId };
    saveScorecardRecoveryDraft();
    setScorecardSaveState(`Save Failed — Local Backup Kept`, 'error', true);
    showToast(err?.message || 'Database save failed. Your marks are preserved locally — click Retry Save.', 'error');
  } finally {
    const postEval = (workspaceEvaluations || []).find((e) => e.subject_key === subject.subject_key);
    const isLocked = ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(postEval?.workflow_status);
    if (draftBtn) draftBtn.disabled = isLocked;
    if (submitBtn) submitBtn.disabled = isLocked;
    const submitNextBtn = document.getElementById('btn-judge-submit-next');
    if (submitNextBtn) submitNextBtn.disabled = isLocked;
  }

  if (action === 'submit' && advanceAfterSubmit) {
    advanceAfterSubmit = false;
    const evalByKey = new Map((workspaceEvaluations || []).map((e) => [e.subject_key, e]));
    const nextPending = (workspaceCompetitors || []).find((c) => {
      if (c.subject_key === subject.subject_key) return false;
      const ev = evalByKey.get(c.subject_key);
      return !ev || !['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(ev.workflow_status);
    });
    if (nextPending) {
      selectScorecardSubject(nextPending.subject_key);
    } else {
      showToast('All listed participants in this programme have been submitted!', 'success');
    }
  }
}

function distributeTotalAcrossCriteria(rawTotalVal) {
  const inputs = Array.from(document.querySelectorAll('#judge-sc-criteria-tbody .input-sc-criterion'));
  if (inputs.length === 0) return;
  const maxes = inputs.map((inp) => Math.max(0, Number(inp.getAttribute('data-crit-max') || 100)));
  const maxSum = maxes.reduce((a, b) => a + b, 0) || 100;
  const allowDec = workspaceConfig?.allow_decimals !== false;
  const step = allowDec ? 0.5 : 1;
  const parsed = parseFloat(rawTotalVal);
  if (!Number.isFinite(parsed)) return;
  const clampedTotal = Math.max(0, Math.min(maxSum, Math.round(parsed / step) * step));

  let remaining = clampedTotal;
  const vals = maxes.map((m, idx) => {
    if (idx === maxes.length - 1) {
      return Math.max(0, Math.min(m, Math.round(remaining / step) * step));
    }
    const share = Math.round(((clampedTotal * m) / maxSum) / step) * step;
    const bounded = Math.max(0, Math.min(m, share));
    remaining -= bounded;
    return bounded;
  });

  // Re-balance any tiny remainder onto rows with headroom
  let diff = Math.round((clampedTotal - vals.reduce((a, b) => a + b, 0)) / step) * step;
  for (let i = 0; i < vals.length && Math.abs(diff) >= step / 2; i++) {
    const roomUp = maxes[i] - vals[i];
    const roomDown = vals[i];
    if (diff > 0 && roomUp > 0) {
      const add = Math.min(diff, roomUp);
      vals[i] = Math.round((vals[i] + add) * 100) / 100;
      diff = Math.round((diff - add) * 100) / 100;
    } else if (diff < 0 && roomDown > 0) {
      const sub = Math.min(Math.abs(diff), roomDown);
      vals[i] = Math.round((vals[i] - sub) * 100) / 100;
      diff = Math.round((diff + sub) * 100) / 100;
    }
  }

  inputs.forEach((inp, idx) => {
    inp.value = String(vals[idx]);
  });
  recomputeScorecardSummary();
  saveScorecardRecoveryDraft();
}

function bindScorecardEvents() {
  document.getElementById('judge-sc-search')?.addEventListener('input', renderScorecardCompetitorsList);

  document.getElementById('btn-judge-sc-add-manual')?.addEventListener('click', () => {
    document.getElementById('judge-sc-manual-box')?.classList.toggle('hidden');
  });

  document.getElementById('btn-judge-sc-confirm-manual')?.addEventListener('click', () => {
    const nameEl = document.getElementById('judge-sc-manual-name');
    const instEl = document.getElementById('judge-sc-manual-inst');
    const chestEl = document.getElementById('judge-sc-manual-chest');
    const name = sanitizePlainText(nameEl?.value || '', 200);
    if (!name) {
      showToast('Enter Participant or Team Name.', 'warning');
      return;
    }
    const subject_key = `manual:${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    if (!workspaceCompetitors.some((c) => c.subject_key === subject_key)) {
      workspaceCompetitors.unshift({
        subject_key,
        subject_type: workspaceConfig?.competition_mode === 'team' ? 'team' : 'individual',
        registration_id: null,
        team_student_id: null,
        team_group_id: null,
        participant_name: name,
        team_or_institution: sanitizePlainText(instEl?.value || '', 200),
        chest_number: sanitizePlainText(chestEl?.value || '', 40),
      });
    }
    if (nameEl) nameEl.value = '';
    if (instEl) instEl.value = '';
    if (chestEl) chestEl.value = '';
    document.getElementById('judge-sc-manual-box')?.classList.add('hidden');
    selectScorecardSubject(subject_key);
  });

  document.getElementById('judge-sc-entry-status')?.addEventListener('change', () => {
    const isScored = document.getElementById('judge-sc-entry-status')?.value === 'scored';
    document.querySelectorAll('#judge-sc-criteria-tbody .input-sc-criterion').forEach((inp) => {
      inp.disabled = !isScored;
    });
    const penEl = document.getElementById('judge-sc-penalty');
    if (penEl) penEl.disabled = !isScored;
    const qtEl = document.getElementById('judge-sc-quick-total');
    if (qtEl) qtEl.disabled = !isScored;
    document.querySelectorAll('.btn-judge-sc-preset').forEach((btn) => { btn.disabled = !isScored; });
    recomputeScorecardSummary();
    saveScorecardRecoveryDraft();
  });

  document.getElementById('judge-sc-quick-total')?.addEventListener('input', (e) => {
    if (String(e.target.value || '').trim() === '') return;
    distributeTotalAcrossCriteria(e.target.value);
  });

  document.querySelectorAll('.btn-judge-sc-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const score = Number(btn.getAttribute('data-score') || 85);
      const maxTot = Number(document.getElementById('judge-sc-max-total')?.textContent || 100) || 100;
      const target = Math.min(maxTot, score);
      const qtEl = document.getElementById('judge-sc-quick-total');
      if (qtEl) qtEl.value = String(target);
      distributeTotalAcrossCriteria(target);
    });
  });

  ['judge-sc-penalty', 'judge-sc-penalty-reason', 'judge-sc-remarks'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      recomputeScorecardSummary();
      saveScorecardRecoveryDraft();
    });
  });

  document.getElementById('btn-judge-save-draft')?.addEventListener('click', () => persistScorecardEvaluation('draft'));

  document.getElementById('btn-judge-sc-retry-sync')?.addEventListener('click', () => {
    if (lastFailedSaveArgs) {
      persistScorecardEvaluation(lastFailedSaveArgs.action, lastFailedSaveArgs.clientSubId);
    } else {
      persistScorecardEvaluation('draft');
    }
  });

  const openSubmitConfirmModal = (advanceNext = false) => {
    advanceAfterSubmit = Boolean(advanceNext);
    const val = recomputeScorecardSummary();
    const entryStatus = document.getElementById('judge-sc-entry-status')?.value || 'scored';
    if (entryStatus === 'scored' && !val.valid) {
      advanceAfterSubmit = false;
      showToast(val.errors[0], 'error');
      return;
    }
    const subject = getActiveSubjectObject();
    if (!subject) {
      advanceAfterSubmit = false;
      return;
    }
    pendingSubmitClientSubId = generateUuid();
    const summaryEl = document.getElementById('confirm-submit-summary');
    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="font-bold text-slate-900">${escapeHtml(subject.participant_name)} <span class="text-slate-500 font-normal">(${escapeHtml(subject.team_or_institution || 'Contender')})</span></div>
        <div class="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white px-2.5">
          ${val.marks.map((m) => `
            <div class="py-1.5 flex items-center justify-between">
              <span>${escapeHtml(m.criterion_title)}</span>
              <span class="font-mono font-bold">${m.marks_awarded} / ${m.max_marks}</span>
            </div>
          `).join('')}
        </div>
        <div class="flex items-center justify-between pt-1 font-bold text-sm text-[#7F011F]">
          <span>Final Net Score</span>
          <span class="font-mono">${entryStatus === 'scored' ? `${val.finalTotal} / ${val.maxPossible}` : entryStatus.toUpperCase()}</span>
        </div>
      `;
    }
    const modal = document.getElementById('modal-confirm-judge-submit');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
  };

  document.getElementById('btn-judge-submit-next')?.addEventListener('click', () => openSubmitConfirmModal(true));
  document.getElementById('btn-judge-submit-eval')?.addEventListener('click', () => openSubmitConfirmModal(false));

  const closeConfirm = () => {
    const modal = document.getElementById('modal-confirm-judge-submit');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  };
  document.getElementById('btn-close-confirm-submit')?.addEventListener('click', () => { advanceAfterSubmit = false; closeConfirm(); });
  document.getElementById('btn-cancel-confirm-submit')?.addEventListener('click', () => { advanceAfterSubmit = false; closeConfirm(); });
  document.getElementById('btn-confirm-final-submit')?.addEventListener('click', async () => {
    closeConfirm();
    await persistScorecardEvaluation('submit', pendingSubmitClientSubId);
  });
}
