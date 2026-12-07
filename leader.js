// ==============================================================================
// AL MURAFAQA • QUINTA EDICION — TEAM LEADER PORTAL CONTROLLER (leader.js)
// Vanilla ES Module with Token Access, Student Roster & Programme Allocation Desk
// ==============================================================================

import {
  db,
  isConfigured,
  getShareablePortalUrl,
  computeChampionshipStandings,
  parseCsvRows,
  buildFallbackQrDataUri,
  getStudentDivisionCategories,
  getZoneEligibilitySummary,
  checkStudentProgrammeEligibility,
  getProgrammeEligibilityBadgeText,
  isGeneralTrackCategory,
  normalizeZoneBucket
} from './supabase-config.js';

// Global Controller State
let activeLeader = null;
let cachedStudents = [];
let cachedEvents = [];
let cachedAssignments = [];
let cachedTeams = [];
let cachedCategories = [];
let cachedWinners = [];
let cachedPublishedTeamScores = [];
let cachedSettings = null;
let cachedRestrictions = null;
let currentTab = 'students';
let activeAllocEvent = null;

// ==============================================================================
// 1. INITIALIZATION & TOKEN AUTHENTICATION
// ==============================================================================

document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  await checkTokenFromUrlOrSession();
});

// Check if token is present in URL query string or session storage
async function checkTokenFromUrlOrSession() {
  const urlParams = new URLSearchParams(window.location.search);
  const tokenFromUrl = urlParams.get('token') || urlParams.get('t');

  if (tokenFromUrl) {
    document.getElementById('input-leader-token').value = tokenFromUrl.trim().toUpperCase();
    await authenticateWithToken(tokenFromUrl);
    return;
  }

  // Check session storage
  const storedToken = sessionStorage.getItem('almurafaqa_active_leader_token');
  if (storedToken) {
    document.getElementById('input-leader-token').value = storedToken;
    await authenticateWithToken(storedToken);
  } else {
    showAuthView();
  }
}

// Authenticate Team Leader by Token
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

    // Update URL without refreshing so token is bookmarkable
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
}

function updateHeaderUI() {
  if (!activeLeader) return;
  document.getElementById('header-institution-name').textContent = activeLeader.institution_name;
  document.getElementById('header-leader-name').textContent = activeLeader.leader_name;
  document.getElementById('header-team-title').textContent = activeLeader.team_name || 'Delegation Roster';
  
  const tokenChip = document.getElementById('badge-token-chip');
  if (tokenChip) {
    tokenChip.textContent = activeLeader.token;
  }
}

// ==============================================================================
// 2. DATA LOADING & TELEMETRY
// ==============================================================================

async function loadDelegationData() {
  if (!activeLeader) return;

  try {
    if (db.syncAllDelegationData) {
      await db.syncAllDelegationData().catch(() => {});
    }

    const [students, events, assignments, teams, categories, winners, settings, restrictions, pubScores] = await Promise.all([
      db.getTeamStudents(activeLeader.id),
      db.getEvents(),
      db.getTeamAssignments(activeLeader.id),
      db.getTeamGroups(activeLeader.id),
      db.getCategories ? db.getCategories() : [],
      db.getWinners ? db.getWinners() : [],
      db.getSettings ? db.getSettings() : null,
      db.getRestrictions ? db.getRestrictions() : null,
      db.getAuthorizedLeaderResults ? db.getAuthorizedLeaderResults(activeLeader.token) : [],
    ]);

    cachedStudents = students || [];
    cachedEvents = (events || []).filter((e) => e.status !== 'closed');
    cachedAssignments = assignments || [];
    cachedTeams = teams || [];
    cachedCategories = categories || [];
    cachedWinners = winners || [];
    cachedPublishedTeamScores = Array.isArray(pubScores) ? pubScores : [];
    cachedSettings = settings;
    cachedRestrictions = restrictions;

    populateLeaderCategoryDropdowns();
    updateTelemetry();
    renderStudentsTable();
    renderTeamsGrid();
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

// Populate and synchronize category dropdowns with festival settings
function populateLeaderCategoryDropdowns(selectedStudentCategory = null, selectedTeamCategory = null) {
  const studentCatSelect = document.getElementById('student-category');
  const teamCatSelect = document.getElementById('team-group-category');
  const filterStudentCat = document.getElementById('filter-student-category');
  const filterTeamCat = document.getElementById('filter-team-category');
  const filterProgCat = document.getElementById('filter-programme-category');

  const categories = (cachedCategories && cachedCategories.length > 0) ? cachedCategories : [
    { name: 'Senior', code: 'SNR', type: 'division' },
    { name: 'Junior', code: 'JNR', type: 'division' },
    { name: 'Sub-Junior', code: 'SBJ', type: 'division' },
    { name: 'General', code: 'GEN', type: 'genre' },
  ];
  const studentDivisions = getStudentDivisionCategories(categories);

  // 1. Student Category in Enroll / Edit Student Modal (Student Zones ONLY — General tracks unlock automatically)
  if (studentCatSelect) {
    const curVal = selectedStudentCategory || studentCatSelect.value || studentDivisions[0]?.name || 'Senior';
    studentCatSelect.innerHTML = '';
    const grp = document.createElement('optgroup');
    grp.label = 'Student Zones / Divisions (Unlocks Matching General Track)';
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
      legacyOpt.textContent = `${selectedStudentCategory} (Legacy — Switch to Student Zone)`;
      studentCatSelect.appendChild(legacyOpt);
      studentCatSelect.value = selectedStudentCategory;
    } else if (studentDivisions[0]) {
      studentCatSelect.value = studentDivisions[0].name;
    }
    updateStudentEligibilityHint();
  }

  // 2. Team Category in Assemble Squad Modal
  if (teamCatSelect) {
    const curVal = selectedTeamCategory || teamCatSelect.value || 'General';
    teamCatSelect.innerHTML = '';
    categories.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = `${c.name} (${c.code || 'CAT'})`;
      teamCatSelect.appendChild(opt);
    });
    const matched = categories.find((c) => c.name.toLowerCase() === curVal.toLowerCase());
    if (matched) teamCatSelect.value = matched.name;
  }

  // 3. Filter in Student Roster
  if (filterStudentCat) {
    const cur = filterStudentCat.value;
    filterStudentCat.innerHTML = '<option value="">All Categories</option>';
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

  // 4. Filter in Teams / Squads
  if (filterTeamCat) {
    const cur = filterTeamCat.value;
    filterTeamCat.innerHTML = '<option value="">All Categories</option>';
    categories.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      filterTeamCat.appendChild(opt);
    });
    if (cur) filterTeamCat.value = cur;
  }

  // 5. Filter in Programmes
  if (filterProgCat) {
    const cur = filterProgCat.value;
    filterProgCat.innerHTML = '<option value="">All Categories</option>';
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

  document.getElementById('metric-student-count').textContent = count;
  document.getElementById('metric-quota-total').textContent = `/ ${max} Allowed`;
  document.getElementById('metric-quota-bar').style.width = `${percent}%`;

  const assignedEventsCount = cachedAssignments.length;
  document.getElementById('metric-events-assigned').textContent = assignedEventsCount;

  document.getElementById('tab-badge-students').textContent = count;
  document.getElementById('tab-badge-programmes').textContent = assignedEventsCount;

  const tabBadgeTeams = document.getElementById('tab-badge-teams');
  if (tabBadgeTeams) tabBadgeTeams.textContent = cachedTeams.length;
}

