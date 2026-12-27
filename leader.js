// ==============================================================================
// AL MURAFAQA • QUINTA EDICION — TEAM LEADER PORTAL CONTROLLER (leader.js)
// Clean sidebar menu, direct group entries, student roster & programme desk
// ==============================================================================

import {
  db,
  getShareablePortalUrl,
  computeChampionshipStandings,
  parseCsvRows,
  buildFallbackQrDataUri,
  getStudentDivisionCategories,
  getZoneEligibilitySummary,
  checkStudentProgrammeEligibility,
  checkStudentProgrammeQuota,
  getProgrammeEligibilityBadgeText,
  isGeneralTrackCategory,
  normalizeZoneBucket
} from './supabase-config.js';

// Controller State
let activeLeader = null;
let cachedStudents = [];
let cachedEvents = [];
let cachedAssignments = [];
let cachedCategories = [];
let cachedWinners = [];
let cachedPublishedTeamScores = [];
let cachedSettings = null;
let cachedRestrictions = null;

let currentNavTab = 'students';
let programmeTypeFilter = '';
let activeAllocEvent = null;
let allocSelectedIds = [];

const TAB_META = {
  students: {
    title: 'Students Roster',
    subtitle: 'Manage enrolled students and view assigned programmes',
  },
  programmes: {
    title: 'All Programmes',
    subtitle: 'Assign students directly to solo or group programmes',
  },
  groups: {
    title: 'Group Programmes',
    subtitle: 'Add student groups in one step — tap students and save',
  },
  passes: {
    title: 'Passes & Printouts',
    subtitle: 'Official delegation passport and printable participant roster',
  },
  results: {
    title: 'Results & Check-In',
    subtitle: 'Published standings, scores, and gate check-in status',
  },
};

// ==============================================================================
// 1. INITIALIZATION & TOKEN AUTHENTICATION
// ==============================================================================

document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  await checkTokenFromUrlOrSession();
});

async function checkTokenFromUrlOrSession() {
  const urlParams = new URLSearchParams(window.location.search);
  const tokenFromUrl = urlParams.get('token') || urlParams.get('t');

  if (tokenFromUrl) {
    const input = document.getElementById('input-leader-token');
    if (input) input.value = tokenFromUrl.trim().toUpperCase();
    await authenticateWithToken(tokenFromUrl);
    return;
  }

  const storedToken = sessionStorage.getItem('almurafaqa_active_leader_token');
  if (storedToken) {
    const input = document.getElementById('input-leader-token');
    if (input) input.value = storedToken;
    await authenticateWithToken(storedToken);
  } else {
    showAuthView();
  }
}

async function authenticateWithToken(token) {
  if (!token) {
    showToast('Please enter your delegation token.', 'warning');
    return;
  }

  const cleanToken = token.trim().toUpperCase();
  const btn = document.getElementById('btn-verify-token');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-[18px]">sync</span><span>Verifying Token...</span>';
  }

  try {
    const leader = await db.getTeamLeaderByToken(cleanToken);
    if (!leader) {
      throw new Error(`Token "${cleanToken}" is not recognized or has been suspended. Please check your token or contact the festival desk.`);
    }

    activeLeader = leader;
    sessionStorage.setItem('almurafaqa_active_leader_token', cleanToken);

    const newUrl = `${window.location.pathname}?token=${encodeURIComponent(cleanToken)}`;
    window.history.replaceState({ path: newUrl }, '', newUrl);

    showToast(`Welcome, ${leader.leader_name}! Portal unlocked for ${leader.institution_name}.`, 'success');
    showDashboardView();
    await loadDelegationData();
  } catch (err) {
    showToast(err.message || 'Authentication failed. Check your token.', 'error');
    showAuthView();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined text-[20px]">lock_open</span><span>Authenticate &amp; Enter Portal</span>';
    }
  }
}

function showAuthView() {
  document.getElementById('view-token-auth')?.classList.remove('hidden');
  document.getElementById('view-dashboard')?.classList.add('hidden');
}

function showDashboardView() {
  document.getElementById('view-token-auth')?.classList.add('hidden');
  document.getElementById('view-dashboard')?.classList.remove('hidden');
  updateHeaderUI();
  switchLeaderTab(currentNavTab);
}

function updateHeaderUI() {
  if (!activeLeader) return;
  const instEl = document.getElementById('header-institution-name');
  const leadEl = document.getElementById('header-leader-name');
  const teamEl = document.getElementById('header-team-title');
  const tokenChip = document.getElementById('badge-token-chip');
  const topToken = document.getElementById('leader-topbar-token');

  if (instEl) instEl.textContent = activeLeader.institution_name;
  if (leadEl) leadEl.textContent = activeLeader.leader_name;
  if (teamEl) teamEl.textContent = activeLeader.team_name || 'Delegation';
  if (tokenChip) tokenChip.textContent = activeLeader.token;
  if (topToken) topToken.textContent = activeLeader.token;
}

// ==============================================================================
// 2. SIDEBAR MENU DRAWER (Mobile & Desktop)
// ==============================================================================

function openLeaderMenu() {
  const sidebar = document.getElementById('leader-sidebar');
  const backdrop = document.getElementById('leader-sidebar-backdrop');
  sidebar?.classList.remove('-translate-x-full');
  backdrop?.classList.remove('hidden');
}

function closeLeaderMenu() {
  const sidebar = document.getElementById('leader-sidebar');
  const backdrop = document.getElementById('leader-sidebar-backdrop');
  sidebar?.classList.add('-translate-x-full');
  backdrop?.classList.add('hidden');
}

function syncProgrammeTypePills() {
  document.querySelectorAll('.prog-type-pill').forEach((pill) => {
    const isMatch = (pill.getAttribute('data-type') || '') === programmeTypeFilter;
    if (isMatch) {
      pill.className = 'prog-type-pill px-3 py-1.5 rounded-lg text-xs font-bold transition-all bg-white text-slate-900 shadow-xs text-center whitespace-nowrap';
    } else {
      pill.className = 'prog-type-pill px-3 py-1.5 rounded-lg text-xs font-semibold transition-all text-slate-600 hover:text-slate-900 text-center whitespace-nowrap';
    }
  });
}

function switchLeaderTab(tabName) {
  const validTab = TAB_META[tabName] ? tabName : 'students';
  currentNavTab = validTab;

  // Update sidebar buttons and badges cleanly
  document.querySelectorAll('.leader-tab-btn').forEach((btn) => {
    const btnTab = btn.getAttribute('data-tab');
    const isTarget = btnTab === validTab;
    const badge = btn.querySelector('[id^="tab-badge-"]');
    if (isTarget) {
      btn.className = 'leader-tab-btn w-full px-3 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2.5 transition-all bg-brand-700 text-white shadow-sm active text-left';
      if (badge) badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/20 text-white shrink-0';
    } else {
      btn.className = 'leader-tab-btn w-full px-3 py-2.5 rounded-xl font-semibold text-xs text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-2.5 transition-all text-left';
      if (badge) {
        badge.className = btnTab === 'groups'
          ? 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 shrink-0'
          : 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700 shrink-0';
      }
    }
  });

  // Update top bar heading
  const meta = TAB_META[validTab];
  const titleEl = document.getElementById('leader-topbar-title');
  const subEl = document.getElementById('leader-topbar-subtitle');
  if (titleEl) titleEl.textContent = meta.title;
  if (subEl) subEl.textContent = meta.subtitle;

  // Switch visible pane ("groups" shares the programmes pane pre-filtered to group events)
  const paneName = validTab === 'groups' ? 'programmes' : validTab;
  document.querySelectorAll('.leader-tab-pane').forEach((pane) => pane.classList.add('hidden'));
  document.getElementById(`pane-${paneName}`)?.classList.remove('hidden');

  if (validTab === 'groups') {
    programmeTypeFilter = 'team';
    syncProgrammeTypePills();
    renderProgrammesGrid();
  } else if (validTab === 'programmes') {
    programmeTypeFilter = '';
    syncProgrammeTypePills();
    renderProgrammesGrid();
  }

  closeLeaderMenu();
}

// ==============================================================================
// 3. DATA LOADING, HELPERS & TELEMETRY
// ==============================================================================

function getEventRuleInfo(ev) {
  const min = Math.max(1, Number(ev?.team_size_min || 1));
  const max = Math.max(min, Number(ev?.team_size_max || 1));
  const maxInst = Math.max(1, Number(ev?.max_teams_per_institution || 1));
  const isTeam = max > 1 || ev?.participation_type === 'team';
  const maxAllowedTotal = isTeam ? (max * maxInst) : maxInst;
  const sizeLabel = min === max ? `${min}` : `${min}–${max}`;
  const isFixedMulti = isTeam && min === max && maxInst > 1;
  return { min, max, maxInst, isTeam, maxAllowedTotal, sizeLabel, isFixedMulti };
}