// ==============================================================================
// 3. TAB 1: STUDENTS ROSTER DESK
// ==============================================================================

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
          time_slot: evt.time_slot || '',
          day_number: evt.day_number || 1,
        });
      }
    }
  });
  return Array.from(byId.values());
}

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
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50/80 transition-colors';

    const eventsList = getStudentAssignedEvents(student);
    const eventsBadges = eventsList.length > 0 
      ? eventsList.map((ev) => `
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 text-[11px] font-semibold" title="${escapeHtml(ev.event_title)} • ${ev.time_slot || ''}">
            <span class="material-symbols-outlined text-[12px] text-amber-600 shrink-0">verified</span>
            <span>${escapeHtml(ev.event_title)}</span>
          </span>
        `).join('')
      : '<span class="text-slate-400 text-[11px] italic">Not assigned to any stage</span>';

    tr.innerHTML = `
      <td class="py-3 px-4 font-mono font-bold text-brand-700">
        <div>${escapeHtml(student.chest_number || student.student_code)}</div>
        ${student.chest_number && student.chest_number !== student.student_code ? `<div class="text-[10px] text-slate-400 font-normal">${escapeHtml(student.student_code)}</div>` : ''}
      </td>
      <td class="py-3 px-4">
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="font-bold text-slate-900">${escapeHtml(student.student_name)}</span>
          ${student.checked_in ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-bold uppercase">Gate Admitted</span>` : ''}
        </div>
        <div class="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
          ${student.phone ? `<span><span class="material-symbols-outlined text-[12px] align-middle">call</span> ${escapeHtml(student.phone)}</span>` : ''}
          ${student.email ? `<span><span class="material-symbols-outlined text-[12px] align-middle">mail</span> ${escapeHtml(student.email)}</span>` : ''}
        </div>
      </td>
      <td class="py-3 px-4">
        <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[10px] font-bold">
          ${escapeHtml(student.category)}
        </span>
        <span class="text-slate-400 text-[10px] ml-1">${escapeHtml(student.gender || 'Male')}</span>
      </td>
      <td class="py-3 px-4">
        <div class="flex flex-wrap gap-1 max-w-xs">
          ${eventsBadges}
        </div>
      </td>
      <td class="py-3 px-4 text-right">
        <div class="flex items-center justify-end gap-1.5">
          <button 
            type="button" 
            class="btn-student-pass p-1.5 rounded-lg text-slate-500 hover:text-brand-700 hover:bg-brand-50 transition-colors"
            title="View Digital Pass & QR Code"
            data-id="${escapeHtml(student.id)}"
          >
            <span class="material-symbols-outlined text-[18px]">badge</span>
          </button>

          <button 
            type="button" 
            class="btn-student-edit p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            title="Edit Student Information"
            data-id="${escapeHtml(student.id)}"
          >
            <span class="material-symbols-outlined text-[18px]">edit</span>
          </button>

          <button 
            type="button" 
            class="btn-student-delete p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors"
            title="Remove Student from Delegation"
            data-id="${escapeHtml(student.id)}"
            data-name="${escapeHtml(student.student_name)}"
          >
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
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-mono font-bold text-xs text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md">${escapeHtml(student.chest_number || student.student_code)}</span>
              <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[11px] font-semibold">${escapeHtml(student.category)}</span>
              ${student.checked_in ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase">Admitted</span>` : ''}
            </div>
            <h4 class="font-bold text-sm text-slate-900 mt-1.5">${escapeHtml(student.student_name)}</h4>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" class="btn-student-pass p-1.5 rounded-lg text-slate-500 hover:text-brand-700 hover:bg-brand-50" title="View Digital Pass" data-id="${escapeHtml(student.id)}">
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
    btn.addEventListener('click', () => window.openStudentPassModal(btn.getAttribute('data-id')));
  });
  document.querySelectorAll('.btn-student-edit').forEach((btn) => {
    btn.addEventListener('click', () => window.openEditStudentModal(btn.getAttribute('data-id')));
  });
  document.querySelectorAll('.btn-student-delete').forEach((btn) => {
    btn.addEventListener('click', () => window.deleteStudentPrompt(btn.getAttribute('data-id'), btn.getAttribute('data-name') || 'Student'));
  });
}

// Student Modal: Add & Edit
function openAddStudentModal() {
  if (!activeLeader) return;

  if (cachedStudents.length >= (activeLeader.max_students || 50)) {
    showToast(`Delegation quota reached (${activeLeader.max_students} students). Contact festival administration to request extra slots.`, 'warning');
    return;
  }

  const form = document.getElementById('form-student');
  if (form) form.reset();
  populateLeaderCategoryDropdowns();
  document.getElementById('student-edit-id').value = '';
  document.getElementById('modal-student-title').textContent = 'Enroll New Student';

  // Suggest chest number based on institution initials
  const initials = activeLeader.institution_name.split(' ').map((w) => w[0]).join('').substring(0, 3).toUpperCase() || 'COR';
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
      await db.updateTeamStudent(editId, {
        student_name: name,
        student_code: code,
        category,
        gender,
        phone,
        email,
      });
      showToast(`Student "${name}" updated successfully.`, 'success');
    } else {
      const added = await db.addTeamStudent({
        team_leader_id: activeLeader.id,
        student_name: name,
        student_code: code,
        category,
        gender,
        phone,
        email,
      });
      if (added?._cloudSyncWarning) {
        showToast(added._cloudSyncWarning, 'warning');
      } else {
        showToast(`Student "${name}" enrolled in delegation.`, 'success');
      }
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
  if (!confirm(`Are you sure you want to remove "${name}" from this delegation? Any programme allocations for this student will also be updated.`)) {
    return;
  }

  try {
    await db.deleteTeamStudent(studentId);
    showToast(`Removed "${name}" from delegation.`, 'info');
    await loadDelegationData();
  } catch (err) {
    showToast('Error removing student: ' + err.message, 'error');
  }
}

// ==============================================================================
// 4. TAB 2: TEAMS & SQUADS DESK
// ==============================================================================