function getStudentAssignedEvents(student) {
  const byId = new Map();
  (Array.isArray(student?.assigned_events) ? student.assigned_events : []).forEach((ev) => {
    if (!ev || !ev.event_id) return;
    byId.set(ev.event_id, ev);
  });
  (cachedAssignments || []).forEach((asg) => {
    if (!asg || !asg.event_id) return;
    if (Array.isArray(asg.student_ids) && asg.student_ids.includes(student.id) && !byId.has(asg.event_id)) {
      const evt = (cachedEvents || []).find((e) => e.id === asg.event_id);
      if (evt) {
        byId.set(evt.id, {
          event_id: evt.id,
          event_title: evt.title,
          event_code: evt.code || '',
          category: evt.category || '',
          time_slot: evt.time_slot || '',
          day_number: evt.day_number || 1,
        });
      }
    }
  });
  return Array.from(byId.values());
}

async function loadDelegationData() {
  if (!activeLeader) return;

  try {
    if (db.syncAllDelegationData) {
      await db.syncAllDelegationData().catch(() => {});
    }

    const [students, events, assignments, categories, winners, settings, restrictions, pubScores] = await Promise.all([
      db.getTeamStudents(activeLeader.id),
      db.getEvents(),
      db.getTeamAssignments(activeLeader.id),
      db.getCategories ? db.getCategories() : [],
      db.getWinners ? db.getWinners() : [],
      db.getSettings ? db.getSettings() : null,
      db.getRestrictions ? db.getRestrictions() : null,
      db.getAuthorizedLeaderResults ? db.getAuthorizedLeaderResults(activeLeader.token) : [],
    ]);

    cachedStudents = students || [];
    cachedEvents = (events || []).filter((e) => e.status !== 'closed');
    cachedAssignments = assignments || [];
    cachedCategories = categories || [];
    cachedWinners = winners || [];
    cachedPublishedTeamScores = Array.isArray(pubScores) ? pubScores : [];
    cachedSettings = settings;
    cachedRestrictions = restrictions;

    populateLeaderCategoryDropdowns();
    updateTelemetry();
    renderStudentsTable();
    renderProgrammesGrid();
    renderPrintRoster();
    renderResultsAndCheckinTab();
  } catch (err) {
    console.error('Error loading delegation data:', err);
    showToast('Error syncing delegation records: ' + err.message, 'error');
  }
}

function updateStudentEligibilityHint() {
  const sel = document.getElementById('student-category');
  const hint = document.getElementById('student-category-eligibility-hint');
  if (sel && hint) {
    hint.textContent = getZoneEligibilitySummary(sel.value);
  }
}

function populateLeaderCategoryDropdowns(selectedStudentCategory = null) {
  const studentCatSelect = document.getElementById('student-category');
  const filterStudentCat = document.getElementById('filter-student-category');
  const filterProgCat = document.getElementById('filter-programme-category');

  const categories = (cachedCategories && cachedCategories.length > 0) ? cachedCategories : [
    { name: 'HIGH ZONE', code: 'HIZ', type: 'division' },
    { name: 'MID ZONE', code: 'MIZ', type: 'division' },
    { name: 'LOW ZONE', code: 'LOZ', type: 'division' },
    { name: 'All General', code: 'ALLG', type: 'genre' },
  ];
  const studentDivisions = getStudentDivisionCategories(categories);

  if (studentCatSelect) {
    const curVal = selectedStudentCategory || studentCatSelect.value || studentDivisions[0]?.name || 'HIGH ZONE';
    studentCatSelect.innerHTML = '';
    const grp = document.createElement('optgroup');
    grp.label = 'Student Zones (Unlocks Matching General Track)';
    studentDivisions.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = `${c.name} [${c.code || 'ZONE'}]`;
      grp.appendChild(opt);
    });
    studentCatSelect.appendChild(grp);

    const matched = studentDivisions.find((c) => c.name.toLowerCase() === curVal.toLowerCase());
    if (matched) {
      studentCatSelect.value = matched.name;
    } else if (selectedStudentCategory) {
      const legacyOpt = document.createElement('option');
      legacyOpt.value = selectedStudentCategory;
      legacyOpt.textContent = `${selectedStudentCategory} (Legacy)`;
      studentCatSelect.appendChild(legacyOpt);
      studentCatSelect.value = selectedStudentCategory;
    } else if (studentDivisions[0]) {
      studentCatSelect.value = studentDivisions[0].name;
    }
    updateStudentEligibilityHint();
  }

  if (filterStudentCat) {
    const cur = filterStudentCat.value;
    filterStudentCat.innerHTML = '<option value="">All Zones</option>';
    const rosterCats = [...studentDivisions];
    (cachedStudents || []).forEach((s) => {
      if (s?.category && !rosterCats.some((c) => c.name.toLowerCase() === s.category.toLowerCase())) {
        rosterCats.push({ name: s.category });
      }
    });
    rosterCats.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      filterStudentCat.appendChild(opt);
    });
    if (cur) filterStudentCat.value = cur;
  }

  if (filterProgCat) {
    const cur = filterProgCat.value;
    filterProgCat.innerHTML = '<option value="">All Zones</option>';
    const catSet = new Set(categories.map((c) => c.name));
    cachedEvents.forEach((e) => {
      if (e.category) catSet.add(e.category);
    });
    Array.from(catSet).sort().forEach((catName) => {
      const opt = document.createElement('option');
      opt.value = catName;
      opt.textContent = catName;
      filterProgCat.appendChild(opt);
    });
    if (cur) filterProgCat.value = cur;
  }
}

function updateTelemetry() {
  if (!activeLeader) return;

  const count = cachedStudents.length;
  const max = activeLeader.max_students || 50;
  const percent = Math.min(100, Math.round((count / max) * 100));

  const countEl = document.getElementById('metric-student-count');
  const maxEl = document.getElementById('metric-quota-total');
  const barEl = document.getElementById('metric-quota-bar');
  if (countEl) countEl.textContent = count;
  if (maxEl) maxEl.textContent = `/ ${max} Allowed`;
  if (barEl) barEl.style.width = `${percent}%`;

  const activeAssigned = cachedAssignments.filter((a) => Array.isArray(a.student_ids) && a.student_ids.length > 0);
  const groupEvents = cachedEvents.filter((e) => getEventRuleInfo(e).isTeam);
  const groupEventIds = new Set(groupEvents.map((e) => e.id));
  const assignedGroups = activeAssigned.filter((a) => groupEventIds.has(a.event_id));

  const evAssignedEl = document.getElementById('metric-events-assigned');
  const grpAssignedEl = document.getElementById('metric-groups-assigned');
  const grpHintEl = document.getElementById('metric-groups-total-hint');
  if (evAssignedEl) evAssignedEl.textContent = activeAssigned.length;
  if (grpAssignedEl) grpAssignedEl.textContent = `${assignedGroups.length} / ${groupEvents.length}`;
  if (grpHintEl) {
    grpHintEl.textContent = groupEvents.length > 0
      ? `${groupEvents.length} group programme${groupEvents.length === 1 ? '' : 's'} available`
      : 'No group programmes yet';
  }

  const badgeStu = document.getElementById('tab-badge-students');
  const badgeProg = document.getElementById('tab-badge-programmes');
  const badgeGrp = document.getElementById('tab-badge-groups');
  if (badgeStu) badgeStu.textContent = count;
  if (badgeProg) badgeProg.textContent = activeAssigned.length;
  if (badgeGrp) badgeGrp.textContent = groupEvents.length;
}

// ==============================================================================
// 4. STUDENTS ROSTER
// ==============================================================================