function renderTeamsGrid() {
  const container = document.getElementById('teams-grid-container');
  const emptyState = document.getElementById('teams-empty-state');
  if (!container) return;

  container.innerHTML = '';
  const searchVal = (document.getElementById('search-teams')?.value || '').toLowerCase().trim();
  const catVal = document.getElementById('filter-team-category')?.value || '';

  const filtered = cachedTeams.filter((t) => {
    const matchesSearch = !searchVal || 
      t.team_name.toLowerCase().includes(searchVal) || 
      (t.notes && t.notes.toLowerCase().includes(searchVal));
    const matchesCat = !catVal || t.category === catVal;
    return matchesSearch && matchesCat;
  });

  if (filtered.length === 0) {
    container.classList.add('hidden');
    if (emptyState) emptyState.classList.remove('hidden');
    return;
  }

  container.classList.remove('hidden');
  if (emptyState) emptyState.classList.add('hidden');

  filtered.forEach((team) => {
    const memberIds = team.student_ids || [];
    const members = cachedStudents.filter((s) => memberIds.includes(s.id));
    const targetEvent = cachedEvents.find((e) => e.id === team.event_id);

    const card = document.createElement('div');
    card.className = 'leader-card-plate bg-white p-5 border border-slate-200 shadow-sm flex flex-col justify-between hover:border-brand-300 overflow-hidden min-w-0';
    card.innerHTML = `
      <div class="min-w-0 flex-1 flex flex-col">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-purple-50 text-purple-700 border border-purple-200 max-w-full truncate">
              ${escapeHtml(team.category || 'General')}
            </span>
            <h3 class="text-base font-bold text-slate-900 mt-1.5 truncate" title="${escapeHtml(team.team_name)}">${escapeHtml(team.team_name)}</h3>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button 
              type="button" 
              class="btn-team-edit p-1.5 text-slate-400 hover:text-brand-700 rounded-lg transition-colors" 
              title="Edit Team" 
              data-id="${escapeHtml(team.id)}"
            >
              <span class="material-symbols-outlined text-[18px]">edit</span>
            </button>
            <button 
              type="button" 
              class="btn-team-delete p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors" 
              title="Delete Team" 
              data-id="${escapeHtml(team.id)}"
              data-name="${escapeHtml(team.team_name)}"
            >
              <span class="material-symbols-outlined text-[18px]">delete</span>
            </button>
          </div>
        </div>

        <!-- Target Event Pill -->
        <div class="mt-2.5 flex items-center gap-1.5 text-xs text-slate-600 min-w-0">
          <span class="material-symbols-outlined text-[16px] text-amber-600 shrink-0">theater_comedy</span>
          <span class="font-medium truncate">${targetEvent ? escapeHtml(targetEvent.title) : 'General Squad (Flexible)'}</span>
        </div>

        <!-- Members List -->
        <div class="mt-3 pt-3 border-t border-slate-100">
          <div class="flex items-center justify-between text-xs font-semibold text-slate-700 mb-2">
            <span>Roster Members</span>
            <span class="text-[11px] font-bold text-brand-700 bg-brand-50 px-2 py-0.5 rounded-full shrink-0">${members.length} Students</span>
          </div>
          <div class="flex flex-wrap content-start gap-1.5 h-20 overflow-y-auto custom-scroll pr-1">
            ${members.length > 0 ? members.map((m) => `
              <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-medium border border-slate-200 max-w-full">
                <strong class="font-mono text-[10px] text-brand-800 shrink-0">${escapeHtml(m.student_code)}</strong>
                <span class="truncate">${escapeHtml(m.student_name)}</span>
              </span>
            `).join('') : '<span class="text-xs text-slate-400 italic">No members assigned</span>'}
          </div>
        </div>

        ${team.notes ? `
          <div class="mt-2.5 text-[11px] text-slate-500 italic bg-slate-50 p-2 rounded-lg border border-slate-100 line-clamp-2">
            ${escapeHtml(team.notes)}
          </div>
        ` : ''}
      </div>

      <!-- Bottom Action -->
      <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
        <button 
          type="button" 
          class="btn-team-allocate flex-1 py-2 px-3 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-900 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
          data-id="${escapeHtml(team.id)}"
        >
          <span class="material-symbols-outlined text-[16px]">how_to_reg</span>
          <span>Allocate to Programme</span>
        </button>
      </div>
    `;
    container.appendChild(card);
  });

  container.querySelectorAll('.btn-team-edit').forEach((btn) => {
    btn.addEventListener('click', () => window.openEditTeamModal(btn.getAttribute('data-id')));
  });
  container.querySelectorAll('.btn-team-delete').forEach((btn) => {
    btn.addEventListener('click', () => window.deleteTeamPrompt(btn.getAttribute('data-id'), btn.getAttribute('data-name') || 'Team'));
  });
  container.querySelectorAll('.btn-team-allocate').forEach((btn) => {
    btn.addEventListener('click', () => window.allocateTeamPrompt(btn.getAttribute('data-id')));
  });
}