function renderStudentsTable() {
  const tbody = document.getElementById('table-students-body');
  const mobileList = document.getElementById('students-mobile-list');
  const emptyState = document.getElementById('students-empty-state');
  if (!tbody) return;

  tbody.innerHTML = '';
  if (mobileList) mobileList.innerHTML = '';

  const searchVal = (document.getElementById('search-students')?.value || '').toLowerCase().trim();
  const categoryVal = document.getElementById('filter-student-category')?.value || '';

  const filtered = cachedStudents.filter((s) => {
    const matchesSearch = !searchVal ||
      s.student_name.toLowerCase().includes(searchVal) ||
      (s.student_code && s.student_code.toLowerCase().includes(searchVal)) ||
      (s.phone && s.phone.includes(searchVal));
    const matchesCat = !categoryVal || s.category === categoryVal;
    return matchesSearch && matchesCat;
  });

  if (filtered.length === 0) {
    emptyState?.classList.remove('hidden');
    return;
  }
  emptyState?.classList.add('hidden');

  filtered.forEach((student) => {
    const eventsList = getStudentAssignedEvents(student);
    const eventsBadges = eventsList.length > 0
      ? eventsList.map((ev) => `
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 text-[11px] font-semibold" title="${escapeHtml(ev.event_title)}">
            <span class="material-symbols-outlined text-[12px] text-amber-600 shrink-0">verified</span>
            <span>${escapeHtml(ev.event_title)}</span>
          </span>
        `).join('')
      : '<span class="text-slate-400 text-[11px] italic">Not assigned yet</span>';

    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50/80 transition-colors';
    tr.innerHTML = `
      <td class="py-3 px-4 font-mono font-bold text-brand-700 whitespace-nowrap">
        <div>${escapeHtml(student.chest_number || student.student_code)}</div>
        ${student.chest_number && student.chest_number !== student.student_code ? `<div class="text-[10px] text-slate-400 font-normal">${escapeHtml(student.student_code)}</div>` : ''}
      </td>
      <td class="py-3 px-4">
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="font-bold text-slate-900">${escapeHtml(student.student_name)}</span>
          ${student.checked_in ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-bold uppercase">Admitted</span>` : ''}
        </div>
        <div class="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5 flex-wrap">
          ${student.phone ? `<span>${escapeHtml(student.phone)}</span>` : ''}
          ${student.email ? `<span>${escapeHtml(student.email)}</span>` : ''}
        </div>
      </td>
      <td class="py-3 px-4 whitespace-nowrap">
        <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[10px] font-bold">${escapeHtml(student.category)}</span>
      </td>
      <td class="py-3 px-4">
        <div class="flex flex-wrap gap-1 max-w-xs">${eventsBadges}</div>
      </td>
      <td class="py-3 px-4 text-right whitespace-nowrap">
        <div class="flex items-center justify-end gap-1">
          <button type="button" class="btn-student-pass p-1.5 rounded-lg text-slate-500 hover:text-brand-700 hover:bg-brand-50 transition-colors" title="Digital Pass & QR" data-id="${escapeHtml(student.id)}">
            <span class="material-symbols-outlined text-[18px]">badge</span>
          </button>
          <button type="button" class="btn-student-edit p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors" title="Edit Student" data-id="${escapeHtml(student.id)}">
            <span class="material-symbols-outlined text-[18px]">edit</span>
          </button>
          <button type="button" class="btn-student-delete p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors" title="Remove Student" data-id="${escapeHtml(student.id)}" data-name="${escapeHtml(student.student_name)}">
            <span class="material-symbols-outlined text-[18px]">delete</span>
          </button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);

    if (mobileList) {
      const mCard = document.createElement('div');
      mCard.className = 'p-4 space-y-2.5';
      mCard.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-mono font-bold text-xs text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md">${escapeHtml(student.chest_number || student.student_code)}</span>
              <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[10px] font-bold">${escapeHtml(student.category)}</span>
              ${student.checked_in ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase">Admitted</span>` : ''}
            </div>
            <h4 class="font-bold text-sm text-slate-900 mt-1.5 break-words">${escapeHtml(student.student_name)}</h4>
          </div>
          <div class="flex items-center gap-0.5 shrink-0">
            <button type="button" class="btn-student-pass p-1.5 rounded-lg text-slate-500 hover:text-brand-700 hover:bg-brand-50" title="Digital Pass" data-id="${escapeHtml(student.id)}">
              <span class="material-symbols-outlined text-[18px]">badge</span>
            </button>
            <button type="button" class="btn-student-edit p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100" title="Edit Student" data-id="${escapeHtml(student.id)}">
              <span class="material-symbols-outlined text-[18px]">edit</span>
            </button>
            <button type="button" class="btn-student-delete p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50" title="Remove Student" data-id="${escapeHtml(student.id)}" data-name="${escapeHtml(student.student_name)}">
              <span class="material-symbols-outlined text-[18px]">delete</span>
            </button>
          </div>
        </div>
        <div class="pt-2 border-t border-slate-100">
          <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Assigned Programmes (${eventsList.length})</div>
          <div class="flex flex-wrap gap-1.5">${eventsBadges}</div>
        </div>
      `;
      mobileList.appendChild(mCard);
    }
  });

  document.querySelectorAll('.btn-student-pass').forEach((btn) => {
    btn.addEventListener('click', () => openStudentPassModal(btn.getAttribute('data-id')));
  });
  document.querySelectorAll('.btn-student-edit').forEach((btn) => {
    btn.addEventListener('click', () => openEditStudentModal(btn.getAttribute('data-id')));
  });
  document.querySelectorAll('.btn-student-delete').forEach((btn) => {
    btn.addEventListener('click', () => deleteStudentPrompt(btn.getAttribute('data-id'), btn.getAttribute('data-name') || 'Student'));
  });
}

function openAddStudentModal() {
  if (!activeLeader) return;
  closeLeaderMenu();

  if (cachedStudents.length >= (activeLeader.max_students || 50)) {
    showToast(`Delegation quota reached (${activeLeader.max_students} students). Contact festival administration to request extra slots.`, 'warning');
    return;
  }

  document.getElementById('form-student')?.reset();
  populateLeaderCategoryDropdowns();
  document.getElementById('student-edit-id').value = '';
  document.getElementById('modal-student-title').textContent = 'Enroll New Student';

  const initials = activeLeader.institution_name.split(' ').map((w) => w[0]).join('').substring(0, 3).toUpperCase() || 'STU';
  document.getElementById('student-code').value = `${initials}-${100 + cachedStudents.length + 1}`;

  document.getElementById('modal-student')?.classList.remove('hidden');
  document.getElementById('modal-student')?.classList.add('flex');
}

function openEditStudentModal(studentId) {
  const student = cachedStudents.find((s) => s.id === studentId);
  if (!student) return;

  populateLeaderCategoryDropdowns(student.category);
  document.getElementById('student-edit-id').value = student.id;
  document.getElementById('student-name').value = student.student_name;
  document.getElementById('student-code').value = student.student_code;
  document.getElementById('student-category').value = student.category;
  document.getElementById('student-gender').value = student.gender || 'Male';
  document.getElementById('student-phone').value = student.phone || '';
  document.getElementById('student-email').value = student.email || '';

  document.getElementById('modal-student-title').textContent = 'Edit Student Details';
  document.getElementById('modal-student')?.classList.remove('hidden');
  document.getElementById('modal-student')?.classList.add('flex');
}

async function handleSaveStudent(e) {
  e.preventDefault();
  if (!activeLeader) return;

  const editId = document.getElementById('student-edit-id').value;
  const name = document.getElementById('student-name').value.trim();
  const code = document.getElementById('student-code').value.trim().toUpperCase();
  const category = document.getElementById('student-category').value;
  const gender = document.getElementById('student-gender').value;
  const phone = document.getElementById('student-phone').value.trim();
  const email = document.getElementById('student-email').value.trim();

  const btn = document.getElementById('btn-save-student');
  btn.disabled = true;

  try {
    if (editId) {
      await db.updateTeamStudent(editId, { student_name: name, student_code: code, category, gender, phone, email });
      showToast(`Student "${name}" updated.`, 'success');
    } else {
      const added = await db.addTeamStudent({ team_leader_id: activeLeader.id, student_name: name, student_code: code, category, gender, phone, email });
      showToast(added?._cloudSyncWarning || `Student "${name}" enrolled.`, added?._cloudSyncWarning ? 'warning' : 'success');
    }
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Failed to save student: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteStudentPrompt(studentId, name) {
  if (!confirm(`Remove "${name}" from this delegation? Any programme assignments for this student will also update.`)) return;
  try {
    await db.deleteTeamStudent(studentId);
    showToast(`Removed "${name}".`, 'info');
    await loadDelegationData();
  } catch (err) {
    showToast('Error removing student: ' + err.message, 'error');
  }
}

// ==============================================================================
// 5. PROGRAMMES & DIRECT ONE-STEP GROUP ENTRY DESK
// ==============================================================================

function renderProgrammesGrid() {
  const container = document.getElementById('grid-programmes-container');
  const countLabel = document.getElementById('programmes-count-label');
  if (!container) return;
  container.innerHTML = '';

  const searchVal = (document.getElementById('search-programmes')?.value || '').toLowerCase().trim();
  const dayFilter = document.getElementById('filter-programme-day')?.value || '';
  const catFilter = document.getElementById('filter-programme-category')?.value || '';

  const filteredEvents = cachedEvents.filter((ev) => {
    const matchesSearch = !searchVal ||
      String(ev.title || '').toLowerCase().includes(searchVal) ||
      String(ev.code || '').toLowerCase().includes(searchVal) ||
      String(ev.venue || '').toLowerCase().includes(searchVal);
    const matchesDay = !dayFilter || String(ev.day_number) === dayFilter;
    const matchesCat = !catFilter || ev.category === catFilter;
    const isTeamEv = getEventRuleInfo(ev).isTeam;
    const matchesType = !programmeTypeFilter || (programmeTypeFilter === 'team' ? isTeamEv : !isTeamEv);
    return matchesSearch && matchesDay && matchesCat && matchesType;
  });

  // Sort group programmes cleanly first when viewing All
  filteredEvents.sort((a, b) => {
    if (!programmeTypeFilter) {
      const ta = getEventRuleInfo(a).isTeam ? 0 : 1;
      const tb = getEventRuleInfo(b).isTeam ? 0 : 1;
      if (ta !== tb) return ta - tb;
    }
    return String(a.title || '').localeCompare(String(b.title || ''));
  });

  if (countLabel) {
    countLabel.textContent = `${filteredEvents.length} programme${filteredEvents.length === 1 ? '' : 's'}`;
  }

  if (filteredEvents.length === 0) {
    container.innerHTML = `
      <div class="col-span-full p-10 text-center bg-white rounded-2xl border border-slate-200">
        <p class="text-xs text-slate-500 font-semibold">No programmes match your filters.</p>
      </div>
    `;
    return;
  }

  filteredEvents.forEach((ev) => {
    const rule = getEventRuleInfo(ev);
    const progCode = ev.code || ('PRG-' + String(ev.id || '').slice(0, 4).toUpperCase());

    const assignment = cachedAssignments.find((a) => a.event_id === ev.id);
    const assignedIds = assignment && Array.isArray(assignment.student_ids) ? assignment.student_ids : [];
    const assignedStudents = assignedIds
      .map((id) => cachedStudents.find((s) => s.id === id))
      .filter(Boolean);
    const isAssigned = assignedStudents.length > 0;

    let allocationHtml = '<div class="text-xs text-slate-400 italic pt-1">Not added yet</div>';
    if (isAssigned) {
      if (rule.isFixedMulti) {
        const chunks = [];
        for (let i = 0; i < assignedStudents.length; i += rule.min) {
          chunks.push(assignedStudents.slice(i, i + rule.min));
        }
        allocationHtml = chunks.map((grp, idx) => `
          <div class="flex flex-wrap items-center gap-1 mb-1.5 last:mb-0">
            <span class="text-[10px] font-bold uppercase text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded shrink-0">G${idx + 1}</span>
            ${grp.map((s) => `
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 text-[11px] font-bold max-w-full">
                <span class="truncate">${escapeHtml(s.student_name)}</span>
              </span>
            `).join('')}
          </div>
        `).join('');
      } else {
        allocationHtml = `
          <div class="flex flex-wrap content-start gap-1.5">
            ${assignedStudents.map((s) => `
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 text-[11px] font-bold max-w-full">
                <span class="material-symbols-outlined text-[13px] text-emerald-700 shrink-0">check_circle</span>
                <span class="truncate">${escapeHtml(s.student_name)}</span>
                <span class="font-mono text-[10px] text-emerald-700 shrink-0">${escapeHtml(s.student_code)}</span>
              </span>
            `).join('')}
          </div>
        `;
      }
    }

    const typeLabel = rule.isTeam
      ? (rule.maxInst > 1 ? `Group • ${rule.sizeLabel} × ${rule.maxInst} Groups` : `Group • ${rule.sizeLabel} Members`)
      : (rule.maxInst > 1 ? `Solo • Up to ${rule.maxInst}` : 'Solo • 1 Student');

    let btnText = rule.isTeam ? 'Add Group' : 'Add Student';
    if (isAssigned) {
      if (rule.isFixedMulti) {
        const gCount = Math.floor(assignedStudents.length / rule.min);
        btnText = gCount < rule.maxInst ? `Manage Groups (${gCount}/${rule.maxInst})` : `Edit Groups (${gCount}/${rule.maxInst})`;
      } else if (rule.isTeam) {
        btnText = `Edit Group (${assignedStudents.length}/${rule.maxAllowedTotal})`;
      } else {
        btnText = rule.maxInst > 1 ? `Manage (${assignedStudents.length}/${rule.maxInst})` : 'Change Student';
      }
    }

    const card = document.createElement('div');
    card.className = `leader-card-plate p-4 sm:p-5 border flex flex-col justify-between overflow-hidden min-w-0 ${
      isAssigned ? 'bg-amber-50/50 border-amber-300 shadow-sm' : 'bg-white border-slate-200 shadow-sm hover:border-slate-300'
    }`;

    card.innerHTML = `
      <div class="min-w-0 flex-1 flex flex-col">
        <div class="flex items-center justify-between gap-2 mb-2">
          <div class="flex items-center gap-1.5 flex-wrap min-w-0">
            <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 shrink-0">${escapeHtml(progCode)}</span>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold truncate ${rule.isTeam ? 'bg-purple-100 text-purple-900' : 'bg-blue-100 text-blue-900'}">${typeLabel}</span>
          </div>
          <span class="text-[11px] font-bold text-slate-500 shrink-0">Day ${ev.day_number || 1}</span>
        </div>

        <h3 class="font-bold text-sm text-slate-900 leading-snug line-clamp-2 min-h-[2.4rem]" title="${escapeHtml(ev.title)}">${escapeHtml(ev.title)}</h3>
        <p class="text-xs text-slate-500 mt-1 flex items-center gap-1.5 min-w-0 truncate">
          <span class="material-symbols-outlined text-[14px] shrink-0">schedule</span>
          <span class="truncate">${escapeHtml(ev.time_slot || 'Time TBA')}</span>
          <span class="shrink-0">•</span>
          <span class="material-symbols-outlined text-[14px] shrink-0">location_on</span>
          <span class="truncate">${escapeHtml(ev.venue || 'TBA')}</span>
        </p>

        <div class="mt-2.5 flex items-center gap-1.5 flex-wrap">
          <span class="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
            <span class="material-symbols-outlined text-[12px]">verified_user</span>
            <span>${escapeHtml(getProgrammeEligibilityBadgeText(ev.category))}</span>
          </span>
          ${ev.points_first ? `
            <span class="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg">
              <span>1st: ${ev.points_first} pts</span>
            </span>
          ` : ''}
        </div>

        <div class="mt-3 pt-3 border-t border-slate-100">
          <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1.5">${rule.isTeam ? 'Added Group(s):' : 'Added Student(s):'}</span>
          <div class="max-h-[96px] overflow-y-auto custom-scroll pr-1">${allocationHtml}</div>
        </div>
      </div>

      <div class="mt-3 pt-3 border-t border-slate-100">
        <button 
          type="button" 
          class="w-full py-2.5 px-3 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm ${
            isAssigned
              ? 'bg-amber-600 hover:bg-amber-700 text-white'
              : (rule.isTeam ? 'bg-purple-700 hover:bg-purple-800 text-white' : 'bg-brand-700 hover:bg-brand-800 text-white')
          }"
          data-open-alloc="${escapeHtml(ev.id)}"
        >
          <span class="material-symbols-outlined text-[16px]">${isAssigned ? 'edit' : (rule.isTeam ? 'group_add' : 'person_add')}</span>
          <span>${btnText}</span>
        </button>
      </div>
    `;

    card.querySelector('[data-open-alloc]')?.addEventListener('click', () => openAllocationModal(ev.id));
    container.appendChild(card);
  });
}

// ==============================================================================
// 6. ONE-STEP DIRECT GROUP & STUDENT PICKER MODAL
// ==============================================================================

function isEventRegLocked(event) {
  return Boolean(
    cachedRestrictions?.registration_freeze ||
    (cachedSettings && cachedSettings.registrations_open === false) ||
    event?.is_restricted ||
    event?.registration_frozen
  );
}

function openAllocationModal(eventId) {
  const event = cachedEvents.find((e) => e.id === eventId);
  if (!event || !activeLeader) return;

  activeAllocEvent = event;
  const rule = getEventRuleInfo(event);
  const assignment = cachedAssignments.find((a) => a.event_id === event.id);
  const validStudentIds = new Set(cachedStudents.map((s) => s.id));
  allocSelectedIds = (assignment && Array.isArray(assignment.student_ids) ? assignment.student_ids : [])
    .filter((id) => validStudentIds.has(id));

  document.getElementById('alloc-event-id').value = event.id;
  const progCode = event.code ? `[${event.code}] ` : '';
  document.getElementById('modal-alloc-event-title').textContent = `${progCode}${event.title}`;

  const typeBadge = document.getElementById('modal-alloc-type-badge');
  if (typeBadge) {
    typeBadge.textContent = rule.isTeam ? `Group (${rule.sizeLabel}${rule.maxInst > 1 ? ` × ${rule.maxInst}` : ''})` : 'Solo';
    typeBadge.className = `px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${rule.isTeam ? 'bg-purple-100 text-purple-900' : 'bg-blue-100 text-blue-900'}`;
  }

  const eligEl = document.getElementById('alloc-eligibility-note-text');
  if (eligEl) eligEl.textContent = getProgrammeEligibilityBadgeText(event.category);

  const isLocked = isEventRegLocked(event);
  const rulesEl = document.getElementById('modal-alloc-event-rules');
  if (rulesEl) {
    if (isLocked) {
      rulesEl.textContent = 'Registrations are currently locked by Festival Admin.';
    } else if (rule.isFixedMulti) {
      const validCounts = Array.from({ length: rule.maxInst }, (_, i) => (i + 1) * rule.min).join(', ');
      rulesEl.textContent = `Tap students to build groups of ${rule.min} (pick ${validCounts} total).`;
    } else if (rule.isTeam) {
      rulesEl.textContent = rule.min === rule.max
        ? `Tap ${rule.min} eligible students below, then press Save.`
        : `Tap ${rule.min}–${rule.max} eligible students below, then press Save.`;
    } else {
      rulesEl.textContent = rule.maxInst > 1
        ? `Tap 1 to ${rule.maxInst} eligible students below, then press Save.`
        : 'Tap 1 eligible student below, then press Save.';
    }
  }

  const searchInput = document.getElementById('alloc-student-search');
  if (searchInput) searchInput.value = '';

  const removeBtn = document.getElementById('btn-remove-allocation');
  if (removeBtn) {
    if (assignment && allocSelectedIds.length > 0 && !isLocked) {
      removeBtn.classList.remove('hidden');
    } else {
      removeBtn.classList.add('hidden');
    }
  }

  renderAllocStudentsList();
  updateAllocUI();

  document.getElementById('modal-allocation')?.classList.remove('hidden');
  document.getElementById('modal-allocation')?.classList.add('flex');
}

function renderAllocStudentsList() {
  const listContainer = document.getElementById('alloc-students-list');
  if (!listContainer || !activeAllocEvent) return;

  listContainer.innerHTML = '';

  if (cachedStudents.length === 0) {
    listContainer.innerHTML = `
      <div class="p-6 text-center text-xs text-slate-500">
        No students enrolled yet. Open <strong>Menu → Enroll Student</strong> first.
      </div>
    `;
    return;
  }

  const event = activeAllocEvent;
  const rule = getEventRuleInfo(event);
  const isLocked = isEventRegLocked(event);
  const searchVal = (document.getElementById('alloc-student-search')?.value || '').toLowerCase().trim();
  const isFull = allocSelectedIds.length >= rule.maxAllowedTotal;

  const evaluated = cachedStudents
    .map((student) => {
      const mergedEvents = getStudentAssignedEvents(student);
      const mergedStudent = { ...student, assigned_events: mergedEvents };
      return {
        student,
        mergedEvents,
        eligibility: checkStudentProgrammeEligibility(student.category, event.category, cachedCategories),
        quota: checkStudentProgrammeQuota(mergedStudent, event, cachedEvents, cachedCategories, cachedSettings?.programme_limits),
      };
    })
    .filter(({ student }) => {
      if (!searchVal) return true;
      return student.student_name.toLowerCase().includes(searchVal) ||
        String(student.student_code || '').toLowerCase().includes(searchVal) ||
        String(student.category || '').toLowerCase().includes(searchVal);
    });

  // Sort: already selected first, then eligible, then ineligible
  evaluated.sort((a, b) => {
    const aSel = allocSelectedIds.includes(a.student.id) ? 0 : 1;
    const bSel = allocSelectedIds.includes(b.student.id) ? 0 : 1;
    if (aSel !== bSel) return aSel - bSel;
    const aOk = (a.eligibility.eligible && !a.quota.reached) ? 0 : 1;
    const bOk = (b.eligibility.eligible && !b.quota.reached) ? 0 : 1;
    if (aOk !== bOk) return aOk - bOk;
    return a.student.student_name.localeCompare(b.student.student_name);
  });

  if (evaluated.length === 0) {
    listContainer.innerHTML = `<div class="p-6 text-center text-xs text-slate-400">No students match "${escapeHtml(searchVal)}".</div>`;
    return;
  }

  evaluated.forEach(({ student, mergedEvents, eligibility, quota }) => {
    const isChecked = allocSelectedIds.includes(student.id);
    const otherCount = mergedEvents.filter((ae) => ae.event_id !== event.id).length;
    const cannotAddMore = !isChecked && isFull;
    const isDisabled = isLocked || cannotAddMore || ((!eligibility.eligible || quota.reached) && !isChecked);

    const row = document.createElement('label');
    row.className = `flex items-center gap-3 p-3 rounded-xl border transition-all ${
      isChecked
        ? 'border-purple-400 bg-purple-50/70 cursor-pointer'
        : isDisabled
          ? 'border-slate-200/80 bg-slate-50/80 opacity-60 cursor-not-allowed'
          : 'border-slate-200 hover:bg-slate-50 hover:border-slate-300 cursor-pointer'
    }`;

    row.innerHTML = `
      <input 
        type="checkbox" 
        value="${escapeHtml(student.id)}" 
        class="alloc-student-checkbox rounded text-purple-700 focus:ring-purple-500 w-4 h-4 shrink-0" 
        ${isChecked ? 'checked' : ''}
        ${isDisabled ? 'disabled' : ''}
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-slate-900 text-xs truncate">${escapeHtml(student.student_name)}</span>
          <span class="font-mono text-[10px] font-bold text-slate-500 shrink-0">${escapeHtml(student.student_code)}</span>
        </div>
        <div class="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
          <span>${escapeHtml(student.category)}</span>
          ${eligibility.eligible
            ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">Eligible</span>'
            : `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">${escapeHtml(eligibility.reason)}</span>`}
          ${quota.reached ? `<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">${escapeHtml(quota.reason)}</span>` : ''}
          ${cannotAddMore && eligibility.eligible && !quota.reached ? '<span class="text-[10px] font-semibold text-purple-700">Max reached</span>' : ''}
          ${otherCount > 0 ? `<span class="text-[10px] text-slate-400">• ${otherCount} other</span>` : ''}
        </div>
      </div>
    `;

    const cb = row.querySelector('input');
    cb?.addEventListener('change', () => {
      if (cb.checked) {
        if (!allocSelectedIds.includes(student.id)) {
          if (allocSelectedIds.length >= rule.maxAllowedTotal) {
            cb.checked = false;
            return;
          }
          allocSelectedIds.push(student.id);
        }
      } else {
        allocSelectedIds = allocSelectedIds.filter((id) => id !== student.id);
      }
      renderAllocStudentsList();
      updateAllocUI();
    });

    listContainer.appendChild(row);
  });
}

function updateAllocUI() {
  if (!activeAllocEvent) return;
  const rule = getEventRuleInfo(activeAllocEvent);
  const count = allocSelectedIds.length;
  const isLocked = isEventRegLocked(activeAllocEvent);

  const counterEl = document.getElementById('alloc-selected-counter');
  const ruleHintEl = document.getElementById('alloc-rule-hint');
  const progressBox = document.getElementById('alloc-progress-box');
  const progressBar = document.getElementById('alloc-progress-bar');
  const chipsEl = document.getElementById('alloc-selected-chips');
  const confirmBtn = document.getElementById('btn-confirm-allocation');
  const confirmLabel = document.getElementById('btn-confirm-alloc-label');

  // Determine exact readiness state
  let isReady = false;
  let statusText = '';
  let pct = 0;

  if (count === 0) {
    statusText = rule.isTeam ? `Pick ${rule.min} student${rule.min === 1 ? '' : 's'} to start` : 'Pick 1 student';
    pct = 0;
  } else if (rule.isFixedMulti) {
    const rem = count % rule.min;
    const groupsDone = Math.floor(count / rule.min);
    isReady = count >= rule.min && count <= rule.maxAllowedTotal && rem === 0;
    pct = Math.min(100, Math.round((count / rule.maxAllowedTotal) * 100));
    if (isReady) {
      statusText = groupsDone < rule.maxInst
        ? `${groupsDone} group${groupsDone === 1 ? '' : 's'} ready (${count}) — tap ${rule.min} more for G${groupsDone + 1} or Save`
        : `All ${groupsDone} groups ready (${count}/${rule.maxAllowedTotal})`;
    } else {
      const need = rule.min - rem;
      statusText = `Group ${groupsDone + 1}: pick ${need} more student${need === 1 ? '' : 's'}`;
    }
  } else if (rule.isTeam) {
    isReady = count >= rule.min && count <= rule.maxAllowedTotal;
    pct = Math.min(100, Math.round((count / rule.min) * 100));
    if (count < rule.min) {
      const need = rule.min - count;
      statusText = `${count} / ${rule.min} selected — pick ${need} more`;
    } else {
      statusText = `${count} selected — Group Ready!`;
      pct = 100;
    }
  } else {
    isReady = count >= 1 && count <= rule.maxAllowedTotal;
    pct = Math.min(100, Math.round((count / rule.maxAllowedTotal) * 100));
    statusText = rule.maxInst > 1 ? `${count} / ${rule.maxInst} selected` : '1 / 1 selected — Ready!';
  }

  if (counterEl) counterEl.textContent = statusText;
  if (ruleHintEl) {
    ruleHintEl.textContent = rule.isFixedMulti
      ? `${rule.min}/group • max ${rule.maxInst}`
      : (rule.isTeam ? `Need ${rule.sizeLabel}` : `Max ${rule.maxAllowedTotal}`);
  }
  if (progressBar) progressBar.style.width = `${pct}%`;

  if (progressBox && progressBar && counterEl && ruleHintEl) {
    if (isReady) {
      progressBox.className = 'p-3 bg-emerald-50 border border-emerald-200 rounded-2xl mb-3 shrink-0 space-y-2';
      progressBar.className = 'h-full rounded-full bg-emerald-500 transition-all duration-200';
      counterEl.className = 'font-bold text-emerald-950';
      ruleHintEl.className = 'font-semibold text-[11px] text-emerald-800 whitespace-nowrap';
    } else {
      progressBox.className = 'p-3 bg-amber-50 border border-amber-200 rounded-2xl mb-3 shrink-0 space-y-2';
      progressBar.className = 'h-full rounded-full bg-amber-500 transition-all duration-200';
      counterEl.className = 'font-bold text-amber-950';
      ruleHintEl.className = 'font-semibold text-[11px] text-amber-800 whitespace-nowrap';
    }
  }

  // Render quick-removable selected student chips (grouped by G1 / G2 / G3 on multi-entry events)
  if (chipsEl) {
    if (count === 0) {
      chipsEl.innerHTML = '';
      chipsEl.classList.add('hidden');
    } else {
      chipsEl.classList.remove('hidden');
      const selectedStudents = allocSelectedIds
        .map((id) => cachedStudents.find((s) => s.id === id))
        .filter(Boolean);

      if (rule.isFixedMulti) {
        const blocks = [];
        for (let i = 0; i < selectedStudents.length; i += rule.min) {
          const gIdx = Math.floor(i / rule.min) + 1;
          const grp = selectedStudents.slice(i, i + rule.min);
          blocks.push(`
            <span class="inline-flex items-center gap-1 flex-wrap">
              <span class="text-[10px] font-bold uppercase text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded">G${gIdx}</span>
              ${grp.map((s) => `
                <button type="button" data-unpick-id="${escapeHtml(s.id)}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-800 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 transition-colors">
                  <span class="truncate max-w-[110px]">${escapeHtml(s.student_name)}</span>
                  <span class="material-symbols-outlined text-[13px]">close</span>
                </button>
              `).join('')}
            </span>
          `);
        }
        chipsEl.innerHTML = blocks.join('');
      } else {
        chipsEl.innerHTML = selectedStudents.map((s) => `
          <button type="button" data-unpick-id="${escapeHtml(s.id)}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-800 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 transition-colors">
            <span class="truncate max-w-[120px]">${escapeHtml(s.student_name)}</span>
            <span class="material-symbols-outlined text-[13px]">close</span>
          </button>
        `).join('');
      }

      chipsEl.querySelectorAll('[data-unpick-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rid = btn.getAttribute('data-unpick-id');
          allocSelectedIds = allocSelectedIds.filter((id) => id !== rid);
          renderAllocStudentsList();
          updateAllocUI();
        });
      });
    }
  }

  if (confirmBtn) confirmBtn.disabled = isLocked || !isReady;
  if (confirmLabel) {
    if (rule.isFixedMulti && isReady) {
      const groupsDone = Math.floor(count / rule.min);
      confirmLabel.textContent = `Save ${groupsDone} Group${groupsDone === 1 ? '' : 's'} (${count})`;
    } else if (rule.isTeam) {
      confirmLabel.textContent = isReady ? `Save Group (${count})` : `Save Group`;
    } else {
      confirmLabel.textContent = count > 1 ? `Save (${count})` : 'Save';
    }
  }
}

async function handleConfirmAllocation() {
  if (!activeAllocEvent || !activeLeader) return;
  if (isEventRegLocked(activeAllocEvent)) {
    showToast('Registrations are currently frozen or closed by Admin.', 'warning');
    return;
  }

  const selectedIds = Array.from(new Set(allocSelectedIds.filter(Boolean)));
  const rule = getEventRuleInfo(activeAllocEvent);

  if (selectedIds.length === 0) {
    showToast('Please select at least 1 student.', 'warning');
    return;
  }
  if (selectedIds.length < rule.min) {
    showToast(`Requires at least ${rule.min} students (you selected ${selectedIds.length}).`, 'warning');
    return;
  }
  if (selectedIds.length > rule.maxAllowedTotal) {
    showToast(`Allows at most ${rule.maxAllowedTotal} students (${rule.maxInst} ${rule.maxInst === 1 ? 'entry' : 'entries'} per institution).`, 'warning');
    return;
  }
  if (rule.isFixedMulti && selectedIds.length % rule.min !== 0) {
    showToast(`Complete each group of ${rule.min} members (pick a multiple of ${rule.min}).`, 'warning');
    return;
  }

  for (const sid of selectedIds) {
    const stu = cachedStudents.find((s) => s.id === sid);
    if (!stu) continue;
    const elig = checkStudentProgrammeEligibility(stu.category, activeAllocEvent.category, cachedCategories);
    if (!elig.eligible) {
      showToast(`${stu.student_name} (${stu.category}) cannot join "${activeAllocEvent.title}": ${elig.reason}.`, 'warning');
      return;
    }
    const mergedStu = { ...stu, assigned_events: getStudentAssignedEvents(stu) };
    const quota = checkStudentProgrammeQuota(mergedStu, activeAllocEvent, cachedEvents, cachedCategories, cachedSettings?.programme_limits);
    if (quota.reached) {
      showToast(`${stu.student_name}: ${quota.reason}.`, 'warning');
      return;
    }
  }

  const btn = document.getElementById('btn-confirm-allocation');
  if (btn) btn.disabled = true;

  try {
    const saved = await db.saveTeamAssignment(activeLeader.id, activeAllocEvent.id, selectedIds);
    if (saved?._regSyncWarning) {
      showToast(`Saved ${selectedIds.length} student(s), but ${saved._regSyncWarning}`, 'warning');
    } else {
      showToast(`Saved ${selectedIds.length} student(s) to "${activeAllocEvent.title}".`, 'success');
    }
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Error saving programme entry: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleRemoveAllocation() {
  if (!activeAllocEvent || !activeLeader) return;
  if (!confirm(`Remove all students from "${activeAllocEvent.title}"?`)) return;

  try {
    await db.removeTeamAssignment(activeLeader.id, activeAllocEvent.id);
    showToast(`Removed all students from "${activeAllocEvent.title}".`, 'info');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Error removing assignment: ' + err.message, 'error');
  }
}

// ==============================================================================
// 7. PRINTABLE DELEGATION PASSPORT & DIGITAL QR PASSES
// ==============================================================================

function renderPrintRoster() {
  if (!activeLeader) return;

  document.getElementById('print-token').textContent = activeLeader.token;
  document.getElementById('print-date').textContent = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  document.getElementById('print-institution').textContent = activeLeader.institution_name;
  document.getElementById('print-leader').textContent = activeLeader.leader_name;
  document.getElementById('print-phone').textContent = activeLeader.leader_phone || '---';
  document.getElementById('print-total-members').textContent = `${cachedStudents.length} Students`;

  const tbody = document.getElementById('print-roster-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (cachedStudents.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-slate-400 italic">No students enrolled yet.</td></tr>';
    return;
  }

  cachedStudents.forEach((student, idx) => {
    const events = getStudentAssignedEvents(student).map((e) => e.event_title).join(', ') || 'No Stage Assigned';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="p-2 border-r border-slate-300 text-center font-bold text-slate-600 whitespace-nowrap">${idx + 1}</td>
      <td class="p-2 border-r border-slate-300 font-mono font-bold text-brand-700 whitespace-nowrap">${escapeHtml(student.student_code)}</td>
      <td class="p-2 border-r border-slate-300 font-bold text-slate-900">${escapeHtml(student.student_name)}</td>
      <td class="p-2 border-r border-slate-300 text-slate-700 font-medium whitespace-nowrap">${escapeHtml(student.category)}</td>
      <td class="p-2 font-medium text-slate-700">${escapeHtml(events)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function printAllocationMatrix() {
  switchLeaderTab('passes');
  const tbody = document.getElementById('print-roster-body');
  if (!tbody) {
    window.print();
    return;
  }
  const prevHtml = tbody.innerHTML;
  const assignedEvents = cachedEvents.filter((ev) =>
    cachedAssignments.some((a) => a.event_id === ev.id && Array.isArray(a.student_ids) && a.student_ids.length > 0)
  );
  if (assignedEvents.length === 0) {
    window.print();
    return;
  }
  tbody.innerHTML = cachedStudents.map((stu, idx) => {
    const evNames = assignedEvents
      .filter((ev) => {
        const asg = cachedAssignments.find((a) => a.event_id === ev.id);
        return asg && Array.isArray(asg.student_ids) && asg.student_ids.includes(stu.id);
      })
      .map((ev) => `<span class="inline-block px-1.5 py-0.5 mr-1 mb-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] font-semibold">${escapeHtml(ev.code || ev.title)}</span>`)
      .join('');
    return `
      <tr>
        <td class="p-2 border-r border-slate-300 text-center font-mono whitespace-nowrap">${idx + 1}</td>
        <td class="p-2 border-r border-slate-300 font-mono font-bold whitespace-nowrap">${escapeHtml(stu.student_code || stu.chest_number || '—')}</td>
        <td class="p-2 border-r border-slate-300 font-bold">${escapeHtml(stu.student_name)}</td>
        <td class="p-2 border-r border-slate-300 whitespace-nowrap">${escapeHtml(stu.category || 'General')}</td>
        <td class="p-2">${evNames || '<span class="text-slate-400 italic">None</span>'}</td>
      </tr>
    `;
  }).join('');
  const restore = () => { tbody.innerHTML = prevHtml; };
  window.addEventListener('afterprint', restore, { once: true });
  setTimeout(restore, 2500);
  window.print();
}

function openStudentPassModal(studentId) {
  const student = cachedStudents.find((s) => s.id === studentId);
  if (!student || !activeLeader) return;

  document.getElementById('pass-student-name').textContent = student.student_name;
  document.getElementById('pass-institution').textContent = activeLeader.institution_name;

  const ticketCode = (student.assigned_events && student.assigned_events[0]?.ticket_code) || `ALM-${student.student_code}`;
  document.getElementById('pass-ticket-code').textContent = ticketCode;

  const studentRef = student.student_code || student.id;
  const isLocalHost = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.protocol === 'file:'
  );
  const profileUrl = (!isLocalHost && window.location.origin)
    ? `${window.location.origin}${window.location.pathname.substring(0, window.location.pathname.lastIndexOf('/'))}/profile.html?id=${encodeURIComponent(studentRef)}`
    : `https://abddeveloper-hub.github.io/al-murafaqa/profile.html?id=${encodeURIComponent(studentRef)}`;

  const qrImg = document.getElementById('pass-qr-img');
  if (qrImg) {
    const primaryUrl = `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(profileUrl)}`;
    const fallbackSvg = buildFallbackQrDataUri(ticketCode);
    qrImg.onerror = function () {
      this.onerror = null;
      this.src = fallbackSvg;
    };
    qrImg.src = primaryUrl;
  }

  const eventsBox = document.getElementById('pass-events-container');
  if (eventsBox) {
    eventsBox.innerHTML = '';
    const events = getStudentAssignedEvents(student);
    if (events.length === 0) {
      eventsBox.innerHTML = '<span class="text-slate-400 italic">General Delegate Pass (No Competition Stages)</span>';
    } else {
      events.forEach((ev) => {
        const item = document.createElement('div');
        item.className = 'flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-800';
        item.innerHTML = `
          <span class="truncate">${escapeHtml(ev.event_title)}</span>
          <span class="text-slate-500 shrink-0">Day ${ev.day_number || 1}${ev.time_slot ? ` • ${escapeHtml(ev.time_slot)}` : ''}</span>
        `;
        eventsBox.appendChild(item);
      });
    }
  }

  document.getElementById('modal-pass')?.classList.remove('hidden');
  document.getElementById('modal-pass')?.classList.add('flex');
}

// ==============================================================================
// 8. BULK CSV IMPORT
// ==============================================================================

function openBulkCsvStudentsModal() {
  closeLeaderMenu();
  const modal = document.getElementById('modal-bulk-students-csv');
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

async function handleBulkCsvStudentImport() {
  if (!activeLeader) return;
  const raw = document.getElementById('bulk-students-csv-text')?.value || '';
  const rows = parseCsvRows(raw);
  if (rows.length === 0) {
    showToast('Please paste CSV rows or select a .csv file first.', 'warning');
    return;
  }
  const btn = document.getElementById('btn-run-bulk-csv-students');
  if (btn) btn.disabled = true;

  let imported = 0;
  let skipped = 0;
  try {
    const quotaMax = activeLeader.max_students ? Number(activeLeader.max_students) : null;
    for (let i = 0; i < rows.length; i++) {
      const cols = rows[i].map((c) => c.trim());
      if (!cols[0] || (i === 0 && /name|student/i.test(cols[0]))) continue;
      if (quotaMax !== null && cachedStudents.length + imported >= quotaMax) {
        skipped++;
        continue;
      }
      const studentName = cols[0];
      const studentDivisions = getStudentDivisionCategories(cachedCategories);
      const rawCategory = cols[1] || studentDivisions[0]?.name || 'HIGH ZONE';
      if (isGeneralTrackCategory(rawCategory, cachedCategories)) {
        showToast(`Row "${studentName}": "${rawCategory}" is a programme track, not a student zone.`, 'warning');
        skipped++;
        continue;
      }
      const rawBucket = normalizeZoneBucket(rawCategory);
      const matchedDiv = studentDivisions.find((d) => d.name.toLowerCase() === rawCategory.toLowerCase() || normalizeZoneBucket(d.name) === rawBucket);
      const category = matchedDiv ? matchedDiv.name : rawCategory;
      const gender = cols[2] || 'Male';
      const randSuffix = Math.floor(1000 + Math.random() * 8999);
      const studentCode = `STU-${activeLeader.institution_name?.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X') || 'DEL'}-${randSuffix}`;
      await db.addTeamStudent({ team_leader_id: activeLeader.id, student_name: studentName, student_code: studentCode, category, gender, phone: '', email: '' });
      imported++;
    }
    showToast(`Imported ${imported} student(s)${skipped ? ` (${skipped} skipped)` : ''}.`, imported > 0 ? 'success' : 'warning');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Bulk CSV import error: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==============================================================================
// 9. RESULTS & CHECK-IN STATUS
// ==============================================================================

function renderResultsAndCheckinTab() {
  if (!activeLeader) return;
  const instName = (activeLeader.institution_name || '').trim().toLowerCase();
  const teamName = (activeLeader.team_name || '').trim().toLowerCase();

  const publishedWins = (cachedWinners || []).filter((w) => w && w.published !== false);
  const standings = computeChampionshipStandings(publishedWins, cachedEvents, { publishedOnly: true });
  const myTeam = standings.teams.find((t) => {
    const ti = (t.institution || '').trim().toLowerCase();
    return ti && (ti === instName || (teamName && ti === teamName));
  });

  const ptsEl = document.getElementById('leader-results-total-points');
  const medalsEl = document.getElementById('leader-results-medals');
  const ratioEl = document.getElementById('leader-results-checkin-ratio');
  if (ptsEl) ptsEl.textContent = String(myTeam?.points || 0);
  if (medalsEl) medalsEl.textContent = `🥇 ${myTeam?.first || 0}  🥈 ${myTeam?.second || 0}  🥉 ${myTeam?.third || 0}`;
  const admittedCount = cachedStudents.filter((s) => Boolean(s.checked_in)).length;
  if (ratioEl) ratioEl.textContent = `${admittedCount} / ${cachedStudents.length}`;

  const winsListEl = document.getElementById('leader-results-winners-list');
  if (winsListEl) {
    const myWins = publishedWins.filter((w) => {
      const col = (w.college_name || '').trim().toLowerCase();
      return col && (col === instName || (teamName && col === teamName));
    });
    if (myWins.length === 0) {
      winsListEl.innerHTML = `<div class="py-4 text-center text-slate-400">No published podium finishes recorded for ${escapeHtml(activeLeader.institution_name)} yet.</div>`;
    } else {
      winsListEl.innerHTML = myWins.map((w) => `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="min-w-0 flex-1">
            <span class="font-bold text-slate-900">${w.position === 1 ? '🥇' : w.position === 2 ? '🥈' : '🥉'} ${escapeHtml(w.winner_name)}</span>
            <div class="text-[11px] text-slate-500 truncate">${escapeHtml(w.events?.title || w.event_title || 'Programme')}</div>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 font-bold text-[10px] shrink-0 whitespace-nowrap">Position #${w.position}</span>
        </div>
      `).join('');
    }
  }

  const pubScoresEl = document.getElementById('leader-published-scores-list');
  if (pubScoresEl) {
    if (!Array.isArray(cachedPublishedTeamScores) || cachedPublishedTeamScores.length === 0) {
      pubScoresEl.innerHTML = `<div class="py-4 text-center text-slate-400">No published programme scores available for ${escapeHtml(activeLeader.institution_name)} yet.</div>`;
    } else {
      pubScoresEl.innerHTML = cachedPublishedTeamScores.map((r) => {
        const subjName = r.participant_name || r.subject_name || 'Contender';
        const scoreVal = r.final_marks ?? r.final_score;
        const maxVal = r.max_marks ?? r.max_possible;
        return `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="min-w-0 flex-1">
            <div class="font-bold text-slate-900 truncate">${escapeHtml(subjName)} — ${escapeHtml(r.event_title || r.event_id)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(r.category || 'General')} • Rank #${r.rank} (${escapeHtml(String(r.position || r.rank))})</div>
          </div>
          <div class="text-right font-mono font-bold text-indigo-800 shrink-0">
            ${scoreVal !== null && scoreVal !== undefined ? `${scoreVal}${maxVal ? ` / ${maxVal}` : ''}` : 'Published'}
            ${r.percentage !== null && r.percentage !== undefined ? `<div class="text-[10px] text-slate-500">${r.percentage}%</div>` : ''}
          </div>
        </div>
      `;
      }).join('');
    }
  }

  const checkinEl = document.getElementById('leader-checkin-status-list');
  if (checkinEl) {
    if (cachedStudents.length === 0) {
      checkinEl.innerHTML = '<div class="py-4 text-center text-slate-400">No enrolled students yet.</div>';
    } else {
      checkinEl.innerHTML = cachedStudents.map((s) => `
        <div class="py-2.5 flex items-center justify-between gap-2">
          <div class="min-w-0 flex-1">
            <span class="font-bold text-slate-900 truncate block sm:inline">${escapeHtml(s.student_name)}</span>
            <span class="font-mono text-[10px] text-slate-500 sm:ml-1.5">${escapeHtml(s.student_code)}</span>
          </div>
          <span class="shrink-0 whitespace-nowrap px-2.5 py-0.5 rounded-full text-[10px] font-bold ${s.checked_in ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}">
            ${s.checked_in ? 'Gate Checked In' : 'Pending Ingress'}
          </span>
        </div>
      `).join('');
    }
  }
}

// ==============================================================================
// 10. EVENT LISTENERS, MODALS & TOASTS
// ==============================================================================

function setupEventListeners() {
  document.getElementById('form-token-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await authenticateWithToken(document.getElementById('input-leader-token').value);
  });

  // Mobile Menu Drawer Toggle
  document.getElementById('btn-open-leader-menu')?.addEventListener('click', openLeaderMenu);
  document.getElementById('btn-close-leader-menu')?.addEventListener('click', closeLeaderMenu);
  document.getElementById('leader-sidebar-backdrop')?.addEventListener('click', closeLeaderMenu);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLeaderMenu();
      closeAllModals();
    }
  });

  // Sidebar navigation tabs
  document.querySelectorAll('.leader-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchLeaderTab(btn.getAttribute('data-tab')));
  });

  // Clickable summary KPI cards
  document.querySelectorAll('[data-jump-tab]').forEach((card) => {
    card.addEventListener('click', () => switchLeaderTab(card.getAttribute('data-jump-tab')));
  });

  // Menu Actions
  document.getElementById('btn-menu-add-student')?.addEventListener('click', openAddStudentModal);
  document.getElementById('btn-menu-import-csv')?.addEventListener('click', openBulkCsvStudentsModal);
  document.getElementById('btn-menu-print-grid')?.addEventListener('click', () => {
    closeLeaderMenu();
    printAllocationMatrix();
  });
  document.getElementById('btn-menu-print-sheet')?.addEventListener('click', () => {
    switchLeaderTab('passes');
    window.print();
  });

  document.getElementById('btn-copy-portal-link')?.addEventListener('click', () => {
    if (!activeLeader) return;
    closeLeaderMenu();
    const shareUrl = getShareablePortalUrl(activeLeader.token, 'leader.html');
    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast('Direct portal link copied!', 'success');
    }).catch(() => {
      prompt('Copy this delegation portal link:', shareUrl);
    });
  });

  document.getElementById('badge-token-chip')?.addEventListener('click', () => {
    if (!activeLeader) return;
    navigator.clipboard.writeText(activeLeader.token).then(() => {
      showToast(`Token "${activeLeader.token}" copied!`, 'info');
    });
  });

  document.getElementById('btn-leader-signout')?.addEventListener('click', () => {
    if (confirm('Exit the Team Leader Portal?')) {
      sessionStorage.removeItem('almurafaqa_active_leader_token');
      activeLeader = null;
      window.location.href = window.location.pathname;
    }
  });

  // Bulk CSV Modal
  document.getElementById('btn-run-bulk-csv-students')?.addEventListener('click', handleBulkCsvStudentImport);
  document.getElementById('bulk-students-csv-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const area = document.getElementById('bulk-students-csv-text');
    if (area) area.value = await file.text();
  });

  // Student Form
  document.getElementById('student-category')?.addEventListener('change', updateStudentEligibilityHint);
  document.getElementById('form-student')?.addEventListener('submit', handleSaveStudent);

  // Student Filters
  let stuTimer = null;
  document.getElementById('search-students')?.addEventListener('input', () => {
    clearTimeout(stuTimer);
    stuTimer = setTimeout(renderStudentsTable, 100);
  });
  document.getElementById('filter-student-category')?.addEventListener('change', renderStudentsTable);

  // Programme Filters & Quick Type Pills
  let progTimer = null;
  document.getElementById('search-programmes')?.addEventListener('input', () => {
    clearTimeout(progTimer);
    progTimer = setTimeout(renderProgrammesGrid, 100);
  });
  document.getElementById('filter-programme-day')?.addEventListener('change', renderProgrammesGrid);
  document.getElementById('filter-programme-category')?.addEventListener('change', renderProgrammesGrid);
  document.querySelectorAll('.prog-type-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      programmeTypeFilter = pill.getAttribute('data-type') || '';
      syncProgrammeTypePills();
      renderProgrammesGrid();
    });
  });

  // Direct Group / Student Picker Modal
  let allocSearchTimer = null;
  document.getElementById('alloc-student-search')?.addEventListener('input', () => {
    clearTimeout(allocSearchTimer);
    allocSearchTimer = setTimeout(renderAllocStudentsList, 80);
  });
  document.getElementById('btn-alloc-clear')?.addEventListener('click', () => {
    allocSelectedIds = [];
    renderAllocStudentsList();
    updateAllocUI();
  });
  document.getElementById('btn-confirm-allocation')?.addEventListener('click', handleConfirmAllocation);
  document.getElementById('btn-remove-allocation')?.addEventListener('click', handleRemoveAllocation);

  // Modal Closers
  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', closeAllModals);
  });
  ['modal-student', 'modal-allocation', 'modal-pass', 'modal-bulk-students-csv'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', (e) => { if (e.target === el) closeAllModals(); });
  });
}

function closeAllModals() {
  ['modal-student', 'modal-allocation', 'modal-pass', 'modal-bulk-students-csv'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.add('hidden');
      el.classList.remove('flex');
    }
  });
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const bgColors = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-red-600 text-white',
    warning: 'bg-amber-600 text-white',
    info: 'bg-slate-900 text-white',
  };
  const icons = {
    success: 'check_circle',
    error: 'error',
    warning: 'warning',
    info: 'info',
  };

  const toast = document.createElement('div');
  toast.className = `p-3.5 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-semibold pointer-events-auto transform transition-all duration-200 translate-y-2 opacity-0 ${bgColors[type] || bgColors.info}`;
  toast.innerHTML = `
    <span class="material-symbols-outlined text-[18px] shrink-0">${icons[type] || 'info'}</span>
    <span class="flex-1">${escapeHtml(message)}</span>
    <button type="button" class="p-1 opacity-70 hover:opacity-100 shrink-0" onclick="this.parentElement.remove()">
      <span class="material-symbols-outlined text-[14px]">close</span>
    </button>
  `;
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.remove('translate-y-2', 'opacity-0'));
  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 250);
  }, 4500);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

window.openStudentPassModal = openStudentPassModal;
window.openEditStudentModal = openEditStudentModal;
window.deleteStudentPrompt = deleteStudentPrompt;
window.openAllocationModal = openAllocationModal;