function openAddTeamModal() {
  const form = document.getElementById('form-team-group');
  if (form) form.reset();
  populateLeaderCategoryDropdowns();
  document.getElementById('team-group-edit-id').value = '';
  document.getElementById('modal-team-title').textContent = 'Assemble Delegation Team / Squad';

  // Populate event dropdown
  const eventSelect = document.getElementById('team-group-event');
  if (eventSelect) {
    eventSelect.innerHTML = '<option value="">General Team (Any event)</option>';
    cachedEvents.forEach((e) => {
      const opt = document.createElement('option');
      opt.value = e.id;
      opt.textContent = `${e.title} • Day ${e.day_number} (${e.category} • Team: ${e.team_size_min || 1}-${e.team_size_max || 10})`;
      eventSelect.appendChild(opt);
    });
  }

  renderTeamStudentsChecklist([]);

  const modal = document.getElementById('modal-team-group');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function openEditTeamModal(teamId) {
  const team = cachedTeams.find((t) => t.id === teamId);
  if (!team) return;

  populateLeaderCategoryDropdowns(null, team.category);
  document.getElementById('team-group-edit-id').value = team.id;
  document.getElementById('modal-team-title').textContent = `Edit Team: ${team.team_name}`;
  document.getElementById('team-group-name').value = team.team_name || '';
  document.getElementById('team-group-category').value = team.category || 'Senior';
  document.getElementById('team-group-notes').value = team.notes || '';

  // Populate event dropdown
  const eventSelect = document.getElementById('team-group-event');
  if (eventSelect) {
    eventSelect.innerHTML = '<option value="">General Team (Any event)</option>';
    cachedEvents.forEach((e) => {
      const opt = document.createElement('option');
      opt.value = e.id;
      opt.textContent = `${e.title} • Day ${e.day_number} (${e.category} • Team: ${e.team_size_min || 1}-${e.team_size_max || 10})`;
      if (e.id === team.event_id) opt.selected = true;
      eventSelect.appendChild(opt);
    });
  }

  renderTeamStudentsChecklist(team.student_ids || []);

  const modal = document.getElementById('modal-team-group');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function renderTeamStudentsChecklist(selectedIds = []) {
  const container = document.getElementById('team-students-checklist');
  const countLabel = document.getElementById('team-selected-count-label');
  if (!container) return;

  container.innerHTML = '';

  if (cachedStudents.length === 0) {
    container.innerHTML = `
      <div class="p-4 text-center text-xs text-slate-400">
        No students enrolled yet. Please add students in the Students Roster tab first.
      </div>
    `;
    if (countLabel) countLabel.textContent = '0 selected';
    return;
  }

  cachedStudents.forEach((s) => {
    const isChecked = selectedIds.includes(s.id);
    const row = document.createElement('label');
    row.className = 'flex items-center gap-2.5 p-2 bg-white rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs transition-colors';
    row.innerHTML = `
      <input 
        type="checkbox" 
        value="${s.id}" 
        class="team-member-checkbox rounded text-brand-600 focus:ring-brand-500 w-4 h-4" 
        ${isChecked ? 'checked' : ''}
      />
      <div class="flex-1 min-w-0 flex items-center justify-between">
        <span class="font-bold text-slate-900 truncate">${escapeHtml(s.student_name)}</span>
        <span class="font-mono text-[10px] font-bold text-slate-500 shrink-0 ml-2">${escapeHtml(s.student_code)} (${escapeHtml(s.category)})</span>
      </div>
    `;
    container.appendChild(row);
  });

  function updateCount() {
    const checked = container.querySelectorAll('.team-member-checkbox:checked').length;
    if (countLabel) countLabel.textContent = `${checked} selected`;
  }

  container.querySelectorAll('.team-member-checkbox').forEach((cb) => {
    cb.addEventListener('change', updateCount);
  });
  updateCount();
}

async function handleSaveTeamGroup(e) {
  e.preventDefault();
  if (!activeLeader) return;

  const editId = document.getElementById('team-group-edit-id')?.value || null;
  const name = document.getElementById('team-group-name')?.value.trim();
  const category = document.getElementById('team-group-category')?.value;
  const eventId = document.getElementById('team-group-event')?.value || null;
  const notes = document.getElementById('team-group-notes')?.value.trim();

  const checkedBoxes = document.querySelectorAll('#team-students-checklist .team-member-checkbox:checked');
  const studentIds = Array.from(checkedBoxes).map((cb) => cb.value);

  if (studentIds.length === 0) {
    showToast('Please select at least 1 student member for this team.', 'warning');
    return;
  }

  try {
    await db.saveTeamGroup({
      id: editId,
      team_leader_id: activeLeader.id,
      team_name: name,
      category: category,
      event_id: eventId,
      student_ids: studentIds,
      notes: notes,
    });

    showToast(`Team "${name}" saved with ${studentIds.length} members!`, 'success');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Failed to save team: ' + err.message, 'error');
  }
}

async function deleteTeamPrompt(teamId, teamName) {
  if (!confirm(`Delete team "${teamName}"? The student records will remain enrolled in your delegation.`)) {
    return;
  }
  try {
    await db.deleteTeamGroup(teamId);
    showToast(`Team "${teamName}" deleted.`, 'info');
    await loadDelegationData();
  } catch (err) {
    showToast('Failed to delete team: ' + err.message, 'error');
  }
}

function allocateTeamPrompt(teamId) {
  const team = cachedTeams.find((t) => t.id === teamId);
  if (!team) return;

  if (team.event_id) {
    openAllocationModal(team.event_id);
    setTimeout(() => {
      const teamSelect = document.getElementById('alloc-team-quick-select');
      if (teamSelect) {
        teamSelect.value = team.id;
        teamSelect.dispatchEvent(new Event('change'));
      }
    }, 50);
  } else {
    switchLeaderTab('programmes');
    showToast(`Select the competition programme to allocate "${team.team_name}".`, 'info');
  }
}

// ==============================================================================
// 5. TAB 3: PROGRAMME ALLOCATION DESK
// ==============================================================================

function renderProgrammesGrid() {
  const container = document.getElementById('grid-programmes-container');
  if (!container) return;

  container.innerHTML = '';

  const dayFilter = document.getElementById('filter-programme-day')?.value || '';
  const catFilter = document.getElementById('filter-programme-category')?.value || '';

  // Populate category filter dropdown if empty
  const catSelect = document.getElementById('filter-programme-category');
  if (catSelect && catSelect.options.length <= 1) {
    const categories = Array.from(new Set(cachedEvents.map((e) => e.category).filter(Boolean)));
    categories.forEach((cat) => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      catSelect.appendChild(opt);
    });
  }

  const filteredEvents = cachedEvents.filter((ev) => {
    const matchesDay = !dayFilter || String(ev.day_number) === dayFilter;
    const matchesCat = !catFilter || ev.category === catFilter;
    return matchesDay && matchesCat;
  });

  if (filteredEvents.length === 0) {
    container.innerHTML = `
      <div class="col-span-full p-8 text-center bg-white rounded-2xl border border-slate-200">
        <p class="text-xs text-slate-500 font-semibold">No festival programmes match the selected filters.</p>
      </div>
    `;
    return;
  }

  filteredEvents.forEach((ev) => {
    const minSize = Number(ev.team_size_min || 1);
    const maxSize = Number(ev.team_size_max || 1);
    const maxInst = Number(ev.max_teams_per_institution || 1);
    const isTeam = maxSize > 1 || ev.participation_type === 'team';
    const progCode = ev.code || ('PRG-' + String(ev.id || '').slice(0, 4).toUpperCase());

    // Check if delegation has assigned students for this event
    const assignment = cachedAssignments.find((a) => a.event_id === ev.id);
    const assignedStudentIds = assignment ? (assignment.student_ids || []) : [];
    const assignedStudentsList = cachedStudents.filter((s) => assignedStudentIds.includes(s.id));
    const isAssigned = assignedStudentsList.length > 0;

    const card = document.createElement('div');
    card.className = `leader-card-plate p-4 sm:p-5 border flex flex-col justify-between overflow-hidden min-w-0 ${
      isAssigned 
        ? 'bg-amber-50/50 border-amber-300 shadow-sm' 
        : 'bg-white border-slate-200 shadow-sm hover:border-slate-300'
    }`;

    card.innerHTML = `
      <div class="min-w-0 flex-1 flex flex-col">
        <div class="flex items-center justify-between gap-2 mb-2">
          <div class="flex items-center gap-1.5 flex-wrap min-w-0">
            <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 shrink-0">
              ${escapeHtml(progCode)}
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold truncate ${
              isTeam ? 'bg-purple-100 text-purple-900' : 'bg-blue-100 text-blue-900'
            }">
              ${isTeam ? `Group Squad (${minSize}-${maxSize} Members)` : (maxInst > 1 ? `Individual (${maxInst} Entries/Inst)` : 'Individual Solo (1 Slot)')}
            </span>
          </div>
          <span class="text-[11px] font-bold text-slate-500 shrink-0">Day ${ev.day_number || 1}</span>
        </div>

        <h3 class="font-bold text-sm text-slate-900 line-clamp-2 min-h-[2.5rem] leading-snug" title="${escapeHtml(ev.title)}">${escapeHtml(ev.title)}</h3>
        <p class="text-xs text-slate-500 mt-1 flex items-center gap-1.5 min-w-0 truncate">
          <span class="material-symbols-outlined text-[14px] shrink-0">schedule</span>
          <span class="truncate">${escapeHtml(ev.time_slot || 'Time TBA')}${ev.reporting_time ? ` (${escapeHtml(ev.reporting_time)})` : ''}</span>
          <span class="shrink-0">•</span>
          <span class="material-symbols-outlined text-[14px] shrink-0">location_on</span>
          <span class="truncate">${escapeHtml(ev.venue || 'Dome')}</span>
        </p>

        <!-- Quota & Points Metadata -->
        <div class="mt-2.5 flex items-center gap-1.5 flex-wrap">
          <span class="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
            <span class="material-symbols-outlined text-[13px]">verified_user</span>
            <span>${escapeHtml(getProgrammeEligibilityBadgeText(ev.category))}</span>
          </span>
          <span class="inline-flex items-center gap-1 text-[11px] font-bold text-purple-900 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-lg">
            <span class="material-symbols-outlined text-[13px]">domain</span>
            <span>Max ${ev.max_teams_per_institution || 1} entry/college</span>
          </span>
          ${
            ev.points_first
              ? `
                <span class="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
                  <span class="material-symbols-outlined text-[13px]">military_tech</span>
                  <span>1st: ${ev.points_first} pts</span>
                </span>
              `
              : ''
          }
        </div>

        <!-- Current Delegation Representation -->
        <div class="mt-3.5 pt-3 border-t border-slate-100">
          <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1.5">Delegation Allocation:</span>
          <div class="h-[68px] overflow-y-auto custom-scroll pr-1">
            ${
              isAssigned
                ? `
                  <div class="flex flex-wrap content-start gap-1.5">
                    ${assignedStudentsList.map((s) => `
                      <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 text-xs font-bold max-w-full">
                        <span class="material-symbols-outlined text-[13px] text-emerald-700 shrink-0">check_circle</span>
                        <span class="truncate">${escapeHtml(s.student_name)}</span>
                        <span class="font-mono text-[10px] text-emerald-700 shrink-0">(${s.student_code})</span>
                      </span>
                    `).join('')}
                  </div>
                `
                : `
                  <div class="text-xs text-slate-400 italic pt-1">
                    Not assigned yet
                  </div>
                `
            }
          </div>
        </div>
      </div>

      <!-- Allocation Action Button -->
      <div class="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2">
        <button 
          type="button" 
          class="flex-1 py-2 px-3 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 ${
            isAssigned 
              ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-sm' 
              : 'bg-brand-700 hover:bg-brand-800 text-white shadow-sm'
          }"
          onclick="window.openAllocationModal('${ev.id}')"
        >
          <span class="material-symbols-outlined text-[16px]">${isAssigned ? 'edit' : 'person_add'}</span>
          <span>${isAssigned ? 'Manage Allocated Students' : 'Assign Students'}</span>
        </button>
      </div>
    `;

    container.appendChild(card);
  });
}

function openAllocationModal(eventId) {
  const event = cachedEvents.find((e) => e.id === eventId);
  if (!event || !activeLeader) return;

  activeAllocEvent = event;
  document.getElementById('alloc-event-id').value = event.id;
  const progCode = event.code ? `[${event.code}] ` : '';
  document.getElementById('modal-alloc-event-title').textContent = `${progCode}${event.title}`;

  const min = Number(event.team_size_min || 1);
  const max = Number(event.team_size_max || 1);
  const maxInst = Number(event.max_teams_per_institution || 1);
  const isTeam = max > 1 || event.participation_type === 'team';
  const maxAllowedTotal = isTeam ? (max * maxInst) : maxInst;
  const isRegLocked = Boolean(
    cachedRestrictions?.registration_freeze ||
    (cachedSettings && cachedSettings.registrations_open === false) ||
    event.is_restricted ||
    event.registration_frozen
  );
  document.getElementById('modal-alloc-event-rules').textContent = isRegLocked
    ? 'Registrations are currently locked or restricted for this programme by Festival Admin.'
    : (isTeam
      ? (maxInst > 1
        ? `Team Event: Select ${min}–${max} participants per squad, up to ${maxInst} entries (max ${maxAllowedTotal} students total).`
        : `Team Event: Must select between ${min} and ${max} participants. (Quota: max 1 entry per delegation).`)
      : (maxInst > 1
        ? `Individual Competition: Select 1 to ${maxInst} student participants (max ${maxInst} entries per delegation).`
        : `Individual Competition: Select 1 student participant (max 1 entry per delegation).`));

  document.getElementById('alloc-rule-hint').textContent = isTeam
    ? `Min: ${min} / Max: ${maxAllowedTotal} (${maxInst} ${maxInst === 1 ? 'entry' : 'entries'}/inst)`
    : (maxInst > 1 ? `Allowed: 1–${maxInst} (${maxInst} entries/inst)` : `Required: 1 (Max 1 entry/inst)`);

  const eligNoteEl = document.getElementById('alloc-eligibility-note-text');
  if (eligNoteEl) {
    eligNoteEl.textContent = `Eligibility (${event.category || 'Programme'}): ${getProgrammeEligibilityBadgeText(event.category)}`;
  }

  // Get currently assigned students for this event
  const assignment = cachedAssignments.find((a) => a.event_id === event.id);
  const currentAssignedIds = assignment ? (assignment.student_ids || []) : [];

  const listContainer = document.getElementById('alloc-students-list');
  listContainer.innerHTML = '';

  if (cachedStudents.length === 0) {
    listContainer.innerHTML = `
      <div class="p-6 text-center text-xs text-slate-500">
        You have not enrolled any students yet. Please enroll students in the <strong>Students Roster</strong> tab first.
      </div>
    `;
    document.getElementById('btn-confirm-allocation').disabled = true;
    return;
  }

  document.getElementById('btn-confirm-allocation').disabled = isRegLocked;

  // Sort eligible students first so Leaders see valid candidates at the top
  const evaluatedStudents = cachedStudents.map((student) => ({
    student,
    eligibility: checkStudentProgrammeEligibility(student.category, event.category, cachedCategories),
  }));
  evaluatedStudents.sort((a, b) => Number(b.eligibility.eligible) - Number(a.eligibility.eligible));

  evaluatedStudents.forEach(({ student, eligibility }) => {
    const isChecked = currentAssignedIds.includes(student.id);
    const otherAssigned = (student.assigned_events || []).filter((ae) => ae.event_id !== event.id);
    const catMeta = (cachedCategories || []).find((c) => (c.name || '').toLowerCase() === (student.category || '').toLowerCase());
    const catMax = catMeta?.max_events ? Number(catMeta.max_events) : null;
    const hitCatMax = catMax !== null && otherAssigned.length >= catMax;
    const isDisabled = isRegLocked || (!eligibility.eligible && !isChecked);

    const label = document.createElement('label');
    label.className = `flex items-center gap-3 p-3 rounded-xl border transition-colors ${
      eligibility.eligible
        ? 'border-slate-200 hover:bg-slate-50 cursor-pointer'
        : 'border-slate-200/80 bg-slate-50/80 opacity-65 ' + (isDisabled ? 'cursor-not-allowed' : 'cursor-pointer')
    }`;
    label.innerHTML = `
      <input 
        type="checkbox" 
        value="${student.id}" 
        class="alloc-student-checkbox rounded text-brand-600 focus:ring-brand-500 w-4 h-4" 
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
          <span>•</span>
          <span>${otherAssigned.length} other events assigned</span>
          ${hitCatMax ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Division Cap (${catMax})</span>` : ''}
        </div>
      </div>
    `;

    listContainer.appendChild(label);
  });

  updateAllocSelectionCounter();

  // Attach change listener to update counter
  listContainer.querySelectorAll('.alloc-student-checkbox').forEach((cb) => {
    cb.addEventListener('change', updateAllocSelectionCounter);
  });

  // Populate Team Auto-Select Dropdown
  const teamSelect = document.getElementById('alloc-team-quick-select');
  if (teamSelect) {
    teamSelect.innerHTML = '<option value="">-- Choose Existing Team / Squad --</option>';
    cachedTeams.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.team_name} (${t.category} • ${(t.student_ids || []).length} members)`;
      teamSelect.appendChild(opt);
    });
    teamSelect.onchange = () => {
      const selectedTeamId = teamSelect.value;
      if (!selectedTeamId) return;
      const team = cachedTeams.find((t) => t.id === selectedTeamId);
      if (team) {
        const teamStudentIds = team.student_ids || [];
        let skippedIneligible = 0;
        listContainer.querySelectorAll('.alloc-student-checkbox').forEach((cb) => {
          if (!teamStudentIds.includes(cb.value)) {
            cb.checked = false;
            return;
          }
          if (cb.disabled) {
            cb.checked = false;
            skippedIneligible++;
            return;
          }
          cb.checked = true;
        });
        if (skippedIneligible > 0) {
          showToast(`Skipped ${skippedIneligible} squad member(s) who are not eligible for ${event.category}.`, 'warning');
        }
        updateAllocSelectionCounter();
      }
    };
  }

  document.getElementById('modal-allocation')?.classList.remove('hidden');
  document.getElementById('modal-allocation')?.classList.add('flex');
}

function updateAllocSelectionCounter() {
  const selected = document.querySelectorAll('#alloc-students-list .alloc-student-checkbox:checked');
  const counterEl = document.getElementById('alloc-selected-counter');
  if (counterEl) {
    counterEl.textContent = `${selected.length} student${selected.length === 1 ? '' : 's'} selected`;
  }
}

async function handleConfirmAllocation() {
  if (!activeAllocEvent || !activeLeader) return;

  if (cachedRestrictions?.registration_freeze || (cachedSettings && cachedSettings.registrations_open === false) || activeAllocEvent.registration_frozen) {
    showToast('Registrations are currently frozen or closed by Admin.', 'warning');
    return;
  }

  const checkedBoxes = Array.from(document.querySelectorAll('#alloc-students-list .alloc-student-checkbox:checked'));
  const selectedIds = checkedBoxes.map((cb) => cb.value);

  const min = Number(activeAllocEvent.team_size_min || 1);
  const max = Number(activeAllocEvent.team_size_max || 1);
  const maxInst = Number(activeAllocEvent.max_teams_per_institution || 1);
  const isTeam = max > 1 || activeAllocEvent.participation_type === 'team';
  const maxAllowedTotal = isTeam ? (max * maxInst) : maxInst;

  if (selectedIds.length === 0) {
    showToast('Please select at least 1 student or click "Unassign All".', 'warning');
    return;
  }

  if (selectedIds.length < min) {
    showToast(`This event requires a minimum of ${min} participants (you selected ${selectedIds.length}).`, 'warning');
    return;
  }

  if (selectedIds.length > maxAllowedTotal) {
    showToast(`This event allows a maximum of ${maxAllowedTotal} participants (${maxInst} ${maxInst === 1 ? 'entry' : 'entries'} per delegation; you selected ${selectedIds.length}).`, 'warning');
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
    const otherEvs = (stu.assigned_events || []).filter((ae) => ae.event_id !== activeAllocEvent.id);
    const catMeta = (cachedCategories || []).find((c) => (c.name || '').toLowerCase() === (stu.category || '').toLowerCase());
    if (catMeta?.max_events && otherEvs.length >= Number(catMeta.max_events)) {
      showToast(`${stu.student_name} has reached the ${stu.category} division cap (${catMeta.max_events} events).`, 'warning');
      return;
    }
  }

  const btn = document.getElementById('btn-confirm-allocation');
  btn.disabled = true;

  try {
    await db.saveTeamAssignment(activeLeader.id, activeAllocEvent.id, selectedIds);
    showToast(`Assigned ${selectedIds.length} student(s) to "${activeAllocEvent.title}".`, 'success');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Error saving programme allocation: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleRemoveAllocation() {
  if (!activeAllocEvent || !activeLeader) return;

  if (!confirm(`Are you sure you want to unassign all delegation students from "${activeAllocEvent.title}"?`)) {
    return;
  }

  try {
    await db.removeTeamAssignment(activeLeader.id, activeAllocEvent.id);
    showToast(`Unassigned all participants from "${activeAllocEvent.title}".`, 'info');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Error removing assignment: ' + err.message, 'error');
  }
}

// ==============================================================================
// 5. TAB 3: PRINTABLE DELEGATION PASSPORT & BADGES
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
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="p-4 text-center text-slate-400 italic">No students enrolled yet.</td>
      </tr>
    `;
    return;
  }

  cachedStudents.forEach((student, idx) => {
    const events = getStudentAssignedEvents(student).map((e) => e.event_title).join(', ') || 'No Stage Assigned';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="p-2 border-r border-slate-300 text-center font-bold text-slate-600">${idx + 1}</td>
      <td class="p-2 border-r border-slate-300 font-mono font-bold text-brand-700">${escapeHtml(student.student_code)}</td>
      <td class="p-2 border-r border-slate-300 font-bold text-slate-900">${escapeHtml(student.student_name)}</td>
      <td class="p-2 border-r border-slate-300 text-slate-700 font-medium">${escapeHtml(student.category)}</td>
      <td class="p-2 font-medium text-slate-700">${escapeHtml(events)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function openStudentPassModal(studentId) {
  const student = cachedStudents.find((s) => s.id === studentId);
  if (!student || !activeLeader) return;

  document.getElementById('pass-student-name').textContent = student.student_name;
  document.getElementById('pass-institution').textContent = activeLeader.institution_name;

  const ticketCode = (student.assigned_events && student.assigned_events[0]?.ticket_code) || `ALM-${student.student_code}`;
  document.getElementById('pass-ticket-code').textContent = ticketCode;

  // Generate QR Code via clean reliable QR API pointing to accredited participant profile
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
    qrImg.onerror = function() {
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
        item.className = 'flex items-center justify-between text-[11px] font-semibold text-slate-800';
        item.innerHTML = `
          <span>${escapeHtml(ev.event_title)}</span>
          <span class="text-slate-500">Day ${ev.day_number || 1} • ${escapeHtml(ev.time_slot || '')}</span>
        `;
        eventsBox.appendChild(item);
      });
    }
  }

  document.getElementById('modal-pass')?.classList.remove('hidden');
  document.getElementById('modal-pass')?.classList.add('flex');
}

// ==============================================================================
// 6. EVENT LISTENERS & NAVIGATION
// ==============================================================================

function setupEventListeners() {
  // Token Login Form
  const formLogin = document.getElementById('form-token-login');
  if (formLogin) {
    formLogin.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = document.getElementById('input-leader-token').value;
      await authenticateWithToken(token);
    });
  }

  // Copy Direct Link Button
  const btnCopyLink = document.getElementById('btn-copy-portal-link');
  if (btnCopyLink) {
    btnCopyLink.addEventListener('click', () => {
      if (!activeLeader) return;
      const shareUrl = getShareablePortalUrl(activeLeader.token, 'leader.html');
      navigator.clipboard.writeText(shareUrl).then(() => {
        showToast('Direct portal link copied to clipboard!', 'success');
      }).catch(() => {
        prompt('Copy this delegation portal link:', shareUrl);
      });
    });
  }

  // Token chip click
  const tokenChip = document.getElementById('badge-token-chip');
  if (tokenChip) {
    tokenChip.addEventListener('click', () => {
      if (!activeLeader) return;
      navigator.clipboard.writeText(activeLeader.token).then(() => {
        showToast(`Token "${activeLeader.token}" copied to clipboard!`, 'info');
      });
    });
  }

  // Sign out
  const btnSignout = document.getElementById('btn-leader-signout');
  if (btnSignout) {
    btnSignout.addEventListener('click', () => {
      if (confirm('Sign out of the Team Leader Portal?')) {
        sessionStorage.removeItem('almurafaqa_active_leader_token');
        activeLeader = null;
        window.location.href = window.location.pathname;
      }
    });
  }

  // Tab Navigation
  document.querySelectorAll('.leader-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab');
      switchLeaderTab(tab);
    });
  });

  // Quick Action Buttons
  document.getElementById('btn-quick-add-student')?.addEventListener('click', openAddStudentModal);
  document.getElementById('btn-open-add-student-modal')?.addEventListener('click', openAddStudentModal);
  document.getElementById('btn-open-bulk-csv-students')?.addEventListener('click', openBulkCsvStudentsModal);
  document.getElementById('btn-run-bulk-csv-students')?.addEventListener('click', handleBulkCsvStudentImport);
  document.getElementById('bulk-students-csv-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const area = document.getElementById('bulk-students-csv-text');
    if (area) area.value = text;
  });
  document.getElementById('btn-quick-add-team')?.addEventListener('click', openAddTeamModal);
  document.getElementById('btn-open-add-team-modal')?.addEventListener('click', openAddTeamModal);
  document.getElementById('btn-empty-add-team')?.addEventListener('click', openAddTeamModal);
  document.getElementById('btn-quick-print')?.addEventListener('click', () => {
    switchLeaderTab('passes');
    window.print();
  });

  document.getElementById('btn-print-allocation-matrix')?.addEventListener('click', () => {
    const tbody = document.getElementById('print-roster-body');
    if (!tbody) {
      window.print();
      return;
    }
    const prevHtml = tbody.innerHTML;
    const assignedEvents = (cachedEvents || []).filter((ev) =>
      (cachedAssignments || []).some((a) => a.event_id === ev.id && (a.student_ids || []).length > 0)
    );
    if (assignedEvents.length === 0) {
      window.print();
      return;
    }
    const rows = (cachedStudents || []).map((stu, idx) => {
      const evNames = assignedEvents
        .filter((ev) => {
          const asg = (cachedAssignments || []).find((a) => a.event_id === ev.id);
          return asg && (asg.student_ids || []).includes(stu.id);
        })
        .map((ev) => `<span class="inline-block px-1.5 py-0.5 mr-1 mb-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] font-semibold">${escapeHtml(ev.code || ev.title)}</span>`)
        .join('');
      return `
        <tr>
          <td class="p-2 border-r border-slate-300 text-center font-mono">${idx + 1}</td>
          <td class="p-2 border-r border-slate-300 font-mono font-bold">${escapeHtml(stu.student_code || stu.chest_number || '—')}</td>
          <td class="p-2 border-r border-slate-300 font-bold">${escapeHtml(stu.student_name)}</td>
          <td class="p-2 border-r border-slate-300">${escapeHtml(stu.category || 'General')}</td>
          <td class="p-2">${evNames || '<span class="text-slate-400 italic">None</span>'}</td>
        </tr>
      `;
    }).join('');
    tbody.innerHTML = rows;
    const restore = () => { tbody.innerHTML = prevHtml; };
    window.addEventListener('afterprint', restore, { once: true });
    setTimeout(restore, 2500);
    window.print();
  });

  // Student & Team Form Submits
  document.getElementById('student-category')?.addEventListener('change', updateStudentEligibilityHint);
  document.getElementById('form-student')?.addEventListener('submit', handleSaveStudent);
  document.getElementById('form-team-group')?.addEventListener('submit', handleSaveTeamGroup);

  // Search & Filter Listeners (Debounced for Silky Smooth Typing)
  let stuSearchTimer = null;
  document.getElementById('search-students')?.addEventListener('input', () => {
    if (stuSearchTimer) clearTimeout(stuSearchTimer);
    stuSearchTimer = setTimeout(renderStudentsTable, 100);
  });
  document.getElementById('filter-student-category')?.addEventListener('change', renderStudentsTable);

  let teamSearchTimer = null;
  document.getElementById('search-teams')?.addEventListener('input', () => {
    if (teamSearchTimer) clearTimeout(teamSearchTimer);
    teamSearchTimer = setTimeout(renderTeamsGrid, 100);
  });
  document.getElementById('filter-team-category')?.addEventListener('change', renderTeamsGrid);
  document.getElementById('filter-programme-day')?.addEventListener('change', renderProgrammesGrid);
  document.getElementById('filter-programme-category')?.addEventListener('change', renderProgrammesGrid);

  // Allocation Confirm & Remove
  document.getElementById('btn-confirm-allocation')?.addEventListener('click', handleConfirmAllocation);
  document.getElementById('btn-remove-allocation')?.addEventListener('click', handleRemoveAllocation);

  // Modal Closers
  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', closeAllModals);
  });

  // Close modals clicking outside
  ['modal-student', 'modal-team-group', 'modal-allocation', 'modal-pass', 'modal-bulk-students-csv'].forEach((modalId) => {
    const el = document.getElementById(modalId);
    if (el) {
      el.addEventListener('click', (e) => {
        if (e.target === el) closeAllModals();
      });
    }
  });
}

function openBulkCsvStudentsModal() {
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
      const rawCategory = cols[1] || studentDivisions[0]?.name || 'Senior';
      if (isGeneralTrackCategory(rawCategory, cachedCategories)) {
        showToast(`Row "${studentName}": "${rawCategory}" is a programme track, not a student zone. Assign a student Zone (${studentDivisions.map((d) => d.name).join(', ')}).`, 'warning');
        skipped++;
        continue;
      }
      const rawBucket = normalizeZoneBucket(rawCategory);
      const matchedDiv = studentDivisions.find((d) => d.name.toLowerCase() === rawCategory.toLowerCase() || normalizeZoneBucket(d.name) === rawBucket);
      const category = matchedDiv ? matchedDiv.name : rawCategory;
      const gender = cols[2] || 'Male';
      const randSuffix = Math.floor(1000 + Math.random() * 8999);
      const studentCode = `STU-${activeLeader.institution_name?.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X') || 'DEL'}-${randSuffix}`;
      await db.addTeamStudent({
        team_leader_id: activeLeader.id,
        student_name: studentName,
        student_code: studentCode,
        category,
        gender,
        phone: '',
        email: ''
      });
      imported++;
    }
    showToast(`Imported ${imported} student(s)${skipped ? ` (${skipped} skipped at quota limit)` : ''}.`, imported > 0 ? 'success' : 'warning');
    closeAllModals();
    await loadDelegationData();
  } catch (err) {
    showToast('Bulk CSV import error: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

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
  if (medalsEl) {
    medalsEl.textContent = `🥇 ${myTeam?.first || 0}  🥈 ${myTeam?.second || 0}  🥉 ${myTeam?.third || 0}`;
  }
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
          <div>
            <span class="font-bold text-slate-900">${w.position === 1 ? '🥇' : w.position === 2 ? '🥈' : '🥉'} ${escapeHtml(w.winner_name)}</span>
            <div class="text-[11px] text-slate-500">${escapeHtml(w.events?.title || w.event_title || 'Programme')}</div>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 font-bold text-[10px]">Position #${w.position}</span>
        </div>
      `).join('');
    }
  }

  const checkinEl = document.getElementById('leader-checkin-status-list');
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
          <div>
            <div class="font-bold text-slate-900">${escapeHtml(subjName)} — ${escapeHtml(r.event_title || r.event_id)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(r.category || 'General')} • Rank #${r.rank} (${escapeHtml(String(r.position || r.rank))})</div>
          </div>
          <div class="text-right font-mono font-bold text-indigo-800">
            ${scoreVal !== null && scoreVal !== undefined ? `${scoreVal}${maxVal ? ` / ${maxVal}` : ''}` : 'Published'}
            ${r.percentage !== null && r.percentage !== undefined ? `<div class="text-[10px] text-slate-500">${r.percentage}%</div>` : ''}
          </div>
        </div>
      `;
      }).join('');
    }
  }
  if (checkinEl) {
    if (cachedStudents.length === 0) {
      checkinEl.innerHTML = `<div class="py-4 text-center text-slate-400">No enrolled students yet.</div>`;
    } else {
      checkinEl.innerHTML = cachedStudents.map((s) => `
        <div class="py-2.5 flex items-center justify-between gap-2">
          <div>
            <span class="font-bold text-slate-900">${escapeHtml(s.student_name)}</span>
            <span class="font-mono text-[10px] text-slate-500 ml-1.5">${escapeHtml(s.student_code)}</span>
          </div>
          <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${s.checked_in ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}">
            ${s.checked_in ? 'Gate Checked In' : 'Pending Ingress'}
          </span>
        </div>
      `).join('');
    }
  }
}

function switchLeaderTab(tabName) {
  currentTab = tabName;

  document.querySelectorAll('.leader-tab-btn').forEach((btn) => {
    const isTarget = btn.getAttribute('data-tab') === tabName;
    if (isTarget) {
      btn.className = 'leader-tab-btn px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-2 transition-all bg-brand-700 text-white shadow-sm active';
    } else {
      btn.className = 'leader-tab-btn px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-2 transition-all';
    }
  });

  document.querySelectorAll('.leader-tab-pane').forEach((pane) => {
    pane.classList.add('hidden');
  });

  const activePane = document.getElementById(`pane-${tabName}`);
  if (activePane) activePane.classList.remove('hidden');
}

function closeAllModals() {
  ['modal-student', 'modal-team-group', 'modal-allocation', 'modal-pass', 'modal-bulk-students-csv'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.add('hidden');
      el.classList.remove('flex');
    }
  });
}

// Toast System
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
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

  toast.className = `p-3.5 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-semibold pointer-events-auto transform transition-all duration-200 translate-y-2 opacity-0 ${bgColors[type] || bgColors.info}`;
  toast.innerHTML = `
    <span class="material-symbols-outlined text-[18px]">${icons[type] || 'info'}</span>
    <span class="flex-1">${escapeHtml(message)}</span>
    <button type="button" class="p-1 opacity-70 hover:opacity-100" onclick="this.parentElement.remove()">
      <span class="material-symbols-outlined text-[14px]">close</span>
    </button>
  `;

  container.appendChild(toast);
  requestAnimationFrame(() => {
    toast.classList.remove('translate-y-2', 'opacity-0');
  });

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

// Global window exposed functions for HTML onclick handlers
window.openStudentPassModal = openStudentPassModal;
window.openEditStudentModal = openEditStudentModal;
window.deleteStudentPrompt = deleteStudentPrompt;
window.openAllocationModal = openAllocationModal;
window.openAddTeamModal = openAddTeamModal;
window.openEditTeamModal = openEditTeamModal;
window.deleteTeamPrompt = deleteTeamPrompt;
window.allocateTeamPrompt = allocateTeamPrompt;
