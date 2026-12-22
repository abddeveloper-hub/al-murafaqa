// ==============================================================================
// AL MURAFAQA • FEST COMMAND CENTER JAVASCRIPT CONTROLLER (admin.js)
// Vanilla ES Module with full reactive controls and dual cloud/offline state
// ==============================================================================

import {
  db,
  isConfigured,
  generateLeaderToken,
  generateJudgeToken,
  compareCodeLetters,
  getShareablePortalUrl,
  getSupabaseClient,
  evaluateFestLiveStatus,
  formatFestDateShort,
  formatFestDateReadable,
  formatFestTime12h,
  normalizeFestDates,
  computeChampionshipStandings,
  aggregateFestJudgments,
  computeAggregatedMarks,
  rankSubjectsDeterministically,
  computeScoringAnalytics,
  validateCriteriaMarks,
  SCORING_RUBRIC_PRESETS,
  inferRubricPresetForEvent,
  getTrackRubricConfig,
  saveTrackRubricConfig,
  evaluateScoreGrade,
  encodeScoreNotes,
  parseScoreNotes,
  rankEventScores,
  eventsTimeOverlap,
  getEventStageStatus,
  buildStageRollCallRows,
  parseCsvRows,
  resolveMediaEmbed,
  sortEventsList,
  buildFallbackQrDataUri,
  buildQrImageUrl,
  buildWhatsAppShareUrl,
  PRODUCTION_BASE_URL,
  getStudentDivisionCategories,
  checkStudentProgrammeEligibility,
  checkStudentProgrammeQuota,
  normalizeProgrammeLimits,
  DEFAULT_PROGRAMME_LIMITS,
  getProgrammeEligibilityBadgeText,
  normalizeZoneBucket,
  isGeneralTrackCategory,
} from './supabase-config.js';

// Global State
let currentTab = 'overview';
let cachedSettings = null;
let cachedEvents = [];
let cachedCategories = [];
window.festivalCategories = cachedCategories;
let quickAddCategoryFromEventModal = false;
let cachedRegistrations = [];
let cachedAnnouncements = [];
let cachedWinners = [];
let cachedScores = [];
let cachedStageOps = null;
let cachedAuditLogs = [];
let cachedRestrictions = null;
let cachedTeamLeaders = [];
let cachedTeamStudents = [];
let cachedTeamGroups = [];
let cachedTeamAssignments = [];
let cachedJudgeTokens = [];
let cachedJudgeProgrammeAssignments = [];
let cachedJudgmentEntries = [];

function getJudgeAssignedEventIdsLocal(tok) {
  if (!tok) return [];
  const ids = new Set();
  if (tok.fest_id) ids.add(String(tok.fest_id));
  (cachedJudgeProgrammeAssignments || []).forEach((link) => {
    if (link && String(link.judge_token_id) === String(tok.id) && link.event_id) {
      ids.add(String(link.event_id));
    }
  });
  return Array.from(ids);
}

function getEventAssignedJudgeIdsLocal(eventId) {
  if (!eventId) return [];
  const eid = String(eventId);
  const ids = new Set();
  (cachedJudgeTokens || []).forEach((tok) => {
    if (tok.fest_id && String(tok.fest_id) === eid) ids.add(String(tok.id));
  });
  (cachedJudgeProgrammeAssignments || []).forEach((link) => {
    if (link && String(link.event_id) === eid && link.judge_token_id) {
      ids.add(String(link.judge_token_id));
    }
  });
  return Array.from(ids);
}
let cachedProgrammeConfigs = {};
let cachedScoringCriteria = [];
let cachedNormalizedEvaluations = [];
let cachedResultApprovals = [];
let cachedHasCloudAdminSession = false;
let activeConfigCriteriaRows = [];
let activeRole = 'superadmin'; // 'superadmin' | 'jury' | 'marshal' | 'stageops'
let currentAttendeeLookup = null;
let html5QrScanner = null;
let isCameraScanning = false;
let audioChimeEnabled = true;
let stageTimerInterval = null;
let stageTimerSeconds = 0;
let stageTimerRunning = false;

// ==============================================================================
// 1. INITIALIZATION & AUTHENTICATION
// ==============================================================================

document.addEventListener('DOMContentLoaded', async () => {
  initLucide();
  setupEventListeners();
  await checkAuthSession();
});

let lucideDebounceTimer = null;
function initLucide() {
  if (lucideDebounceTimer) clearTimeout(lucideDebounceTimer);
  lucideDebounceTimer = setTimeout(() => {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }, 60);
}

function isAdminSession(session) {
  if (!session) {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('almurafaqa_admin_session');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          return isAdminSession(parsed);
        } catch (e) {}
      }
    }
    return false;
  }

  if (session.isMasterAdmin || session.allAccessGranted) return true;
  const user = session.user || session;
  if (!user) return false;

  const appRole = String(user.app_metadata?.role || '').toLowerCase();
  const userRole = String(user.user_metadata?.role || '').toLowerCase();
  const email = String(user.email || '').toLowerCase();
  const id = String(user.id || '');

  const adminRoles = ['admin', 'superadmin', 'director', 'organizer', 'master', 'superuser'];
  if (adminRoles.includes(appRole) || adminRoles.includes(userRole)) return true;
  if (email.includes('admin') || id === 'demo-admin-id') return true;
  if (user.user_metadata?.permissions?.includes('*') || user.app_metadata?.permissions?.includes('*')) return true;

  // In cloud mode, any authenticated administrative account is granted access
  if (db.isLive() && (user.role === 'authenticated' || user.aud === 'authenticated')) {
    return true;
  }

  return false;
}

async function checkAuthSession() {
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const hasBypass = urlParams.has('bypass') || urlParams.has('master') || urlParams.has('admin');

    if (hasBypass) {
      db.grantAdminAccess();
      showToast('Master Admin Access automatically activated via secure link', 'success');
    }

    const session = await db.getSession();
    const authOverlay = document.getElementById('auth-overlay');

    if (isAdminSession(session)) {
      const topName = document.getElementById('admin-topbar-name');
      const topRole = document.getElementById('admin-topbar-role');
      const u = session?.user;
      if (topName) {
        topName.textContent = u?.user_metadata?.name || u?.email || 'Festival Administrator';
      }
      if (topRole) {
        topRole.textContent = u?.app_metadata?.role_title || u?.user_metadata?.role_title || (db.isLive() ? 'Cloud Admin' : 'Admin Session');
      }
      authOverlay.classList.add('hidden');
      updateCloudIndicator();
      await loadAllData();
    } else {
      authOverlay.classList.remove('hidden');
    }
  } catch (err) {
    console.error('Auth verification error:', err);
    document.getElementById('auth-overlay').classList.remove('hidden');
  }
}

function updateCloudIndicator() {
  const dot = document.getElementById('cloud-indicator-dot');
  const text = document.getElementById('cloud-indicator-text');
  if (!dot || !text) return;
  if (db.isLive()) {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-500 shrink-0';
    text.textContent = 'Supabase Cloud Mode';
  } else {
    dot.className = 'w-2 h-2 rounded-full bg-amber-500 shrink-0';
    text.textContent = 'Local Demo Mode (Offline)';
  }
}

// ==============================================================================
// 2. EVENT LISTENERS SETUP
// ==============================================================================

function setupEventListeners() {
  // Login Form
  const authForm = document.getElementById('auth-form');
  if (authForm) {
    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;
      const btn = document.getElementById('btn-submit-login');
      btn.disabled = true;
      btn.innerHTML = '<span>Verifying credentials...</span>';

      try {
        const authResult = await db.signIn(email, password);
        let session = authResult?.session || await db.getSession();
        if (!isAdminSession(session)) {
          // Automatically elevate admin users with master privileges
          if (email.toLowerCase().includes('admin') || !db.isLive()) {
            const master = db.grantAdminAccess({ email });
            session = master.session;
          } else {
            throw new Error('This account is not assigned the administrator role.');
          }
        }
        document.getElementById('auth-overlay').classList.add('hidden');
        showToast('Authenticated successfully with Full Master Administrator Access', 'success');
        updateCloudIndicator();
        await loadAllData();
      } catch (err) {
        showToast(err.message || 'Login failed. Check credentials.', 'error');
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<span class="material-symbols-outlined text-[18px]">lock</span><span>Authenticate Session</span>';
        initLucide();
      }
    });
  }

  // 1-Click Instant Master Admin Bypass (Unrestricted Full Access)
  const btnMasterBypass = document.getElementById('btn-master-bypass');
  if (btnMasterBypass) {
    btnMasterBypass.addEventListener('click', async () => {
      btnMasterBypass.disabled = true;
      btnMasterBypass.innerHTML = '<span class="material-symbols-outlined animate-spin text-[18px]">sync</span><span>Unlocking All Systems...</span>';

      try {
        db.grantAdminAccess({ email: 'admin@almurafaqa.com' });
        document.getElementById('auth-overlay').classList.add('hidden');
        showToast('Master Administrator privileges granted! All festival controls unlocked.', 'success');
        updateCloudIndicator();
        await loadAllData();
      } catch (err) {
        showToast('Error granting master access: ' + err.message, 'error');
      } finally {
        btnMasterBypass.disabled = false;
        btnMasterBypass.innerHTML = '<span class="material-symbols-outlined text-[20px]">admin_panel_settings</span><span>Instant Master Admin Access (Full Privileges)</span>';
      }
    });
  }

  // Sign Out
  const btnSignout = document.getElementById('btn-signout');
  if (btnSignout) {
    btnSignout.addEventListener('click', async () => {
      try {
        await db.signOut();
        document.getElementById('auth-overlay').classList.remove('hidden');
        showToast('Signed out of command center', 'info');
      } catch (err) {
        showToast('Sign out failed: ' + err.message, 'error');
      }
    });
  }

  // Mobile Sidebar Drawer Controls
  const menuToggle = document.getElementById('mobile-menu-toggle');
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const closeSidebarBtn = document.getElementById('btn-close-sidebar');

  function openSidebar() {
    if (!sidebar) return;
    sidebar.classList.remove('-translate-x-full');
    sidebar.classList.add('translate-x-0');
    if (backdrop) backdrop.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
  }

  function closeSidebar() {
    if (!sidebar) return;
    sidebar.classList.add('-translate-x-full');
    sidebar.classList.remove('translate-x-0');
    if (backdrop) backdrop.classList.add('hidden');
    document.body.classList.remove('overflow-hidden');
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = sidebar.classList.contains('-translate-x-full');
      if (isHidden) {
        openSidebar();
      } else {
        closeSidebar();
      }
    });
  }

  if (closeSidebarBtn) {
    closeSidebarBtn.addEventListener('click', closeSidebar);
  }

  if (backdrop) {
    backdrop.addEventListener('click', closeSidebar);
  }

  // Tab Navigation (clicking any tab closes sidebar on mobile)
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      switchTab(targetTab);
      closeSidebar();
    });
  });

  // Overview Quick Actions
  const btnQuickNew = document.getElementById('btn-quick-new-programme');
  if (btnQuickNew) {
    btnQuickNew.addEventListener('click', () => {
      switchTab('events');
      const btnOpen = document.getElementById('btn-open-add-event');
      if (btnOpen) btnOpen.click();
    });
  }

  const btnQuickScan = document.getElementById('btn-quick-scan-pass');
  if (btnQuickScan) {
    btnQuickScan.addEventListener('click', () => switchTab('checkin'));
  }

  const btnQuickBroadcast = document.getElementById('btn-quick-broadcast');
  if (btnQuickBroadcast) {
    btnQuickBroadcast.addEventListener('click', () => switchTab('announcements'));
  }

  const btnQuickExport = document.getElementById('btn-quick-export');
  if (btnQuickExport) {
    btnQuickExport.addEventListener('click', exportRegistrationsCSV);
  }

  // Global Search Input
  const globalSearch = document.getElementById('global-search-input');
  if (globalSearch) {
    globalSearch.addEventListener('input', (e) => {
      const val = e.target.value;
      if (currentTab === 'overview') {
        renderOverviewProgrammes(val);
      } else if (currentTab === 'events') {
        const evSearch = document.getElementById('events-search-input');
        if (evSearch) {
          evSearch.value = val;
          renderEventsTab();
        }
      } else if (currentTab === 'registrations') {
        const regSearch = document.getElementById('reg-search-input');
        if (regSearch) {
          regSearch.value = val;
          renderRegistrationsTab();
        }
      }
    });
  }

  // Emergency Switches
  setupEmergencySwitches();

  // Settings Form
  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', handleSettingsSubmit);
  }

  // Video Stream Form
  const videoForm = document.getElementById('video-stream-form');
  if (videoForm) {
    videoForm.addEventListener('submit', handleVideoStreamSubmit);
  }

  // Live video preview input listeners
  ['setting-video-title', 'setting-video-description', 'setting-video-venue', 'setting-video-live', 'setting-video-viewers', 'setting-video-duration'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', updateVideoPreview);
      el.addEventListener('change', updateVideoPreview);
    }
  });

  // Announcement Form
  const ancForm = document.getElementById('announcement-form');
  if (ancForm) {
    ancForm.addEventListener('submit', handleAnnouncementSubmit);
  }

  // Event Modals & Filters
  setupEventControls();

  // Registration Filters & Modals
  setupRegistrationControls();

  // Venue Check-In Lookup
  setupCheckInControls();

  // Winners Form
  setupWinnersControls();

  // MODULE CONTROLS (1, 2, 3, 7, 8)
  setupRoleSelector();
  setupStageOpsControls();
  setupScoringControls();
  setupAnalyticsControls();
  setupCameraScanner();
  setupRestrictionsControls();
  setupTeamControls();
  setupEventRestrictionsControls();
  setupStageRestrictionsControls();
  setupDirectRestrictionSearch();
  setupBroadcastVideoModalControls();
  setupMediaControls();
  setupTeamLeaderControls();
  setupCategoryControls();
  setupFestDatesControls();
  setupRankPointsSettings();
  setupProgrammeLimitsSettings();
  setupJudgmentsControls();
  setupEnhancedAdminFeatures();

  // Global Modal Close Buttons
  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.remove('show'));
    });
  });

  // Close modals clicking outside
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.remove('show');
    });
  });
}

let scoringWorkspaceView = 'results'; // 'results' | 'adjudication'

function setScoringWorkspaceView(view = 'results') {
  scoringWorkspaceView = view === 'adjudication' ? 'adjudication' : 'results';
  const adjPane = document.getElementById('scoring-view-adjudication');
  const resPane = document.getElementById('scoring-view-results');
  const detailedControls = document.getElementById('scoring-detailed-controls');
  const btnAdj = document.getElementById('btn-scoring-view-adjudication');
  const btnRes = document.getElementById('btn-scoring-view-results');

  if (adjPane) adjPane.classList.toggle('hidden', scoringWorkspaceView !== 'adjudication');
  if (resPane) resPane.classList.toggle('hidden', scoringWorkspaceView !== 'results');
  if (detailedControls) detailedControls.classList.toggle('hidden', scoringWorkspaceView !== 'adjudication');

  const activeCls = 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#7F011F] text-white text-xs font-bold shadow-xs transition-all cursor-pointer';
  const idleCls = 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-transparent hover:bg-white text-slate-600 text-xs font-semibold transition-all cursor-pointer';
  if (btnAdj) btnAdj.className = scoringWorkspaceView === 'adjudication' ? activeCls : idleCls;
  if (btnRes) btnRes.className = scoringWorkspaceView === 'results' ? activeCls : idleCls;

  if (scoringWorkspaceView === 'results') {
    const scSelect = document.getElementById('scoring-event-select');
    const winSelect = document.getElementById('winner-event-select');
    if (winSelect && scSelect && scSelect.value && Array.from(winSelect.options).some((o) => o.value === scSelect.value)) {
      winSelect.value = scSelect.value;
    }
    renderWinnersTab();
  }
}
window.setScoringWorkspaceView = setScoringWorkspaceView;

// Helper to render only the requested tab on-demand
function renderCurrentTab(tabId = currentTab) {

  if (tabId === 'overview') renderOverview();
  else if (tabId === 'announcements') renderAnnouncementsTab();
  else if (tabId === 'media') renderMediaTab();
  else if (tabId === 'events') renderEventsTab();
  else if (tabId === 'registrations') renderRegistrationsTab();
  else if (tabId === 'checkin') renderCheckInTab();
  else if (tabId === 'stageops') { renderStageOpsTab(); startAudioWaveSimulator(); }
  else if (tabId === 'scoring' || tabId === 'winners') { renderScoringTab(); renderWinnersTab(); }
  else if (tabId === 'judgments') renderJudgmentsTab();
  else if (tabId === 'analytics') renderAnalyticsTab();
  else if (tabId === 'settings') { renderFestDatesManager(); renderRankPointsSettings(); renderProgrammeLimitsSettings(); renderAuditLog(); }
  else if (tabId === 'restrictions') renderRestrictionsTab();
  else if (tabId === 'teamleaders') renderTeamLeadersTab();
  else renderOverview();
}

// Switch Active Tab
function switchTab(tabId) {
  const requestedResultsSubView = tabId === 'winners';
  const resolvedTabId = requestedResultsSubView ? 'scoring' : tabId;
  currentTab = resolvedTabId;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    const isTarget = btn.getAttribute('data-tab') === resolvedTabId;
    btn.classList.toggle('active', isTarget);
    if (isTarget) {
      btn.setAttribute('aria-current', 'page');
      btn.className = 'nav-item flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#7F011F] text-white font-semibold transition-colors w-full text-left active';
    } else {
      btn.removeAttribute('aria-current');
      btn.className = 'nav-item flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium transition-colors w-full text-left';
    }
  });

  document.querySelectorAll('.tab-pane').forEach((pane) => {
    const isTarget = pane.id === `tab-${resolvedTabId}`;
    pane.classList.toggle('active', isTarget);
    pane.classList.toggle('hidden', !isTarget);
  });

  // Pause background visualizer interval if switching away from stageops
  if (resolvedTabId !== 'stageops' && audioVisualizerInterval) {
    clearInterval(audioVisualizerInterval);
    audioVisualizerInterval = null;
  }

  // Render active tab view immediately
  renderCurrentTab(resolvedTabId);
  if (resolvedTabId === 'scoring') {
    setScoringWorkspaceView(requestedResultsSubView ? 'results' : scoringWorkspaceView);
  }
  initLucide();
}
window.switchTab = switchTab;

// ==============================================================================
// 3. MASTER DATA LOADER
// ==============================================================================

async function loadAllData() {
  try {
    const [settings, events, registrations, announcements, winners, scores, stageOps, auditLogs, restrictions, teamLeaders, categories, teamStudents, teamGroups, teamAssignments, judgeTokens, judgeProgrammeLinks, judgmentEntries, progConfigs, scoringCriteria, normalizedEvals, resultApprovals, hasCloudSession] = await Promise.all([
      db.getSettings(),
      db.getEvents(),
      db.getRegistrations(),
      db.getAnnouncements(),
      db.getWinners(),
      db.getScores ? db.getScores() : [],
      db.getStageOps ? db.getStageOps() : null,
      db.getAuditLogs ? db.getAuditLogs() : [],
      db.getRestrictions ? db.getRestrictions() : null,
      db.getTeamLeaders ? db.getTeamLeaders() : [],
      db.getCategories ? db.getCategories() : [],
      db.getTeamStudents ? db.getTeamStudents() : [],
      db.getTeamGroups ? db.getTeamGroups() : [],
      db.getTeamAssignments ? db.getTeamAssignments() : [],
      db.getJudgeTokens ? db.getJudgeTokens() : [],
      db.getJudgeProgrammeAssignments ? db.getJudgeProgrammeAssignments() : [],
      db.getJudgmentEntries ? db.getJudgmentEntries() : [],
      db.getProgrammeScoringConfig ? db.getProgrammeScoringConfig() : [],
      db.getScoringCriteria ? db.getScoringCriteria() : [],
      db.getAllEvaluations ? db.getAllEvaluations() : [],
      db.getResultApprovals ? db.getResultApprovals() : [],
      db.hasAuthenticatedCloudSession ? db.hasAuthenticatedCloudSession() : false,
    ]);

    cachedSettings = settings;
    cachedEvents = events;
    cachedRegistrations = registrations;
    cachedAnnouncements = announcements;
    cachedWinners = winners;
    cachedScores = scores || [];
    cachedStageOps = stageOps;
    cachedAuditLogs = auditLogs || [];
    cachedRestrictions = restrictions || null;
    cachedTeamLeaders = teamLeaders || [];
    cachedCategories = categories || [];
    cachedTeamStudents = teamStudents || [];
    cachedTeamGroups = teamGroups || [];
    cachedTeamAssignments = teamAssignments || [];
    cachedJudgeTokens = judgeTokens || [];
    cachedJudgeProgrammeAssignments = judgeProgrammeLinks || [];
    cachedJudgmentEntries = judgmentEntries || [];
    cachedProgrammeConfigs = (progConfigs && typeof progConfigs === 'object' && !Array.isArray(progConfigs)) ? progConfigs : {};
    cachedScoringCriteria = scoringCriteria || [];
    cachedNormalizedEvaluations = normalizedEvals || [];
    cachedResultApprovals = resultApprovals || [];
    cachedHasCloudAdminSession = Boolean(hasCloudSession);
    window.festivalCategories = cachedCategories;

    populateCategoryDropdowns();
    populateEventDayDropdown();
    populateJudgmentFestDropdowns();
    renderCategoriesManager();
    renderCategoriesSettingsPreview();
    renderFestDatesManager();
    renderRankPointsSettings();
    renderProgrammeLimitsSettings();
    updateAdminLiveDateBadges();

    if (db.isLive() && typeof db.syncLocalJudgeTokensToCloud === 'function') {
      db.syncLocalJudgeTokensToCloud().then(async (tokRes) => {
        const entryRes = typeof db.syncLocalJudgmentEntriesToCloud === 'function'
          ? await db.syncLocalJudgmentEntriesToCloud()
          : { synced: 0 };
        if ((tokRes && tokRes.synced > 0) || (entryRes && entryRes.synced > 0)) {
          refreshJudgmentsDataOnly();
        }
      }).catch(() => {});
    }
    initJudgmentsRealtimeSync();

    // Auto-sync any local-only team leaders to Supabase once cloud tables are available
    if (db.isLive() && typeof db.syncLocalTeamLeadersToCloud === 'function') {
      db.syncLocalTeamLeadersToCloud().then((res) => {
        if (res && res.synced > 0) {
          db.getTeamLeaders().then((refreshed) => {
            cachedTeamLeaders = refreshed || [];
            if (currentTab === 'teamleaders') renderTeamLeadersTab();
          });
        }
      }).catch(() => {});
    }

    // Render active tab immediately for snappy responsiveness
    renderCurrentTab();

    // Render background tabs in non-blocking idle tasks so UI stays silky smooth
    setTimeout(() => {
      if (currentTab !== 'overview') renderOverview();
      if (currentTab !== 'events') renderEventsTab();
      if (currentTab !== 'registrations') renderRegistrationsTab();
      if (currentTab !== 'announcements') renderAnnouncementsTab();
      if (currentTab !== 'checkin') renderCheckInTab();
      if (currentTab !== 'scoring') renderWinnersTab();
      if (currentTab !== 'teamleaders') renderTeamLeadersTab();
      if (currentTab !== 'judgments') renderJudgmentsTab();
      initLucide();
    }, 100);
  } catch (err) {
    console.error('Failed to load dashboard data:', err);
    showToast('Failed to load live data. Retrying with local cache.', 'error');
  }
}

// ==============================================================================
// 4. TAB 1: OVERVIEW & MASTER SWITCHES
// ==============================================================================

function renderOverview() {
  if (!cachedSettings) return;

  // Sync Emergency Switches
  const swReg = document.getElementById('switch-registrations');
  const swTicker = document.getElementById('switch-ticker');
  const swMaint = document.getElementById('switch-maintenance');

  if (swReg) swReg.checked = cachedSettings.registrations_open;
  if (swTicker) swTicker.checked = cachedSettings.live_ticker_enabled;
  if (swMaint) swMaint.checked = cachedSettings.maintenance_mode;

  updateSwitchLabels();
  updateAdminLiveDateBadges();

  // Calculate unified metrics without double-counting team students assigned to programmes (ALM-TL-*)
  const directRegs = (cachedRegistrations || []).filter((r) => !String(r.ticket_code || '').startsWith('ALM-TL-'));
  const totalRegs = directRegs.length;
  const studentsList = Array.isArray(cachedTeamStudents) ? cachedTeamStudents : [];
  const leadersList = Array.isArray(cachedTeamLeaders) ? cachedTeamLeaders : [];
  const groupsList = Array.isArray(cachedTeamGroups) ? cachedTeamGroups : [];

  const totalTeamStudents = studentsList.length;
  const regCheckedIn = directRegs.filter((r) => r.checked_in).length;
  const stuCheckedIn = studentsList.filter((s) => s.checked_in).length;
  const checkedInCount = regCheckedIn + stuCheckedIn;
  const totalEntries = totalRegs + totalTeamStudents;
  const pendingCheckInCount = Math.max(0, totalEntries - checkedInCount);

  // Calculate institutions and teams across both registrations and team delegations
  const institutionsSet = new Set([
    ...(cachedRegistrations || []).map((r) => (r.college_name || r.institution || '').trim().toLowerCase()).filter(Boolean),
    ...leadersList.map((l) => (l.institution_name || l.team_name || '').trim().toLowerCase()).filter(Boolean),
  ]);
  const totalInstitutions = institutionsSet.size;

  const teamKeys = new Set([
    ...leadersList.map((l) => (l.institution_name || l.team_name || l.id || '').trim().toLowerCase()).filter(Boolean),
    ...groupsList.map((g) => (g.group_name || '').trim().toLowerCase()).filter(Boolean),
    ...(cachedRegistrations || []).map((r) => (r.team_name || '').trim().toLowerCase()).filter(Boolean),
  ]);
  const totalTeams = teamKeys.size;

  const elRegs = document.getElementById('stat-total-regs');
  if (elRegs) elRegs.textContent = totalEntries.toLocaleString();

  const regParticipants = directRegs.reduce((count, registration) => {
    const members = Array.isArray(registration.team_members) ? registration.team_members.length : 1;
    return count + Math.max(members, 1);
  }, 0);
  const totalParticipants = totalTeamStudents + regParticipants;
  const elParts = document.getElementById('stat-total-participants');
  if (elParts) elParts.textContent = totalParticipants.toLocaleString();

  const elProgs = document.getElementById('stat-total-programmes');
  if (elProgs) elProgs.textContent = cachedEvents.length.toString();

  const elInstitutions = document.getElementById('stat-total-institutions');
  if (elInstitutions) elInstitutions.textContent = totalInstitutions.toLocaleString();

  const elTeams = document.getElementById('stat-total-teams');
  if (elTeams) elTeams.textContent = totalTeams.toLocaleString();

  const elChecked = document.getElementById('stat-checkedin-count');
  if (elChecked) elChecked.textContent = checkedInCount.toLocaleString();

  // Real Gate Admission Ratio Meter on Overview Focal Card
  const admissionPct = totalEntries > 0 ? Math.min(100, Math.round((checkedInCount / totalEntries) * 100)) : 0;
  const elAdmitPct = document.getElementById('overview-admission-progress-pct');
  const elAdmitBar = document.getElementById('overview-admission-progress-bar');
  if (elAdmitPct) elAdmitPct.textContent = `${admissionPct}% Admitted`;
  if (elAdmitBar) elAdmitBar.style.width = `${admissionPct}%`;

  // Pending Admission Badge in Sidebar
  const badge = document.getElementById('badge-pending-count');
  if (badge) {
    badge.textContent = pendingCheckInCount;
    badge.style.display = pendingCheckInCount > 0 ? 'inline-block' : 'none';
  }

  // Render Capacity Bars, Overview Programmes & Telemetry
  renderCapacityGauges();
  renderOverviewProgrammes();
  renderOverviewTelemetry();
  syncScoringPipelineStrip();
}

/**
 * Compute and mirror unified scoring pipeline counts across Overview, Scoring Desk, and Judgments KPIs.
 */
function syncScoringPipelineStrip() {
  if (typeof computeScoringAnalytics !== 'function') return null;
  const analytics = computeScoringAnalytics({
    events: cachedEvents,
    registrations: cachedRegistrations,
    teamAssignments: cachedTeamAssignments,
    evaluations: cachedNormalizedEvaluations,
    judgeTokens: cachedJudgeTokens,
    judgeAssignments: cachedJudgeTokens,
    approvals: cachedResultApprovals,
  });
  const s = analytics?.summary || {};
  const publishedWinnerProgIds = new Set(
    (cachedWinners || [])
      .filter((w) => w && w.published !== false && w.winner_name && String(w.winner_name).trim().length > 0)
      .map((w) => w.event_id)
      .filter(Boolean)
  );
  const totalProgsCount = Number(s.totalProgrammes ?? cachedEvents.length ?? 0);
  const resultsShownCount = Math.max(Number(s.publishedResults || 0), publishedWinnerProgIds.size);
  const resultsPendingCount = Math.max(0, totalProgsCount - resultsShownCount);

  const setVals = {
    'sc-kpi-programmes': totalProgsCount,
    'sc-kpi-judges': s.totalAssignedJudges,
    'sc-kpi-pending': resultsPendingCount,
    'sc-kpi-drafts': s.draftsInProgress,
    'sc-kpi-submitted': s.submittedEvaluations,
    'sc-kpi-approved': s.approvedResults,
    'sc-kpi-published': resultsShownCount,
    'ov-sc-programmes': totalProgsCount,
    'ov-sc-pending': resultsPendingCount,
    'ov-sc-drafts': s.draftsInProgress,
    'ov-sc-submitted': s.submittedEvaluations,
    'ov-sc-approved': s.approvedResults,
    'ov-sc-published': resultsShownCount,
    'sc-center-pending': resultsPendingCount,
    'sc-center-drafts': s.draftsInProgress,
    'sc-center-submitted': s.submittedEvaluations,
    'sc-center-approved': s.approvedResults,
    'sc-center-published': resultsShownCount,
  };
  Object.entries(setVals).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val ?? 0);
  });
  return analytics;
}

function renderOverviewTelemetry() {
  const container = document.getElementById('overview-telemetry-stream');
  if (!container) return;

  const leaderMap = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const studentsList = Array.isArray(cachedTeamStudents) ? cachedTeamStudents : [];
  const checkedInRegs = (cachedRegistrations || []).filter((r) => r.checked_in);
  const checkedInStudents = studentsList.filter((s) => s.checked_in);

  const combinedCheckedIn = [
    ...checkedInRegs.map((reg) => ({
      name: reg.leader_name || 'Attendee',
      code: reg.ticket_code || '---',
      place: reg.college_name || 'Registration',
      role: reg.team_name ? 'TEAM DELEGATE' : 'ATTENDEE',
      ts: reg.checked_in_at || reg.created_at || '',
    })),
    ...checkedInStudents.map((stu) => {
      const leader = leaderMap.get(stu.team_leader_id);
      return {
        name: stu.student_name || 'Student',
        code: stu.chest_number || stu.student_code || 'TEAM',
        place: leader?.institution_name || leader?.team_name || 'Team',
        role: 'TEAM STUDENT',
        ts: stu.checked_in_at || stu.created_at || '',
      };
    }),
  ].sort((a, b) => new Date(b.ts || 0) - new Date(a.ts || 0));

  if (combinedCheckedIn.length === 0) {
    container.innerHTML = `
      <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500 font-medium h-full flex items-center justify-center">
        No attendees checked in yet today.
      </div>
    `;
  } else {
    container.innerHTML = combinedCheckedIn
      .slice(0, 5)
      .map((entry) => {
        const initials = (entry.name || 'A')
          .split(' ')
          .map((n) => n[0])
          .slice(0, 2)
          .join('')
          .toUpperCase();
        return `
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <div class="w-8 h-8 rounded-full bg-[#7F011F]/10 text-[#7F011F] border border-[#7F011F]/20 flex items-center justify-center font-bold text-[11px] flex-shrink-0">
                ${escapeHtml(initials)}
              </div>
              <div class="flex flex-col min-w-0">
                <span class="font-label-lg text-[13px] text-slate-900 truncate font-semibold">${escapeHtml(entry.name)}</span>
                <span class="font-label-sm text-[11px] text-slate-500 truncate">${escapeHtml(entry.code)} • ${escapeHtml(entry.place)}</span>
              </div>
            </div>
            <div class="flex flex-col items-end flex-shrink-0">
              <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">${escapeHtml(entry.role)}</span>
              <span class="font-label-sm text-[10px] text-emerald-700 font-semibold mt-0.5">Checked In</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Update Ingress representation summary
  const ingressSummary = document.getElementById('ingress-summary-stat');
  const ingressBars = document.getElementById('ingress-bars-container');
  const totalAllEntries = (cachedRegistrations || []).length + studentsList.length;
  if (ingressSummary) {
    ingressSummary.textContent = `${combinedCheckedIn.length} / ${totalAllEntries} Checked In`;
  }
  if (ingressBars) {
    if (totalAllEntries === 0) {
      ingressBars.innerHTML = '<div class="text-center text-xs text-slate-400 py-4 font-medium">Awaiting arrivals.</div>';
    } else {
      const colleges = {};
      (cachedRegistrations || []).forEach((r) => {
        const col = r.college_name || 'General Attendees';
        if (!colleges[col]) colleges[col] = { total: 0, checked: 0 };
        colleges[col].total++;
        if (r.checked_in) colleges[col].checked++;
      });
      studentsList.forEach((s) => {
        const leader = leaderMap.get(s.team_leader_id);
        const col = leader?.institution_name || leader?.team_name || 'Team';
        if (!colleges[col]) colleges[col] = { total: 0, checked: 0 };
        colleges[col].total++;
        if (s.checked_in) colleges[col].checked++;
      });

      ingressBars.innerHTML = Object.entries(colleges)
        .slice(0, 4)
        .map(([colName, data]) => {
          const pct = Math.round((data.checked / data.total) * 100);
          return `
            <div class="pt-1">
              <div class="flex items-center justify-between text-xs mb-1">
                <span class="text-slate-600 font-medium truncate max-w-[180px]">${escapeHtml(colName)}</span>
                <span class="text-slate-900 font-bold">${pct}% (${data.checked}/${data.total})</span>
              </div>
              <div class="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
                <div class="bg-[#7F011F] h-full transition-all duration-300" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }
}

let currentOverviewCategory = 'all';
let currentOverviewDay = 'all';

function syncOverviewCategoryChips() {
  const wrap = document.getElementById('overview-category-chips');
  if (!wrap) return;

  const seen = new Map();
  (cachedCategories || []).forEach((c) => {
    const name = String(c?.name || '').trim();
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  });
  (cachedEvents || []).forEach((e) => {
    const name = String(e?.category || '').trim();
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  });

  const cats = Array.from(seen.values());
  if (currentOverviewCategory !== 'all' && !seen.has(currentOverviewCategory.toLowerCase())) {
    currentOverviewCategory = 'all';
  }

  const activeCls = 'px-3 py-1 rounded-md bg-[#7F011F] text-white text-xs font-semibold transition-colors cursor-pointer';
  const idleCls = 'px-3 py-1 rounded-md bg-transparent hover:bg-white text-slate-600 text-xs font-medium transition-colors cursor-pointer';

  wrap.innerHTML = [
    `<button type="button" class="${currentOverviewCategory === 'all' ? activeCls : idleCls}" onclick="window.filterOverviewSchedule('all', this)">All</button>`,
    ...cats.map((cat) => {
      const isAct = currentOverviewCategory.toLowerCase() === cat.toLowerCase();
      return `<button type="button" class="${isAct ? activeCls : idleCls}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
    }),
  ].join('');

  wrap.querySelectorAll('button[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => window.filterOverviewSchedule(btn.getAttribute('data-cat') || 'all', btn));
  });
}

function renderOverviewProgrammes() {
  syncOverviewCategoryChips();
  const tbody = document.getElementById('overview-programmes-table-body');
  if (!tbody) return;

  let list = cachedEvents;
  if (currentOverviewCategory && currentOverviewCategory !== 'all') {
    const fLower = currentOverviewCategory.trim().toLowerCase();
    list = list.filter(
      (e) => e.category && e.category.trim().toLowerCase() === fLower
    );
  }

  if (currentOverviewDay && currentOverviewDay !== 'all') {
    const dayNum = Number(currentOverviewDay);
    list = list.filter((e) => Number(e.day_number) === dayNum);
  }

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-slate-500 font-medium">No programmes scheduled for this track.</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((evt) => {
      const regCount = cachedRegistrations.filter((r) => r.event_id === evt.id).length;
      const cap = evt.max_capacity || 40;
      const pct = Math.min(100, Math.round((regCount / cap) * 100));

      let statusBadge = '';
      if (evt.status === 'open') {
        statusBadge = '<span class="px-2.5 py-1 rounded-full bg-[#7F011F]/10 text-[#7F011F] border border-[#7F011F]/20 font-label-sm text-xs font-bold inline-flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-[#7F011F] animate-pulse"></span>In Progress</span>';
      } else if (evt.status === 'closing_soon') {
        statusBadge = '<span class="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-label-sm text-xs font-bold">Closing Soon</span>';
      } else if (evt.status === 'full') {
        statusBadge = '<span class="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-label-sm text-xs font-bold">Capacity Full</span>';
      } else {
        statusBadge = '<span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-label-sm text-xs font-semibold">Scheduled</span>';
      }

      return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-3 whitespace-nowrap">
          <div class="flex flex-col">
            <span class="font-headline-sm text-xs font-bold text-[#7F011F]">${escapeHtml(evt.time_slot || '20:00 - 22:00')}</span>
            <span class="text-[11px] text-slate-500 font-medium">Day ${evt.day_number || 1} • ${escapeHtml(evt.category)}</span>
          </div>
        </td>
        <td class="py-3 px-3">
          <div class="flex items-center gap-2">
            <div class="w-2 h-2 rounded-full shrink-0 ${evt.status === 'open' ? 'bg-[#7F011F] animate-pulse' : 'bg-slate-300'}"></div>
            <div class="min-w-0">
              <span class="font-label-lg text-[13px] font-bold text-slate-900 block leading-snug">${escapeHtml(evt.title)}</span>
              <span class="text-[11px] text-slate-500 truncate max-w-[180px] block">${escapeHtml(evt.rules || 'Official competition track')}</span>
            </div>
          </div>
        </td>
        <td class="py-3 px-3 whitespace-nowrap">
          <span class="inline-flex items-center gap-1 text-[11px] text-slate-800 font-medium">
            <span class="material-symbols-outlined text-[15px] text-[#7F011F]">theater_comedy</span>
            <span class="truncate max-w-[140px]">${escapeHtml(evt.venue || 'Main Stage')}</span>
          </span>
        </td>
        <td class="py-3 px-3 whitespace-nowrap">
          <span class="text-[11px] text-slate-600 font-medium">${escapeHtml(evt.category)} • Min ${evt.team_size_min || 1}</span>
        </td>
        <td class="py-3 px-3 whitespace-nowrap">
          ${statusBadge}
        </td>
        <td class="py-3 px-3 whitespace-nowrap">
          <div class="flex flex-col gap-1 w-24">
            <div class="flex justify-between text-[11px] tabular-nums">
              <span class="text-slate-900 font-semibold">${regCount}/${cap}</span>
              <span class="text-[#7F011F] font-bold">${pct}%</span>
            </div>
            <div class="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
              <div class="bg-gradient-to-r from-[#A72A47] to-[#7F011F] h-full rounded-full" style="width: ${pct}%;"></div>
            </div>
          </div>
        </td>
        <td class="py-3 px-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 flex items-center justify-center transition-colors cursor-pointer" title="Edit Programme" onclick="window.openEditEventModal('${evt.id}')">
              <span class="material-symbols-outlined text-[16px]">edit</span>
            </button>
            <button class="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 flex items-center justify-center transition-colors cursor-pointer" title="View Details" onclick="window.switchTab('events')">
              <span class="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');
}

window.filterOverviewSchedule = function (cat, btn) {
  currentOverviewCategory = cat;
  document.querySelectorAll('#tab-overview button[onclick^="window.filterOverviewSchedule"]').forEach((b) => {
    b.className = 'px-3 py-1.5 rounded-lg bg-transparent hover:bg-white text-slate-600 font-label-sm text-xs font-medium transition-colors';
  });
  if (btn) {
    btn.className = 'px-3 py-1.5 rounded-lg bg-[#7F011F] text-white font-label-sm text-xs font-semibold shadow-xs transition-colors';
  }
  renderOverviewProgrammes();
};

window.filterOverviewByDay = function (day, btn) {
  currentOverviewDay = day;
  document.querySelectorAll('#tab-overview button[onclick^="window.filterOverviewByDay"]').forEach((b) => {
    b.className = 'px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-label-sm text-xs transition-colors';
  });
  if (btn) {
    btn.className = 'px-3 py-1.5 rounded-lg bg-[#7F011F] text-white font-label-sm text-xs font-bold shadow-xs transition-colors';
  }
  const countLabel = document.getElementById('overview-schedule-count');
  if (countLabel) {
    countLabel.textContent = day === 'all'
      ? 'Showing all curated festival programmes across active hall spaces'
      : `Showing curated programmes scheduled for Day ${day}`;
  }
  renderOverviewProgrammes();
};

function updateSwitchLabels() {
  const swReg = document.getElementById('switch-registrations');
  const swTicker = document.getElementById('switch-ticker');
  const swMaint = document.getElementById('switch-maintenance');

  const lblReg = document.getElementById('label-reg-status');
  const lblTicker = document.getElementById('label-ticker-status');
  const lblMaint = document.getElementById('label-maint-status');

  if (lblReg && swReg) {
    lblReg.textContent = swReg.checked ? 'Accepting registrations' : 'Registrations paused globally';
    lblReg.style.color = swReg.checked ? 'var(--status-verified)' : 'var(--fest-red)';
  }
  if (lblTicker && swTicker) {
    lblTicker.textContent = swTicker.checked ? 'Ticker active on front page' : 'Ticker hidden on front page';
  }
  if (lblMaint && swMaint) {
    lblMaint.textContent = swMaint.checked ? 'Front page in Maintenance Mode (Active)' : 'Site operates normally';
    lblMaint.style.color = swMaint.checked ? 'var(--fest-red)' : 'var(--text-muted)';
  }
}

function setupEmergencySwitches() {
  const swReg = document.getElementById('switch-registrations');
  const swTicker = document.getElementById('switch-ticker');
  const swMaint = document.getElementById('switch-maintenance');

  const saveSwitch = async (toggle, setting, enabledMessage, disabledMessage) => {
    const previousValue = Boolean(cachedSettings?.[setting]);
    const nextValue = toggle.checked;
    updateSwitchLabels();
  updateAdminLiveDateBadges();

    try {
      cachedSettings = await db.updateSettings({ [setting]: nextValue });
      showToast(nextValue ? enabledMessage : disabledMessage, setting === 'maintenance_mode' && nextValue ? 'warning' : 'info');
    } catch (err) {
      toggle.checked = previousValue;
      updateSwitchLabels();
  updateAdminLiveDateBadges();
      showToast('Failed to save setting: ' + err.message, 'error');
    }
  };

  if (swReg) {
    swReg.addEventListener('change', () => {
      saveSwitch(swReg, 'registrations_open', 'Registrations OPENED globally', 'Registrations PAUSED globally');
    });
  }

  if (swTicker) {
    swTicker.addEventListener('change', () => {
      saveSwitch(swTicker, 'live_ticker_enabled', 'Announcement ticker activated', 'Announcement ticker silenced');
    });
  }

  if (swMaint) {
    swMaint.addEventListener('change', () => {
      saveSwitch(swMaint, 'maintenance_mode', 'Site set to MAINTENANCE mode', 'Site returned to LIVE mode');
    });
  }
}

function renderCapacityGauges() {
  const container = document.getElementById('capacity-bars-container');
  if (!container) return;

  if (cachedEvents.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted);">No events created yet.</p>';
    return;
  }

  container.innerHTML = cachedEvents
    .map((evt) => {
      const registeredCount = cachedRegistrations.filter((r) => r.event_id === evt.id).length;
      const cap = evt.max_capacity || 50;
      const pct = Math.min(100, Math.round((registeredCount / cap) * 100));

      return `
      <div class="capacity-item">
        <div class="capacity-header">
          <span>${escapeHtml(evt.title)} (${escapeHtml(evt.category)})</span>
          <span><strong>${registeredCount}</strong> / ${cap} slots (${pct}%)</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${pct}%;"></div>
        </div>
      </div>
    `;
    })
    .join('');
}

// ==============================================================================
// 5. TAB 2: SITE & ANNOUNCEMENTS
// ==============================================================================

function renderAnnouncementsTab() {
  if (cachedSettings) {
    const phoneInput = document.getElementById('setting-phone');
    const tickerInput = document.getElementById('setting-ticker');

    if (phoneInput) phoneInput.value = cachedSettings.support_phone || '';
    if (tickerInput) tickerInput.value = cachedSettings.live_ticker_text || '';

    // Main Stage Video Settings
    const videoUrl = document.getElementById('setting-video-url');
    const videoHeading = document.getElementById('setting-video-heading');
    const videoTitle = document.getElementById('setting-video-title');
    const videoDesc = document.getElementById('setting-video-description');
    const videoVenue = document.getElementById('setting-video-venue');
    const videoPoster = document.getElementById('setting-video-poster');
    const videoLive = document.getElementById('setting-video-live');
    const videoViewers = document.getElementById('setting-video-viewers');
    const videoDuration = document.getElementById('setting-video-duration');

    if (videoUrl) videoUrl.value = cachedSettings.video_url || '';
    if (videoHeading) videoHeading.value = cachedSettings.video_heading || 'Main Stage Broadcast';
    if (videoTitle) videoTitle.value = cachedSettings.video_title || '';
    if (videoDesc) videoDesc.value = cachedSettings.video_description || '';
    if (videoVenue) videoVenue.value = cachedSettings.video_venue || '';
    if (videoPoster) {
      const pVal = cachedSettings.video_poster_url || '';
      videoPoster.value = (pVal.includes('AB6AXuBI4u7wM1') || pVal.includes('googleusercontent.com/aida-public')) ? 'video-poster.jpg' : pVal;
    }
    if (videoLive) videoLive.checked = cachedSettings.video_is_live !== false;
    if (videoViewers) videoViewers.value = cachedSettings.video_viewer_count || '';
    if (videoDuration) videoDuration.value = cachedSettings.video_duration_note || '';

    updateVideoPreview();

    const syncNote = document.getElementById('admin-video-dates-sync-note');
    if (syncNote) {
      const liveState = evaluateFestLiveStatus(cachedSettings.fest_dates);
      if (!liveState.configured) {
        syncNote.textContent = 'No festival dates configured in Settings — manual toggle controls LIVE status.';
        syncNote.className = 'text-[11px] text-slate-500 pl-6';
      } else if (liveState.isLive) {
        syncNote.textContent = `Active festival schedule is LIVE (${liveState.activeDay.shortDate} • Day ${liveState.activeDay.day_number}). Public page shows LIVE when checked.`;
        syncNote.className = 'text-[11px] text-emerald-700 font-semibold pl-6';
      } else {
        syncNote.textContent = `Schedule status is ${liveState.bannerText} — public page shows "${liveState.shortBadge}" until an active festival date begins.`;
        syncNote.className = 'text-[11px] text-amber-700 font-semibold pl-6';
      }
    }
  }

  const tbody = document.getElementById('announcements-table-body');
  if (!tbody) return;

  if (cachedAnnouncements.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 24px;">No announcements posted yet.</td></tr>';
    return;
  }

  tbody.innerHTML = cachedAnnouncements
    .map((anc) => {
      return `
      <tr>
        <td><strong>${escapeHtml(anc.title)}</strong></td>
        <td style="max-width: 380px;">${escapeHtml(anc.message)}</td>
        <td>
          <span class="badge" style="background: ${anc.is_urgent ? '#FEE2E2' : '#E0E7FF'}; color: ${anc.is_urgent ? '#B91C1C' : '#4338CA'};">
            ${anc.is_urgent ? 'Urgent' : 'General'}
          </span>
        </td>
        <td>
          <span class="badge ${anc.is_active ? 'verified' : 'rejected'}">
            ${anc.is_active ? 'Active' : 'Inactive'}
          </span>
        </td>
        <td style="text-align: right;">
          <div class="action-btn-group" style="justify-content: flex-end;">
            <button class="btn-icon" title="Toggle active status" onclick="window.toggleAnnouncementActive('${anc.id}')">
              <i data-lucide="${anc.is_active ? 'eye-off' : 'eye'}" style="width: 16px; height: 16px;"></i>
            </button>
            <button class="btn-icon reject" title="Delete announcement" onclick="window.deleteAnnouncement('${anc.id}')">
              <i data-lucide="trash-2" style="width: 16px; height: 16px;"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  initLucide();
}

async function handleSettingsSubmit(e) {
  e.preventDefault();
  const support_phone = document.getElementById('setting-phone').value.trim();
  const live_ticker_text = document.getElementById('setting-ticker').value.trim();

  try {
    cachedSettings = await db.updateSettings({ support_phone, live_ticker_text });
    showToast('Festival settings & live ticker updated successfully', 'success');
  } catch (err) {
    showToast('Failed to update settings: ' + err.message, 'error');
  }
}

// Universal Video Stream Embed Helper (Google Drive, YouTube, Vimeo, MP4)
function getEmbedUrl(rawUrl) {
  if (!rawUrl) return null;
  const url = rawUrl.trim();

  // 1. Google Drive Links (view, preview, sharing, open?id=, uc?id=)
  const driveMatch = url.match(/(?:drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|uc\?export=download&id=)|docs\.google\.com\/file\/d\/)([\w-]+)/i);
  if (driveMatch && driveMatch[1]) {
    const fileId = driveMatch[1];
    return {
      type: 'drive',
      fileId: fileId,
      src: `https://drive.google.com/file/d/${fileId}/preview`,
    };
  }

  // 2. YouTube Links (watch, youtu.be, embed, live, shorts)
  const ytMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|live\/|shorts\/))([\w-]{11})/i);
  if (ytMatch && ytMatch[1]) {
    return {
      type: 'youtube',
      src: `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&rel=0&modestbranding=1`,
    };
  }

  // 3. Vimeo Links
  const vimeoMatch = url.match(/vimeo\.com\/(\d+)/i);
  if (vimeoMatch && vimeoMatch[1]) {
    return {
      type: 'vimeo',
      src: `https://player.vimeo.com/video/${vimeoMatch[1]}?autoplay=1`,
    };
  }

  // 4. Direct video formats
  if (url.match(/\.(mp4|webm|ogg|mov|m4v)(\?.*)?$/i) || url.includes('.m3u8')) {
    return {
      type: 'video',
      src: url,
    };
  }

  // 5. General HTTP / HTTPS iframe
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return {
      type: 'iframe',
      src: url,
    };
  }

  return null;
}

function renderClickToPreviewVideo(containerEl, embed, rawUrl) {
  if (!containerEl) return;
  if (!embed) {
    containerEl.innerHTML = `
      <div class="text-center p-4 text-slate-500 text-xs flex flex-col items-center gap-1.5">
        <span class="material-symbols-outlined text-[32px] text-slate-600">smart_display</span>
        <span>Paste a Google Drive or YouTube link above to stream live preview</span>
      </div>
    `;
    return;
  }

  containerEl.innerHTML = `
    <div class="w-full aspect-video rounded-xl bg-slate-900/95 border border-slate-700 flex flex-col items-center justify-center p-4 text-center gap-2.5">
      <div class="w-12 h-12 rounded-full bg-red-600/90 text-white flex items-center justify-center shadow-lg">
        <span class="material-symbols-outlined text-[26px]">play_arrow</span>
      </div>
      <div class="text-xs font-bold text-white max-w-full truncate px-2">${escapeHtml(rawUrl)}</div>
      <button type="button" class="btn-mount-video-preview px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold transition-all cursor-pointer">
        Load Interactive Stream Preview (${escapeHtml(embed.type)})
      </button>
    </div>
  `;

  containerEl.querySelector('.btn-mount-video-preview')?.addEventListener('click', () => {
    if (embed.type === 'video') {
      containerEl.innerHTML = `<video class="w-full h-full aspect-video rounded-xl object-cover" src="${escapeHtml(embed.src)}" controls playsinline></video>`;
    } else {
      containerEl.innerHTML = `<iframe class="w-full h-full aspect-video rounded-xl" src="${escapeHtml(embed.src)}" title="Broadcast Live Preview" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen" allowfullscreen></iframe>`;
    }
  });
}

function updateVideoPreview() {
  const pTitle = document.getElementById('preview-video-title');
  const pDesc = document.getElementById('preview-video-desc');
  const pVenue = document.getElementById('preview-video-venue');
  const pStatus = document.getElementById('preview-video-status');
  const pViewers = document.getElementById('preview-video-viewers');
  const pDuration = document.getElementById('preview-video-duration');
  const pPlayer = document.getElementById('admin-settings-video-preview-player');

  const titleVal = document.getElementById('setting-video-title')?.value || cachedSettings?.video_title || 'Main Stage Broadcast';
  const descVal = document.getElementById('setting-video-description')?.value || cachedSettings?.video_description || '';
  const venueVal = document.getElementById('setting-video-venue')?.value || cachedSettings?.video_venue || 'Main Stage';
  const isLive = document.getElementById('setting-video-live')?.checked ?? true;
  const viewersVal = document.getElementById('setting-video-viewers')?.value ?? cachedSettings?.video_viewer_count ?? '';
  const durationVal = document.getElementById('setting-video-duration')?.value ?? cachedSettings?.video_duration_note ?? '';
  const videoUrlVal = document.getElementById('setting-video-url')?.value.trim() || cachedSettings?.video_url || '';

  if (pTitle) pTitle.textContent = titleVal;
  if (pDesc) pDesc.textContent = descVal;
  if (pVenue) pVenue.textContent = venueVal.toUpperCase();
  if (pStatus) {
    pStatus.textContent = isLive ? 'LIVE' : 'OFFLINE';
    pStatus.className = `px-2 py-0.5 rounded-full ${isLive ? 'bg-red-600' : 'bg-slate-600'} text-white font-bold text-[10px]`;
  }
  if (pViewers) pViewers.innerHTML = viewersVal ? `<span class="material-symbols-outlined text-[14px] text-amber-500">visibility</span><span>${escapeHtml(viewersVal)}</span>` : '';
  if (pDuration) pDuration.innerHTML = durationVal ? `<span class="material-symbols-outlined text-[14px] text-amber-500">schedule</span><span>${escapeHtml(durationVal)}</span>` : '';

  // Live click-to-preview rendering in settings card (avoids background autoplay iframe errors)
  if (pPlayer) {
    renderClickToPreviewVideo(pPlayer, getEmbedUrl(videoUrlVal), videoUrlVal);
  }
}

async function handleVideoStreamSubmit(e) {
  e.preventDefault();
  const video_url = document.getElementById('setting-video-url').value.trim();
  const video_heading = document.getElementById('setting-video-heading').value.trim();
  const video_title = document.getElementById('setting-video-title').value.trim();
  const video_description = document.getElementById('setting-video-description').value.trim();
  const video_venue = document.getElementById('setting-video-venue').value.trim();
  const video_poster_url = document.getElementById('setting-video-poster').value.trim();
  const video_is_live = document.getElementById('setting-video-live').checked;
  const video_viewer_count = document.getElementById('setting-video-viewers').value.trim();
  const video_duration_note = document.getElementById('setting-video-duration').value.trim();

  const btn = document.getElementById('btn-save-video');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-[18px]">sync</span><span>Saving...</span>';
  }

  try {
    cachedSettings = await db.updateSettings({
      video_url,
      video_heading,
      video_title,
      video_description,
      video_venue,
      video_poster_url,
      video_is_live,
      video_viewer_count,
      video_duration_note,
    });
    showToast('Main stage video section updated successfully!', 'success');
    renderAnnouncementsTab();
    renderOverview();
  } catch (err) {
    showToast('Failed to update video section: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined text-[18px]">save</span><span>Save Video Section Settings</span>';
    }
  }
}

async function handleAnnouncementSubmit(e) {
  e.preventDefault();
  const title = document.getElementById('anc-title').value.trim();
  const message = document.getElementById('anc-message').value.trim();
  const is_urgent = document.getElementById('anc-urgent').checked;

  try {
    await db.saveAnnouncement({ title, message, is_urgent, is_active: true });
    e.target.reset();
    cachedAnnouncements = await db.getAnnouncements();
    renderAnnouncementsTab();
    showToast('New broadcast announcement published', 'success');
  } catch (err) {
    showToast('Failed to publish announcement: ' + err.message, 'error');
  }
}

window.toggleAnnouncementActive = async function (id) {
  const item = cachedAnnouncements.find((a) => a.id === id);
  if (!item) return;
  const previousValue = item.is_active;
  item.is_active = !item.is_active;
  try {
    await db.saveAnnouncement(item);
    cachedAnnouncements = await db.getAnnouncements();
    renderAnnouncementsTab();
    showToast(`Announcement ${item.is_active ? 'activated' : 'deactivated'}`, 'info');
  } catch (err) {
    item.is_active = previousValue;
    renderAnnouncementsTab();
    showToast('Failed to update announcement: ' + err.message, 'error');
  }
};

window.deleteAnnouncement = async function (id) {
  if (!confirm('Are you sure you want to remove this announcement?')) return;
  try {
    await db.deleteAnnouncement(id);
    cachedAnnouncements = await db.getAnnouncements();
    renderAnnouncementsTab();
    showToast('Announcement removed', 'info');
  } catch (err) {
    showToast('Failed to delete announcement: ' + err.message, 'error');
  }
};

// ==============================================================================
// 6. TAB 3: EVENTS & SCHEDULE MANAGER
// ==============================================================================

// Programme Code Generator helper
function generateProgrammeCode(category = 'Senior') {
  const catRaw = (category || 'Senior').trim();
  const cat = catRaw.toUpperCase();
  let prefix = 'PRG-GEN';

  // Check dynamic categories list first
  if (window.festivalCategories && Array.isArray(window.festivalCategories)) {
    const matched = window.festivalCategories.find(c => c.name.toLowerCase() === catRaw.toLowerCase());
    if (matched && matched.code) {
      prefix = `PRG-${matched.code.toUpperCase()}`;
    }
  }

  if (prefix === 'PRG-GEN') {
    if (cat.includes('SENIOR') || cat.includes('SNR')) prefix = 'PRG-SNR';
    else if (cat.includes('SUB')) prefix = 'PRG-SBJ';
    else if (cat.includes('JUN') || cat.includes('JNR')) prefix = 'PRG-JNR';
    else if (cat.includes('KHADIMA') || cat.includes('KHD')) prefix = 'PRG-KHD';
    else if (cat.includes('AALIYA') || cat.includes('AAL')) prefix = 'PRG-AAL';
    else if (cat.includes('SANAWIYYA') || cat.includes('SNW')) prefix = 'PRG-SNW';
    else if (cat.includes('HIFZ') || cat.includes('QURAN')) prefix = 'PRG-HFZ';
    else if (cat.includes('ORA')) prefix = 'PRG-ORA';
    else if (cat.includes('ART')) prefix = 'PRG-ART';
    else if (cat.includes('LIT')) prefix = 'PRG-LIT';
    else if (cat.includes('MUS')) prefix = 'PRG-MUS';
    else prefix = `PRG-${cat.replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'GEN'}`;
  }

  // Find next sequential number for this prefix
  const existingCodes = (cachedEvents || [])
    .map(e => e.code || '')
    .filter(c => c.startsWith(prefix));
  
  let nextNum = 101;
  if (existingCodes.length > 0) {
    const nums = existingCodes.map(c => {
      const match = c.match(/(\d+)$/);
      return match ? parseInt(match[1], 10) : 0;
    }).filter(n => !isNaN(n) && n > 0);
    if (nums.length > 0) {
      nextNum = Math.max(...nums) + 1;
    } else {
      nextNum = 100 + existingCodes.length + 1;
    }
  }
  return `${prefix}-${String(nextNum).padStart(3, '0')}`;
}

function syncQuotaFieldsByParticipationMode(mode = 'individual', { preserveValues = false } = {}) {
  const minWrap = document.getElementById('evt-team-min-wrap');
  const maxWrap = document.getElementById('evt-team-max-wrap');
  const minEl = document.getElementById('evt-team-min');
  const maxEl = document.getElementById('evt-team-max');
  const maxInstLabel = document.getElementById('evt-max-inst-label');
  const maxInstHint = document.getElementById('evt-max-inst-hint');

  if (mode === 'individual') {
    minWrap?.classList.add('hidden');
    maxWrap?.classList.add('hidden');
    if (minEl) minEl.value = '1';
    if (maxEl) maxEl.value = '1';
    if (maxInstLabel) maxInstLabel.textContent = 'Max Participants / Team *';
    if (maxInstHint) maxInstHint.textContent = 'Students per delegation';
  } else if (mode === 'team') {
    minWrap?.classList.remove('hidden');
    maxWrap?.classList.remove('hidden');
    if (!preserveValues) {
      if (minEl && Number(minEl.value) <= 1) minEl.value = '2';
      if (maxEl && Number(maxEl.value) <= 1) maxEl.value = '5';
    }
    if (maxInstLabel) maxInstLabel.textContent = 'Max Squads / Team *';
    if (maxInstHint) maxInstHint.textContent = 'Squads per delegation';
  } else {
    minWrap?.classList.remove('hidden');
    maxWrap?.classList.remove('hidden');
    if (maxInstLabel) maxInstLabel.textContent = 'Max Entries / Inst *';
    if (maxInstHint) maxInstHint.textContent = 'Entries per delegation';
  }
}

window.openAddProgrammeModal = function () {
  const form = document.getElementById('form-event-editor');
  if (form) form.reset();
  
  // Ensure dropdowns are populated with configured categories and dates
  populateCategoryDropdowns();
  populateEventDayDropdown();

  const editId = document.getElementById('event-edit-id');
  if (editId) editId.value = '';

  const catVal = document.getElementById('evt-category')?.value || 'Senior';
  const codeEl = document.getElementById('evt-code');
  if (codeEl) codeEl.value = generateProgrammeCode(catVal);

  // Set defaults
  const partType = document.getElementById('evt-participation-type');
  if (partType) partType.value = 'individual';

  const teamMin = document.getElementById('evt-team-min');
  if (teamMin) teamMin.value = '1';

  const teamMax = document.getElementById('evt-team-max');
  if (teamMax) teamMax.value = '1';

  const maxInst = document.getElementById('evt-max-teams-per-inst');
  if (maxInst) maxInst.value = '1';
  if (typeof syncQuotaFieldsByParticipationMode === 'function') syncQuotaFieldsByParticipationMode('individual');

  const cap = document.getElementById('evt-capacity');
  if (cap) cap.value = '30';

  const dayEl = document.getElementById('evt-day');
  if (dayEl) {
    dayEl.value = '1';
    const configuredDay1 = getConfiguredFestDates().find((d) => Number(d.day_number) === 1);
    const dateEl = document.getElementById('evt-date');
    if (dateEl && configuredDay1) dateEl.value = configuredDay1.date;
    const pill = document.getElementById('schedule-preview-pill');
    if (pill) pill.textContent = configuredDay1 ? `Day 1 • ${formatFestDateShort(configuredDay1.date)}` : 'Day 1';
  }

  const startTime = document.getElementById('evt-start-time');
  if (startTime) startTime.value = '10:00 AM';

  const endTime = document.getElementById('evt-end-time');
  if (endTime) endTime.value = '12:00 PM';

  const repTime = document.getElementById('evt-reporting-time');
  if (repTime) repTime.value = '09:30 AM (Call)';

  const timeSlot = document.getElementById('evt-time');
  if (timeSlot) timeSlot.value = '10:00 AM - 12:00 PM';

  const rp = getConfiguredRankPoints();
  const p1 = document.getElementById('evt-points-first');
  if (p1) p1.value = String(rp.first);
  const p2 = document.getElementById('evt-points-second');
  if (p2) p2.value = String(rp.second);
  const p3 = document.getElementById('evt-points-third');
  if (p3) p3.value = String(rp.third);

  const statusEl = document.getElementById('evt-status');
  if (statusEl) statusEl.value = 'open';

  const featEl = document.getElementById('evt-featured');
  if (featEl) featEl.checked = false;

  const restrEl = document.getElementById('evt-is-restricted');
  if (restrEl) restrEl.checked = false;

  const modalTitle = document.getElementById('modal-event-title');
  if (modalTitle) modalTitle.textContent = 'Add New Competition Programme';

  document.getElementById('modal-event')?.classList.add('show');
};

window.openAddEventModal = window.openAddProgrammeModal;

function updateEventCollisionBanner() {
  const alertBox = document.getElementById('events-collision-alert');
  const listEl = document.getElementById('events-collision-list');
  if (!alertBox || !listEl) return;

  const collisions = [];
  const list = Array.isArray(cachedEvents) ? cachedEvents : [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (!a || !b) continue;
      const vA = (a.venue || '').trim().toLowerCase();
      const vB = (b.venue || '').trim().toLowerCase();
      if (!vA || !vB || vA !== vB) continue;
      if (eventsTimeOverlap(a, b)) {
        collisions.push(
          `Day ${a.day_number || 1} @ <strong>${escapeHtml(a.venue)}</strong>: "${escapeHtml(a.title)}" (${escapeHtml(a.time_slot || '')}) overlaps "${escapeHtml(b.title)}" (${escapeHtml(b.time_slot || '')})`
        );
      }
    }
  }

  if (collisions.length === 0) {
    alertBox.classList.add('hidden');
    listEl.innerHTML = '';
  } else {
    listEl.innerHTML = collisions.map((c) => `<li>${c}</li>`).join('');
    alertBox.classList.remove('hidden');
  }
}

function renderEventsTab() {
  updateEventCollisionBanner();
  const tbody = document.getElementById('events-table-body');
  if (!tbody) return;

  const searchVal = (document.getElementById('events-search-input')?.value || '').toLowerCase();
  const statusFilter = document.getElementById('events-status-filter')?.value || 'all';
  const categoryFilter = document.getElementById('events-category-filter')?.value || 'all';

  const filtered = sortEventsList(
    cachedEvents.filter((evt) => {
      const matchesSearch =
        (evt.code && evt.code.toLowerCase().includes(searchVal)) ||
        evt.title.toLowerCase().includes(searchVal) ||
        (evt.category && evt.category.toLowerCase().includes(searchVal)) ||
        (evt.venue && evt.venue.toLowerCase().includes(searchVal));
      const matchesStatus = statusFilter === 'all' || evt.status === statusFilter;
      const matchesCategory = categoryFilter === 'all' || (evt.category && evt.category.toLowerCase().trim() === categoryFilter.toLowerCase().trim());
      return matchesSearch && matchesStatus && matchesCategory;
    }),
    { byDayFirst: false }
  );

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="text-center py-12 px-4">
          <div class="flex flex-col items-center justify-center">
            <div class="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 mb-2">
              <span class="material-symbols-outlined text-[24px]">event_busy</span>
            </div>
            <div class="text-sm font-bold text-slate-700">No competition programmes found</div>
            <div class="text-xs text-slate-400 mt-1 max-w-sm">Competitions and schedule are clean. Click &quot;Add New Programme&quot; to configure your official competitions.</div>
          </div>
        </td>
      </tr>
    `;
    return;
  }

  const assignedStudentIdsByEvent = new Map();
  (cachedTeamAssignments || []).forEach((a) => {
    if (!a || !a.event_id) return;
    if (!assignedStudentIdsByEvent.has(a.event_id)) assignedStudentIdsByEvent.set(a.event_id, new Set());
    const set = assignedStudentIdsByEvent.get(a.event_id);
    (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => set.add(sid));
  });
  (cachedTeamStudents || []).forEach((s) => {
    (Array.isArray(s.assigned_events) ? s.assigned_events : []).forEach((ae) => {
      if (!ae || !ae.event_id) return;
      if (!assignedStudentIdsByEvent.has(ae.event_id)) assignedStudentIdsByEvent.set(ae.event_id, new Set());
      assignedStudentIdsByEvent.get(ae.event_id).add(s.id);
    });
  });

  tbody.innerHTML = filtered
    .map((evt) => {
      const assignedStuSet = assignedStudentIdsByEvent.get(evt.id) || new Set();
      const stuMatchesCount = assignedStuSet.size;
      const directRegMatches = (cachedRegistrations || []).filter(
        (r) => r.event_id === evt.id && !String(r.ticket_code || '').startsWith('ALM-TL-')
      );
      const allRegMatches = (cachedRegistrations || []).filter((r) => r.event_id === evt.id);
      const participantCount = stuMatchesCount + directRegMatches.length;
      const regCount = Math.max(allRegMatches.length, participantCount);
      const progCode = evt.code || ('PRG-' + String(evt.id || '').slice(0, 4).toUpperCase());
      const isTeam = (evt.team_size_max || 1) > 1 || evt.participation_type === 'team';

      return `
      <tr class="hover:bg-slate-50/80 transition-colors">
        <!-- 1. Code & Mode -->
        <td class="py-3.5 px-4 whitespace-nowrap">
          <span class="inline-flex items-center px-2 py-0.5 rounded font-mono text-xs font-bold bg-slate-100 text-slate-800 border border-slate-200">
            ${escapeHtml(progCode)}
          </span>
          <span class="block text-[10px] text-slate-500 font-semibold mt-0.5 capitalize">
            ${escapeHtml(evt.participation_type || (isTeam ? 'team squad' : 'individual'))}
          </span>
        </td>

        <!-- 2. Title & Category -->
        <td class="py-3.5 px-6">
          <div class="font-bold text-slate-900">${escapeHtml(evt.title)}</div>
          <div class="flex items-center gap-2 mt-0.5">
            <span class="px-2 py-0.2 rounded text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
              ${escapeHtml(evt.category)}
            </span>
            <span class="text-[11px] text-slate-500 line-clamp-1 max-w-[280px]">
              ${escapeHtml(evt.rules || 'No rules defined')}
            </span>
          </div>
        </td>

        <!-- 3. Team Quota -->
        <td class="py-3.5 px-4 whitespace-nowrap">
          <div class="text-xs font-bold text-purple-950 flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px] text-purple-700">groups</span>
            <span>${evt.team_size_min || 1} - ${evt.team_size_max || 1} Members</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            Max <strong>${evt.max_teams_per_institution || 1}</strong> entry/inst
          </div>
        </td>

        <!-- 4. Schedule & Stage -->
        <td class="py-3.5 px-4">
          <div class="text-xs font-bold text-slate-800 flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px] text-amber-600">schedule</span>
            <span>Day ${evt.day_number || 1} • ${escapeHtml(evt.time_slot || 'TBA')}</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
            <span class="material-symbols-outlined text-[13px] text-slate-400">location_on</span>
            <span>${escapeHtml(evt.venue || 'Dome')}</span>
            ${evt.reporting_time ? `<span class="text-amber-700 font-medium">(${escapeHtml(evt.reporting_time)})</span>` : ''}
          </div>
        </td>

        <!-- 5. Capacity Progress -->
        <td class="py-3.5 px-4 whitespace-nowrap">
          <div class="text-xs font-bold text-slate-900 mb-1">${regCount} / ${evt.max_capacity}</div>
          <div class="w-24 bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div class="bg-red-600 h-1.5 rounded-full" style="width: ${Math.min(100, Math.round((regCount / (evt.max_capacity || 1)) * 100))}%;"></div>
          </div>
        </td>

        <!-- 6. Featured Toggle -->
        <td class="py-3.5 px-4 text-center">
          <input type="checkbox" ${evt.is_featured ? 'checked' : ''} onchange="window.toggleEventFeatured('${evt.id}', this.checked)" class="w-4 h-4 text-red-600 rounded cursor-pointer">
        </td>

        <!-- 7. Status & Embargo -->
        <td class="py-3.5 px-4">
          <select class="form-input text-xs py-1 px-2 w-auto bg-white border border-slate-200 rounded-lg font-semibold" onchange="window.updateEventStatus('${evt.id}', this.value)">
            <option value="open" ${evt.status === 'open' ? 'selected' : ''}>Open</option>
            <option value="closing_soon" ${evt.status === 'closing_soon' ? 'selected' : ''}>Closing Soon</option>
            <option value="full" ${evt.status === 'full' ? 'selected' : ''}>Full</option>
            <option value="closed" ${evt.status === 'closed' ? 'selected' : ''}>Closed</option>
          </select>
          ${evt.is_restricted ? `<div class="mt-1"><span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-800"><span class="material-symbols-outlined text-[12px]">shield_lock</span>${escapeHtml(evt.restriction_type || 'RESTRICTED')}</span></div>` : ''}
        </td>

        <!-- 8. Actions -->
        <td class="py-3.5 px-6 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5 justify-end">
            ${(() => {
              const pCls = participantCount > 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50';
              return `<button type="button" class="h-8 px-2.5 rounded-lg border ${pCls} text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer" title="View Participants in this Programme" onclick="window.openEventParticipantsModal('${evt.id}')"><span class="material-symbols-outlined text-[15px]">group</span><span>Participants (${participantCount})</span></button>`;
            })()}
            ${(() => {
              const jCount = getEventAssignedJudgeIdsLocal(evt.id).length;
              const jCls = jCount > 0
                ? 'bg-indigo-50 border-indigo-200 text-indigo-800 hover:bg-indigo-100'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50';
              return `<button type="button" class="h-8 px-2.5 rounded-lg border ${jCls} text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer" title="Assign Judges to this Programme" onclick="window.openAssignJudgesToProgrammeModal('${evt.id}')"><span class="material-symbols-outlined text-[15px]">gavel</span><span>Judges (${jCount})</span></button>`;
            })()}
            <button class="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 flex items-center justify-center transition-colors cursor-pointer" title="Random Code Letter Provider" onclick="window.openCodeLettersModal('${evt.id}')">
              <span class="material-symbols-outlined text-[16px]">shuffle</span>
            </button>
            <button class="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors" title="Edit Restrictions &amp; Embargo" onclick="window.openEventRestrictionsModal('${evt.id}')">
              <span class="material-symbols-outlined text-[16px]">shield_lock</span>
            </button>
            <button class="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors" title="Edit Programme" onclick="window.openEditEventModal('${evt.id}')">
              <span class="material-symbols-outlined text-[16px]">edit</span>
            </button>
            <button class="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:bg-red-50 text-red-600 flex items-center justify-center transition-colors" title="Delete Programme" onclick="window.deleteEvent('${evt.id}')">
              <span class="material-symbols-outlined text-[16px]">delete</span>
            </button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  initLucide();
}

function setupEventControls() {
  const searchInput = document.getElementById('events-search-input');
  const statusFilter = document.getElementById('events-status-filter');
  if (searchInput) searchInput.addEventListener('input', renderEventsTab);
  if (statusFilter) statusFilter.addEventListener('change', renderEventsTab);

  // Add Programme Buttons (from events tab and team leaders tab)
  const btnAdd = document.getElementById('btn-open-add-event');
  if (btnAdd) {
    btnAdd.addEventListener('click', window.openAddProgrammeModal);
  }
  const btnAssignJudgesProg = document.getElementById('btn-open-assign-judges-programmes');
  if (btnAssignJudgesProg) {
    btnAssignJudgesProg.addEventListener('click', () => window.openAssignJudgesToProgrammeModal(''));
  }
  const btnAddLeader = document.getElementById('btn-open-team-leader-add-programme');
  if (btnAddLeader) {
    btnAddLeader.addEventListener('click', window.openAddProgrammeModal);
  }

  // Code generator button
  const btnGenCode = document.getElementById('btn-gen-event-code');
  if (btnGenCode) {
    btnGenCode.addEventListener('click', () => {
      const cat = document.getElementById('evt-category')?.value || 'Senior';
      const codeEl = document.getElementById('evt-code');
      if (codeEl) codeEl.value = generateProgrammeCode(cat);
    });
  }

  // Category auto-code trigger for new programmes
  const catSelect = document.getElementById('evt-category');
  if (catSelect) {
    catSelect.addEventListener('change', () => {
      const id = document.getElementById('event-edit-id')?.value;
      if (!id) {
        const codeEl = document.getElementById('evt-code');
        if (codeEl) codeEl.value = generateProgrammeCode(catSelect.value);
      }
    });
  }

  // Participation type auto-adjusts team size inputs & simplifies solo vs team fields
  const partSelect = document.getElementById('evt-participation-type');
  if (partSelect) {
    partSelect.addEventListener('change', () => {
      syncQuotaFieldsByParticipationMode(partSelect.value);
    });
  }

  // Time Slot auto-sync from start and end time
  const startTimeEl = document.getElementById('evt-start-time');
  const endTimeEl = document.getElementById('evt-end-time');
  const syncTime = () => {
    const s = startTimeEl?.value.trim();
    const e = endTimeEl?.value.trim();
    const timeSlotEl = document.getElementById('evt-time');
    if (timeSlotEl && s && e) {
      timeSlotEl.value = `${s} - ${e}`;
    }
  };
  if (startTimeEl) startTimeEl.addEventListener('input', syncTime);
  if (endTimeEl) endTimeEl.addEventListener('input', syncTime);

  // Day preview pill & auto-sync configured date
  const daySelect = document.getElementById('evt-day');
  if (daySelect) {
    daySelect.addEventListener('change', () => {
      const selectedDayNum = Number(daySelect.value);
      const matched = getConfiguredFestDates().find((d) => Number(d.day_number) === selectedDayNum);
      const pill = document.getElementById('schedule-preview-pill');
      if (pill) {
        pill.textContent = matched
          ? `Day ${selectedDayNum} • ${formatFestDateShort(matched.date)}`
          : `Day ${daySelect.value}`;
      }
      const dateInput = document.getElementById('evt-date');
      if (dateInput && matched) {
        const isEdit = Boolean(document.getElementById('event-edit-id')?.value);
        if (!isEdit || !dateInput.value) {
          dateInput.value = matched.date;
        }
      }
    });
  }

  // Event Form Submit
  const eventForm = document.getElementById('form-event-editor');
  if (eventForm) {
    eventForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('event-edit-id').value;
      const catVal = document.getElementById('evt-category')?.value.trim() || 'Senior';
      const codeVal = (document.getElementById('evt-code')?.value || '').trim().toUpperCase() || generateProgrammeCode(catVal);

      const eventData = {
        code: codeVal,
        title: document.getElementById('evt-title').value.trim(),
        category: catVal,
        participation_type: document.getElementById('evt-participation-type')?.value || 'individual',
        venue: document.getElementById('evt-venue').value.trim(),
        fee: 0,
        prize_pool: 0,
        max_capacity: Number(document.getElementById('evt-capacity').value) || 30,
        team_size_min: Number(document.getElementById('evt-team-min').value) || 1,
        team_size_max: Number(document.getElementById('evt-team-max').value) || 1,
        max_teams_per_institution: Number(document.getElementById('evt-max-teams-per-inst')?.value) || 1,
        day_number: Number(document.getElementById('evt-day').value) || 1,
        event_date: document.getElementById('evt-date')?.value || null,
        start_time: (document.getElementById('evt-start-time')?.value || '').trim(),
        end_time: (document.getElementById('evt-end-time')?.value || '').trim(),
        reporting_time: (document.getElementById('evt-reporting-time')?.value || '').trim(),
        time_slot: document.getElementById('evt-time').value.trim(),
        points_first: (() => { const v = document.getElementById('evt-points-first')?.value; return v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : getConfiguredRankPoints().first; })(),
        points_second: (() => { const v = document.getElementById('evt-points-second')?.value; return v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : getConfiguredRankPoints().second; })(),
        points_third: (() => { const v = document.getElementById('evt-points-third')?.value; return v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : getConfiguredRankPoints().third; })(),
        coordinator_name: (document.getElementById('evt-coordinator-name')?.value || '').trim(),
        coordinator_phone: (document.getElementById('evt-coordinator-phone')?.value || '').trim(),
        rules: document.getElementById('evt-rules').value.trim(),
        is_featured: document.getElementById('evt-featured').checked,
        status: document.getElementById('evt-status').value,
        is_restricted: document.getElementById('evt-is-restricted')?.checked || false,
        restriction_type: document.getElementById('evt-restriction-type')?.value || 'REGISTRATION_FROZEN',
        restriction_reason: (document.getElementById('evt-restriction-reason')?.value || '').trim(),
        registration_frozen: document.getElementById('evt-freeze-reg')?.checked || false,
        scoring_locked: document.getElementById('evt-lock-scoring')?.checked || false,
      };
      if (id) eventData.id = id;

      try {
        await db.saveEvent(eventData);
        document.getElementById('modal-event').classList.remove('show');
        cachedEvents = await db.getEvents();
        populateCategoryDropdowns();
        renderEventsTab();
        renderOverview();
        renderRegistrationsTab();
        renderWinnersTab();
        showToast(`Programme ${eventData.code} - "${eventData.title}" saved successfully`, 'success');
      } catch (err) {
        showToast('Error saving programme: ' + err.message, 'error');
      }
    });
  }
}

window.openEventParticipantsModal = function (eventId) {
  const evt = (cachedEvents || []).find((e) => e.id === eventId);
  const modal = document.getElementById('modal-event-participants');
  const titleEl = document.getElementById('event-participants-modal-title');
  const metaEl = document.getElementById('event-participants-modal-meta');
  const bodyEl = document.getElementById('event-participants-body');
  const countEl = document.getElementById('event-participants-count-note');
  if (!evt || !modal || !bodyEl) return;

  const progCode = evt.code ? `[${evt.code}] ` : '';
  if (titleEl) titleEl.textContent = `${progCode}${evt.title}`;
  if (metaEl) {
    metaEl.textContent = `${evt.category || 'General'} • Day ${evt.day_number || 1} • ${evt.time_slot || 'TBA'} • ${evt.venue || 'Stage'}`;
  }

  const leadersById = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const rows = [];
  const seenStudentIds = new Set();

  const assignedStudentIds = new Set();
  (cachedTeamAssignments || []).forEach((a) => {
    if (a && a.event_id === eventId) {
      (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => assignedStudentIds.add(sid));
    }
  });

  (cachedTeamStudents || []).forEach((stu) => {
    const assigned = Array.isArray(stu.assigned_events) ? stu.assigned_events : [];
    const inAssignments = assignedStudentIds.has(stu.id) || assigned.some((ae) => ae?.event_id === eventId);
    if (inAssignments && !seenStudentIds.has(stu.id)) {
      seenStudentIds.add(stu.id);
      const ldr = leadersById.get(stu.team_leader_id);
      rows.push({
        code: stu.chest_number || stu.student_code || '—',
        name: stu.student_name || 'Student',
        category: stu.category || 'General',
        team: ldr?.institution_name || ldr?.team_name || 'Team',
        admitted: Boolean(stu.checked_in),
      });
    }
  });

  (cachedRegistrations || []).forEach((r) => {
    if (r.event_id === eventId && !String(r.ticket_code || '').startsWith('ALM-TL-')) {
      const members = Array.isArray(r.team_members) && r.team_members.length > 0
        ? r.team_members
        : [{ name: r.leader_name, code: r.ticket_code }];
      members.forEach((m) => {
        rows.push({
          code: m.code || r.ticket_code || '—',
          name: m.name || r.leader_name || 'Delegate',
          category: evt.category || 'General',
          team: r.college_name || r.team_name || 'Walk-In',
          admitted: Boolean(r.checked_in),
        });
      });
    }
  });

  rows.sort((a, b) =>
    a.team.localeCompare(b.team, undefined, { sensitivity: 'base' }) ||
    a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );

  if (countEl) {
    countEl.textContent = `${rows.length} Participant${rows.length === 1 ? '' : 's'}`;
  }

  if (rows.length === 0) {
    bodyEl.innerHTML = `
      <div class="py-10 text-center text-xs text-slate-500">
        No participants have been assigned or registered for this programme yet.
      </div>
    `;
  } else {
    const printHeaderHtml = `
      <div class="print-only-prog-header" style="border-bottom: 2px solid #0F172A; padding-bottom: 10px; margin-bottom: 14px;">
        <div style="font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #7F011F;">
          Al Murafaqa • QUINTA EDICION • Programme Participants List
        </div>
        <div style="display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-top: 4px;">
          <div>
            <h2 style="font-size: 18px; font-weight: 800; color: #0F172A; margin: 0;">${escapeHtml(`${progCode}${evt.title}`)}</h2>
            <div style="font-size: 11px; color: #475569; margin-top: 2px;">
              ${escapeHtml(`${evt.category || 'General'} • Day ${evt.day_number || 1} • ${evt.time_slot || 'TBA'} • ${evt.venue || 'Stage'}`)}
            </div>
          </div>
          <div style="font-size: 11px; font-weight: 700; color: #0F172A; text-align: right;">
            Total: ${rows.length} Participant${rows.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>
    `;
    bodyEl.innerHTML = `
      ${printHeaderHtml}
      <div class="overflow-x-auto border border-slate-200 rounded-xl">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <th class="py-2.5 px-3 w-10 text-center">#</th>
              <th class="py-2.5 px-3 w-28">Code</th>
              <th class="py-2.5 px-3">Participant</th>
              <th class="py-2.5 px-3 w-28">Category</th>
              <th class="py-2.5 px-3">Team / School</th>
              <th class="py-2.5 px-3 w-24">Check-In</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${rows.map((row, idx) => `
              <tr>
                <td class="py-2 px-3 text-center font-mono text-slate-500">${idx + 1}</td>
                <td class="py-2 px-3 font-mono font-bold text-[#7F011F]">${escapeHtml(row.code)}</td>
                <td class="py-2 px-3 font-bold text-slate-900">${escapeHtml(row.name)}</td>
                <td class="py-2 px-3 text-slate-600">${escapeHtml(row.category)}</td>
                <td class="py-2 px-3 font-semibold text-slate-800">${escapeHtml(row.team)}</td>
                <td class="py-2 px-3">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${row.admitted ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                    ${row.admitted ? 'Admitted' : 'Pending'}
                  </span>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const printBtn = document.getElementById('btn-print-event-participants');
  if (printBtn && !printBtn.dataset.bound) {
    printBtn.dataset.bound = 'true';
    printBtn.addEventListener('click', () => {
      document.body.classList.add('printing-admin-modal');
      const cleanup = () => document.body.classList.remove('printing-admin-modal');
      window.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(cleanup, 2500);
      window.print();
    });
  }

  modal.classList.add('show');
};

window.openEditEventModal = function (id) {
  const evt = cachedEvents.find((e) => e.id === id);
  if (!evt) return;

  populateCategoryDropdowns(evt.category);
  populateEventDayDropdown(evt.day_number || 1);

  document.getElementById('event-edit-id').value = evt.id;
  document.getElementById('evt-code').value = evt.code || generateProgrammeCode(evt.category);
  document.getElementById('evt-title').value = evt.title;
  if (document.getElementById('evt-participation-type')) {
    document.getElementById('evt-participation-type').value = evt.participation_type || ((evt.team_size_max || 1) > 1 ? 'team' : 'individual');
  }
  document.getElementById('evt-venue').value = evt.venue;
  document.getElementById('evt-capacity').value = evt.max_capacity || 30;
  document.getElementById('evt-team-min').value = evt.team_size_min || 1;
  document.getElementById('evt-team-max').value = evt.team_size_max || 1;
  if (document.getElementById('evt-max-teams-per-inst')) {
    document.getElementById('evt-max-teams-per-inst').value = evt.max_teams_per_institution || 1;
  }
  syncQuotaFieldsByParticipationMode(document.getElementById('evt-participation-type')?.value || 'individual', { preserveValues: true });
  document.getElementById('evt-day').value = evt.day_number || 1;
  if (document.getElementById('evt-date')) {
    document.getElementById('evt-date').value = evt.event_date || '';
  }
  if (document.getElementById('evt-start-time')) {
    document.getElementById('evt-start-time').value = evt.start_time || '';
  }
  if (document.getElementById('evt-end-time')) {
    document.getElementById('evt-end-time').value = evt.end_time || '';
  }
  if (document.getElementById('evt-reporting-time')) {
    document.getElementById('evt-reporting-time').value = evt.reporting_time || '';
  }
  document.getElementById('evt-time').value = evt.time_slot || '';
  if (document.getElementById('evt-points-first')) {
    document.getElementById('evt-points-first').value = evt.points_first ?? 10;
  }
  if (document.getElementById('evt-points-second')) {
    document.getElementById('evt-points-second').value = evt.points_second ?? 5;
  }
  if (document.getElementById('evt-points-third')) {
    document.getElementById('evt-points-third').value = evt.points_third ?? 3;
  }
  if (document.getElementById('evt-coordinator-name')) {
    document.getElementById('evt-coordinator-name').value = evt.coordinator_name || '';
  }
  if (document.getElementById('evt-coordinator-phone')) {
    document.getElementById('evt-coordinator-phone').value = evt.coordinator_phone || '';
  }
  document.getElementById('evt-rules').value = evt.rules || '';
  document.getElementById('evt-featured').checked = evt.is_featured;
  document.getElementById('evt-status').value = evt.status;

  if (document.getElementById('evt-is-restricted')) {
    document.getElementById('evt-is-restricted').checked = Boolean(evt.is_restricted);
    document.getElementById('evt-restriction-type').value = evt.restriction_type || 'REGISTRATION_FROZEN';
    document.getElementById('evt-restriction-reason').value = evt.restriction_reason || '';
    document.getElementById('evt-freeze-reg').checked = Boolean(evt.registration_frozen);
    document.getElementById('evt-lock-scoring').checked = Boolean(evt.scoring_locked);
  }

  document.getElementById('modal-event-title').textContent = 'Edit Competition Programme';
  document.getElementById('modal-event').classList.add('show');
};

window.updateEventStatus = async function (id, status) {
  const evt = cachedEvents.find((e) => e.id === id);
  if (!evt) return;
  const previousStatus = evt.status;
  evt.status = status;
  try {
    await db.saveEvent(evt);
    renderEventsTab();
    renderOverview();
    showToast(`Status updated to ${status.replace('_', ' ').toUpperCase()}`, 'info');
  } catch (err) {
    evt.status = previousStatus;
    renderEventsTab();
    showToast('Failed to update event status: ' + err.message, 'error');
  }
};

window.toggleEventFeatured = async function (id, is_featured) {
  const evt = cachedEvents.find((e) => e.id === id);
  if (!evt) return;
  const previousValue = evt.is_featured;
  evt.is_featured = is_featured;
  try {
    await db.saveEvent(evt);
    renderEventsTab();
    renderOverview();
    showToast(`Event ${is_featured ? 'featured on front page' : 'unfeatured'}`, 'info');
  } catch (err) {
    evt.is_featured = previousValue;
    renderEventsTab();
    showToast('Failed to update event: ' + err.message, 'error');
  }
};

window.deleteEvent = async function (id) {
  if (!confirm('Are you sure you want to delete this event? This will also remove its associated registrations.')) return;
  try {
    await db.deleteEvent(id);
    [cachedEvents, cachedRegistrations, cachedWinners] = await Promise.all([
      db.getEvents(),
      db.getRegistrations(),
      db.getWinners(),
    ]);
    renderEventsTab();
    renderOverview();
    renderRegistrationsTab();
    renderCheckInTab();
    renderWinnersTab();
    showToast('Event and its registrations removed', 'info');
  } catch (err) {
    showToast('Failed to delete event: ' + err.message, 'error');
  }
};

// ==============================================================================
// 7. TAB 3: TEAMS & PARTICIPANTS / REGISTRATIONS DESK
// ==============================================================================

function renderRegistrationsTab() {
  const tbody = document.getElementById('registrations-table-body');
  const eventSelect = document.getElementById('reg-event-filter');
  if (!tbody) return;

  // Rebuild the filter so newly created or deleted events stay in sync.
  if (eventSelect) {
    const selectedEventId = eventSelect.value || 'all';
    eventSelect.length = 1;
    cachedEvents.forEach((evt) => {
      const opt = document.createElement('option');
      opt.value = evt.id;
      opt.textContent = evt.title;
      eventSelect.appendChild(opt);
    });
    eventSelect.value = cachedEvents.some((evt) => evt.id === selectedEventId) ? selectedEventId : 'all';
  }

  const searchVal = (document.getElementById('reg-search-input')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('reg-status-filter')?.value || 'all';
  const eventFilter = eventSelect?.value || 'all';

  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));
  const leadersById = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));

  // Index assigned event records per team student from both assigned_events and team_assignments
  const assignedByStudentId = new Map();
  (cachedTeamAssignments || []).forEach((a) => {
    const evt = eventsById.get(a.event_id);
    (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => {
      if (!assignedByStudentId.has(sid)) assignedByStudentId.set(sid, []);
      if (evt) assignedByStudentId.get(sid).push({ event_id: evt.id, event_title: evt.title });
    });
  });

  const filteredRegs = (cachedRegistrations || []).filter((r) => {
    if (String(r.ticket_code || '').startsWith('ALM-TL-')) return false;
    const matchesSearch = !searchVal ||
      String(r.ticket_code || '').toLowerCase().includes(searchVal) ||
      String(r.leader_name || '').toLowerCase().includes(searchVal) ||
      String(r.leader_phone || '').toLowerCase().includes(searchVal) ||
      String(r.college_name || '').toLowerCase().includes(searchVal) ||
      String(r.team_name || '').toLowerCase().includes(searchVal);
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'admitted' && r.checked_in) ||
      (statusFilter === 'not_admitted' && !r.checked_in);
    const matchesEvent = eventFilter === 'all' || r.event_id === eventFilter;
    return matchesSearch && matchesStatus && matchesEvent;
  });

  const filteredStudents = (cachedTeamStudents || []).filter((stu) => {
    const leader = leadersById.get(stu.team_leader_id);
    const instName = leader?.institution_name || leader?.team_name || '';
    const stuCode = stu.chest_number || stu.student_code || '';
    const assigned = [
      ...(Array.isArray(stu.assigned_events) ? stu.assigned_events : []),
      ...(assignedByStudentId.get(stu.id) || []),
    ];
    const matchesSearch = !searchVal ||
      stuCode.toLowerCase().includes(searchVal) ||
      String(stu.student_name || '').toLowerCase().includes(searchVal) ||
      String(stu.category || '').toLowerCase().includes(searchVal) ||
      instName.toLowerCase().includes(searchVal);
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'admitted' && Boolean(stu.checked_in)) ||
      (statusFilter === 'not_admitted' && !stu.checked_in);
    const matchesEvent =
      eventFilter === 'all' ||
      assigned.some((ae) => ae && ae.event_id === eventFilter);
    return matchesSearch && matchesStatus && matchesEvent;
  });

  if (filteredRegs.length === 0 && filteredStudents.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 24px;">No participants or registrations found.</td></tr>';
    return;
  }

  // Order registrations and students by Team / School, then code/name
  filteredRegs.sort((a, b) => {
    const teamA = String(a.college_name || a.team_name || 'General').trim();
    const teamB = String(b.college_name || b.team_name || 'General').trim();
    const cmp = teamA.localeCompare(teamB, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return String(a.leader_name || '').localeCompare(String(b.leader_name || ''), undefined, { sensitivity: 'base' });
  });

  filteredStudents.sort((a, b) => {
    const leaderA = leadersById.get(a.team_leader_id);
    const leaderB = leadersById.get(b.team_leader_id);
    const teamA = String(leaderA?.institution_name || leaderA?.team_name || 'Team').trim();
    const teamB = String(leaderB?.institution_name || leaderB?.team_name || 'Team').trim();
    const cmp = teamA.localeCompare(teamB, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    const codeA = String(a.chest_number || a.student_code || '');
    const codeB = String(b.chest_number || b.student_code || '');
    const codeCmp = codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    if (codeCmp !== 0) return codeCmp;
    return String(a.student_name || '').localeCompare(String(b.student_name || ''), undefined, { sensitivity: 'base' });
  });

  const regRowsHtml = filteredRegs
    .map((r) => {
      const evt = eventsById.get(r.event_id) || r.events;
      const membersCount = Array.isArray(r.team_members) ? r.team_members.length : 1;

      return `
      <tr>
        <td>
          <span style="font-family: var(--font-display); font-weight: 800; color: var(--fest-red); letter-spacing: 0.5px;">
            ${escapeHtml(r.ticket_code)}
          </span>
          <span style="display: block; font-size: 0.75rem; color: var(--text-muted);">${formatDate(r.created_at)}</span>
        </td>
        <td>
          <strong>${escapeHtml(r.leader_name)}</strong>
          <span style="display: block; font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(r.leader_phone)} • ${escapeHtml(r.leader_email)}</span>
        </td>
        <td>
          <strong>${evt ? escapeHtml(evt.title) : 'Unknown Event'}</strong>
          <button class="btn-roster-quick" style="padding: 2px 6px; font-size: 0.7rem; margin-top: 2px;" onclick="window.viewTeamModal('${r.id}')">
            View Roster (${membersCount})
          </button>
        </td>
        <td>${escapeHtml(r.college_name || r.team_name || '—')}</td>
        <td>
          ${
            r.is_restricted
              ? `<span class="badge" style="background: #FEE2E2; color: #991B1B; border: 1px solid #F87171; font-weight: 700; letter-spacing: 0.5px;">
                   RESTRICTED
                 </span>`
              : `<span class="badge ${r.checked_in ? 'checked' : ''}" style="${!r.checked_in ? 'background: #FEF3C7; color: #92400E;' : ''}">
                   ${r.checked_in ? 'Admitted' : 'Pending Check-In'}
                 </span>`
          }
        </td>
        <td style="text-align: right;">
          <div class="action-btn-group" style="justify-content: flex-end; gap: 4px;">
            ${
              !r.checked_in && !r.is_restricted
                ? `<button class="btn-icon verify" title="Check-In Attendee" onclick="window.quickCheckIn('${r.id}')">
                     <i data-lucide="check" style="width: 16px; height: 16px;"></i>
                   </button>`
                : r.checked_in
                ? `<button class="btn-icon" title="Admitted" disabled style="opacity: 0.5; cursor: default;">
                     <i data-lucide="check-check" style="width: 16px; height: 16px;"></i>
                   </button>`
                : ''
            }
            ${
              r.is_restricted
                ? `<button class="btn-icon" style="color: #D97706; border-color: #FDE68A; width: 32px; height: 32px;" title="Edit Operational Restriction Directive" onclick="window.openRestrictModal('${escapeHtml(r.id)}')">
                     <span class="material-symbols-outlined text-[16px]">edit_note</span>
                   </button>
                   <button class="btn-icon btn-reg-lift-restriction" style="color: #059669; border-color: #A7F3D0; width: 32px; height: 32px;" title="Lift Restriction" data-id="${escapeHtml(r.id)}" data-name="${escapeHtml(r.team_name || r.leader_name)}">
                     <span class="material-symbols-outlined text-[16px]">lock_open</span>
                   </button>`
                : `<button class="btn-icon" style="color: #DC2626; border-color: #FECACA; width: 32px; height: 32px;" title="Impose Restriction / Blacklist" onclick="window.openRestrictModal('${escapeHtml(r.id)}')">
                     <span class="material-symbols-outlined text-[16px]">lock_person</span>
                   </button>`
            }
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  const studentRowsHtml = filteredStudents
    .map((stu) => {
      const leader = leadersById.get(stu.team_leader_id);
      const instName = leader?.institution_name || leader?.team_name || 'Team';
      const code = stu.chest_number || stu.student_code || 'TEAM';
      const combinedAssigned = [
        ...(Array.isArray(stu.assigned_events) ? stu.assigned_events : []),
        ...(assignedByStudentId.get(stu.id) || []),
      ];
      const uniqueTitles = [...new Set(combinedAssigned.map((ae) => ae?.event_title || eventsById.get(ae?.event_id)?.title).filter(Boolean))];
      const progCell = uniqueTitles.length > 0
        ? `<strong>${escapeHtml(uniqueTitles.join(', '))}</strong>`
        : `<span class="text-slate-400 text-xs">Not assigned</span>
           <button type="button" class="ml-1.5 text-xs font-semibold text-[#7F011F] hover:underline cursor-pointer" onclick="window.openAdminAssignProgrammeModal('${escapeHtml(stu.team_leader_id || '')}')">Assign</button>`;

      return `
      <tr>
        <td>
          <span style="font-family: var(--font-display); font-weight: 800; color: var(--fest-red); letter-spacing: 0.5px;">
            ${escapeHtml(code)}
          </span>
          <span style="display: block; font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(stu.category || 'General')}</span>
        </td>
        <td>
          <strong>${escapeHtml(stu.student_name || 'Student')}</strong>
          <span style="display: block; font-size: 0.75rem; color: var(--text-muted);">Team Student${stu.gender ? ` • ${escapeHtml(stu.gender)}` : ''}</span>
        </td>
        <td>${progCell}</td>
        <td>${escapeHtml(instName)}</td>
        <td>
          <span class="badge ${stu.checked_in ? 'checked' : ''}" style="${!stu.checked_in ? 'background: #FEF3C7; color: #92400E;' : ''}">
            ${stu.checked_in ? 'Admitted' : 'Pending Check-In'}
          </span>
        </td>
        <td style="text-align: right;">
          <div class="action-btn-group" style="justify-content: flex-end; gap: 4px;">
            ${
              !stu.checked_in
                ? `<button class="btn-icon verify" title="Check-In Student" onclick="window.quickCheckInStudent('${escapeHtml(stu.id)}')">
                     <i data-lucide="check" style="width: 16px; height: 16px;"></i>
                   </button>`
                : `<button class="btn-icon" title="Admitted" disabled style="opacity: 0.5; cursor: default;">
                     <i data-lucide="check-check" style="width: 16px; height: 16px;"></i>
                   </button>`
            }
            <button class="btn-icon" title="View Student Details &amp; Assigned Programmes" onclick="window.openStudentDetailsModal('${escapeHtml(stu.id)}')">
              <span class="material-symbols-outlined text-[16px]">assignment_ind</span>
            </button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  tbody.innerHTML = regRowsHtml + studentRowsHtml;

  tbody.querySelectorAll('.btn-reg-lift-restriction').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.liftRestriction(btn.getAttribute('data-id'), btn.getAttribute('data-name') || 'Delegate');
    });
  });

  initLucide();
}

window.openStudentDetailsModal = function (studentId) {
  const modal = document.getElementById('modal-student-details');
  const nameEl = document.getElementById('student-details-name');
  const subtitleEl = document.getElementById('student-details-subtitle');
  const bodyEl = document.getElementById('student-details-body');
  const assignBtn = document.getElementById('btn-student-details-assign');
  if (!modal || !bodyEl) return;

  const stu = (cachedTeamStudents || []).find((s) => s.id === studentId);
  if (!stu) {
    showToast('Student record not found.', 'error');
    return;
  }

  const leader = (cachedTeamLeaders || []).find((l) => l.id === stu.team_leader_id);
  const instName = leader?.institution_name || leader?.team_name || 'Team';
  const code = stu.chest_number || stu.student_code || 'TEAM';
  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));

  // Merge programmes from stu.assigned_events and cachedTeamAssignments
  const progMap = new Map();
  if (Array.isArray(stu.assigned_events)) {
    stu.assigned_events.forEach((ae) => {
      if (!ae) return;
      const evt = eventsById.get(ae.event_id);
      const key = ae.event_id || ae.event_title;
      if (!key) return;
      progMap.set(key, {
        event_id: ae.event_id || '',
        title: ae.event_title || evt?.title || 'Programme',
        category: evt?.category || ae.category || '',
        venue: evt?.venue || '',
        type: evt?.event_type || evt?.stage_type || '',
        squad: '',
      });
    });
  }

  (cachedTeamAssignments || []).forEach((a) => {
    if (!Array.isArray(a.student_ids) || !a.student_ids.includes(stu.id)) return;
    const evt = eventsById.get(a.event_id);
    const key = a.event_id || evt?.title;
    if (!key) return;
    const existing = progMap.get(key) || {
      event_id: a.event_id || '',
      title: evt?.title || 'Programme',
      category: evt?.category || '',
      venue: evt?.venue || '',
      type: evt?.event_type || evt?.stage_type || '',
      squad: '',
    };
    if (a.squad_name || a.group_name) {
      existing.squad = a.squad_name || a.group_name;
    }
    progMap.set(key, existing);
  });

  const assignedProgrammes = Array.from(progMap.values());

  if (nameEl) nameEl.textContent = stu.student_name || 'Student';
  if (subtitleEl) {
    subtitleEl.textContent = `${code} • ${instName} • ${stu.category || 'General'}`;
  }

  if (assignBtn) {
    assignBtn.onclick = () => {
      modal.classList.remove('show');
      window.openAdminAssignProgrammeModal(stu.team_leader_id || '');
    };
  }

  const extraMeta = [
    stu.gender ? { label: 'Gender', value: stu.gender } : null,
    stu.phone ? { label: 'Phone', value: stu.phone } : null,
    stu.email ? { label: 'Email', value: stu.email } : null,
    leader?.leader_name ? { label: 'Team Leader', value: leader.leader_name } : null,
    leader?.leader_phone ? { label: 'Leader Contact', value: leader.leader_phone } : null,
  ].filter(Boolean);

  bodyEl.innerHTML = `
    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Chest / Code</div>
        <div class="font-bold text-sm text-[#7F011F] mt-0.5">${escapeHtml(code)}</div>
      </div>
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Category</div>
        <div class="font-bold text-sm text-slate-800 mt-0.5">${escapeHtml(stu.category || 'General')}</div>
      </div>
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80 col-span-2 sm:col-span-1">
        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Check-In Status</div>
        <div class="mt-1">
          <span class="badge ${stu.checked_in ? 'checked' : ''}" style="${!stu.checked_in ? 'background: #FEF3C7; color: #92400E;' : ''}">
            ${stu.checked_in ? 'Admitted' : 'Pending Check-In'}
          </span>
        </div>
      </div>
    </div>

    <div class="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-2">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Team &amp; Participant Info</div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div><span class="text-slate-400">Team / School:</span> <strong class="text-slate-800">${escapeHtml(instName)}</strong></div>
        ${extraMeta.map((m) => `<div><span class="text-slate-400">${escapeHtml(m.label)}:</span> <strong class="text-slate-800">${escapeHtml(m.value)}</strong></div>`).join('')}
      </div>
    </div>

    <div>
      <div class="flex items-center justify-between mb-2">
        <span class="text-xs font-bold uppercase tracking-wider text-slate-600">Assigned Programmes</span>
        <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#7F011F]/10 text-[#7F011F]">${assignedProgrammes.length} Assigned</span>
      </div>
      ${
        assignedProgrammes.length > 0
          ? `<div class="space-y-2">
              ${assignedProgrammes.map((p, idx) => `
                <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-slate-200 shadow-2xs">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-6 h-6 rounded-lg bg-[#7F011F]/10 text-[#7F011F] font-mono font-bold text-xs flex items-center justify-center shrink-0">${idx + 1}</span>
                    <div class="min-w-0">
                      <div class="font-bold text-sm text-slate-900 truncate">${escapeHtml(p.title)}</div>
                      <div class="text-[11px] text-slate-500 truncate">
                        ${escapeHtml(p.category || 'General')}${p.venue ? ` • ${escapeHtml(p.venue)}` : ''}${p.type ? ` • ${escapeHtml(p.type)}` : ''}
                      </div>
                    </div>
                  </div>
                  ${p.squad ? `<span class="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold shrink-0">${escapeHtml(p.squad)}</span>` : ''}
                </div>
              `).join('')}
            </div>`
          : `<div class="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-900 font-medium text-center">
              No programmes assigned to this student yet.
            </div>`
      }
    </div>
  `;

  modal.classList.add('show');
};

window.quickCheckIn = async function (id) {
  try {
    await db.checkIn(id, true);
    cachedRegistrations = await db.getRegistrations();
    renderRegistrationsTab();
    renderOverview();
    renderCheckInTab();
    showToast('Attendee checked in successfully', 'success');
  } catch (err) {
    showToast('Check-in failed: ' + err.message, 'error');
  }
};

window.quickCheckInStudent = async function (studentId) {
  try {
    await db.checkInStudent(studentId, true, 'main');
    cachedTeamStudents = await db.getTeamStudents();
    renderRegistrationsTab();
    renderOverview();
    renderCheckInTab();
    renderTeamLeadersTab();
    showToast('Student checked in successfully', 'success');
  } catch (err) {
    showToast('Check-in failed: ' + err.message, 'error');
  }
};

function setupRegistrationControls() {
  const searchInput = document.getElementById('reg-search-input');
  const statusFilter = document.getElementById('reg-status-filter');
  const eventFilter = document.getElementById('reg-event-filter');

  if (searchInput) searchInput.addEventListener('input', renderRegistrationsTab);
  if (statusFilter) statusFilter.addEventListener('change', renderRegistrationsTab);
  if (eventFilter) eventFilter.addEventListener('change', renderRegistrationsTab);

  // Open On-Spot Walk-In Modal
  const btnOnSpot = document.getElementById('btn-open-onspot-modal');
  if (btnOnSpot) {
    btnOnSpot.addEventListener('click', () => {
      if (cachedEvents.length === 0) {
        showToast('Please create at least one event before adding walk-in registrations.', 'warning');
        switchTab('events');
        return;
      }
      const select = document.getElementById('onspot-event');
      select.innerHTML = '';
      cachedEvents.forEach((evt) => {
        const opt = document.createElement('option');
        opt.value = evt.id;
        opt.textContent = `${evt.title} • Day ${evt.day_number}`;
        select.appendChild(opt);
      });
      document.getElementById('form-onspot').reset();
      document.getElementById('modal-onspot').classList.add('show');
    });
  }

  // On-Spot Form Submit
  const formOnSpot = document.getElementById('form-onspot');
  if (formOnSpot) {
    formOnSpot.addEventListener('submit', async (e) => {
      e.preventDefault();
      const event_id = document.getElementById('onspot-event').value;
      if (!event_id) {
        showToast('Please select a valid event for this registration.', 'warning');
        return;
      }
      const leader_name = document.getElementById('onspot-name').value.trim();
      const leader_email = document.getElementById('onspot-email').value.trim();
      const leader_phone = document.getElementById('onspot-phone').value.trim();
      const college_name = document.getElementById('onspot-college').value.trim();
      const team_name = document.getElementById('onspot-team')?.value?.trim() || '';
      const autoCheckIn = document.getElementById('onspot-checkin').checked;

      const regData = {
        event_id,
        leader_name,
        leader_email,
        leader_phone,
        college_name,
        team_name: team_name || null,
        payment_status: 'free',
        transaction_id: 'FREE-ENTRY',
        checked_in: autoCheckIn,
        checked_in_at: autoCheckIn ? new Date().toISOString() : null,
      };

      try {
        const created = await db.addRegistration(regData);
        if (created) {
          cachedRegistrations = [created, ...(cachedRegistrations || []).filter((r) => r.id !== created.id)];
        }
        cachedRegistrations = await db.getRegistrations();
        renderRegistrationsTab();
        renderOverview();
        document.getElementById('modal-onspot').classList.remove('show');
        showToast(`Registered successfully! Ticket Code: ${created.ticket_code}`, 'success');
      } catch (err) {
        showToast('Registration failed: ' + err.message, 'error');
      }
    });
  }

  // Export CSV
  const btnCsv = document.getElementById('btn-export-csv');
  if (btnCsv) {
    btnCsv.addEventListener('click', exportRegistrationsCSV);
  }
}

window.updatePaymentStatus = async function (id, status) {
  try {
    await db.updatePayment(id, status);
    cachedRegistrations = await db.getRegistrations();
    renderRegistrationsTab();
    renderOverview();
  } catch (err) {
    console.warn('Payment status update bypassed:', err.message);
  }
};

window.viewTeamModal = function (id) {
  const reg = cachedRegistrations.find((r) => r.id === id);
  if (!reg) return;
  window.currentActiveTeamReg = reg;

  const titleEl = document.getElementById('modal-team-title');
  const contentEl = document.getElementById('modal-team-content');

  titleEl.textContent = `${reg.team_name || reg.leader_name} • Roster (${reg.ticket_code})`;

  let members = [];
  try {
    members = typeof reg.team_members === 'string' ? JSON.parse(reg.team_members) : reg.team_members;
  } catch (e) {
    members = [];
  }
  if (!Array.isArray(members) || members.length === 0) {
    members = [{ name: reg.leader_name, role: 'Lead Contestant' }];
  }

  contentEl.innerHTML = `
    <div style="margin-bottom: 16px;">
      <p style="font-size: 0.85rem; color: var(--text-muted);">College / Affiliation: <strong>${escapeHtml(reg.college_name)}</strong></p>
      <p style="font-size: 0.85rem; color: var(--text-muted);">Contact: <strong>${escapeHtml(reg.leader_phone)}</strong> (${escapeHtml(reg.leader_email)})</p>
    </div>
    <div style="border: 1px solid var(--border-color); border-radius: var(--radius-md); overflow: hidden;">
      <table style="width: 100%;">
        <thead>
          <tr>
            <th>Member Name</th>
            <th>Role</th>
          </tr>
        </thead>
        <tbody>
          ${members
            .map(
              (m, idx) => `
            <tr>
              <td><strong>${escapeHtml(m.name || 'Member ' + (idx + 1))}</strong></td>
              <td><span class="badge" style="background: rgba(227, 90, 36, 0.1); color: var(--fest-orange);">${escapeHtml(m.role || 'Member')}</span></td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('modal-team').classList.add('show');
};

function csvCell(value) {
  const text = String(value ?? '');
  const safeText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

function downloadCsvFile(filename, headers, rows) {
  const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
  const downloadUrl = URL.createObjectURL(new Blob([csvContent], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.setAttribute('href', downloadUrl);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}

function exportRegistrationsCSV() {
  const regsList = Array.isArray(cachedRegistrations) ? cachedRegistrations : [];
  const studentsList = Array.isArray(cachedTeamStudents) ? cachedTeamStudents : [];
  if (regsList.length === 0 && studentsList.length === 0) {
    showToast('No participants or registrations to export', 'info');
    return;
  }

  const leadersById = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));
  const headers = ['Code / Ticket', 'Programme', 'Participant Name', 'Email / Category', 'Phone', 'Team / School', 'Team Name', 'Checked In'];

  const regRows = regsList.map((r) => {
    const evt = eventsById.get(r.event_id) || r.events;
    return [
      r.ticket_code,
      evt ? evt.title : 'Unknown',
      r.leader_name,
      r.leader_email,
      r.leader_phone,
      r.college_name,
      r.team_name || '',
      r.checked_in ? 'YES' : 'NO',
    ];
  });

  const stuRows = studentsList.map((s) => {
    const leader = leadersById.get(s.team_leader_id);
    const progs = (Array.isArray(s.assigned_events) ? s.assigned_events : [])
      .map((ae) => ae?.event_title || eventsById.get(ae?.event_id)?.title)
      .filter(Boolean)
      .join('; ');
    return [
      s.chest_number || s.student_code || '',
      progs || 'Not assigned',
      s.student_name || '',
      s.category || '',
      leader?.leader_phone || '',
      leader?.institution_name || leader?.team_name || '',
      leader?.team_name || '',
      s.checked_in ? 'YES' : 'NO',
    ];
  });

  downloadCsvFile(`al_murafaqa_participants_${new Date().toISOString().slice(0, 10)}.csv`, headers, [...regRows, ...stuRows]);
  showToast('CSV downloaded successfully', 'success');
}

// ==============================================================================
// 8. TAB 5: VENUE CHECK-IN DESK
// ==============================================================================

function findGateCheckInMatch(rawQuery) {
  const q = String(rawQuery || '').trim().toUpperCase();
  if (!q) return null;
  const normQ = q.replace(/[\s-]/g, '');

  const matchedReg = (cachedRegistrations || []).find((r) => {
    const code = (r.ticket_code || '').toUpperCase();
    const normCode = code.replace(/[\s-]/g, '');
    return code === q || normCode === normQ || normCode === `ALM${normQ}`;
  });
  if (matchedReg) return { kind: 'registration', record: matchedReg };

  const matchedStudent = (cachedTeamStudents || []).find((s) => {
    const sCode = (s.student_code || '').toUpperCase();
    const cCode = (s.chest_number || '').toUpperCase();
    const normS = sCode.replace(/[\s-]/g, '');
    const normC = cCode.replace(/[\s-]/g, '');
    return (
      sCode === q ||
      cCode === q ||
      `ALM-${sCode}` === q ||
      normS === normQ ||
      `ALM${normS}` === normQ ||
      (normC && (normC === normQ || `ALM${normC}` === normQ)) ||
      String(s.student_name || '').trim().toUpperCase() === q
    );
  });
  if (matchedStudent) return { kind: 'student', record: matchedStudent };

  return null;
}

function renderCheckInTab() {
  const streamBody = document.getElementById('checkin-stream-body');
  if (!streamBody) return;

  const leaderMap = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const regEntries = (cachedRegistrations || [])
    .filter((r) => r.checked_in)
    .map((r) => {
      const evt = cachedEvents.find((e) => e.id === r.event_id) || r.events;
      return {
        code: r.ticket_code,
        name: `${r.leader_name || 'Delegate'}${r.team_name ? ` (${r.team_name})` : ''}`,
        programme: evt ? evt.title : 'Event',
        institution: r.college_name || 'Public Registration',
        checkedInAt: r.checked_in_at,
        kindLabel: 'Registration',
      };
    });

  const stuEntries = (cachedTeamStudents || [])
    .filter((s) => s.checked_in)
    .map((s) => {
      const leader = leaderMap.get(s.team_leader_id);
      const assignedTitles = (s.assigned_events || []).map((ae) => ae.event_title).filter(Boolean);
      return {
        code: s.chest_number || s.student_code,
        name: s.student_name || 'Student Contender',
        programme: assignedTitles.length > 0 ? assignedTitles.join(', ') : `${s.category || 'General'} Delegation`,
        institution: leader?.institution_name || leader?.team_name || 'Delegation Team',
        checkedInAt: s.checked_in_at,
        kindLabel: 'Delegation',
      };
    });

  const checkedInList = [...regEntries, ...stuEntries].sort(
    (a, b) => new Date(b.checkedInAt || 0) - new Date(a.checkedInAt || 0)
  );

  if (checkedInList.length === 0) {
    streamBody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted); padding: 24px;">No attendees checked in yet today.</td></tr>';
    return;
  }

  streamBody.innerHTML = checkedInList
    .slice(0, 20)
    .map((entry) => `
      <tr>
        <td>
          <strong style="color: var(--fest-red);">${escapeHtml(entry.code)}</strong>
          <span class="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">${escapeHtml(entry.kindLabel)}</span>
        </td>
        <td>${escapeHtml(entry.name)}</td>
        <td class="min-w-[180px] max-w-[280px]"><div class="text-xs text-slate-600 line-clamp-3" title="${escapeHtml(entry.programme)}">${escapeHtml(entry.programme)}</div></td>
        <td>${escapeHtml(entry.institution)}</td>
        <td class="text-right">${formatTime(entry.checkedInAt)}</td>
      </tr>
    `)
    .join('');

  initLucide();
}

function setupCheckInControls() {
  const form = document.getElementById('checkin-search-form');
  const ticketInput = document.getElementById('checkin-ticket-input');
  const resultCard = document.getElementById('attendee-result-card');
  const btnConfirm = document.getElementById('btn-confirm-checkin');

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawQuery = ticketInput.value.trim().toUpperCase();
      if (!rawQuery) return;

      let found = findGateCheckInMatch(rawQuery);
      if (!found) {
        try {
          const [freshRegs, freshStudents] = await Promise.all([
            db.getRegistrations(),
            db.getTeamStudents ? db.getTeamStudents() : [],
          ]);
          cachedRegistrations = freshRegs || [];
          cachedTeamStudents = freshStudents || [];
          found = findGateCheckInMatch(rawQuery);
        } catch (_) {}
      }

      if (!found) {
        resultCard.classList.remove('active');
        resultCard.classList.add('hidden');
        showToast(`Ticket or Chest Code ${rawQuery} not found in system`, 'error');
        return;
      }

      currentAttendeeLookup = found;
      displayAttendeeCheckInCard(found);
    });
  }

  if (btnConfirm) {
    btnConfirm.addEventListener('click', async () => {
      if (!currentAttendeeLookup) return;
      const isStudent = currentAttendeeLookup.kind === 'student';
      const target = currentAttendeeLookup.record || currentAttendeeLookup;
      const gateZone = document.getElementById('checkin-zone-select')?.value || 'main';

      try {
        if (isStudent) {
          const updatedStu = await db.checkInStudent(target.id, true, gateZone);
          cachedTeamStudents = await db.getTeamStudents();
          const refreshed = cachedTeamStudents.find((s) => s.id === target.id) || updatedStu;
          currentAttendeeLookup = { kind: 'student', record: refreshed };
          displayAttendeeCheckInCard(currentAttendeeLookup);
          renderCheckInTab();
          renderOverview();
          renderTeamLeadersTab();
          logAudit('STUDENT_GATE_CHECKIN', `Admitted delegation student ${refreshed.student_name} (${refreshed.chest_number || refreshed.student_code}) at ${gateZone.toUpperCase()} gate`);
          showToast(`Admitted ${refreshed.student_name} (${refreshed.chest_number || refreshed.student_code})`, 'success');
        } else {
          await db.checkIn(target.id, true);
          cachedRegistrations = await db.getRegistrations();
          const refreshedReg = cachedRegistrations.find((r) => r.id === target.id);
          if (!refreshedReg) throw new Error('Registration could not be reloaded after check-in.');
          currentAttendeeLookup = { kind: 'registration', record: refreshedReg };
          displayAttendeeCheckInCard(currentAttendeeLookup);
          renderCheckInTab();
          renderOverview();
          renderRegistrationsTab();
          logAudit('GATE_CHECKIN', `Admitted ${refreshedReg.leader_name} (${refreshedReg.ticket_code}) at ${gateZone.toUpperCase()} gate`);
          showToast(`Admitted ${refreshedReg.leader_name} (${refreshedReg.ticket_code})`, 'success');
        }
      } catch (err) {
        showToast('Check-in failed: ' + err.message, 'error');
      }
    });
  }
}

function displayAttendeeCheckInCard(lookup) {
  const resultCard = document.getElementById('attendee-result-card');
  const isStudent = lookup?.kind === 'student';
  const item = lookup?.record || lookup;

  if (isStudent) {
    const leader = (cachedTeamLeaders || []).find((l) => l.id === item.team_leader_id);
    const assigned = Array.isArray(item.assigned_events) ? item.assigned_events : [];
    const assignedSummary = assigned.length > 0
      ? assigned.map((ae) => `${ae.event_title}${ae.time_slot ? ` (${ae.time_slot})` : ''}`).join(' • ')
      : `${item.category || 'General'} Delegation Pass (No stages yet)`;

    document.getElementById('res-ticket-code').textContent = item.chest_number || item.student_code;
    document.getElementById('res-leader-name').textContent = item.student_name;
    document.getElementById('res-college').textContent = `${leader?.institution_name || leader?.team_name || 'Delegation'} • ${item.category || 'General'} Student (${item.student_code})`;
    document.getElementById('res-event-title').textContent = assignedSummary;
    document.getElementById('res-phone').textContent = item.phone || leader?.leader_phone || '—';
  } else {
    const evt = cachedEvents.find((e) => e.id === item.event_id) || item.events;
    document.getElementById('res-ticket-code').textContent = item.ticket_code;
    document.getElementById('res-leader-name').textContent = item.leader_name;
    document.getElementById('res-college').textContent = item.college_name;
    document.getElementById('res-event-title').textContent = evt ? evt.title : 'Event';
    document.getElementById('res-phone').textContent = item.leader_phone;
  }

  // Badge Container
  const badgeContainer = document.getElementById('res-status-badge-container');
  badgeContainer.innerHTML = `
    <span class="badge ${item.checked_in ? 'checked' : 'pending'}" style="font-size: 0.85rem; padding: 6px 12px; ${!item.checked_in ? 'background: #FEF3C7; color: #92400E;' : ''}">
      ${item.checked_in ? 'ADMITTED' : 'READY FOR CHECK-IN'}
    </span>
  `;

  const btnConfirm = document.getElementById('btn-confirm-checkin');
  const labelConfirm = document.getElementById('btn-checkin-label');

  if (item.checked_in) {
    btnConfirm.style.background = '#6B7280';
    labelConfirm.textContent = `Already Admitted (${formatTime(item.checked_in_at)})`;
    btnConfirm.disabled = true;
  } else {
    btnConfirm.style.background = 'var(--status-verified)';
    labelConfirm.textContent = 'Confirm Gate Check-In';
    btnConfirm.disabled = false;
  }

  resultCard.classList.remove('hidden');
  resultCard.classList.add('active');
  initLucide();
}

// ==============================================================================
// 9. TAB 6: RESULTS & WINNERS PUBLISHER
// ==============================================================================

function getPlacesSelectableCandidates(eventId) {
  return eventId ? getEventCompetitors(eventId) : [];
}

function setPlaceSelection(pos, winnerName, winnerCollege) {
  const sel = document.getElementById(`win-${pos}-select`);
  const nameInput = document.getElementById(`win-${pos}-name`);
  const collegeInput = document.getElementById(`win-${pos}-college`);
  const cleanName = String(winnerName || '').trim();
  const cleanCollege = String(winnerCollege || '').trim();

  if (nameInput) nameInput.value = cleanName;
  if (collegeInput) collegeInput.value = cleanCollege;
  if (!sel) return;

  if (!cleanName) {
    sel.value = '';
    return;
  }

  const targetLower = cleanName.toLowerCase();
  const colLower = cleanCollege.toLowerCase();
  const opts = Array.from(sel.options);
  let matchedOpt = opts.find(
    (o) => (o.dataset.name || '').toLowerCase() === targetLower && (!colLower || (o.dataset.college || '').toLowerCase() === colLower)
  ) || opts.find((o) => (o.dataset.name || '').toLowerCase() === targetLower);

  if (!matchedOpt) {
    matchedOpt = document.createElement('option');
    const val = `custom::${cleanName}::${cleanCollege}`;
    matchedOpt.value = val;
    matchedOpt.dataset.name = cleanName;
    matchedOpt.dataset.college = cleanCollege;
    matchedOpt.textContent = cleanCollege ? `${cleanName} — ${cleanCollege}` : cleanName;
    sel.appendChild(matchedOpt);
  }
  sel.value = matchedOpt.value;
}

function populatePlacesDropdowns(eventId) {
  const rp = getConfiguredRankPoints();
  const evt = (cachedEvents || []).find((e) => e.id === eventId);
  const ptsMap = {
    1: evt && evt.points_first !== null && evt.points_first !== undefined && Number.isFinite(Number(evt.points_first)) ? Number(evt.points_first) : rp.first,
    2: evt && evt.points_second !== null && evt.points_second !== undefined && Number.isFinite(Number(evt.points_second)) ? Number(evt.points_second) : rp.second,
    3: evt && evt.points_third !== null && evt.points_third !== undefined && Number.isFinite(Number(evt.points_third)) ? Number(evt.points_third) : rp.third,
  };

  [1, 2, 3].forEach((pos) => {
    const badge = document.getElementById(`win-${pos}-pts-badge`);
    if (badge) badge.textContent = `${ptsMap[pos]} pts`;
  });

  const candidates = getPlacesSelectableCandidates(eventId);

  [1, 2, 3].forEach((pos) => {
    const sel = document.getElementById(`win-${pos}-select`);
    if (!sel) return;
    sel.innerHTML = '';
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = candidates.length === 0
      ? (pos === 1 ? 'No participants assigned to this programme yet' : '— None —')
      : (pos === 1 ? 'Select 1st place winner...' : '— None —');
    sel.appendChild(emptyOpt);

    candidates.forEach((c, idx) => {
      const opt = document.createElement('option');
      opt.value = c.key || `cand_${idx}_${c.name}`;
      opt.dataset.name = c.name;
      opt.dataset.college = c.college || '';
      const codeBit = c.chest ? ` (${c.chest})` : '';
      const colBit = c.college && c.college !== c.name ? ` — ${c.college}` : '';
      opt.textContent = `${c.name}${colBit}${codeBit}`;
      sel.appendChild(opt);
    });
  });
}

function isProgrammeCompleted(eventId, checkType = 'winners') {
  const hasWinner = (cachedWinners || []).some((w) => String(w.event_id) === String(eventId));
  if (checkType === 'winners') return hasWinner;
  const hasScore = (cachedScores || []).some((s) => String(s.event_id) === String(eventId))
    || (cachedNormalizedEvaluations || []).some((e) => String(e.event_id) === String(eventId));
  return hasWinner || hasScore;
}

function syncZoneFilterSelect(zoneSelectEl) {
  if (!zoneSelectEl) return '';
  const prev = zoneSelectEl.value || '';
  const seen = new Map();
  (cachedEvents || []).forEach((ev) => {
    const cat = String(ev?.category || '').trim();
    if (cat && !seen.has(cat.toLowerCase())) seen.set(cat.toLowerCase(), cat);
  });
  zoneSelectEl.innerHTML = '<option value="">All Zones</option>' +
    Array.from(seen.values()).map((z) => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join('');
  if (prev) {
    const matched = Array.from(seen.values()).find((z) => z.toLowerCase() === prev.toLowerCase());
    if (matched) zoneSelectEl.value = matched;
  }
  return zoneSelectEl.value || '';
}

function getZoneFilteredEvents(zoneFilterVal = '', sortAlpha = false) {
  const events = sortAlpha
    ? [...(cachedEvents || [])].sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    : (cachedEvents || []);
  const normZone = String(zoneFilterVal || '').trim().toLowerCase();
  if (!normZone) return events;
  return events.filter((ev) => String(ev?.category || '').trim().toLowerCase() === normZone);
}

function jumpToNextPendingProgramme(selectEl, zoneSelectEl, checkType = 'winners') {
  if (!selectEl) return;
  const list = getZoneFilteredEvents(zoneSelectEl?.value || '');
  if (list.length === 0) return;
  const curIdx = Math.max(0, list.findIndex((e) => String(e.id) === String(selectEl.value)));
  let next = null;
  for (let offset = 1; offset <= list.length; offset++) {
    const candidate = list[(curIdx + offset) % list.length];
    if (!isProgrammeCompleted(candidate.id, checkType)) {
      next = candidate;
      break;
    }
  }
  if (!next) {
    showToast('All programmes in this zone already have results!', 'success');
    return;
  }
  selectEl.value = next.id;
  selectEl.dispatchEvent(new Event('change'));
}

function renderWinnersTab() {
  const zoneSel = document.getElementById('winner-zone-filter');
  const activeZone = syncZoneFilterSelect(zoneSel);
  const select = document.getElementById('winner-event-select');
  if (select) {
    const selectedEventId = select.value;
    const filteredEvents = getZoneFilteredEvents(activeZone);
    select.innerHTML = '';

    if (filteredEvents.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No programmes available';
      opt.disabled = true;
      opt.selected = true;
      select.appendChild(opt);
    }

    filteredEvents.forEach((evt) => {
      const opt = document.createElement('option');
      opt.value = evt.id;
      const doneTag = isProgrammeCompleted(evt.id, 'winners') ? '✓ ' : '';
      const codeTag = evt.code ? `[${evt.code}] ` : '';
      opt.textContent = `${doneTag}${codeTag}${evt.title} (${evt.category})`;
      select.appendChild(opt);
    });

    if (filteredEvents.length > 0) {
      select.value = filteredEvents.some((evt) => evt.id === selectedEventId) ? selectedEventId : filteredEvents[0].id;
      select.dispatchEvent(new Event('change'));
    }
  }

  // Right column: Saved Places Feed
  const container = document.getElementById('published-winners-container');
  if (!container) return;

  if (cachedWinners.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">No places saved yet.</p>';
    return;
  }

  const rp = getConfiguredRankPoints();

  // Group winners by event
  const byEvent = {};
  cachedWinners.forEach((w) => {
    if (!byEvent[w.event_id]) byEvent[w.event_id] = [];
    byEvent[w.event_id].push(w);
  });

  container.innerHTML = Object.keys(byEvent)
    .map((evtId) => {
      const evt = cachedEvents.find((e) => e.id === evtId);
      const list = byEvent[evtId].sort((a, b) => a.position - b.position);
      const medals = { 1: '1st', 2: '2nd', 3: '3rd' };
      const rankPts = {
        1: evt && evt.points_first !== null && evt.points_first !== undefined && Number.isFinite(Number(evt.points_first)) ? Number(evt.points_first) : rp.first,
        2: evt && evt.points_second !== null && evt.points_second !== undefined && Number.isFinite(Number(evt.points_second)) ? Number(evt.points_second) : rp.second,
        3: evt && evt.points_third !== null && evt.points_third !== undefined && Number.isFinite(Number(evt.points_third)) ? Number(evt.points_third) : rp.third,
      };
      const shareLines = [
        `🏆 *${evt ? evt.title : 'Competition'}* (${evt?.category || 'Official'})`,
        ...list.map((w) => `${medals[w.position] || w.position}: ${w.winner_name}${w.college_name ? ` (${w.college_name})` : ''}`),
        `View full standings: ${getShareablePortalUrl('', 'results.html')}`,
      ].join('\n');
      const waHref = buildWhatsAppShareUrl(shareLines);

      return `
      <div style="border: 1px solid #E2E8F0; border-radius: 14px; padding: 16px; background: #FFFFFF;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 8px; flex-wrap: wrap;">
          <strong style="color: #0F172A; font-size: 0.95rem;">${evt ? escapeHtml(evt.title) : 'Programme'}</strong>
          <div style="display: flex; align-items: center; gap: 6px;">
            <a href="${escapeHtml(waHref)}" target="_blank" rel="noopener" style="font-size: 0.72rem; font-weight: 700; color: #047857; background: #ECFDF5; border: 1px solid #A7F3D0; padding: 2px 8px; border-radius: 999px; text-decoration: none;">Share WhatsApp</a>
            <span class="badge ${list[0]?.published ? 'verified' : 'pending'}">${list[0]?.published ? 'Published' : 'Draft'}</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; gap: 6px; font-size: 0.85rem;">
          ${list
            .map(
              (w) => `
            <div style="display: flex; justify-content: space-between; gap: 8px;">
              <span><strong>${medals[w.position] || w.position}:</strong> ${escapeHtml(w.winner_name)}${w.college_name ? ` <span style="color:#64748B;">(${escapeHtml(w.college_name)})</span>` : ''}</span>
              <span style="color: #7F011F; font-weight: 700; font-family: monospace; white-space: nowrap;">+${rankPts[w.position] ?? 0} pts</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
    })
    .join('');
}

function setupWinnersControls() {
  const form = document.getElementById('winners-form');
  const select = document.getElementById('winner-event-select');
  const winnerZoneSel = document.getElementById('winner-zone-filter');
  const btnWinnersNext = document.getElementById('btn-winners-next-pending');
  const btnAutoFill = document.getElementById('btn-autofill-winners-from-scores');

  winnerZoneSel?.addEventListener('change', () => renderWinnersTab());
  btnWinnersNext?.addEventListener('click', () => jumpToNextPendingProgramme(select, winnerZoneSel, 'winners'));

  if (select) {
    select.addEventListener('change', () => {
      const eventId = select.value;
      populatePlacesDropdowns(eventId);
      const existing = cachedWinners.filter((w) => w.event_id === eventId);
      const w1 = existing.find((w) => w.position === 1);
      const w2 = existing.find((w) => w.position === 2);
      const w3 = existing.find((w) => w.position === 3);

      setPlaceSelection(1, w1 ? w1.winner_name : '', w1 ? w1.college_name : '');
      setPlaceSelection(2, w2 ? w2.winner_name : '', w2 ? w2.college_name : '');
      setPlaceSelection(3, w3 ? w3.winner_name : '', w3 ? w3.college_name : '');

      const pubToggle = document.getElementById('winner-publish-toggle');
      if (pubToggle) {
        pubToggle.checked = existing.length > 0 ? Boolean(existing[0]?.published) : true;
      }

      // Populate datalist autocomplete for compatibility
      const datalist = document.getElementById('winner-competitors-datalist');
      if (datalist) {
        const comps = getPlacesSelectableCandidates(eventId);
        datalist.innerHTML = comps.map((c) => `<option value="${escapeHtml(c.name)}" data-college="${escapeHtml(c.college)}">${escapeHtml(c.college)}</option>`).join('');
      }
    });
  }

  // Sync hidden name & team inputs whenever user picks a place from the dropdown
  [1, 2, 3].forEach((pos) => {
    const placeSel = document.getElementById(`win-${pos}-select`);
    if (placeSel) {
      placeSel.addEventListener('change', () => {
        const chosenOpt = placeSel.options[placeSel.selectedIndex];
        const nameInput = document.getElementById(`win-${pos}-name`);
        const collegeInput = document.getElementById(`win-${pos}-college`);
        if (nameInput) nameInput.value = chosenOpt?.dataset?.name || '';
        if (collegeInput) collegeInput.value = chosenOpt?.dataset?.college || '';
      });
    }
  });

  if (btnAutoFill) {
    btnAutoFill.addEventListener('click', () => {
      const eventId = select?.value;
      if (!eventId) {
        showToast('Select a programme first', 'warning');
        return;
      }
      const rankedAdmin = getRankedScoresForEvent(eventId).filter((r) => r.status === 'scored' && r.scored_judge_count > 0);
      if (rankedAdmin.length > 0) {
        const hasTies = rankedAdmin.slice(0, 3).some((r) => r.is_tied);
        [1, 2, 3].forEach((pos, idx) => {
          const item = rankedAdmin[idx];
          setPlaceSelection(pos, item ? item.team_name : '', item ? item.college_name : '');
        });
        showToast(
          hasTies
            ? `Filled Top ${Math.min(3, rankedAdmin.length)} from saved scores (Tie detected — verify before saving).`
            : `Filled Top ${Math.min(3, rankedAdmin.length)} from saved scores! Click Save Places.`,
          hasTies ? 'warning' : 'success'
        );
        return;
      }

      // Fallback to Judge Portal entries if no direct Admin Desk scores exist
      const festEntries = (cachedJudgmentEntries || []).filter((e) => e.fest_id === eventId);
      const portalRanked = aggregateFestJudgments(festEntries, cachedJudgeTokens);
      if (portalRanked.length > 0) {
        const hasTies = portalRanked.slice(0, 3).some((r) => r.isTied);
        [1, 2, 3].forEach((pos, idx) => {
          const item = portalRanked[idx];
          setPlaceSelection(pos, item ? item.name : '', item ? item.institution : '');
        });
        showToast(
          hasTies
            ? `Filled Top ${Math.min(3, portalRanked.length)} from Judge Portal (Tie detected — review before saving).`
            : `Filled Top ${Math.min(3, portalRanked.length)} from Judge Portal! Click Save Places.`,
          hasTies ? 'warning' : 'success'
        );
        return;
      }

      showToast('No saved scores found for this programme yet', 'warning');
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const eventId = select?.value;
      if (!eventId) {
        showToast('Please select a programme first.', 'warning');
        return;
      }
      const isPublished = document.getElementById('winner-publish-toggle')?.checked ?? true;

      const winnersArray = [1, 2, 3]
        .map((pos) => {
          const sel = document.getElementById(`win-${pos}-select`);
          const chosenOpt = sel && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
          const winnerName = (chosenOpt?.dataset?.name || document.getElementById(`win-${pos}-name`)?.value || '').trim();
          const collegeName = (chosenOpt?.dataset?.college || document.getElementById(`win-${pos}-college`)?.value || '').trim();
          return {
            position: pos,
            winner_name: winnerName,
            college_name: collegeName,
          };
        })
        .filter((w) => w.winner_name.length > 0);

      if (winnersArray.length === 0) {
        showToast('Please select at least 1st place before saving.', 'warning');
        return;
      }

      try {
        await db.saveWinners(eventId, winnersArray, isPublished);
        cachedWinners = await db.getWinners();
        renderWinnersTab();
        renderAnalyticsTab();
        showToast('Places saved and published successfully', 'success');
      } catch (err) {
        showToast('Failed to save places: ' + err.message, 'error');
      }
    });
  }
}

// Format helpers
function formatDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

function formatTime(isoStr) {
  if (!isoStr) return 'Checked In';
  const d = new Date(isoStr);
  return isNaN(d.getTime()) ? 'Checked In' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// ==============================================================================
// 10. UTILITIES & TOAST NOTIFICATIONS
// ==============================================================================

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast';

  const icons = {
    success: 'check-circle',
    error: 'alert-circle',
    warning: 'alert-triangle',
    info: 'info',
  };

  const borders = {
    success: 'var(--status-verified)',
    error: 'var(--status-rejected)',
    warning: 'var(--status-pending)',
    info: 'var(--fest-gold)',
  };

  toast.style.borderLeftColor = borders[type] || 'var(--fest-gold)';
  toast.innerHTML = `
    <i data-lucide="${icons[type] || 'info'}" style="width: 18px; height: 18px;"></i>
    <span>${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);
  initLucide();

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[&<>'"]/g, (tag) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag));
}

// ==============================================================================
// 11. ROLE-BASED ACCESS CONTROL (RBAC) & AUDIT TRAIL
// ==============================================================================

function setupRoleSelector() {
  const roleSelect = document.getElementById('admin-role-selector');
  if (!roleSelect) return;

  roleSelect.value = activeRole;
  updateRoleBadge(activeRole);

  roleSelect.addEventListener('change', (e) => {
    setActiveRole(e.target.value);
  });

  const auditFilter = document.getElementById('audit-filter-input');
  if (auditFilter) {
    auditFilter.addEventListener('input', (e) => renderAuditLog(e.target.value));
  }

  const btnExportAudit = document.getElementById('btn-export-audit-csv');
  if (btnExportAudit) {
    btnExportAudit.addEventListener('click', exportAuditCSV);
  }
}

function setActiveRole(role) {
  activeRole = role;
  updateRoleBadge(role);
  logAudit('ROLE_SWITCH', `Switched active operator view to ${role.toUpperCase()}`);

  // Auto-focus tabs based on role
  if (role === 'jury') switchTab('scoring');
  else if (role === 'marshal') switchTab('checkin');
  else if (role === 'stageops') switchTab('stageops');

  showToast(`Switched active view to ${role.toUpperCase()}`, 'info');
}

function updateRoleBadge(role) {
  const badge = document.getElementById('admin-role-badge');
  if (!badge) return;

  const roleStyles = {
    superadmin: { text: 'Executive Admin', class: 'bg-[#7F011F]/10 text-[#7F011F] border border-[#7F011F]/20 font-bold' },
    jury: { text: 'Adjudicator', class: 'bg-amber-50 text-amber-800 border border-amber-200 font-bold' },
    marshal: { text: 'Accreditation', class: 'bg-slate-50 text-slate-900 border border-slate-200 font-bold' },
    stageops: { text: 'Stage Director', class: 'bg-slate-900 text-white font-bold' },
  };

  const current = roleStyles[role] || roleStyles.superadmin;
  badge.textContent = current.text;
  badge.className = `inline-flex px-2.5 py-1 rounded-full text-[11px] font-semibold ${current.class}`;
}

async function logAudit(action, details) {
  try {
    const entry = await db.addAuditLog(action, details, activeRole);
    if (!cachedAuditLogs) cachedAuditLogs = [];
    cachedAuditLogs.unshift(entry);
    renderAuditLog();
    renderRestrictionsTab();
  } catch (e) {
    console.warn('Failed to log audit event:', e);
  }
}

function renderAuditLog(filterText = '') {
  const tbody = document.getElementById('audit-log-body');
  if (!tbody) return;

  const logs = cachedAuditLogs || [];
  const query = (filterText || '').toLowerCase().trim();

  const filtered = logs.filter((log) => {
    if (!query) return true;
    return (
      (log.action || '').toLowerCase().includes(query) ||
      (log.details || '').toLowerCase().includes(query) ||
      (log.role || '').toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="py-6 text-center text-slate-400">
          <div class="whitespace-normal">No audit entries recorded yet. Administrative events appear here in real time.</div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.slice(0, 50).map((log) => {
    const logTs = log.created_at || log.timestamp;
    const timeStr = logTs ? new Date(logTs).toLocaleTimeString() : '—';
    const dateStr = logTs ? new Date(logTs).toLocaleDateString() : '—';
    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-2.5 px-4 text-slate-500 whitespace-nowrap">
          <span class="font-bold text-slate-800">${timeStr}</span>
          <span class="text-[10px] text-slate-400 block">${dateStr}</span>
        </td>
        <td class="py-2.5 px-3">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 uppercase">
            ${escapeHtml(log.role || 'Super Admin')}
          </span>
        </td>
        <td class="py-2.5 px-3 font-bold text-slate-800">
          ${escapeHtml(log.action || 'OPERATION')}
        </td>
        <td class="py-2.5 px-4 text-slate-600 font-normal">
          ${escapeHtml(log.details || '')}
        </td>
      </tr>
    `;
  }).join('');
}

function exportAuditCSV() {
  const logs = cachedAuditLogs || [];
  if (logs.length === 0) {
    showToast('No audit log entries to export', 'warning');
    return;
  }

  const headers = ['Timestamp', 'Role', 'Action', 'Details'];
  const rows = logs.map((l) => [
    l.created_at || l.timestamp || '',
    l.role || '',
    l.action || '',
    l.details || '',
  ]);

  downloadCsvFile(`almurafaqa_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  showToast('Audit log exported successfully', 'success');
}


// ==============================================================================
// 12. STAGE OPERATIONS & RUN-OF-SHOW CONTROLLER
// ==============================================================================

let currentStageId = 'main';

function setupStageOpsControls() {
  // Stage Selector Pills
  document.querySelectorAll('.stage-pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.stage-pill-btn').forEach((b) => {
        b.classList.remove('active', 'bg-white', 'text-slate-900', 'shadow-sm');
        b.classList.add('text-slate-600');
      });
      btn.classList.add('active', 'bg-white', 'text-slate-900', 'shadow-sm');
      btn.classList.remove('text-slate-600');
      currentStageId = btn.getAttribute('data-stage') || 'main';
      renderStageOpsTab();
    });
  });

  // Timer Buttons
  const btnToggleTimer = document.getElementById('btn-toggle-stage-timer');
  if (btnToggleTimer) {
    btnToggleTimer.addEventListener('click', toggleStageTimer);
  }

  const btnResetTimer = document.getElementById('btn-reset-stage-timer');
  if (btnResetTimer) {
    btnResetTimer.addEventListener('click', resetStageTimer);
  }

  // Live Site Sync Button
  const btnSyncLive = document.getElementById('btn-sync-live-site');
  if (btnSyncLive) {
    btnSyncLive.addEventListener('click', syncPerformerToLiveSite);
  }

  // Conclude Performance Button
  const btnConclude = document.getElementById('btn-conclude-stage');
  if (btnConclude) {
    btnConclude.addEventListener('click', concludeStagePerformance);
  }

  // Delay Buttons
  document.querySelectorAll('.btn-stage-delay').forEach((btn) => {
    btn.addEventListener('click', () => {
      const minutes = parseInt(btn.getAttribute('data-minutes') || '0', 10);
      handleStageDelay(minutes);
    });
  });

  // Save AV Notes
  const btnSaveAvNotes = document.getElementById('btn-save-av-notes');
  if (btnSaveAvNotes) {
    btnSaveAvNotes.addEventListener('click', async () => {
      const notes = (document.getElementById('stageops-av-notes')?.value || '').trim();
      if (!cachedStageOps) cachedStageOps = await db.getStageOps();
      if (cachedStageOps.stages && cachedStageOps.stages[currentStageId]) {
        cachedStageOps.stages[currentStageId].av_notes = notes;
        await db.updateStageOps(cachedStageOps);
        logAudit('AV_CUES_SAVED', `Updated sound and cue sheet notes for ${cachedStageOps.stages[currentStageId].name}`);
        showToast('AV cue sheet saved successfully', 'success');
      }
    });
  }

  // Refresh Button
  const btnRefresh = document.getElementById('btn-refresh-stageops');
  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      cachedStageOps = await db.getStageOps();
      renderStageOpsTab();
      showToast('Stage operations queue refreshed', 'info');
    });
  }
}

async function renderStageOpsTab() {
  if (!cachedStageOps) cachedStageOps = await db.getStageOps();
  const ops = cachedStageOps;
  const stage = ops.stages?.[currentStageId] || { name: 'Main Dome', active_performer: '', delay_minutes: 0, av_notes: '' };

  // Update Venue Badge
  const venueBadge = document.getElementById('stageops-venue-badge');
  if (venueBadge) venueBadge.textContent = stage.name;

  // Update Performer Info
  const perfEl = document.getElementById('stageops-current-performer');
  if (perfEl) perfEl.textContent = stage.active_performer || 'No Performer Currently On Stage';

  const evEl = document.getElementById('stageops-current-event');
  if (evEl) evEl.textContent = stage.active_event_title || 'Select event from queue';

  const colEl = document.getElementById('stageops-current-college');
  if (colEl) colEl.textContent = stage.active_college || '—';

  // Update Delay Pill
  const delayPill = document.getElementById('stageops-active-delay-pill');
  if (delayPill) {
    if (stage.delay_minutes > 0) {
      delayPill.textContent = `Delay Active (+${stage.delay_minutes}m)`;
      delayPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800';
    } else {
      delayPill.textContent = 'On Schedule (0m)';
      delayPill.className = 'px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700';
    }
  }

  // AV Notes
  const avNotes = document.getElementById('stageops-av-notes');
  if (avNotes && !avNotes.matches(':focus')) {
    avNotes.value = stage.av_notes || '';
  }

  // Hydrate persistent Stage Restrictions toggles & directive note
  const curfewToggle = document.getElementById('stage-curfew-toggle');
  const greenRoomToggle = document.getElementById('stage-greenroom-restrict');
  const avToggle = document.getElementById('stage-av-embargo');
  const directiveInput = document.getElementById('stage-directive-note');
  const statusEl = document.getElementById('stage-curfew-status');
  if (curfewToggle) curfewToggle.checked = Boolean(ops.stage_curfew);
  if (greenRoomToggle) greenRoomToggle.checked = Boolean(ops.greenroom_restrict);
  if (avToggle) avToggle.checked = Boolean(ops.av_embargo);
  if (directiveInput && !directiveInput.matches(':focus')) {
    directiveInput.value = ops.directive_note || '';
  }
  if (statusEl) {
    if (ops.stage_curfew) {
      statusEl.textContent = 'STAGE HALTED • CURFEW ACTIVE';
      statusEl.className = 'px-2.5 py-0.5 rounded text-[11px] font-bold bg-red-100 text-red-800 border border-red-300';
    } else {
      statusEl.textContent = 'STAGE CLEAR • ADMITTING';
      statusEl.className = 'px-2.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
    }
  }

  // Render Kanban Queues from Registrations & Stage Queue
  renderStageQueues();
}

function renderStageQueues() {
  const queueGreen = document.getElementById('queue-green-room');
  const queueOnDeck = document.getElementById('queue-on-deck');
  const queueCompleted = document.getElementById('queue-completed');

  if (!queueGreen || !queueOnDeck || !queueCompleted) return;

  const regs = cachedRegistrations || [];
  // Registrations that are checked in:
  const checkedInRegs = regs.filter((r) => r.checked_in);

  const opsQueue = cachedStageOps?.queue || [];

  // Group into statuses
  const greenRoomItems = [];
  const onDeckItems = [];
  const completedItems = [];

  // Populate from checkedInRegs
  checkedInRegs.forEach((r) => {
    const queueEntry = opsQueue.find((q) => q.registration_id === r.id);
    const status = queueEntry ? queueEntry.status : 'green_room';

    const item = {
      id: r.id,
      team_name: r.team_name || r.leader_name,
      college_name: r.college_name,
      ticket_code: r.ticket_code,
      event_id: r.event_id,
      event_title: r.events?.title || 'Festival Event',
      status,
    };

    if (status === 'on_deck') onDeckItems.push(item);
    else if (status === 'completed') completedItems.push(item);
    else greenRoomItems.push(item);
  });

  // Update counts
  const cGreen = document.getElementById('badge-count-greenroom');
  if (cGreen) cGreen.textContent = greenRoomItems.length;

  const cDeck = document.getElementById('badge-count-ondeck');
  if (cDeck) cDeck.textContent = onDeckItems.length;

  const cComp = document.getElementById('badge-count-completed');
  if (cComp) cComp.textContent = completedItems.length;

  // Render Green Room
  if (greenRoomItems.length === 0) {
    queueGreen.innerHTML = '<div class="text-center py-4 text-xs text-slate-400">No teams currently in green room.</div>';
  } else {
    queueGreen.innerHTML = greenRoomItems.map((item) => `
      <div class="p-2.5 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-between text-xs hover:border-emerald-500 transition-colors">
        <div class="min-w-0 pr-2">
          <span class="font-bold text-slate-900 block truncate">${escapeHtml(item.team_name)}</span>
          <span class="text-[10px] text-slate-500 truncate block">${escapeHtml(item.college_name)} • ${escapeHtml(item.event_title)}</span>
        </div>
        <button type="button" class="btn-move-ondeck px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-bold shrink-0 transition-colors" data-id="${item.id}">
          Call to Wings
        </button>
      </div>
    `).join('');
  }

  // Render On Deck
  if (onDeckItems.length === 0) {
    queueOnDeck.innerHTML = '<div class="text-center py-4 text-xs text-slate-400">No teams currently on deck.</div>';
  } else {
    queueOnDeck.innerHTML = onDeckItems.map((item) => `
      <div class="p-2.5 bg-amber-50/60 rounded-xl border border-amber-200 shadow-sm flex items-center justify-between text-xs">
        <div class="min-w-0 pr-2">
          <span class="font-bold text-amber-900 block truncate">${escapeHtml(item.team_name)}</span>
          <span class="text-[10px] text-amber-700 truncate block">${escapeHtml(item.college_name)} • ${escapeHtml(item.event_title)}</span>
        </div>
        <button type="button" class="btn-send-to-stage px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[10px] font-bold shrink-0 transition-colors shadow-sm" data-id="${item.id}" data-name="${escapeHtml(item.team_name)}" data-event="${escapeHtml(item.event_title)}" data-college="${escapeHtml(item.college_name)}">
          Deploy to Stage
        </button>
      </div>
    `).join('');
  }

  // Render Completed
  if (completedItems.length === 0) {
    queueCompleted.innerHTML = '<div class="text-center py-3 text-xs text-slate-400">No concluded performances yet.</div>';
  } else {
    queueCompleted.innerHTML = completedItems.map((item) => `
      <div class="p-2 bg-slate-100 rounded-lg border border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
        <span class="truncate">${escapeHtml(item.team_name)} (${escapeHtml(item.event_title)})</span>
        <span class="text-[10px] text-slate-400 font-bold shrink-0">Done</span>
      </div>
    `).join('');
  }

  // Attach Queue Button Handlers
  document.querySelectorAll('.btn-move-ondeck').forEach((btn) => {
    btn.addEventListener('click', () => {
      const regId = btn.getAttribute('data-id');
      advanceQueueItem(regId, 'on_deck');
    });
  });

  document.querySelectorAll('.btn-send-to-stage').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const regId = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name');
      const eventTitle = btn.getAttribute('data-event');
      const college = btn.getAttribute('data-college');

      if (!cachedStageOps) cachedStageOps = await db.getStageOps();
      if (cachedStageOps.stages && cachedStageOps.stages[currentStageId]) {
        cachedStageOps.stages[currentStageId].active_performer = name;
        cachedStageOps.stages[currentStageId].active_event_title = eventTitle;
        cachedStageOps.stages[currentStageId].active_college = college;
        cachedStageOps.stages[currentStageId].started_at = new Date().toISOString();
        cachedStageOps.stages[currentStageId].status = 'live';

        await db.updateStageOps(cachedStageOps);
        await advanceQueueItem(regId, 'on_stage');

        // Reset and start timer
        stageTimerSeconds = 0;
        startStageTimer();

        logAudit('STAGE_PERFORMER_STARTED', `${name} (${college}) called to stage for ${eventTitle}`);
        showToast(`${name} is now LIVE on stage!`, 'success');
        renderStageOpsTab();
      }
    });
  });
}

async function advanceQueueItem(regId, newStatus) {
  if (!cachedStageOps) cachedStageOps = await db.getStageOps();
  if (!cachedStageOps.queue) cachedStageOps.queue = [];

  const existingIdx = cachedStageOps.queue.findIndex((q) => q.registration_id === regId);
  if (existingIdx >= 0) {
    cachedStageOps.queue[existingIdx].status = newStatus;
  } else {
    cachedStageOps.queue.push({
      registration_id: regId,
      status: newStatus,
      updated_at: new Date().toISOString(),
    });
  }

  await db.updateStageOps(cachedStageOps);
  renderStageQueues();
}

async function handleStageDelay(minutes) {
  if (!cachedStageOps) cachedStageOps = await db.getStageOps();
  const stageName = cachedStageOps.stages?.[currentStageId]?.name || 'Stage';
  await db.setStageDelay(currentStageId, minutes);
  cachedStageOps = await db.getStageOps();

  logAudit('STAGE_DELAY_ADJUSTED', `Adjusted schedule delay on ${stageName} to +${minutes} minutes`);
  showToast(`Schedule buffer set to ${minutes} mins for ${stageName}`, minutes > 0 ? 'warning' : 'info');
  renderStageOpsTab();
}

function toggleStageTimer() {
  const btn = document.getElementById('btn-toggle-stage-timer');
  if (stageTimerRunning) {
    clearInterval(stageTimerInterval);
    stageTimerRunning = false;
    if (btn) btn.innerHTML = '<span class="material-symbols-outlined text-[20px]">play_arrow</span>';
    showToast('Stage stopwatch paused', 'info');
  } else {
    startStageTimer();
    showToast('Stage stopwatch active', 'info');
  }
}

function startStageTimer() {
  const btn = document.getElementById('btn-toggle-stage-timer');
  clearInterval(stageTimerInterval);
  stageTimerRunning = true;
  if (btn) btn.innerHTML = '<span class="material-symbols-outlined text-[20px]">pause</span>';

  stageTimerInterval = setInterval(() => {
    stageTimerSeconds++;
    updateStageStopwatchDisplay();
  }, 1000);
}

function resetStageTimer() {
  clearInterval(stageTimerInterval);
  stageTimerRunning = false;
  stageTimerSeconds = 0;
  updateStageStopwatchDisplay();
  const btn = document.getElementById('btn-toggle-stage-timer');
  if (btn) btn.innerHTML = '<span class="material-symbols-outlined text-[20px]">play_arrow</span>';
}

function updateStageStopwatchDisplay() {
  const el = document.getElementById('stageops-stopwatch');
  if (!el) return;
  const mins = Math.floor(stageTimerSeconds / 60);
  const secs = stageTimerSeconds % 60;
  el.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function syncPerformerToLiveSite() {
  const stage = cachedStageOps?.stages?.[currentStageId];
  if (!stage || !stage.active_performer) {
    showToast('No performer currently active on this stage to broadcast', 'warning');
    return;
  }

  try {
    const settings = await db.getSettings();
    settings.video_title = `${stage.active_performer} • ${stage.active_event_title || 'Live Performance'}`;
    settings.video_venue = stage.name.toUpperCase();
    settings.video_is_live = true;

    await db.updateSettings(settings);
    cachedSettings = settings;

    logAudit('LIVE_SITE_BROADCAST', `Pushed ${stage.active_performer} to public homepage broadcast`);
    showToast(`Broadcasted ${stage.active_performer} to public website frontpage!`, 'success');
  } catch (err) {
    showToast('Failed to sync with live site: ' + err.message, 'error');
  }
}

async function concludeStagePerformance() {
  const stage = cachedStageOps?.stages?.[currentStageId];
  if (!stage || !stage.active_performer) {
    showToast('No performer active to conclude', 'warning');
    return;
  }

  const finishedName = stage.active_performer;
  stage.active_performer = '';
  stage.active_event_title = '';
  stage.active_college = '';
  stage.status = 'idle';

  await db.updateStageOps(cachedStageOps);
  resetStageTimer();

  logAudit('STAGE_PERFORMANCE_CONCLUDED', `Concluded performance for ${finishedName}`);
  showToast(`Performance for ${finishedName} concluded. Next team ready.`, 'success');
  renderStageOpsTab();
}


// ==============================================================================
// 13. JURY ADJUDICATION & TABULATION PORTAL
// ==============================================================================

let scoringMode = 'quick'; // 'quick' | 'bulk' | 'rubric'
let currentPenaltyPoints = 0;
let blindJudgingMode = false;
let bulkExtraRows = [];
const expandedStandingKeys = new Set();

function getActiveScoringEvent(eventId = null) {
  const id = eventId || document.getElementById('scoring-event-select')?.value || '';
  return (cachedEvents || []).find((e) => e.id === id) || null;
}

function getActiveRubricForEvent(eventId = null) {
  const evt = getActiveScoringEvent(eventId);
  return getTrackRubricConfig(evt?.id || eventId || '', evt);
}

function isEventScoringLocked(eventId = null) {
  const evt = getActiveScoringEvent(eventId);
  return Boolean(evt?.scoring_locked);
}

function getEventCompetitors(eventId) {
  if (!eventId) return [];
  const items = [];
  const seen = new Set();
  const studentMap = new Map((cachedTeamStudents || []).map((s) => [s.id, s]));
  const leaderMap = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));

  const addUnique = (entry) => {
    const cleanName = (entry.name || '').trim();
    if (!cleanName) return;
    const normKey = `${cleanName.toLowerCase()}__${(entry.college || '').trim().toLowerCase()}`;
    if (seen.has(normKey)) return;
    seen.add(normKey);
    items.push(entry);
  };

  // 1. Direct Registrations for this event (skip ALM-TL-* duplicates covered by team_assignments)
  (cachedRegistrations || [])
    .filter((r) => r.event_id === eventId && !r.is_restricted && !String(r.ticket_code || '').startsWith('ALM-TL-'))
    .forEach((r) => {
      const baseName = r.team_name || r.leader_name || 'Participant';
      addUnique({
        key: `reg_${r.id}`,
        registration_id: r.id,
        chest: r.ticket_code || '',
        name: baseName,
        college: r.college_name || '',
        source: r.ticket_code ? `Reg (${r.ticket_code})` : 'Registered',
      });
    });

  // 2. Team Leader Portal Assignments & Student Roster for this event
  (cachedTeamAssignments || [])
    .filter((a) => a.event_id === eventId)
    .forEach((a) => {
      const leader = leaderMap.get(a.team_leader_id);
      const inst = leader?.institution_name || leader?.team_name || 'Delegation';
      const sIds = Array.isArray(a.student_ids) ? a.student_ids : [];
      sIds.forEach((sid) => {
        const stu = studentMap.get(sid);
        if (stu) {
          const chest = stu.chest_number || stu.student_code || '';
          addUnique({
            key: `stu_${stu.id}`,
            registration_id: a.registration_id || null,
            chest,
            name: stu.student_name,
            college: inst,
            source: chest ? `Chest ${chest}` : 'Roster',
          });
        }
      });
    });

  // 3. Students whose assigned_events array mentions this eventId
  (cachedTeamStudents || []).forEach((stu) => {
    const evList = Array.isArray(stu.assigned_events) ? stu.assigned_events : [];
    if (evList.some((ev) => ev && ev.event_id === eventId)) {
      const leader = leaderMap.get(stu.team_leader_id);
      const inst = leader?.institution_name || leader?.team_name || 'Delegation';
      const chest = stu.chest_number || stu.student_code || '';
      addUnique({
        key: `stu_${stu.id}`,
        registration_id: null,
        chest,
        name: stu.student_name,
        college: inst,
        source: chest ? `Chest ${chest}` : 'Roster',
      });
    }
  });

  return items;
}

function getRankedScoresForEvent(eventId) {
  return rankEventScores(cachedScores || [], eventId);
}

function formatScoreNum(val) {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
}

function formatBlindInstitution(inst, chest = '', fallback = 'Independent') {
  if (!blindJudgingMode) return inst || fallback;
  return chest ? `Masked (${chest})` : 'Institution Masked';
}

function applyTrackRubricUI(eventId) {
  const rubric = getActiveRubricForEvent(eventId);
  const presetSel = document.getElementById('scoring-rubric-preset');
  if (presetSel) {
    presetSel.value = rubric.key || 'standard';
  }
  const modeNameEl = document.getElementById('scoring-rubric-mode-name');
  if (modeNameEl) modeNameEl.textContent = rubric.name || 'Standard Rubric';

  const summaryChips = document.getElementById('scoring-rubric-summary-chips');
  if (summaryChips) {
    summaryChips.innerHTML = rubric.criteria
      .map((c) => `<span class="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700">${escapeHtml(c.short)}: <strong class="font-mono text-red-700">${c.max}</strong></span>`)
      .join('');
  }

  rubric.criteria.forEach((crit, idx) => {
    const n = idx + 1;
    const lbl = document.getElementById(`rubric-label-${n}`);
    const desc = document.getElementById(`rubric-desc-${n}`);
    const maxSpan = document.getElementById(`score-val-${n}`);
    const slider = document.getElementById(`rubric-crit-${n}`);
    const numEl = document.getElementById(`rubric-num-${n}`);
    const custLabel = document.getElementById(`custom-crit-label-${n}`);
    const custMax = document.getElementById(`custom-crit-max-${n}`);

    if (lbl) lbl.textContent = `${n}. ${crit.label}`;
    if (desc) desc.textContent = crit.description || '';
    if (maxSpan) maxSpan.textContent = `/ ${crit.max}`;
    if (slider) {
      slider.max = String(crit.max);
      const cur = Math.min(crit.max, Math.max(0, Number(slider.value) || 0));
      slider.value = String(cur);
    }
    if (numEl) {
      numEl.max = String(crit.max);
      const cur = Math.min(crit.max, Math.max(0, Number(numEl.value) || 0));
      numEl.value = String(cur);
    }
    if (custLabel) custLabel.value = crit.label;
    if (custMax) custMax.value = String(crit.max);
  });

  updateCustomRubricSumBadge();
  updateFinalScoreCalculation();
}

function updateCustomRubricSumBadge() {
  const badge = document.getElementById('custom-rubric-sum-badge');
  if (!badge) return;
  const total = [1, 2, 3, 4].reduce((s, n) => s + (Number(document.getElementById(`custom-crit-max-${n}`)?.value) || 0), 0);
  badge.textContent = `Total: ${total} / 100`;
  badge.className = total === 100
    ? 'px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-mono font-bold text-xs'
    : 'px-2.5 py-1 rounded-lg bg-red-100 text-red-800 font-mono font-bold text-xs';
}

function updateScoringGovernanceUI(eventId) {
  const locked = isEventScoringLocked(eventId);
  const lockBanner = document.getElementById('scoring-lock-banner');
  const btnSubmit = document.getElementById('btn-submit-score');
  const btnSaveBulk = document.getElementById('btn-save-bulk-scores');
  const statusPill = document.getElementById('scoring-track-status-pill');

  if (lockBanner) lockBanner.classList.toggle('hidden', !locked);
  if (btnSubmit) btnSubmit.disabled = locked;
  if (btnSaveBulk) btnSaveBulk.disabled = locked;

  if (statusPill) {
    if (locked) {
      statusPill.className = 'px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold uppercase tracking-wider';
      statusPill.textContent = 'Track Locked (Certified)';
    } else if (cachedRestrictions?.score_embargo) {
      statusPill.className = 'px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold uppercase tracking-wider';
      statusPill.textContent = 'Public Results Embargoed';
    } else {
      statusPill.className = 'px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase tracking-wider';
      statusPill.textContent = 'Open for Adjudication';
    }
  }
}

function updateJudgePortalImportBanner(eventId) {
  const banner = document.getElementById('scoring-judge-portal-banner');
  const titleEl = document.getElementById('scoring-judge-portal-banner-title');
  const descEl = document.getElementById('scoring-judge-portal-banner-desc');
  if (!banner) return;

  if (!eventId) {
    banner.classList.add('hidden');
    return;
  }

  const portalEntries = (cachedJudgmentEntries || []).filter((e) => e.fest_id === eventId);
  const scoredRowsCount = portalEntries.reduce((cnt, e) => {
    const valid = (Array.isArray(e.scores_or_remarks) ? e.scores_or_remarks : []).filter(
      (rm) => rm && rm.contestant_name && rm.contestant_name !== 'General Jury Note' && (rm.score !== null && rm.score !== undefined && rm.score !== '' || rm.status === 'absent' || rm.status === 'dq')
    );
    return cnt + valid.length;
  }, 0);

  if (portalEntries.length === 0 || scoredRowsCount === 0) {
    banner.classList.add('hidden');
    return;
  }

  if (titleEl) {
    titleEl.textContent = `${portalEntries.length} Judge Portal Submission${portalEntries.length === 1 ? '' : 's'} Ready (${scoredRowsCount} Scorecard Rows)`;
  }
  if (descEl) {
    descEl.textContent = 'Assigned token judges have submitted evaluations for this track. Sync them into the official tabulation ledger below.';
  }
  banner.classList.remove('hidden');
}

function updateScoringTrackKpis(eventId) {
  const competitors = getEventCompetitors(eventId);
  const trackScores = (cachedScores || []).filter((s) => s.event_id === eventId);
  const ranked = getRankedScoresForEvent(eventId);
  const scoredRanked = ranked.filter((r) => r.status === 'scored' && r.scored_judge_count > 0);
  const totalContenders = Math.max(competitors.length, ranked.length);
  const tabulatedCount = ranked.length;
  const pct = totalContenders > 0 ? Math.min(100, Math.round((tabulatedCount / totalContenders) * 100)) : 0;

  const judgeSet = new Set();
  trackScores.forEach((s) => {
    const j = (s.judge_name || '').trim();
    if (j) judgeSet.add(j);
  });
  const judgeNames = Array.from(judgeSet);

  const elCont = document.getElementById('scoring-kpi-contenders');
  const elTab = document.getElementById('scoring-kpi-tabulated');
  const elComp = document.getElementById('scoring-kpi-completion');
  const elJudges = document.getElementById('scoring-kpi-judges');
  const elJudgeNames = document.getElementById('scoring-kpi-judge-names');
  const elMeanHigh = document.getElementById('scoring-kpi-mean-high');
  const elTopGrade = document.getElementById('scoring-kpi-top-grade');
  const elGov = document.getElementById('scoring-kpi-governance');
  const elGovSub = document.getElementById('scoring-kpi-governance-sub');

  if (elCont) elCont.textContent = String(totalContenders);
  if (elTab) elTab.textContent = `${tabulatedCount} / ${totalContenders}`;
  if (elComp) elComp.textContent = `${pct}% Tabulated`;
  if (elJudges) elJudges.textContent = String(judgeNames.length);
  if (elJudgeNames) elJudgeNames.textContent = judgeNames.length > 0 ? judgeNames.join(', ') : 'No judges recorded';

  if (scoredRanked.length > 0) {
    const meanAll = scoredRanked.reduce((sum, r) => sum + r.avg_score, 0) / scoredRanked.length;
    const peak = scoredRanked[0].avg_score;
    const topGrade = evaluateScoreGrade(peak, 100, 'scored');
    if (elMeanHigh) elMeanHigh.textContent = `${formatScoreNum(meanAll)} / ${formatScoreNum(peak)}`;
    if (elTopGrade) elTopGrade.textContent = `Top Grade: ${topGrade.grade} (${topGrade.tier})`;
  } else {
    if (elMeanHigh) elMeanHigh.textContent = '— / —';
    if (elTopGrade) elTopGrade.textContent = 'Awaiting scores';
  }

  const publishedForTrack = (cachedWinners || []).filter((w) => w.event_id === eventId && w.published !== false);
  const hasTopTies = scoredRanked.slice(0, 3).some((r) => r.is_tied);
  const locked = isEventScoringLocked(eventId);
  if (elGov && elGovSub) {
    if (locked) {
      elGov.textContent = 'Locked & Certified';
      elGovSub.textContent = 'Edits blocked by track lock';
    } else if (publishedForTrack.length > 0) {
      elGov.textContent = 'Podium Published';
      elGovSub.textContent = `${publishedForTrack.length} official laureate(s)`;
    } else if (hasTopTies) {
      elGov.textContent = 'Tie Review Needed';
      elGovSub.textContent = 'Tie in Top 3 standings';
    } else {
      elGov.textContent = 'Open Track';
      elGovSub.textContent = 'Ready for jury entries';
    }
  }

  // Judge quick-switch pills
  const pillsBox = document.getElementById('scoring-judge-pills');
  if (pillsBox) {
    const activeJudge = (document.getElementById('scoring-judge-name')?.value || 'Judge 1').trim();
    const pool = Array.from(new Set(['Judge 1', ...judgeNames]));
    pillsBox.innerHTML = pool.map((jName) => {
      const isAct = jName.toLowerCase() === activeJudge.toLowerCase();
      return `
        <button type="button" class="btn-judge-pill px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
          isAct ? 'bg-red-600 text-white border-red-600 shadow-xs' : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
        }" data-judge="${escapeHtml(jName)}">${escapeHtml(jName)}</button>
      `;
    }).join('') + `
      <button type="button" id="btn-add-custom-judge-pill" class="px-2 py-1 rounded-lg border border-dashed border-slate-300 text-slate-500 hover:text-red-700 hover:border-red-300 text-[11px] font-bold cursor-pointer">+ Judge</button>
    `;

    pillsBox.querySelectorAll('.btn-judge-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const jInput = document.getElementById('scoring-judge-name');
        if (jInput) jInput.value = btn.getAttribute('data-judge') || 'Judge 1';
        updateScoringTrackKpis(eventId);
        if (scoringMode === 'bulk') renderBulkScoringSheet(eventId);
      });
    });

    document.getElementById('btn-add-custom-judge-pill')?.addEventListener('click', () => {
      const nextNum = pool.length + 1;
      const customName = prompt('Enter Adjudicator Name:', `Judge ${nextNum}`);
      if (customName && customName.trim()) {
        const jInput = document.getElementById('scoring-judge-name');
        if (jInput) jInput.value = customName.trim();
        updateScoringTrackKpis(eventId);
        if (scoringMode === 'bulk') renderBulkScoringSheet(eventId);
      }
    });
  }
}

function setScoringMode(mode) {
  scoringMode = mode;
  const quickBtn = document.getElementById('btn-score-mode-quick');
  const bulkBtn = document.getElementById('btn-score-mode-bulk');
  const rubricBtn = document.getElementById('btn-score-mode-rubric');

  const activeCls = 'px-3.5 py-1.5 rounded-lg text-xs font-bold bg-[#7F011F] text-white shadow-xs transition-all cursor-pointer';
  const idleCls = 'px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 transition-all cursor-pointer';

  if (quickBtn) quickBtn.className = mode === 'quick' ? activeCls : idleCls;
  if (bulkBtn) bulkBtn.className = mode === 'bulk' ? activeCls : idleCls;
  if (rubricBtn) rubricBtn.className = mode === 'rubric' ? activeCls : idleCls;

  const isRubric = mode === 'rubric';
  document.getElementById('scoring-advanced-kpis')?.classList.toggle('hidden', !isRubric);
  document.getElementById('scoring-rubric-preset-wrap')?.classList.toggle('hidden', !isRubric);
  document.getElementById('scoring-rubric-bar')?.classList.toggle('hidden', !isRubric);
  document.getElementById('score-penalty-details')?.classList.toggle('hidden', !isRubric);

  const singlePanel = document.getElementById('scoring-single-panel');
  const bulkPanel = document.getElementById('scoring-bulk-panel');
  const quickSec = document.getElementById('scoring-quick-section');
  const rubricSec = document.getElementById('scoring-rubric-section');

  const editId = document.getElementById('scoring-edit-id')?.value;
  const submitTextEl = document.getElementById('btn-submit-score-text');
  if (submitTextEl && !editId) {
    submitTextEl.textContent = isRubric ? 'Record Scorecard' : 'Save Score';
  }

  if (mode === 'bulk') {
    singlePanel?.classList.add('hidden');
    bulkPanel?.classList.remove('hidden');
    const evId = document.getElementById('scoring-event-select')?.value;
    renderBulkScoringSheet(evId);
  } else {
    singlePanel?.classList.remove('hidden');
    bulkPanel?.classList.add('hidden');
    if (isRubric) {
      quickSec?.classList.add('hidden');
      rubricSec?.classList.remove('hidden');
    } else {
      quickSec?.classList.remove('hidden');
      rubricSec?.classList.add('hidden');
    }
    updateFinalScoreCalculation();
  }
}

function setupScoringControls() {
  const evSelect = document.getElementById('scoring-event-select');
  const scoringZoneSel = document.getElementById('scoring-zone-filter');
  scoringZoneSel?.addEventListener('change', () => renderScoringTab());
  document.getElementById('btn-scoring-next-pending')?.addEventListener('click', () => {
    jumpToNextPendingProgramme(evSelect, scoringZoneSel, 'scores');
  });
  if (evSelect) {
    evSelect.addEventListener('change', () => {
      bulkExtraRows = [];
      expandedStandingKeys.clear();
      resetScoreEditState();
      applyTrackRubricUI(evSelect.value);
      updateScoringGovernanceUI(evSelect.value);
      updateJudgePortalImportBanner(evSelect.value);
      populateScoringTeams(evSelect.value);
      renderScoringLeaderboard(evSelect.value);
      updateScoringTrackKpis(evSelect.value);
      if (scoringMode === 'bulk') renderBulkScoringSheet(evSelect.value);
    });
  }

  // Judge name manual typing updates pills & bulk grid
  document.getElementById('scoring-judge-name')?.addEventListener('change', () => {
    const evId = evSelect?.value;
    updateScoringTrackKpis(evId);
    if (scoringMode === 'bulk') renderBulkScoringSheet(evId);
  });

  // Blind Mode toggle
  document.getElementById('toggle-blind-judging')?.addEventListener('click', () => {
    blindJudgingMode = !blindJudgingMode;
    const btn = document.getElementById('toggle-blind-judging');
    if (btn) {
      btn.setAttribute('aria-pressed', blindJudgingMode ? 'true' : 'false');
      btn.className = blindJudgingMode
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-700 text-white border border-indigo-700 text-xs font-bold transition-colors shadow-xs cursor-pointer'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-colors cursor-pointer';
      btn.innerHTML = `<span class="material-symbols-outlined text-[16px]">${blindJudgingMode ? 'visibility' : 'visibility_off'}</span><span>Blind Mode: ${blindJudgingMode ? 'ON' : 'OFF'}</span>`;
    }
    const evId = evSelect?.value;
    populateScoringTeams(evId);
    renderScoringLeaderboard(evId);
    if (scoringMode === 'bulk') renderBulkScoringSheet(evId);
    showToast(blindJudgingMode ? 'Blind Adjudication enabled: institution names masked.' : 'Blind Adjudication disabled: institution names visible.', 'info');
  });

  // Rubric preset change & Custom Rubric panel
  document.getElementById('scoring-rubric-preset')?.addEventListener('change', (e) => {
    const evId = evSelect?.value;
    const key = e.target.value;
    if (key === 'custom') {
      document.getElementById('scoring-custom-rubric-panel')?.classList.remove('hidden');
      return;
    }
    const preset = SCORING_RUBRIC_PRESETS[key];
    if (preset && evId) {
      saveTrackRubricConfig(evId, preset);
      applyTrackRubricUI(evId);
      if (scoringMode === 'bulk') renderBulkScoringSheet(evId);
      showToast(`Applied "${preset.name}" rubric weights.`, 'success');
    }
  });

  document.getElementById('btn-toggle-custom-rubric')?.addEventListener('click', () => {
    document.getElementById('scoring-custom-rubric-panel')?.classList.toggle('hidden');
  });
  document.getElementById('btn-cancel-custom-rubric')?.addEventListener('click', () => {
    document.getElementById('scoring-custom-rubric-panel')?.classList.add('hidden');
  });
  [1, 2, 3, 4].forEach((n) => {
    document.getElementById(`custom-crit-max-${n}`)?.addEventListener('input', updateCustomRubricSumBadge);
  });
  document.getElementById('btn-save-custom-rubric')?.addEventListener('click', () => {
    const evId = evSelect?.value;
    if (!evId) return;
    const cols = ['criterion_technical', 'criterion_andalusian', 'criterion_creative', 'criterion_decorum'];
    const criteria = [1, 2, 3, 4].map((n, idx) => {
      const label = (document.getElementById(`custom-crit-label-${n}`)?.value || `Criterion ${n}`).trim();
      const max = Math.max(1, Number(document.getElementById(`custom-crit-max-${n}`)?.value) || 0);
      return {
        col: cols[idx],
        short: label.split(/[\s&,/]+/)[0].slice(0, 8) || `C${n}`,
        label,
        description: 'Custom track evaluation weight',
        max,
      };
    });
    const sum = criteria.reduce((s, c) => s + c.max, 0);
    if (sum !== 100) {
      showToast(`Rubric weights must sum to 100 (currently ${sum}).`, 'warning');
      return;
    }
    saveTrackRubricConfig(evId, { key: 'custom', name: 'Custom Track Rubric', criteria });
    applyTrackRubricUI(evId);
    document.getElementById('scoring-custom-rubric-panel')?.classList.add('hidden');
    if (scoringMode === 'bulk') renderBulkScoringSheet(evId);
    showToast('Custom 100-point rubric applied to this competition track.', 'success');
  });

  // Unlock scoring lock
  document.getElementById('btn-unlock-scoring-track')?.addEventListener('click', async () => {
    const evt = getActiveScoringEvent();
    if (!evt) return;
    if (!confirm(`Unlock scoring governance for "${evt.title}"?`)) return;
    try {
      const updated = await db.saveEvent({ ...evt, scoring_locked: false });
      cachedEvents = await db.getEvents();
      updateScoringGovernanceUI(updated?.id || evt.id);
      updateScoringTrackKpis(updated?.id || evt.id);
      logAudit('TRACK_SCORING_UNLOCKED', `Unlocked scoring governance for ${evt.title}`);
      showToast(`Scoring unlocked for "${evt.title}".`, 'success');
    } catch (err) {
      showToast('Failed to unlock track: ' + err.message, 'error');
    }
  });

  // Import Judge Portal submissions into official scores table
  document.getElementById('btn-import-judge-portal-scores')?.addEventListener('click', importJudgePortalScoresForTrack);

  // Print Saved Places (or Tabulation Sheet in Detailed Marks mode) & Export Track CSV
  document.getElementById('btn-print-tabulation')?.addEventListener('click', () => {
    if (scoringWorkspaceView === 'results') {
      window.print();
      return;
    }
    openTabulationSheetModal(evSelect?.value);
  });
  document.getElementById('btn-trigger-print-tabulation')?.addEventListener('click', () => window.print());
  document.getElementById('btn-export-track-scores')?.addEventListener('click', () => {
    exportScoresCSV(evSelect?.value || null);
  });

  // Mode Switchers
  document.getElementById('btn-score-mode-quick')?.addEventListener('click', () => setScoringMode('quick'));
  document.getElementById('btn-score-mode-bulk')?.addEventListener('click', () => setScoringMode('bulk'));
  document.getElementById('btn-score-mode-rubric')?.addEventListener('click', () => setScoringMode('rubric'));

  // Status selector (Scored / Absent / DQ)
  document.getElementById('scoring-entry-status')?.addEventListener('change', updateFinalScoreCalculation);

  // Manual competitor toggle
  document.getElementById('btn-toggle-manual-competitor')?.addEventListener('click', () => {
    const box = document.getElementById('scoring-manual-competitor-box');
    const select = document.getElementById('scoring-team-select');
    if (!box) return;
    const isHidden = box.classList.contains('hidden');
    box.classList.toggle('hidden', !isHidden);
    if (isHidden) {
      if (select) select.value = '__manual__';
      document.getElementById('scoring-manual-name')?.focus();
    } else if (select && select.options.length > 0) {
      select.selectedIndex = 0;
    }
  });

  document.getElementById('scoring-team-select')?.addEventListener('change', (e) => {
    const box = document.getElementById('scoring-manual-competitor-box');
    if (box) {
      box.classList.toggle('hidden', e.target.value !== '__manual__');
    }
  });

  // Direct Score Input, Slider, Steppers, Presets (0.5 step precision)
  const quickInput = document.getElementById('quick-score-input');
  const quickSlider = document.getElementById('quick-score-slider');
  const setQuickScoreVal = (val) => {
    const rawNum = parseFloat(val);
    const num = Number.isFinite(rawNum) ? Math.max(0, Math.min(100, Math.round(rawNum * 2) / 2)) : 0;
    if (quickInput) quickInput.value = num;
    if (quickSlider) quickSlider.value = num;
    updateFinalScoreCalculation();
  };

  quickInput?.addEventListener('input', () => {
    const rawNum = parseFloat(quickInput.value);
    const clamped = Number.isFinite(rawNum) ? Math.max(0, Math.min(100, rawNum)) : 0;
    if (quickSlider) quickSlider.value = clamped;
    updateFinalScoreCalculation();
  });
  quickSlider?.addEventListener('input', () => setQuickScoreVal(quickSlider.value));

  document.querySelectorAll('.btn-quick-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = parseFloat(btn.getAttribute('data-delta') || '0');
      const cur = parseFloat(quickInput?.value || '0') || 0;
      setQuickScoreVal(cur + delta);
    });
  });

  document.querySelectorAll('.btn-score-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      setQuickScoreVal(btn.getAttribute('data-score'));
    });
  });

  // Dynamic Rubric Sliders + Number Inputs (Bidirectional, decimal 0.5 support)
  ['rubric-crit-1', 'rubric-crit-2', 'rubric-crit-3', 'rubric-crit-4'].forEach((id, idx) => {
    const slider = document.getElementById(id);
    const numEl = document.getElementById(`rubric-num-${idx + 1}`);

    if (slider) {
      slider.addEventListener('input', () => {
        if (numEl) numEl.value = slider.value;
        updateFinalScoreCalculation();
      });
    }
    if (numEl) {
      numEl.addEventListener('input', () => {
        const rubric = getActiveRubricForEvent();
        const max = rubric.criteria[idx]?.max || 30;
        const parsed = parseFloat(numEl.value);
        const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : 0;
        if (slider) slider.value = clamped;
        updateFinalScoreCalculation();
      });
    }
  });

  // Penalty Buttons + Custom Penalty Input
  document.querySelectorAll('.btn-penalty').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pts = parseInt(btn.getAttribute('data-points') || '0', 10);
      const reason = btn.getAttribute('data-reason') || '';
      currentPenaltyPoints = pts;
      const customInp = document.getElementById('score-penalty-custom');
      if (customInp) customInp.value = String(pts);
      const pDisplay = document.getElementById('score-penalty-display');
      if (pDisplay) pDisplay.textContent = `${pts} Pts Deducted`;
      const pReason = document.getElementById('score-penalty-reason');
      if (pReason) pReason.value = reason;
      updateFinalScoreCalculation();
    });
  });

  document.getElementById('score-penalty-custom')?.addEventListener('input', (e) => {
    const pts = Math.max(0, Math.min(50, parseInt(e.target.value || '0', 10) || 0));
    currentPenaltyPoints = pts;
    const pDisplay = document.getElementById('score-penalty-display');
    if (pDisplay) pDisplay.textContent = `${pts} Pts Deducted`;
    updateFinalScoreCalculation();
  });

  document.getElementById('btn-reset-penalties')?.addEventListener('click', () => {
    currentPenaltyPoints = 0;
    const customInp = document.getElementById('score-penalty-custom');
    if (customInp) customInp.value = '0';
    const pDisplay = document.getElementById('score-penalty-display');
    if (pDisplay) pDisplay.textContent = '0 Pts Deducted';
    const pReason = document.getElementById('score-penalty-reason');
    if (pReason) pReason.value = '';
    updateFinalScoreCalculation();
  });

  // Submit / Cancel Edit / Bulk Grid Controls / Push to Podium
  document.getElementById('btn-submit-score')?.addEventListener('click', () => submitScorecard(false));
  document.getElementById('btn-submit-score-next')?.addEventListener('click', () => submitScorecard(true));
  document.getElementById('btn-cancel-edit-score')?.addEventListener('click', resetScoreEditState);
  document.getElementById('btn-save-bulk-scores')?.addEventListener('click', () => saveBulkScores({ autoPublish: false }));
  document.getElementById('btn-save-and-publish-bulk')?.addEventListener('click', () => saveBulkScores({ autoPublish: true }));
  document.getElementById('toggle-bulk-criteria-cols')?.addEventListener('change', () => {
    renderBulkScoringSheet(document.getElementById('scoring-event-select')?.value);
  });
  document.getElementById('btn-add-bulk-row')?.addEventListener('click', () => {
    bulkExtraRows.push({
      key: `extra_${Date.now()}_${bulkExtraRows.length}`,
      registration_id: null,
      chest: '',
      name: '',
      college: '',
      source: 'Manual Grid Entry',
      isManual: true,
    });
    const evId = document.getElementById('scoring-event-select')?.value;
    renderBulkScoringSheet(evId);
  });
  document.getElementById('bulk-grid-search')?.addEventListener('input', () => {
    const query = (document.getElementById('bulk-grid-search')?.value || '').trim().toLowerCase();
    document.querySelectorAll('#scoring-bulk-list .bulk-score-row').forEach((row) => {
      const text = (row.textContent || '').toLowerCase() + ' ' +
        (row.querySelector('.bulk-manual-name')?.value || '').toLowerCase() + ' ' +
        (row.querySelector('.bulk-manual-college')?.value || '').toLowerCase() + ' ' +
        (row.getAttribute('data-chest') || '').toLowerCase();
      row.classList.toggle('hidden', Boolean(query) && !text.includes(query));
    });
  });
  document.getElementById('btn-push-to-podium')?.addEventListener('click', pushLeaderboardToPodium);

  // Print Certificate Button in Modal
  document.getElementById('btn-print-certificate')?.addEventListener('click', () => window.print());
}

function updateFinalScoreCalculation() {
  const status = document.getElementById('scoring-entry-status')?.value || 'scored';
  const rubric = getActiveRubricForEvent();

  let rawTotal = 0;
  if (scoringMode === 'rubric') {
    rawTotal = [1, 2, 3, 4].reduce((sum, n, idx) => {
      const max = rubric.criteria[idx]?.max || 30;
      const val = parseFloat(document.getElementById(`rubric-num-${n}`)?.value || document.getElementById(`rubric-crit-${n}`)?.value || '0');
      const clamped = Number.isFinite(val) ? Math.max(0, Math.min(max, val)) : 0;
      return sum + clamped;
    }, 0);
  } else {
    const val = parseFloat(document.getElementById('quick-score-input')?.value || '0');
    rawTotal = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
  }

  const total = status === 'scored' ? Math.max(0, Math.min(100, Math.round((rawTotal - currentPenaltyPoints) * 100) / 100)) : 0;
  const gradeInfo = evaluateScoreGrade(total, 100, status);

  const totalEl = document.getElementById('score-final-total');
  if (totalEl) {
    totalEl.textContent = status === 'absent' ? 'AB' : status === 'dq' ? 'DQ' : formatScoreNum(total);
  }

  const ring = document.getElementById('score-ring-circle');
  if (ring) {
    const circumference = 188.5;
    ring.setAttribute('stroke-dashoffset', String((circumference - (circumference * gradeInfo.pct) / 100).toFixed(1)));
    ring.setAttribute('stroke', gradeInfo.ringColor);
  }

  const gradeBadge = document.getElementById('score-grade-badge');
  if (gradeBadge) {
    gradeBadge.textContent = gradeInfo.grade;
    gradeBadge.className = `px-2 py-0.5 rounded-md border font-mono font-extrabold text-xs ${gradeInfo.pillClass}`;
  }

  const tierEl = document.getElementById('score-honors-tier');
  if (tierEl) tierEl.textContent = gradeInfo.tier;
}

function resetScoreEditState() {
  const editIdEl = document.getElementById('scoring-edit-id');
  if (editIdEl) editIdEl.value = '';
  const btnTxt = document.getElementById('btn-submit-score-text');
  if (btnTxt) btnTxt.textContent = scoringMode === 'rubric' ? 'Record Scorecard' : 'Save Score';
  document.getElementById('btn-cancel-edit-score')?.classList.add('hidden');
  const statusEl = document.getElementById('scoring-entry-status');
  if (statusEl) statusEl.value = 'scored';
  const remarkEl = document.getElementById('score-judge-remark');
  if (remarkEl) remarkEl.value = '';
  currentPenaltyPoints = 0;
  const penDetails = document.getElementById('score-penalty-details');
  if (penDetails) penDetails.open = false;
  const customPenEl = document.getElementById('score-penalty-custom');
  if (customPenEl) customPenEl.value = '0';
  const pDisplay = document.getElementById('score-penalty-display');
  if (pDisplay) pDisplay.textContent = '0 Pts Deducted';
  const pReason = document.getElementById('score-penalty-reason');
  if (pReason) pReason.value = '';
  updateFinalScoreCalculation();
}

async function renderScoringTab() {
  const evSelect = document.getElementById('scoring-event-select');
  if (!evSelect) return;

  const zoneSel = document.getElementById('scoring-zone-filter');
  const activeZone = syncZoneFilterSelect(zoneSel);
  const events = getZoneFilteredEvents(activeZone);
  if (events.length === 0) {
    evSelect.innerHTML = '<option value="">No competition tracks created yet</option>';
    populateScoringTeams('');
    renderScoringLeaderboard('');
    updateScoringTrackKpis('');
    updateScoringGovernanceUI('');
    updateJudgePortalImportBanner('');
    syncScoringPipelineStrip();
    return;
  }

  const prevSelected = evSelect.value;
  evSelect.innerHTML = events.map((e) => {
    const doneTag = isProgrammeCompleted(e.id, 'scores') ? '✓ ' : '';
    return `<option value="${e.id}">${doneTag}${e.scoring_locked ? '🔒 ' : ''}${e.code ? `[${escapeHtml(e.code)}] ` : ''}${escapeHtml(e.title)} (${escapeHtml(e.category)})</option>`;
  }).join('');

  const activeEventId = events.some((e) => e.id === prevSelected) ? prevSelected : events[0].id;
  evSelect.value = activeEventId;
  applyTrackRubricUI(activeEventId);
  updateScoringGovernanceUI(activeEventId);
  updateJudgePortalImportBanner(activeEventId);
  populateScoringTeams(activeEventId);
  renderScoringLeaderboard(activeEventId);
  updateScoringTrackKpis(activeEventId);
  syncScoringPipelineStrip();
  if (scoringMode === 'bulk') renderBulkScoringSheet(activeEventId);
  setScoringMode(scoringMode);
}

function populateScoringTeams(eventId) {
  const teamSelect = document.getElementById('scoring-team-select');
  if (!teamSelect) return;

  const competitors = getEventCompetitors(eventId);
  let optsHtml = competitors.map((c) => {
    const dispInst = blindJudgingMode
      ? (c.chest ? `Chest ${c.chest}` : 'Blind Contender')
      : (c.college ? `${c.college} • ${c.source}` : c.source);
    return `
      <option value="${escapeHtml(c.key)}" data-reg-id="${escapeHtml(c.registration_id || '')}" data-chest="${escapeHtml(c.chest || '')}" data-name="${escapeHtml(c.name)}" data-college="${escapeHtml(c.college)}">
        ${c.chest ? `[${escapeHtml(c.chest)}] ` : ''}${escapeHtml(c.name)} — ${escapeHtml(dispInst)}
      </option>
    `;
  }).join('');

  optsHtml += `<option value="__manual__">+ Enter Competitor Manually...</option>`;
  teamSelect.innerHTML = optsHtml;

  const manualBox = document.getElementById('scoring-manual-competitor-box');
  if (competitors.length === 0) {
    teamSelect.value = '__manual__';
    manualBox?.classList.remove('hidden');
  } else {
    teamSelect.selectedIndex = 0;
    manualBox?.classList.add('hidden');
  }
}

function updateBulkGridRanks() {
  const rows = Array.from(document.querySelectorAll('#scoring-bulk-list .bulk-score-row'));
  const scored = rows.map((row, i) => {
    const status = row.querySelector('.bulk-status-sel')?.value || 'scored';
    const raw = row.querySelector('.bulk-score-val')?.value?.trim();
    const num = status === 'scored' && raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
    return { row, i, num, status };
  });

  const sorted = scored.filter((x) => x.num !== null).sort((a, b) => b.num - a.num);
  const scoreCounts = new Map();
  sorted.forEach((x) => scoreCounts.set(x.num, (scoreCounts.get(x.num) || 0) + 1));

  const rankMap = new Map();
  let last = null;
  let curRank = 0;
  sorted.forEach((item, pos) => {
    if (last === null || item.num < last) {
      curRank = pos + 1;
      last = item.num;
    }
    rankMap.set(item.i, curRank);
  });

  scored.forEach(({ row, i, num, status }) => {
    const badge = row.querySelector('.bulk-rank-badge');
    const gradeBadge = row.querySelector('.bulk-grade-badge');
    if (gradeBadge) {
      if (status !== 'scored') {
        const g = evaluateScoreGrade(0, 100, status);
        gradeBadge.textContent = g.grade;
        gradeBadge.className = `bulk-grade-badge inline-flex px-2 py-0.5 rounded border font-mono font-bold text-[10px] ${g.pillClass}`;
      } else if (num !== null) {
        const g = evaluateScoreGrade(num, 100, 'scored');
        gradeBadge.textContent = g.grade;
        gradeBadge.className = `bulk-grade-badge inline-flex px-2 py-0.5 rounded border font-mono font-bold text-[10px] ${g.pillClass}`;
      } else {
        gradeBadge.textContent = '—';
        gradeBadge.className = 'bulk-grade-badge font-mono text-[11px] text-slate-400';
      }
    }

    if (!badge) return;
    if (status === 'absent') {
      badge.textContent = 'AB';
      badge.className = 'bulk-rank-badge inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300 font-mono font-bold text-[10px]';
      return;
    }
    if (status === 'dq') {
      badge.textContent = 'DQ';
      badge.className = 'bulk-rank-badge inline-flex px-2 py-0.5 rounded bg-red-100 text-red-800 border border-red-300 font-mono font-bold text-[10px]';
      return;
    }
    const r = rankMap.get(i);
    const isTied = num !== null && (scoreCounts.get(num) || 0) > 1;
    const tieTag = isTied ? ' TIE' : '';
    if (r === 1) {
      badge.textContent = `1ST${tieTag}`;
      badge.className = `bulk-rank-badge inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-200 ring-1 ring-amber-500' : 'bg-amber-100'} text-amber-900 border border-amber-300 font-mono font-bold text-[10px]`;
    } else if (r === 2) {
      badge.textContent = `2ND${tieTag}`;
      badge.className = `bulk-rank-badge inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-800'} border border-slate-300 font-mono font-bold text-[10px]`;
    } else if (r === 3) {
      badge.textContent = `3RD${tieTag}`;
      badge.className = `bulk-rank-badge inline-flex px-2 py-0.5 rounded ${isTied ? 'bg-amber-100 text-amber-900' : 'bg-orange-100 text-orange-900'} border border-orange-200 font-mono font-bold text-[10px]`;
    } else if (r) {
      badge.textContent = `#${r}${tieTag}`;
      badge.className = 'bulk-rank-badge font-mono font-semibold text-[11px] text-slate-600';
    } else {
      badge.textContent = '—';
      badge.className = 'bulk-rank-badge font-mono text-[11px] text-slate-400';
    }
  });

  const progressEl = document.getElementById('bulk-grid-progress');
  if (progressEl) {
    const markedCount = scored.filter((x) => x.num !== null || x.status !== 'scored').length;
    progressEl.textContent = `${markedCount} of ${rows.length} competitor(s) tabulated`;
  }
}

function renderBulkScoringSheet(eventId) {
  const container = document.getElementById('scoring-bulk-list');
  if (!container) return;

  const rubric = getActiveRubricForEvent(eventId);
  const baseCompetitors = getEventCompetitors(eventId);
  const combined = [...baseCompetitors, ...bulkExtraRows];
  if (combined.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center bg-slate-50 text-xs text-slate-500 space-y-2">
        <p>No registered or assigned competitors found for this track yet.</p>
        <p>Click <strong>+ Add Row</strong> above to tabulate participants directly in the grid.</p>
      </div>
    `;
    const progressEl = document.getElementById('bulk-grid-progress');
    if (progressEl) progressEl.textContent = '0 competitor(s)';
    return;
  }

  const judgeName = (document.getElementById('scoring-judge-name')?.value || 'Judge 1').trim().toLowerCase();
  const existingScores = (cachedScores || []).filter((s) => s.event_id === eventId);

  const showCriteriaCols = Boolean(document.getElementById('toggle-bulk-criteria-cols')?.checked);
  const critColCls = showCriteriaCols ? '' : 'hidden';

  const rowsHtml = combined.map((c) => {
    const matchedScore = !c.isManual ? existingScores.find((s) =>
      (s.judge_name || '').trim().toLowerCase() === judgeName &&
      ((c.registration_id && s.registration_id === c.registration_id) ||
       (!c.registration_id && (s.team_name || '').trim().toLowerCase() === c.name.trim().toLowerCase()))
    ) : null;

    const parsedMeta = matchedScore ? parseScoreNotes(matchedScore.notes) : null;
    const isDirect = parsedMeta?.mode === 'direct';
    const c1 = matchedScore && !isDirect ? (parsedMeta?.c1 ?? matchedScore.criterion_technical ?? '') : '';
    const c2 = matchedScore && !isDirect ? (parsedMeta?.c2 ?? matchedScore.criterion_andalusian ?? '') : '';
    const c3 = matchedScore && !isDirect ? (parsedMeta?.c3 ?? matchedScore.criterion_creative ?? '') : '';
    const c4 = matchedScore && !isDirect ? (parsedMeta?.c4 ?? matchedScore.criterion_decorum ?? '') : '';
    const pen = matchedScore ? (matchedScore.penalty_points || 0) : 0;
    const status = parsedMeta?.status || 'scored';
    const remark = parsedMeta?.remark || '';
    const total = matchedScore && status === 'scored' ? (parsedMeta?.exact_total ?? matchedScore.total_score ?? '') : '';
    const chest = c.chest || parsedMeta?.chest || '';

    const identityCell = c.isManual
      ? `<div class="space-y-1 min-w-[175px]">
           <div class="flex gap-1">
             <input type="text" data-col="chest" value="${escapeHtml(chest)}" placeholder="Chest" class="bulk-manual-chest w-16 h-8 px-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] font-bold">
             <input type="text" data-col="name" value="${escapeHtml(c.name)}" placeholder="Competitor *" class="bulk-manual-name flex-1 h-8 px-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900">
           </div>
           <input type="text" data-col="college" value="${escapeHtml(c.college)}" placeholder="Institution / Delegation" class="bulk-manual-college w-full h-7 px-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600">
         </div>`
      : `<div class="min-w-[165px]">
           <div class="flex items-center gap-1.5">
             ${chest ? `<span class="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] font-bold text-slate-700 shrink-0">${escapeHtml(chest)}</span>` : ''}
             <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(c.name)}</span>
           </div>
           <div class="text-[10px] text-slate-500 truncate mt-0.5">${escapeHtml(formatBlindInstitution(c.college, chest))}</div>
         </div>`;

    const critVals = [c1, c2, c3, c4];
    const critCells = rubric.criteria.map((crit, idx) => `
      <td class="${critColCls} py-2 px-1.5 border-l border-slate-200 text-center">
        <input type="number" min="0" max="${crit.max}" step="0.5" data-col="c${idx + 1}" data-max="${crit.max}" value="${escapeHtml(String(critVals[idx]))}" placeholder="0–${crit.max}" ${status !== 'scored' ? 'disabled' : ''} class="bulk-crit-val w-14 h-8 px-1 bg-white border border-slate-300 focus:border-red-600 rounded-lg font-mono text-xs font-bold text-center text-slate-900 focus:outline-none disabled:bg-slate-100">
      </td>
    `).join('');

    return `
      <tr class="bulk-score-row hover:bg-red-50/20 transition-colors"
          data-manual="${c.isManual ? 'true' : 'false'}"
          data-reg-id="${escapeHtml(c.registration_id || '')}"
          data-chest="${escapeHtml(chest)}"
          data-name="${escapeHtml(c.name)}"
          data-college="${escapeHtml(c.college)}"
          data-score-id="${escapeHtml(matchedScore?.id || '')}">
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <span class="bulk-rank-badge font-mono text-[11px] text-slate-400">—</span>
        </td>
        <td class="py-2 px-2.5">${identityCell}</td>
        <td class="py-2 px-2 border-l border-slate-200 text-center bg-slate-50/70">
          <input type="number" min="0" max="100" step="0.5" data-col="total" value="${escapeHtml(String(total))}" placeholder="0–100" ${status !== 'scored' ? 'disabled' : ''} class="bulk-score-val w-16 h-9 px-1.5 bg-white border-2 border-red-200 focus:border-red-600 rounded-lg font-mono text-sm font-extrabold text-center text-red-700 focus:outline-none disabled:bg-slate-100">
        </td>
        ${critCells}
        <td class="${critColCls} py-2 px-1.5 border-l border-slate-200 text-center">
          <input type="number" min="0" max="50" step="1" data-col="pen" value="${pen > 0 ? escapeHtml(String(pen)) : ''}" placeholder="0" ${status !== 'scored' ? 'disabled' : ''} class="bulk-pen-val w-12 h-8 px-1 bg-red-50/60 border border-red-200 focus:border-red-600 rounded-lg font-mono text-xs font-bold text-center text-red-700 focus:outline-none disabled:bg-slate-100">
        </td>
        <td class="py-2 px-2 border-l border-slate-200 text-center whitespace-nowrap">
          <span class="bulk-grade-badge font-mono text-[11px] text-slate-400">—</span>
        </td>
        <td class="py-2 px-1.5 border-l border-slate-200 text-center">
          <select data-col="status" class="bulk-status-sel h-8 px-1.5 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700">
            <option value="scored" ${status === 'scored' ? 'selected' : ''}>OK</option>
            <option value="absent" ${status === 'absent' ? 'selected' : ''}>AB</option>
            <option value="dq" ${status === 'dq' ? 'selected' : ''}>DQ</option>
          </select>
        </td>
        <td class="py-2 px-2 border-l border-slate-200 min-w-[130px]">
          <input type="text" data-col="remark" value="${escapeHtml(remark)}" placeholder="Remark..." class="bulk-remark-val w-full h-8 px-2 bg-white border border-slate-200 rounded-lg text-[11px] text-slate-700">
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="w-full text-left border-collapse text-xs">
      <thead class="bg-slate-100 text-slate-600 font-bold uppercase border-b border-slate-200 sticky top-0 z-10">
        <tr>
          <th class="py-2.5 px-2 text-center w-14">Rank</th>
          <th class="py-2.5 px-2.5">Competitor</th>
          <th class="py-2.5 px-2 text-center border-l border-slate-200">Score<span class="block text-[9px] text-red-600 font-mono">/100</span></th>
          ${rubric.criteria.map((c) => `<th class="${critColCls} py-2.5 px-1.5 text-center border-l border-slate-200" title="${escapeHtml(c.label)}">${escapeHtml(c.short)}<span class="block text-[9px] text-slate-400 font-mono">/${c.max}</span></th>`).join('')}
          <th class="${critColCls} py-2.5 px-1.5 text-center border-l border-slate-200 text-red-700">Pen<span class="block text-[9px] text-red-400 font-mono">-pts</span></th>
          <th class="py-2.5 px-2 text-center border-l border-slate-200">Grade</th>
          <th class="py-2.5 px-1.5 text-center border-l border-slate-200">Status</th>
          <th class="py-2.5 px-2 border-l border-slate-200">Remarks</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-200 bg-white">
        ${rowsHtml}
      </tbody>
    </table>
  `;

  const navVertical = (e) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const col = e.target.getAttribute('data-col');
    if (!col) return;
    const delta = e.key === 'ArrowUp' ? -1 : 1;
    const cells = Array.from(container.querySelectorAll(`[data-col="${col}"]`)).filter((el) => !el.closest('tr')?.classList.contains('hidden'));
    const idx = cells.indexOf(e.target);
    if (idx !== -1 && cells[idx + delta]) {
      e.preventDefault();
      cells[idx + delta].focus();
      cells[idx + delta].select?.();
    }
  };

  const recalcRowFromCrits = (row) => {
    const crits = Array.from(row.querySelectorAll('.bulk-crit-val'));
    const hasAny = crits.some((c) => c.value.trim() !== '');
    const totalEl = row.querySelector('.bulk-score-val');
    const pen = Math.max(0, parseInt(row.querySelector('.bulk-pen-val')?.value || '0', 10) || 0);
    if (totalEl) {
      if (hasAny) {
        const rawSum = crits.reduce((s, c) => s + (parseFloat(c.value) || 0), 0);
        totalEl.value = String(Math.max(0, Math.min(100, Math.round((rawSum - pen) * 100) / 100)));
      } else {
        totalEl.value = '';
      }
    }
    updateBulkGridRanks();
  };

  container.querySelectorAll('.bulk-crit-val').forEach((el) => {
    el.addEventListener('input', () => {
      const max = Number(el.getAttribute('data-max') || 30);
      if (el.value.trim() !== '') {
        const parsed = parseFloat(el.value);
        const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : 0;
        if (parsed > max || parsed < 0) el.value = String(clamped);
      }
      recalcRowFromCrits(el.closest('tr'));
    });
    el.addEventListener('keydown', navVertical);
  });

  container.querySelectorAll('.bulk-pen-val').forEach((el) => {
    el.addEventListener('input', () => {
      const row = el.closest('tr');
      const crits = Array.from(row.querySelectorAll('.bulk-crit-val'));
      if (crits.some((c) => c.value.trim() !== '')) {
        recalcRowFromCrits(row);
      } else {
        updateBulkGridRanks();
      }
    });
    el.addEventListener('keydown', navVertical);
  });

  container.querySelectorAll('.bulk-score-val').forEach((el) => {
    el.addEventListener('input', () => {
      const row = el.closest('tr');
      const valStr = el.value.trim();
      if (valStr !== '') {
        const parsed = parseFloat(valStr);
        const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
        if (parsed > 100 || parsed < 0) el.value = String(clamped);
        // Clear criteria inputs when directly typing aggregate total (honest Direct Aggregate mode)
        row.querySelectorAll('.bulk-crit-val').forEach((inp) => { inp.value = ''; });
      }
      updateBulkGridRanks();
    });
    el.addEventListener('keydown', navVertical);
  });

  container.querySelectorAll('.bulk-status-sel').forEach((sel) => {
    sel.addEventListener('change', () => {
      const row = sel.closest('tr');
      const isScored = sel.value === 'scored';
      row.querySelectorAll('.bulk-crit-val, .bulk-pen-val, .bulk-score-val').forEach((inp) => {
        inp.disabled = !isScored;
      });
      if (!isScored) {
        row.querySelectorAll('.bulk-crit-val, .bulk-score-val').forEach((inp) => { inp.value = ''; });
      }
      updateBulkGridRanks();
    });
  });

  container.querySelectorAll('.bulk-manual-name, .bulk-manual-college, .bulk-manual-chest, .bulk-remark-val').forEach((el) => {
    el.addEventListener('keydown', navVertical);
  });

  updateBulkGridRanks();
}

async function saveBulkScores({ autoPublish = false } = {}) {
  const eventId = document.getElementById('scoring-event-select')?.value;
  const judgeName = (document.getElementById('scoring-judge-name')?.value || 'Judge 1').trim() || 'Judge 1';
  if (!eventId) {
    showToast('Please select a competition track first', 'warning');
    return;
  }
  if (isEventScoringLocked(eventId)) {
    showToast('Scoring is locked for this track. Unlock track governance first.', 'warning');
    return;
  }

  const rubric = getActiveRubricForEvent(eventId);
  const rows = Array.from(document.querySelectorAll('#scoring-bulk-list .bulk-score-row'));
  const toSave = [];

  for (const row of rows) {
    const status = row.querySelector('.bulk-status-sel')?.value || 'scored';
    const rawStr = row.querySelector('.bulk-score-val')?.value?.trim() || '';
    const critInputs = [1, 2, 3, 4].map((n) => row.querySelector(`input[data-col="c${n}"]`));
    const hasCrits = critInputs.some((inp) => inp && inp.value.trim() !== '');

    if (status === 'scored' && !rawStr && !hasCrits) continue;

    const isManual = row.getAttribute('data-manual') === 'true';
    const teamName = isManual
      ? (row.querySelector('.bulk-manual-name')?.value || '').trim()
      : (row.getAttribute('data-name') || 'Competitor');
    const collegeName = isManual
      ? (row.querySelector('.bulk-manual-college')?.value || '').trim()
      : (row.getAttribute('data-college') || '');
    const chest = isManual
      ? (row.querySelector('.bulk-manual-chest')?.value || '').trim()
      : (row.getAttribute('data-chest') || '');
    if (!teamName) continue;

    const cVals = critInputs.map((inp, idx) => {
      const max = rubric.criteria[idx]?.max || 30;
      const parsed = parseFloat(inp?.value || '0');
      return Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : 0;
    });
    const pen = status === 'scored' ? Math.max(0, Math.min(50, parseInt(row.querySelector('.bulk-pen-val')?.value || '0', 10) || 0)) : 0;
    const rawNum = status === 'scored'
      ? (rawStr !== '' ? Math.max(0, Math.min(100, parseFloat(rawStr) || 0)) : Math.max(0, Math.min(100, cVals.reduce((a, b) => a + b, 0) - pen)))
      : 0;
    const mode = hasCrits ? 'rubric' : 'direct';
    const remark = (row.querySelector('.bulk-remark-val')?.value || '').trim();
    const regId = row.getAttribute('data-reg-id') || null;
    const existingId = row.getAttribute('data-score-id') || undefined;

    toSave.push({
      id: existingId || undefined,
      event_id: eventId,
      registration_id: regId || null,
      team_name: teamName,
      college_name: collegeName,
      judge_name: judgeName,
      criterion_technical: mode === 'rubric' ? Math.round(cVals[0]) : 0,
      criterion_andalusian: mode === 'rubric' ? Math.round(cVals[1]) : 0,
      criterion_creative: mode === 'rubric' ? Math.round(cVals[2]) : 0,
      criterion_decorum: mode === 'rubric' ? Math.round(cVals[3]) : 0,
      penalty_points: pen,
      penalty_reason: pen > 0 ? 'Tabulation Grid Deduction' : '',
      total_score: Math.round(rawNum),
      notes: encodeScoreNotes(remark, {
        mode,
        preset: rubric.key || 'standard',
        status,
        chest,
        exact_total: status === 'scored' ? rawNum : null,
        ...(mode === 'rubric' ? { c1: cVals[0], c2: cVals[1], c3: cVals[2], c4: cVals[3] } : {}),
      }),
    });
  }

  if (toSave.length === 0) {
    showToast('Enter marks or mark AB/DQ status for at least one competitor before saving', 'warning');
    return;
  }

  const btn = document.getElementById('btn-save-bulk-scores');
  const btnPub = document.getElementById('btn-save-and-publish-bulk');
  if (btn) btn.disabled = true;
  if (btnPub) btnPub.disabled = true;

  try {
    for (const scoreObj of toSave) {
      await db.saveScore(scoreObj);
    }
    bulkExtraRows = [];
    cachedScores = await db.getScores();
    logAudit('BULK_SCORES_SAVED', `${judgeName} saved ${toSave.length} tabulation rows`);
    showToast(`Saved ${toSave.length} tabulation record(s)!`, 'success');
    renderBulkScoringSheet(eventId);
    renderScoringLeaderboard(eventId);
    updateScoringTrackKpis(eventId);
    renderAnalyticsTab();
    if (autoPublish) {
      await pushLeaderboardToPodium();
    }
  } catch (err) {
    showToast('Failed to save tabulation: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
    if (btnPub) btnPub.disabled = false;
  }
}

async function submitScorecard(advanceNext = false) {
  const evSelect = document.getElementById('scoring-event-select');
  const teamSelect = document.getElementById('scoring-team-select');
  const judgeInput = document.getElementById('scoring-judge-name');

  const eventId = evSelect?.value;
  const teamKey = teamSelect?.value;
  const judgeName = (judgeInput?.value || 'Judge 1').trim() || 'Judge 1';
  const status = document.getElementById('scoring-entry-status')?.value || 'scored';

  if (!eventId) {
    showToast('Please select a competition track first', 'warning');
    return;
  }
  if (isEventScoringLocked(eventId)) {
    showToast('Scoring is locked for this track. Unlock track governance first.', 'warning');
    return;
  }

  let regId = null;
  let teamName = '';
  let collegeName = '';
  let chest = '';

  if (teamKey === '__manual__' || !teamKey) {
    teamName = (document.getElementById('scoring-manual-name')?.value || '').trim();
    collegeName = (document.getElementById('scoring-manual-college')?.value || '').trim();
    chest = (document.getElementById('scoring-manual-chest')?.value || '').trim();
    if (!teamName) {
      showToast('Please enter the participant or team name', 'warning');
      return;
    }
  } else {
    const selectedOpt = teamSelect.options[teamSelect.selectedIndex];
    regId = selectedOpt?.getAttribute('data-reg-id') || null;
    teamName = selectedOpt?.getAttribute('data-name') || 'Competitor';
    collegeName = selectedOpt?.getAttribute('data-college') || '';
    chest = selectedOpt?.getAttribute('data-chest') || '';
  }

  const rubric = getActiveRubricForEvent(eventId);
  const mode = scoringMode === 'rubric' ? 'rubric' : 'direct';
  let cVals = [0, 0, 0, 0];
  let rawTotal = 0;

  if (status === 'scored') {
    if (mode === 'rubric') {
      cVals = [1, 2, 3, 4].map((n, idx) => {
        const max = rubric.criteria[idx]?.max || 30;
        const val = parseFloat(document.getElementById(`rubric-num-${n}`)?.value || document.getElementById(`rubric-crit-${n}`)?.value || '0');
        return Number.isFinite(val) ? Math.max(0, Math.min(max, val)) : 0;
      });
      rawTotal = cVals.reduce((a, b) => a + b, 0);
    } else {
      const val = parseFloat(document.getElementById('quick-score-input')?.value || '0');
      rawTotal = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
    }
  }

  const penalty = status === 'scored' ? (currentPenaltyPoints || 0) : 0;
  const reason = (document.getElementById('score-penalty-reason')?.value || '').trim();
  const remark = (document.getElementById('score-judge-remark')?.value || '').trim();
  const totalExact = status === 'scored' ? Math.max(0, Math.min(100, Math.round((rawTotal - penalty) * 100) / 100)) : 0;

  const editId = document.getElementById('scoring-edit-id')?.value || '';
  const existingMatch = !editId
    ? (cachedScores || []).find((s) =>
        s.event_id === eventId &&
        (s.judge_name || '').trim().toLowerCase() === judgeName.toLowerCase() &&
        ((regId && s.registration_id === regId) ||
         (!regId && (s.team_name || '').trim().toLowerCase() === teamName.toLowerCase() &&
          (s.college_name || '').trim().toLowerCase() === collegeName.toLowerCase()))
      )
    : null;

  const scoreObj = {
    id: editId || existingMatch?.id || undefined,
    event_id: eventId,
    registration_id: regId || null,
    team_name: teamName,
    college_name: collegeName,
    judge_name: judgeName,
    criterion_technical: mode === 'rubric' ? Math.round(cVals[0]) : 0,
    criterion_andalusian: mode === 'rubric' ? Math.round(cVals[1]) : 0,
    criterion_creative: mode === 'rubric' ? Math.round(cVals[2]) : 0,
    criterion_decorum: mode === 'rubric' ? Math.round(cVals[3]) : 0,
    penalty_points: penalty,
    penalty_reason: reason,
    total_score: Math.round(totalExact),
    notes: encodeScoreNotes(remark, {
      mode,
      preset: rubric.key || 'standard',
      status,
      chest,
      exact_total: status === 'scored' ? totalExact : null,
      ...(mode === 'rubric' && status === 'scored' ? { c1: cVals[0], c2: cVals[1], c3: cVals[2], c4: cVals[3] } : {}),
    }),
  };

  try {
    await db.saveScore(scoreObj);
    cachedScores = await db.getScores();

    const dispScore = status === 'scored' ? `${formatScoreNum(totalExact)}/100` : status.toUpperCase();
    logAudit('SCORE_SUBMITTED', `${judgeName} recorded ${dispScore} for ${teamName}${collegeName ? ` (${collegeName})` : ''}`);
    showToast(`Recorded ${dispScore} for ${teamName}!`, 'success');

    resetScoreEditState();
    if (teamKey === '__manual__') {
      const mChest = document.getElementById('scoring-manual-chest');
      const mName = document.getElementById('scoring-manual-name');
      const mCol = document.getElementById('scoring-manual-college');
      if (mChest) mChest.value = '';
      if (mName) mName.value = '';
      if (mCol) mCol.value = '';
    }
    renderScoringLeaderboard(eventId);
    updateScoringTrackKpis(eventId);
    renderAnalyticsTab();

    if (advanceNext && teamSelect && teamSelect.options.length > 1) {
      const scoredNames = new Set(
        (cachedScores || [])
          .filter((s) => String(s.event_id) === String(eventId) && (s.judge_name || '').trim().toLowerCase() === judgeName.toLowerCase())
          .map((s) => (s.team_name || '').trim().toLowerCase())
      );
      const nextOpt = Array.from(teamSelect.options).find(
        (o) => o.value && o.value !== '__manual__' && !scoredNames.has((o.getAttribute('data-name') || '').trim().toLowerCase())
      );
      if (nextOpt) {
        teamSelect.value = nextOpt.value;
        teamSelect.dispatchEvent(new Event('change'));
        document.getElementById('quick-score-input')?.focus();
      } else {
        showToast('All listed participants in this programme are scored!', 'info');
      }
    }
  } catch (err) {
    showToast('Failed to save scorecard: ' + err.message, 'error');
  }
}

async function importJudgePortalScoresForTrack() {
  const eventId = document.getElementById('scoring-event-select')?.value;
  if (!eventId) return;
  if (isEventScoringLocked(eventId)) {
    showToast('Track is locked. Unlock scoring governance before importing Judge Portal entries.', 'warning');
    return;
  }

  const festEntries = (cachedJudgmentEntries || []).filter((e) => e.fest_id === eventId);
  if (festEntries.length === 0) {
    showToast('No Judge Portal submissions found for this track.', 'info');
    return;
  }

  const tokenMap = new Map((cachedJudgeTokens || []).map((t) => [t.id, t]));
  const competitors = getEventCompetitors(eventId);
  const rubric = getActiveRubricForEvent(eventId);
  let imported = 0;

  try {
    for (const entry of festEntries) {
      const tok = entry.judge_tokens || tokenMap.get(entry.judge_token_id);
      const judgeName = (tok?.judge_name || 'Portal Judge').trim();
      const rows = Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : [];

      for (const rm of rows) {
        const name = String(rm?.contestant_name || '').trim();
        if (!name || name === 'General Jury Note') continue;
        const status = rm?.status === 'absent' || rm?.status === 'dq' ? rm.status : 'scored';
        const rawScore = rm?.score !== '' && rm?.score !== null && rm?.score !== undefined ? Number(rm.score) : null;
        if (status === 'scored' && !Number.isFinite(rawScore)) continue;

        const maxTot = Number(rm?.max_total) > 0 ? Number(rm.max_total) : 100;
        const normalized100 = status === 'scored'
          ? Math.max(0, Math.min(100, Math.round((rawScore / maxTot) * 10000) / 100))
          : 0;

        const inst = String(rm?.institution || '').trim();
        const matchedComp = competitors.find((c) => c.name.toLowerCase() === name.toLowerCase());
        const existingScore = (cachedScores || []).find((s) =>
          s.event_id === eventId &&
          (s.judge_name || '').trim().toLowerCase() === judgeName.toLowerCase() &&
          ((matchedComp?.registration_id && s.registration_id === matchedComp.registration_id) ||
           (s.team_name || '').trim().toLowerCase() === name.toLowerCase())
        );

        const critVals = Object.values(rm?.criteria_scores || {}).map((v) => Number(v) || 0);
        const hasFourCrits = critVals.length === 4 && maxTot === 100;

        await db.saveScore({
          id: existingScore?.id || undefined,
          event_id: eventId,
          registration_id: matchedComp?.registration_id || null,
          team_name: name,
          college_name: inst || matchedComp?.college || '',
          judge_name: judgeName,
          criterion_technical: hasFourCrits ? Math.round(critVals[0]) : 0,
          criterion_andalusian: hasFourCrits ? Math.round(critVals[1]) : 0,
          criterion_creative: hasFourCrits ? Math.round(critVals[2]) : 0,
          criterion_decorum: hasFourCrits ? Math.round(critVals[3]) : 0,
          penalty_points: Math.round(Number(rm?.penalty_points || 0)),
          penalty_reason: rm?.penalty_reason || '',
          total_score: Math.round(normalized100),
          notes: encodeScoreNotes(rm?.remarks || '', {
            mode: hasFourCrits ? 'rubric' : 'direct',
            preset: rubric.key || 'standard',
            status,
            chest: rm?.chest_number || matchedComp?.chest || '',
            exact_total: status === 'scored' ? normalized100 : null,
            source: 'judge_portal',
            ...(hasFourCrits ? { c1: critVals[0], c2: critVals[1], c3: critVals[2], c4: critVals[3] } : {}),
          }),
        });
        imported++;
      }
    }

    cachedScores = await db.getScores();
    logAudit('JUDGE_PORTAL_SCORES_IMPORTED', `Imported ${imported} scorecard(s) from Judge Portal for event ${eventId}`);
    showToast(`Synchronized ${imported} scorecard(s) from Judge Portal!`, 'success');
    renderScoringLeaderboard(eventId);
    updateScoringTrackKpis(eventId);
    if (scoringMode === 'bulk') renderBulkScoringSheet(eventId);
    renderAnalyticsTab();
  } catch (err) {
    showToast('Failed to sync Judge Portal scores: ' + err.message, 'error');
  }
}

function loadScoreObjectIntoEditor(sObj) {
  if (!sObj) return;
  const parsed = parseScoreNotes(sObj.notes);
  const targetMode = parsed.mode === 'direct' ? 'quick' : 'rubric';
  setScoringMode(targetMode);

  document.getElementById('scoring-edit-id').value = sObj.id;
  document.getElementById('btn-submit-score-text').textContent = 'Update Scorecard';
  document.getElementById('btn-cancel-edit-score')?.classList.remove('hidden');

  const teamSelect = document.getElementById('scoring-team-select');
  const manualBox = document.getElementById('scoring-manual-competitor-box');
  let matchedOption = null;
  if (teamSelect) {
    matchedOption = Array.from(teamSelect.options).find((opt) =>
      (sObj.registration_id && opt.getAttribute('data-reg-id') === sObj.registration_id) ||
      ((opt.getAttribute('data-name') || '').toLowerCase() === (sObj.team_name || '').toLowerCase())
    );
  }
  if (matchedOption) {
    teamSelect.value = matchedOption.value;
    manualBox?.classList.add('hidden');
  } else if (teamSelect) {
    teamSelect.value = '__manual__';
    manualBox?.classList.remove('hidden');
    if (document.getElementById('scoring-manual-chest')) document.getElementById('scoring-manual-chest').value = parsed.chest || '';
    document.getElementById('scoring-manual-name').value = sObj.team_name || '';
    document.getElementById('scoring-manual-college').value = sObj.college_name || '';
  }

  if (sObj.judge_name) document.getElementById('scoring-judge-name').value = sObj.judge_name;
  const statusEl = document.getElementById('scoring-entry-status');
  if (statusEl) statusEl.value = parsed.status || 'scored';
  const remarkEl = document.getElementById('score-judge-remark');
  if (remarkEl) remarkEl.value = parsed.remark || '';

  currentPenaltyPoints = Number(sObj.penalty_points || 0);
  const penDetails = document.getElementById('score-penalty-details');
  if (penDetails) penDetails.open = currentPenaltyPoints > 0 || Boolean(sObj.penalty_reason);
  const customPenEl = document.getElementById('score-penalty-custom');
  if (customPenEl) customPenEl.value = String(currentPenaltyPoints);
  document.getElementById('score-penalty-display').textContent = `${currentPenaltyPoints} Pts Deducted`;
  document.getElementById('score-penalty-reason').value = sObj.penalty_reason || '';

  const exactTotal = parsed.exact_total !== null ? parsed.exact_total : Number(sObj.total_score || 0);
  if (targetMode === 'rubric') {
    const cArr = [
      parsed.c1 !== null ? parsed.c1 : Number(sObj.criterion_technical || 0),
      parsed.c2 !== null ? parsed.c2 : Number(sObj.criterion_andalusian || 0),
      parsed.c3 !== null ? parsed.c3 : Number(sObj.criterion_creative || 0),
      parsed.c4 !== null ? parsed.c4 : Number(sObj.criterion_decorum || 0),
    ];
    cArr.forEach((val, idx) => {
      const n = idx + 1;
      const slider = document.getElementById(`rubric-crit-${n}`);
      const numEl = document.getElementById(`rubric-num-${n}`);
      if (slider) slider.value = String(val);
      if (numEl) numEl.value = String(val);
    });
  } else {
    const rawVal = Math.min(100, exactTotal + currentPenaltyPoints);
    document.getElementById('quick-score-input').value = String(rawVal);
    document.getElementById('quick-score-slider').value = String(rawVal);
  }
  updateFinalScoreCalculation();
}

async function renderScoringLeaderboard(eventId) {
  const tbody = document.getElementById('scoring-leaderboard-body');
  const alertsBox = document.getElementById('scoring-moderation-alerts');
  if (!tbody) return;

  if (!cachedScores) cachedScores = await db.getScores();
  const ranked = eventId ? getRankedScoresForEvent(eventId) : [];

  if (alertsBox) {
    const scoredOnly = ranked.filter((r) => r.status === 'scored');
    const topTies = scoredOnly.slice(0, 3).filter((r) => r.is_tied);
    const highVar = scoredOnly.filter((r) => r.has_high_variance);
    const alertHtml = [];
    if (topTies.length > 0) {
      alertHtml.push(`
        <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-[11px] flex items-start gap-2 font-semibold">
          <span class="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">balance</span>
          <span>Tie detected in top podium ranks (${escapeHtml(topTies.map((t) => t.team_name).join(', '))}). Ordered by Criterion 1 tie-break (${formatScoreNum(topTies[0].avg_c1)}).</span>
        </div>
      `);
    }
    if (highVar.length > 0) {
      alertHtml.push(`
        <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-[11px] flex items-start gap-2 font-semibold">
          <span class="material-symbols-outlined text-[16px] text-rose-700 shrink-0 mt-0.5">warning</span>
          <span>High judge variance (&ge;15 pts spread) on: ${escapeHtml(highVar.map((h) => `${h.team_name} (Δ${h.spread})`).join(', '))}.</span>
        </div>
      `);
    }
    alertsBox.innerHTML = alertHtml.join('');
    alertsBox.classList.toggle('hidden', alertHtml.length === 0);
  }

  if (ranked.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="py-8 text-center text-slate-400">
          No scorecards recorded yet for this competition track.
        </td>
      </tr>
    `;
    return;
  }

  const evTitle = cachedEvents.find((e) => e.id === eventId)?.title || 'Festival Event';
  const rubric = getActiveRubricForEvent(eventId);

  tbody.innerHTML = ranked.map((r) => {
    const isExpanded = expandedStandingKeys.has(r.group_key);
    let rankBadge = '';
    if (r.status === 'absent') {
      rankBadge = '<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold font-mono text-[10px] border border-slate-300">AB</span>';
    } else if (r.status === 'dq') {
      rankBadge = '<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold font-mono text-[10px] border border-red-300">DQ</span>';
    } else if (r.rank === 1) {
      rankBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded ${r.is_tied ? 'bg-amber-200 ring-1 ring-amber-500' : 'bg-amber-100'} text-amber-900 font-bold font-mono text-[10px] border border-amber-300">${escapeHtml(r.rank_label)}</span>`;
    } else if (r.rank === 2) {
      rankBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-bold font-mono text-[10px] border border-slate-300">${escapeHtml(r.rank_label)}</span>`;
    } else if (r.rank === 3) {
      rankBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-orange-50 text-orange-900 font-bold font-mono text-[10px] border border-orange-200">${escapeHtml(r.rank_label)}</span>`;
    } else {
      rankBadge = `<span class="font-mono text-slate-500 font-semibold">${escapeHtml(r.rank_label)}</span>`;
    }

    const rowClass = r.rank === 1 ? 'bg-amber-50/60 font-bold' : r.rank === 2 ? 'bg-slate-50/70' : r.rank === 3 ? 'bg-orange-50/40' : '';
    const spreadText = r.judge_count > 1 && r.min_score !== null ? ` • Spread ${formatScoreNum(r.min_score)}–${formatScoreNum(r.max_score)}` : '';
    const dispInst = formatBlindInstitution(r.college_name, r.chest, 'Participant');

    const judgeBreakdownRow = isExpanded ? `
      <tr class="bg-slate-50/90">
        <td colspan="5" class="p-3 border-t border-slate-200/80">
          <div class="space-y-1.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Individual Adjudicator Scorecards (${r.judges.length})</span>
              <span>${escapeHtml(r.tier)}</span>
            </div>
            ${r.judges.map((j) => {
              const jGrade = evaluateScoreGrade(j.total || 0, 100, j.status);
              const critLine = j.mode === 'rubric' && j.status === 'scored'
                ? `${rubric.criteria[0].short} ${j.c1} • ${rubric.criteria[1].short} ${j.c2} • ${rubric.criteria[2].short} ${j.c3} • ${rubric.criteria[3].short} ${j.c4}`
                : (j.status === 'scored' ? 'Direct Aggregate Entry' : j.status.toUpperCase());
              return `
                <div class="p-2 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-[11px]">
                  <div class="min-w-0">
                    <div class="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>${escapeHtml(j.judge_name)}</span>
                      <span class="px-1.5 py-0.2 rounded border font-mono text-[9px] ${jGrade.pillClass}">${jGrade.grade}</span>
                      ${j.penalty_points > 0 ? `<span class="px-1.5 py-0.2 rounded bg-red-50 text-red-700 font-mono text-[9px]">-${j.penalty_points} pen</span>` : ''}
                    </div>
                    <div class="text-[10px] text-slate-500">${escapeHtml(critLine)}</div>
                    ${j.remark ? `<div class="text-[10px] text-slate-600 italic mt-0.5">"${escapeHtml(j.remark)}"</div>` : ''}
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <span class="font-mono font-extrabold text-red-700 text-xs">${j.status === 'scored' ? formatScoreNum(j.total) : j.status.toUpperCase()}</span>
                    <button type="button" class="btn-edit-score p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 cursor-pointer" title="Edit this Judge's Scorecard" data-score-id="${escapeHtml(j.id)}">
                      <span class="material-symbols-outlined text-[15px]">edit</span>
                    </button>
                    <button type="button" class="btn-del-single-score p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer" title="Delete this Judge's Scorecard" data-score-id="${escapeHtml(j.id)}" data-name="${escapeHtml(r.team_name)} (${escapeHtml(j.judge_name)})">
                      <span class="material-symbols-outlined text-[15px]">delete</span>
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </td>
      </tr>
    ` : '';

    return `
      <tr class="${rowClass} hover:bg-slate-50/80 transition-colors">
        <td class="py-2.5 px-2.5 text-sm font-extrabold whitespace-nowrap">
          ${rankBadge}
        </td>
        <td class="py-2.5 px-2.5 min-w-0">
          <div class="flex items-center gap-1.5">
            ${r.chest ? `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[9px] font-bold shrink-0">${escapeHtml(r.chest)}</span>` : ''}
            <strong class="text-slate-900 truncate">${escapeHtml(r.team_name)}</strong>
          </div>
          <span class="text-[10px] text-slate-500 truncate block">
            ${escapeHtml(dispInst)} • ${r.judge_count} Judge${r.judge_count === 1 ? '' : 's'}${escapeHtml(spreadText)}
            ${r.has_high_variance ? '<span class="ml-1 text-rose-600 font-bold">• Variance!</span>' : ''}
          </span>
        </td>
        <td class="py-2.5 px-2 text-center whitespace-nowrap">
          <span class="inline-flex px-1.5 py-0.5 rounded border font-mono font-bold text-[10px] ${r.grade_info.pillClass}">${escapeHtml(r.grade)}</span>
        </td>
        <td class="py-2.5 px-2 text-right font-mono font-bold text-red-700 text-sm whitespace-nowrap tabular-nums">
          ${escapeHtml(r.avg_display)}
        </td>
        <td class="py-2.5 px-2 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-0.5">
            <button type="button" class="btn-toggle-expand-score p-1 text-slate-400 hover:text-indigo-700 transition-colors cursor-pointer" title="Inspect Judge Scorecards" data-group-key="${escapeHtml(r.group_key)}">
              <span class="material-symbols-outlined text-[16px]">${isExpanded ? 'expand_less' : 'expand_more'}</span>
            </button>
            <button type="button" class="btn-edit-score p-1 text-slate-400 hover:text-blue-600 transition-colors cursor-pointer" title="Edit Latest Scorecard" data-score-id="${escapeHtml(r.last_score?.id || '')}">
              <span class="material-symbols-outlined text-[16px]">edit</span>
            </button>
            ${r.status === 'scored' ? `
              <button type="button" class="btn-cert-gen p-1 text-slate-400 hover:text-amber-600 transition-colors cursor-pointer" title="Print Certificate" data-name="${escapeHtml(r.team_name)}" data-college="${escapeHtml(r.college_name)}" data-event="${escapeHtml(evTitle)}" data-rank="${r.rank || 4}">
                <span class="material-symbols-outlined text-[16px]">workspace_premium</span>
              </button>
            ` : ''}
            <button type="button" class="btn-del-score p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer" title="Delete All Scores for Competitor" data-score-ids="${escapeHtml(r.score_ids.join(','))}" data-name="${escapeHtml(r.team_name)}">
              <span class="material-symbols-outlined text-[16px]">delete</span>
            </button>
          </div>
        </td>
      </tr>
      ${judgeBreakdownRow}
    `;
  }).join('');

  // Expand/collapse per-judge breakdown
  tbody.querySelectorAll('.btn-toggle-expand-score').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gk = btn.getAttribute('data-group-key');
      if (!gk) return;
      if (expandedStandingKeys.has(gk)) expandedStandingKeys.delete(gk);
      else expandedStandingKeys.add(gk);
      renderScoringLeaderboard(eventId);
    });
  });

  // Edit score click handlers (both row-level and judge-level)
  tbody.querySelectorAll('.btn-edit-score').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.getAttribute('data-score-id');
      const sObj = (cachedScores || []).find((s) => s.id === sid);
      loadScoreObjectIntoEditor(sObj);
    });
  });

  // Delete single judge scorecard
  tbody.querySelectorAll('.btn-del-single-score').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (isEventScoringLocked(eventId)) {
        showToast('Track is locked. Unlock scoring governance before deleting scorecards.', 'warning');
        return;
      }
      const sid = btn.getAttribute('data-score-id');
      const label = btn.getAttribute('data-name') || 'this scorecard';
      if (!sid || !confirm(`Delete scorecard for "${label}"?`)) return;
      try {
        await db.deleteScore(sid);
        cachedScores = await db.getScores();
        logAudit('SCORE_DELETED', `Deleted scorecard for ${label}`);
        showToast(`Deleted scorecard for ${label}`, 'info');
        renderScoringLeaderboard(eventId);
        updateScoringTrackKpis(eventId);
        renderAnalyticsTab();
      } catch (err) {
        showToast('Failed to delete scorecard: ' + err.message, 'error');
      }
    });
  });

  // Delete all scorecards for competitor
  tbody.querySelectorAll('.btn-del-score').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (isEventScoringLocked(eventId)) {
        showToast('Track is locked. Unlock scoring governance before deleting scorecards.', 'warning');
        return;
      }
      const name = btn.getAttribute('data-name') || 'this competitor';
      const ids = (btn.getAttribute('data-score-ids') || '').split(',').filter(Boolean);
      if (ids.length === 0) return;
      if (!confirm(`Delete all saved scorecard(s) for "${name}"?`)) return;

      try {
        for (const id of ids) {
          await db.deleteScore(id);
        }
        cachedScores = await db.getScores();
        logAudit('SCORE_DELETED', `Deleted score entries for ${name}`);
        showToast(`Deleted scores for ${name}`, 'info');
        renderScoringLeaderboard(eventId);
        updateScoringTrackKpis(eventId);
        renderAnalyticsTab();
      } catch (err) {
        showToast('Failed to delete score: ' + err.message, 'error');
      }
    });
  });

  // Attach Certificate click handlers
  tbody.querySelectorAll('.btn-cert-gen').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-name');
      const college = btn.getAttribute('data-college');
      const event = btn.getAttribute('data-event');
      const rank = parseInt(btn.getAttribute('data-rank') || '1', 10);
      openCertificateModal(name, college, event, rank);
    });
  });
}

async function pushLeaderboardToPodium() {
  const evSelect = document.getElementById('scoring-event-select');
  const eventId = evSelect?.value;
  if (!eventId) {
    showToast('Please select a competition track first', 'warning');
    return;
  }

  const ranked = getRankedScoresForEvent(eventId).filter((r) => r.status === 'scored' && r.scored_judge_count > 0);
  if (ranked.length === 0) {
    showToast('No valid scored competitors available to publish', 'warning');
    return;
  }

  const topTies = ranked.slice(0, 3).filter((r) => r.is_tied);
  if (topTies.length > 0) {
    const previewList = ranked.slice(0, 3).map((r, i) => `${i + 1}. ${r.team_name} (${r.avg_display}, Crit-1: ${formatScoreNum(r.avg_c1)})`).join('\n');
    if (!confirm(`Tie detected in top positions! Proceed with Criterion-1 tie-breaker order?\n\n${previewList}`)) {
      return;
    }
  }

  const winnersArray = ranked.slice(0, 3).map((r, idx) => ({
    position: idx + 1,
    winner_name: r.team_name,
    college_name: r.college_name,
  }));

  try {
    await db.saveWinners(eventId, winnersArray, true);
    cachedWinners = await db.getWinners();
    renderWinnersTab();
    updateScoringTrackKpis(eventId);
    renderAnalyticsTab();

    const evTitle = cachedEvents.find((e) => e.id === eventId)?.title || 'Event';
    logAudit('PODIUM_PUSHED_FROM_JURY', `Pushed top ${winnersArray.length} certified laureates to official podium for ${evTitle}`);
    showToast(`Top ${winnersArray.length} published directly to Official Results!`, 'success');
  } catch (err) {
    showToast('Failed to push winners: ' + err.message, 'error');
  }
}

function openTabulationSheetModal(eventId) {
  const modal = document.getElementById('modal-tabulation-sheet');
  const body = document.getElementById('tabulation-sheet-body');
  if (!modal || !body) return;

  const evt = getActiveScoringEvent(eventId);
  if (!evt) {
    showToast('Please select a competition track first.', 'warning');
    return;
  }

  const rubric = getActiveRubricForEvent(eventId);
  const ranked = getRankedScoresForEvent(eventId);
  const judgeNames = Array.from(new Set(
    ranked.flatMap((r) => r.judges.map((j) => j.judge_name))
  ));
  const settingsName = cachedSettings?.fest_name || 'Al Murafaqa • QUINTA EDICION';

  body.innerHTML = `
    <div class="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <div class="text-[11px] font-bold uppercase tracking-widest text-red-700">${escapeHtml(settingsName)}</div>
        <h2 class="font-headline text-2xl font-extrabold text-slate-900 mt-0.5">${escapeHtml(evt.title)}</h2>
        <div class="text-xs text-slate-600 mt-1">
          ${evt.code ? `Code: <strong class="font-mono">${escapeHtml(evt.code)}</strong> • ` : ''}
          Division: <strong>${escapeHtml(evt.category)}</strong> •
          Venue: <strong>${escapeHtml(evt.venue || 'Main Stage')}</strong> •
          Rubric: <strong>${escapeHtml(rubric.name)}</strong>
        </div>
      </div>
      <div class="text-left sm:text-right text-xs text-slate-600">
        <div>Generated: <strong>${new Date().toLocaleString()}</strong></div>
        <div>Panel Size: <strong>${judgeNames.length} Adjudicator(s)</strong></div>
      </div>
    </div>

    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
      ${rubric.criteria.map((c, i) => `
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-500">Criterion ${i + 1}</div>
          <div class="font-bold text-slate-900 truncate">${escapeHtml(c.label)}</div>
          <div class="font-mono text-red-700 font-bold">Max ${c.max} pts</div>
        </div>
      `).join('')}
    </div>

    ${ranked.length === 0 ? `
      <div class="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">
        No scores have been recorded for this competition track yet.
      </div>
    ` : `
      <div class="border border-slate-300 rounded-xl overflow-x-auto">
        <table class="w-full text-left text-xs border-collapse">
          <thead class="bg-slate-100 text-slate-700 uppercase font-bold border-b border-slate-300">
            <tr>
              <th class="py-2.5 px-3">Rank</th>
              <th class="py-2.5 px-3">Chest / Code</th>
              <th class="py-2.5 px-3">Competitor</th>
              <th class="py-2.5 px-3">Institution</th>
              ${judgeNames.map((jn) => `<th class="py-2.5 px-2.5 text-center border-l border-slate-200">${escapeHtml(jn)}</th>`).join('')}
              <th class="py-2.5 px-3 text-right border-l border-slate-300">Mean</th>
              <th class="py-2.5 px-2.5 text-center border-l border-slate-200">Grade</th>
              <th class="py-2.5 px-3 border-l border-slate-200">Remarks</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${ranked.map((r) => {
              const jLookup = new Map(r.judges.map((j) => [j.judge_name, j]));
              const remarksSummary = r.judges.filter((j) => j.remark || j.penalty_reason).map((j) => `${j.judge_name}: ${[j.penalty_reason, j.remark].filter(Boolean).join(' — ')}`).join(' | ');
              return `
                <tr class="${r.rank && r.rank <= 3 ? 'bg-amber-50/40' : ''}">
                  <td class="py-2 px-3 font-mono font-bold text-slate-900">${escapeHtml(r.rank_label)}</td>
                  <td class="py-2 px-3 font-mono text-slate-600">${escapeHtml(r.chest || '—')}</td>
                  <td class="py-2 px-3 font-bold text-slate-900">${escapeHtml(r.team_name)}</td>
                  <td class="py-2 px-3 text-slate-600">${escapeHtml(r.college_name || '—')}</td>
                  ${judgeNames.map((jn) => {
                    const j = jLookup.get(jn);
                    const cell = !j ? '—' : j.status === 'scored' ? formatScoreNum(j.total) : j.status.toUpperCase();
                    return `<td class="py-2 px-2.5 text-center border-l border-slate-200 font-mono">${escapeHtml(cell)}</td>`;
                  }).join('')}
                  <td class="py-2 px-3 text-right border-l border-slate-300 font-mono font-extrabold text-red-700">${escapeHtml(r.avg_display)}</td>
                  <td class="py-2 px-2.5 text-center border-l border-slate-200 font-mono font-bold">${escapeHtml(r.grade)}</td>
                  <td class="py-2 px-3 border-l border-slate-200 text-[11px] text-slate-600">${escapeHtml(remarksSummary || '—')}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `}

    <div class="pt-6 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs text-slate-700">
      <div>
        <div class="h-10 border-b border-slate-400 mb-1"></div>
        <div class="font-bold uppercase tracking-wider text-[10px]">Chief Tabulator / Coordinator</div>
      </div>
      <div>
        <div class="h-10 border-b border-slate-400 mb-1"></div>
        <div class="font-bold uppercase tracking-wider text-[10px]">Panel Adjudicator Sign-Off</div>
      </div>
      <div>
        <div class="h-10 border-b border-slate-400 mb-1"></div>
        <div class="font-bold uppercase tracking-wider text-[10px]">Jury Chair / Festival Director</div>
      </div>
    </div>
  `;

  modal.classList.add('show');
}

function openCertificateModal(recipientName, institutionName, eventTitle, rank) {
  const modal = document.getElementById('modal-certificate');
  if (!modal) return;

  const certTitle = document.getElementById('cert-title-type');
  const certName = document.getElementById('cert-recipient-name');
  const certInst = document.getElementById('cert-institution-name');
  const certEvent = document.getElementById('cert-event-title');
  const certRank = document.getElementById('cert-rank-distinction');
  const certCode = document.getElementById('cert-verification-code');

  const rankText = rank === 1 ? 'First Place Distinction (Gold Laureate)' : rank === 2 ? 'Second Place Distinction (Silver Laureate)' : rank === 3 ? 'Third Place Distinction (Bronze Laureate)' : 'Distinguished Academic Participation';

  if (certTitle) certTitle.textContent = rank <= 3 ? 'CERTIFICATE OF MERIT' : 'CERTIFICATE OF PARTICIPATION';
  if (certName) certName.textContent = recipientName;
  if (certInst) certInst.textContent = institutionName;
  if (certEvent) certEvent.textContent = eventTitle;
  if (certRank) certRank.textContent = rankText;
  if (certCode) certCode.textContent = `VERIFIED • ALM-CERT-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  modal.classList.add('show');
}


// ==============================================================================
// 14. LIVE CAMERA QR SCANNER & ACCREDITATION
// ==============================================================================

function setupCameraScanner() {
  const btnOpen = document.getElementById('btn-open-qr-scanner');
  if (btnOpen) {
    btnOpen.addEventListener('click', startLiveCameraScanner);
  }

  const btnBatchBadges = document.getElementById('btn-open-batch-badges');
  if (btnBatchBadges) {
    btnBatchBadges.addEventListener('click', openBatchBadgesModal);
  }

  const btnPrintBadges = document.getElementById('btn-trigger-print-badges');
  if (btnPrintBadges) {
    btnPrintBadges.addEventListener('click', () => window.print());
  }

  const btnToggleAudio = document.getElementById('btn-toggle-camera-audio');
  if (btnToggleAudio) {
    btnToggleAudio.addEventListener('click', () => {
      audioChimeEnabled = !audioChimeEnabled;
      btnToggleAudio.innerHTML = audioChimeEnabled
        ? '<span class="material-symbols-outlined text-[16px]">volume_up</span><span>Audio Chime Enabled</span>'
        : '<span class="material-symbols-outlined text-[16px]">volume_off</span><span>Audio Chime Muted</span>';
      showToast(audioChimeEnabled ? 'Camera audio chime enabled' : 'Camera audio chime muted', 'info');
    });
  }
}

async function startLiveCameraScanner() {
  const modal = document.getElementById('modal-qr-scanner');
  if (!modal) return;
  modal.classList.add('show');

  if (typeof Html5Qrcode === 'undefined') {
    showToast('QR Scanner engine loading. Please try again in a moment.', 'warning');
    return;
  }

  try {
    if (!html5QrScanner) {
      html5QrScanner = new Html5Qrcode('qr-camera-viewport');
    }

    const config = { fps: 15, qrbox: { width: 250, height: 250 } };
    await html5QrScanner.start(
      { facingMode: 'environment' },
      config,
      (decodedText) => onQrCodeScanned(decodedText),
      () => {} // silent frame error handler
    );
    isCameraScanning = true;
  } catch (err) {
    console.warn('Failed to access camera:', err);
    showToast('Camera access permission denied or unavailable. You can also enter the code manually.', 'error');
  }
}

async function stopLiveCameraScanner() {
  if (html5QrScanner && isCameraScanning) {
    try {
      await html5QrScanner.stop();
    } catch (e) {}
    isCameraScanning = false;
  }
}

// Hook modal close to stop camera
document.addEventListener('click', (e) => {
  if (e.target && (e.target.matches('.btn-close-modal') || e.target.id === 'modal-qr-scanner')) {
    stopLiveCameraScanner();
  }
});

function extractQrTicketCode(decodedText) {
  let rawCode = String(decodedText || '').trim();
  try {
    if (rawCode.includes('?')) {
      const parsedUrl = new URL(rawCode, window.location.origin);
      const paramVal = parsedUrl.searchParams.get('id') || parsedUrl.searchParams.get('code') || parsedUrl.searchParams.get('chest') || parsedUrl.searchParams.get('ticket');
      if (paramVal) rawCode = paramVal.trim();
    }
  } catch (e) {}
  rawCode = rawCode.toUpperCase();
  const match = rawCode.match(/[A-Z0-9]{2,8}(?:-[A-Z0-9]{1,8}){1,3}/) || [rawCode];
  return match[0];
}

async function onQrCodeScanned(decodedText) {
  if (!decodedText) return;
  const ticketCode = extractQrTicketCode(decodedText);

  // Play audio chime
  if (audioChimeEnabled) playSuccessChime();

  let matched = findGateCheckInMatch(ticketCode);
  if (!matched) {
    try {
      const [freshRegs, freshStudents] = await Promise.all([
        db.getRegistrations(),
        db.getTeamStudents ? db.getTeamStudents() : [],
      ]);
      cachedRegistrations = freshRegs || [];
      cachedTeamStudents = freshStudents || [];
      matched = findGateCheckInMatch(ticketCode);
    } catch (_) {}
  }

  const resultBox = document.getElementById('qr-modal-result');
  const codeEl = document.getElementById('qr-modal-code');
  const nameEl = document.getElementById('qr-modal-name');
  const evEl = document.getElementById('qr-modal-event');
  const gateZone = document.getElementById('checkin-zone-select')?.value || 'main';

  if (resultBox && codeEl) {
    resultBox.classList.remove('hidden');
    codeEl.textContent = ticketCode;

    if (matched) {
      const isStudent = matched.kind === 'student';
      const found = matched.record;
      const leader = isStudent ? (cachedTeamLeaders || []).find((l) => l.id === found.team_leader_id) : null;
      const dispName = isStudent ? found.student_name : found.leader_name;
      const dispInst = isStudent ? (leader?.institution_name || leader?.team_name || 'Delegation') : found.college_name;
      const dispEvt = isStudent
        ? ((found.assigned_events || []).map((a) => a.event_title).filter(Boolean).join(', ') || `${found.category || 'General'} Delegation`)
        : (found.events?.title || 'Festival Event');

      nameEl.textContent = `${dispName} (${dispInst})`;
      evEl.textContent = `Programme: ${dispEvt}`;
      resultBox.className = 'p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-left space-y-1';

      if (!found.checked_in) {
        try {
          if (isStudent) {
            await db.checkInStudent(found.id, true, gateZone);
            cachedTeamStudents = await db.getTeamStudents();
            logAudit('QR_STUDENT_CHECKIN', `Admitted student ${found.student_name} (${found.chest_number || found.student_code}) at ${gateZone.toUpperCase()} gate`);
          } else {
            await db.checkIn(found.id, true);
            cachedRegistrations = await db.getRegistrations();
            logAudit('QR_CAMERA_CHECKIN', `Admitted ${found.ticket_code} (${found.leader_name}) at ${gateZone.toUpperCase()} gate`);
          }
          renderCheckInTab();
          renderOverview();
          showToast(`Gate Accreditation Confirmed: ${dispName}`, 'success');
        } catch (e) {
          console.error('Check-in error:', e);
          showToast('Gate check-in sync failed: ' + (e.message || 'Database error'), 'error');
        }
      } else {
        showToast(`Pass ${ticketCode} already checked in.`, 'info');
      }
    } else {
      nameEl.textContent = 'Unregistered or External Ticket';
      evEl.textContent = 'Code not found in official festival registry.';
      resultBox.className = 'p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-left space-y-1';
      showToast(`Scanned Code: ${ticketCode}`, 'warning');
    }
  }

  const checkinInput = document.getElementById('checkin-ticket-input');
  if (checkinInput) checkinInput.value = ticketCode;
}

function playSuccessChime() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, audioCtx.currentTime); // A5
    osc.frequency.setValueAtTime(1320, audioCtx.currentTime + 0.08); // E6

    gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + 0.35);
  } catch (e) {}
}

function renderBatchBadgesGrid() {
  const container = document.getElementById('batch-badges-container');
  const countEl = document.getElementById('batch-badges-count');
  const sourceFilter = document.getElementById('batch-badges-source')?.value || 'all';
  const eventFilter = document.getElementById('batch-badges-filter-event')?.value || 'all';
  const categoryFilter = document.getElementById('batch-badges-filter-category')?.value || 'all';
  const statusFilter = document.getElementById('batch-badges-filter-status')?.value || 'all';
  if (!container) return;

  const leaderMap = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const cards = [];

  if (sourceFilter === 'all' || sourceFilter === 'registrations') {
    (cachedRegistrations || []).forEach((r) => {
      if (eventFilter !== 'all' && r.event_id !== eventFilter) return;
      const evtMeta = cachedEvents.find((e) => e.id === r.event_id) || r.events;
      const cat = evtMeta?.category || 'Delegate Pass';
      if (categoryFilter !== 'all' && cat.toLowerCase() !== categoryFilter.toLowerCase()) return;
      if (statusFilter === 'verified' && r.payment_status !== 'verified') return;
      if (statusFilter === 'checked_in' && !r.checked_in) return;
      cards.push({
        kind: 'registration',
        code: r.ticket_code || String(r.id).slice(0, 8),
        title: r.team_name || r.leader_name,
        subtitle: r.college_name || 'Public Registration',
        category: cat,
        eventsText: evtMeta?.title || 'Festival Entry',
        statusLabel: r.checked_in ? 'ADMITTED' : (r.payment_status === 'verified' ? 'ACCREDITED' : 'PENDING'),
        checkedIn: Boolean(r.checked_in),
      });
    });
  }

  if (sourceFilter === 'all' || sourceFilter === 'students') {
    (cachedTeamStudents || []).forEach((s) => {
      const assigned = Array.isArray(s.assigned_events) ? s.assigned_events : [];
      if (eventFilter !== 'all' && !assigned.some((ae) => ae.event_id === eventFilter)) return;
      const cat = s.category || 'Senior';
      if (categoryFilter !== 'all' && cat.toLowerCase() !== categoryFilter.toLowerCase()) return;
      if (statusFilter === 'checked_in' && !s.checked_in) return;
      if (statusFilter === 'verified' && assigned.length === 0) return;
      const leader = leaderMap.get(s.team_leader_id);
      const chest = s.chest_number || s.student_code;
      cards.push({
        kind: 'student',
        code: chest,
        title: s.student_name,
        subtitle: leader?.institution_name || leader?.team_name || 'Delegation Team',
        category: cat,
        eventsText: assigned.length > 0 ? assigned.map((a) => a.event_title).filter(Boolean).join(', ') : 'General Contender',
        statusLabel: s.checked_in ? 'ADMITTED' : 'CHEST PASS',
        checkedIn: Boolean(s.checked_in),
      });
    });
  }

  if (countEl) countEl.textContent = `${cards.length} Card${cards.length === 1 ? '' : 's'}`;

  if (cards.length === 0) {
    container.innerHTML = '<div class="col-span-3 text-center py-12 text-slate-400">No matching passes or delegation chest cards found.</div>';
    return;
  }

  container.innerHTML = cards.slice(0, 60).map((c) => {
    const qrDataUri = buildFallbackQrDataUri(c.code);
    const isChest = c.kind === 'student';
    return `
      <div class="bg-white p-4 rounded-2xl border-2 ${isChest ? 'border-amber-400' : 'border-slate-300'} shadow-sm flex flex-col justify-between text-center relative overflow-hidden" style="break-inside: avoid;">
        <div class="flex items-center justify-between text-[9px] font-bold tracking-widest uppercase mb-2">
          <span class="text-[#7F011F] flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-red-600 inline-block"></span>AL MURAFAQA</span>
          <span class="px-1.5 py-0.5 rounded ${isChest ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}">${isChest ? 'CHEST CARD' : 'GATE PASS'}</span>
        </div>
        ${isChest ? `<div class="font-mono font-black text-xl text-[#7F011F] tracking-wider bg-amber-50 border border-amber-200 rounded-xl py-1 mb-2">${escapeHtml(c.code)}</div>` : ''}
        <div class="my-1">
          <div class="w-20 h-20 mx-auto bg-white rounded-xl border border-slate-200 p-1 flex items-center justify-center mb-2 shadow-inner">
            <img src="${qrDataUri}" alt="Pass QR ${escapeHtml(c.code)}" class="w-full h-full object-contain"/>
          </div>
          <h4 class="font-headline-sm text-base font-extrabold text-slate-900 truncate">${escapeHtml(c.title)}</h4>
          <p class="text-xs text-slate-600 truncate">${escapeHtml(c.subtitle)}</p>
          <span class="inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
            ${escapeHtml(c.category)}
          </span>
          <p class="text-[10px] text-slate-500 mt-1 truncate">${escapeHtml(c.eventsText)}</p>
        </div>
        <div class="pt-2 mt-2 border-t border-slate-100 flex justify-between items-center text-[10px] text-slate-500 font-mono">
          <span>${escapeHtml(c.code)}</span>
          <span class="${c.checkedIn ? 'text-emerald-700' : 'text-amber-700'} font-bold">${escapeHtml(c.statusLabel)}</span>
        </div>
      </div>
    `;
  }).join('');
}

function openBatchBadgesModal(defaultSource = 'all') {
  const modal = document.getElementById('modal-batch-badges');
  const sourceSelect = document.getElementById('batch-badges-source');
  const eventSelect = document.getElementById('batch-badges-filter-event');
  const catSelect = document.getElementById('batch-badges-filter-category');
  if (!modal) return;

  const normalizedSource = typeof defaultSource === 'string' && defaultSource ? defaultSource : 'all';
  if (sourceSelect) {
    sourceSelect.value = normalizedSource;
  }
  if (eventSelect) {
    const prev = eventSelect.value || 'all';
    eventSelect.innerHTML = '<option value="all">All Competitions</option>';
    (cachedEvents || []).forEach((evt) => {
      const opt = document.createElement('option');
      opt.value = evt.id;
      opt.textContent = `${evt.title} (${evt.category})`;
      eventSelect.appendChild(opt);
    });
    eventSelect.value = (cachedEvents || []).some((e) => e.id === prev) ? prev : 'all';
    if (!eventSelect.dataset.bound) {
      eventSelect.dataset.bound = 'true';
      sourceSelect?.addEventListener('change', renderBatchBadgesGrid);
      eventSelect.addEventListener('change', renderBatchBadgesGrid);
      catSelect?.addEventListener('change', renderBatchBadgesGrid);
      document.getElementById('batch-badges-filter-status')?.addEventListener('change', renderBatchBadgesGrid);
    }
  }
  if (catSelect) {
    const prevCat = catSelect.value || 'all';
    const catSet = new Set();
    (cachedCategories || []).forEach((c) => { if (c?.name) catSet.add(c.name); });
    (cachedTeamStudents || []).forEach((s) => { if (s?.category) catSet.add(s.category); });
    (cachedEvents || []).forEach((e) => { if (e?.category) catSet.add(e.category); });
    catSelect.innerHTML = '<option value="all">All Divisions</option>' + Array.from(catSet).sort().map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('');
    catSelect.value = prevCat === 'all' || catSet.has(prevCat) ? prevCat : 'all';
  }

  renderBatchBadgesGrid();
  modal.classList.add('show');
}


// ==============================================================================
// 15. DATA INTELLIGENCE, ANALYTICS & BACKUP
// ==============================================================================

function setupAnalyticsControls() {
  const btnTrophyReport = document.getElementById('btn-export-trophy-report');
  if (btnTrophyReport) {
    btnTrophyReport.addEventListener('click', () => window.print());
  }

  const btnExportRegs = document.getElementById('btn-export-regs-csv');
  if (btnExportRegs) {
    btnExportRegs.addEventListener('click', exportRegistrationsCSV);
  }

  const btnExportScores = document.getElementById('btn-export-scores-csv');
  if (btnExportScores) {
    btnExportScores.addEventListener('click', exportScoresCSV);
  }

  const btnExportWinners = document.getElementById('btn-export-winners-csv');
  if (btnExportWinners) {
    btnExportWinners.addEventListener('click', exportWinnersCSV);
  }

  const btnDownloadBackup = document.getElementById('btn-download-backup-json');
  if (btnDownloadBackup) {
    btnDownloadBackup.addEventListener('click', downloadJsonBackup);
  }

  const btnTriggerRestore = document.getElementById('btn-trigger-restore');
  if (btnTriggerRestore) {
    btnTriggerRestore.addEventListener('click', handleJsonRestore);
  }
}

async function renderAnalyticsTab() {
  const tbody = document.getElementById('championship-table-body');
  if (!tbody) return;

  const winners = cachedWinners || [];
  const regs = cachedRegistrations || [];
  const scores = cachedScores || [];
  const events = cachedEvents || [];

  // Update Top KPIs
  const kpiScored = document.getElementById('kpi-scored-count');
  if (kpiScored) kpiScored.textContent = scores.length;

  const kpiMedals = document.getElementById('kpi-medals-awarded');
  if (kpiMedals) kpiMedals.textContent = winners.length;

  const totalRegs = regs.length;
  const checkedIn = regs.filter((r) => r.checked_in).length;
  const ingressRate = totalRegs > 0 ? Math.round((checkedIn / totalRegs) * 100) : 0;

  const kpiIngress = document.getElementById('kpi-ingress-rate');
  if (kpiIngress) kpiIngress.textContent = `${ingressRate}%`;

  // Unified Championship Calculation (reads per-event points_first/second/third, fallback Settings rank points)
  const rp = getConfiguredRankPoints();
  const summary = computeChampionshipStandings(winners, events, {
    publishedOnly: false,
    defaultPoints: { 1: rp.first, 2: rp.second, 3: rp.third },
  });
  const rankedColleges = summary.teams;

  const kpiLeader = document.getElementById('kpi-championship-leader');
  const kpiPts = document.getElementById('kpi-championship-pts');

  if (rankedColleges.length > 0) {
    if (kpiLeader) kpiLeader.textContent = rankedColleges[0].name;
    if (kpiPts) kpiPts.textContent = `${rankedColleges[0].points} Championship Pts`;
  } else {
    if (kpiLeader) kpiLeader.textContent = 'Awaiting Podium Results';
    if (kpiPts) kpiPts.textContent = '0 Pts';
  }

  updateVisualPodium(rankedColleges);

  const compPill = document.getElementById('analytics-completion-pill');
  if (compPill) {
    compPill.textContent = `${summary.declaredEventsCount} / ${events.length} Declared`;
  }

  const divContainer = document.getElementById('analytics-division-champions');
  if (divContainer) {
    const divKeys = Object.keys(summary.divisions);
    if (divKeys.length === 0) {
      divContainer.innerHTML = '<div class="col-span-full py-6 text-center text-slate-400">No division points recorded yet.</div>';
    } else {
      divContainer.innerHTML = divKeys.map((cat) => {
        const leader = summary.divisions[cat]?.[0];
        if (!leader) return '';
        return `
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <span class="px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-bold text-[10px] uppercase">${escapeHtml(cat)}</span>
              <div class="font-bold text-slate-900 text-xs mt-1 truncate">${escapeHtml(leader.name)}</div>
              <div class="text-[10px] text-slate-500">🥇 ${leader.gold} • 🥈 ${leader.silver} • 🥉 ${leader.bronze}</div>
            </div>
            <div class="text-right shrink-0">
              <div class="font-mono font-extrabold text-base text-red-600">${leader.points}</div>
              <div class="text-[10px] text-slate-400 font-bold">PTS</div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  const indContainer = document.getElementById('analytics-top-individuals');
  if (indContainer) {
    const topStars = summary.topIndividuals.slice(0, 6);
    if (topStars.length === 0) {
      indContainer.innerHTML = '<div class="py-6 text-center text-slate-400">No individual laureates recorded yet.</div>';
    } else {
      indContainer.innerHTML = topStars.map((star, idx) => `
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-6 h-6 rounded-lg ${idx === 0 ? 'bg-amber-400 text-slate-950' : 'bg-slate-200 text-slate-700'} font-mono font-bold text-[11px] flex items-center justify-center shrink-0">#${idx + 1}</span>
            <div class="min-w-0">
              <div class="font-bold text-slate-900 truncate">${escapeHtml(star.name)}</div>
              <div class="text-[10px] text-slate-500 truncate">${escapeHtml(star.college)} • ${star.medals} Medal${star.medals === 1 ? '' : 's'}</div>
            </div>
          </div>
          <span class="font-mono font-extrabold text-sm text-red-600 shrink-0">${star.points} pts</span>
        </div>
      `).join('');
    }
  }

  if (rankedColleges.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="py-8 text-center text-slate-400">
          No official podium results recorded yet. Points compute automatically when results are published.
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = rankedColleges.map((c, idx) => {
      const rankPills = [
        '<span class="inline-flex items-center justify-center px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold font-mono text-[11px] border border-amber-300 shadow-xs">1ST</span>',
        '<span class="inline-flex items-center justify-center px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold font-mono text-[11px] border border-slate-300 shadow-xs">2ND</span>',
        '<span class="inline-flex items-center justify-center px-2 py-0.5 rounded bg-amber-50 text-amber-900 font-bold font-mono text-[11px] border border-amber-200 shadow-xs">3RD</span>',
      ];
      const badge = rankPills[idx] || `<span class="font-mono text-slate-500 font-semibold">#${idx + 1}</span>`;
      const rowClass = idx === 0 ? 'bg-amber-50/70 font-bold' : idx === 1 ? 'bg-slate-50' : idx === 2 ? 'bg-orange-50/40' : '';

      return `
        <tr class="${rowClass} hover:bg-slate-50 transition-colors">
          <td class="py-3 px-4 font-bold text-sm text-slate-800 whitespace-nowrap">
            ${badge}
          </td>
          <td class="py-3 px-4">
            <strong class="text-slate-900 block">${escapeHtml(c.name)}</strong>
            <span class="text-[10px] text-slate-500 font-normal">Accredited Institution</span>
          </td>
          <td class="py-3 px-3 text-center font-bold text-amber-700">${c.gold}</td>
          <td class="py-3 px-3 text-center font-bold text-slate-600">${c.silver}</td>
          <td class="py-3 px-3 text-center font-bold text-orange-700">${c.bronze}</td>
          <td class="py-3 px-4 text-right font-mono font-extrabold text-base text-red-600">
            ${c.points}
          </td>
        </tr>
      `;
    }).join('');
  }

  renderScoringAnalyticsSection();
}

function renderScoringAnalyticsSection() {
  const distEl = document.getElementById('analytics-score-distribution');
  const progBody = document.getElementById('analytics-prog-perf-body');
  const catBody = document.getElementById('analytics-cat-perf-body');
  const judgeBody = document.getElementById('analytics-judge-stats-body');
  const pendingEl = document.getElementById('analytics-pending-reports');
  if (!distEl && !progBody) return;

  const analytics = computeScoringAnalytics({
    events: cachedEvents,
    registrations: cachedRegistrations,
    teamAssignments: cachedTeamAssignments,
    evaluations: cachedNormalizedEvaluations,
    judgeTokens: cachedJudgeTokens,
    judgeAssignments: cachedJudgeTokens,
    approvals: cachedResultApprovals,
  });

  const sEl = document.getElementById('an-sc-submitted');
  const pEl = document.getElementById('an-sc-published');
  const penEl = document.getElementById('an-sc-pending');
  if (sEl) sEl.textContent = analytics.summary.submittedEvaluations;
  if (pEl) pEl.textContent = analytics.summary.publishedResults;
  if (penEl) penEl.textContent = analytics.summary.pendingEvaluations;

  if (distEl) {
    const dist = analytics.scoreDistribution || {};
    const buckets = [
      { key: '90-100', label: '90–100%', cls: 'bg-emerald-600' },
      { key: '80-89', label: '80–89%', cls: 'bg-emerald-500' },
      { key: '70-79', label: '70–79%', cls: 'bg-blue-500' },
      { key: '60-69', label: '60–69%', cls: 'bg-amber-500' },
      { key: '50-59', label: '50–59%', cls: 'bg-orange-500' },
      { key: '<50', label: 'Below 50%', cls: 'bg-red-500' },
    ];
    const maxCount = Math.max(1, ...buckets.map((b) => dist[b.key] || 0));
    distEl.innerHTML = buckets.map((b) => {
      const cnt = dist[b.key] || 0;
      const pct = Math.round((cnt / maxCount) * 100);
      return `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-bold text-slate-700">${b.label}</span>
            <span class="font-mono font-extrabold text-slate-900">${cnt}</span>
          </div>
          <div class="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
            <div class="h-full ${b.cls} rounded-full transition-all" style="width:${cnt > 0 ? Math.max(8, pct) : 0}%"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (progBody) {
    const rows = analytics.byProgramme || [];
    progBody.innerHTML = rows.length === 0
      ? '<tr><td colspan="5" class="py-6 text-center text-slate-400">No programmes configured yet.</td></tr>'
      : rows.map((p) => {
          const wfBadge = p.workflowStatus === 'PUBLISHED'
            ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">PUBLISHED</span>'
            : p.workflowStatus === 'APPROVED'
            ? '<span class="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10px] font-bold">APPROVED</span>'
            : p.workflowStatus === 'SUBMITTED'
            ? '<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold">SUBMITTED</span>'
            : '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">DRAFT</span>';
          return `
            <tr>
              <td class="py-2.5 px-3">
                <div class="font-bold text-slate-900">${escapeHtml(p.title)}</div>
                <div class="text-[10px] text-slate-500">${escapeHtml(p.category)} • ${p.contenderCount} contenders • ${p.judgeCount} judges</div>
              </td>
              <td class="py-2.5 px-2.5 text-center">
                <div class="font-mono font-bold text-slate-800">${p.completionPct}%</div>
                <div class="w-16 mx-auto h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                  <div class="h-full bg-indigo-600 rounded-full" style="width:${p.completionPct}%"></div>
                </div>
              </td>
              <td class="py-2.5 px-2.5 text-center font-mono font-bold text-slate-900">${p.submittedCount > 0 && p.avgScore !== null ? p.avgScore : '—'}</td>
              <td class="py-2.5 px-2.5 text-center font-mono text-slate-600">${p.submittedCount > 0 && p.highScore !== null ? `${p.highScore} / ${p.lowScore}` : '— / —'}</td>
              <td class="py-2.5 px-3 text-right">${wfBadge}</td>
            </tr>
          `;
        }).join('');
  }

  if (catBody) {
    const rows = analytics.byCategory || [];
    catBody.innerHTML = rows.length === 0
      ? '<tr><td colspan="4" class="py-6 text-center text-slate-400">No category evaluations yet.</td></tr>'
      : rows.map((c) => `
          <tr>
            <td class="py-2.5 px-3 font-bold text-slate-900">${escapeHtml(c.category)}</td>
            <td class="py-2.5 px-2.5 text-center font-mono">${c.programmeCount}</td>
            <td class="py-2.5 px-2.5 text-center font-mono">${c.submittedCount}</td>
            <td class="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">${c.submittedCount > 0 && c.avgScore !== null ? `${c.avgScore} / ${c.highScore}` : '—'}</td>
          </tr>
        `).join('');
  }

  if (judgeBody) {
    const rows = analytics.byJudge || [];
    judgeBody.innerHTML = rows.length === 0
      ? '<tr><td colspan="4" class="py-6 text-center text-slate-400">No judges assigned yet.</td></tr>'
      : rows.map((j) => {
          const tok = (cachedJudgeTokens || []).find((t) => (t.judge_name || '') === j.judgeName);
          return `
          <tr>
            <td class="py-2.5 px-3">
              <div class="font-bold text-slate-900">${escapeHtml(j.judgeName)}</div>
              <div class="text-[10px] text-slate-500">${j.assignedProgrammes} programme(s)</div>
            </td>
            <td class="py-2.5 px-2.5 text-center font-mono font-bold">${Number(tok?.weight || 1).toFixed(1)}x</td>
            <td class="py-2.5 px-2.5 text-center font-mono">${j.submittedCount} sub (${j.draftCount} drafts)</td>
            <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-900">${j.submittedCount > 0 && j.avgScore !== null ? j.avgScore : '—'}</td>
          </tr>
        `;
        }).join('');
  }

  if (pendingEl) {
    const pendings = analytics.pendingReport || [];
    pendingEl.innerHTML = pendings.length === 0
      ? '<div class="py-6 text-center text-emerald-700 font-semibold">All assigned evaluations are completed!</div>'
      : pendings.map((r) => `
          <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
            <div>
              <div class="font-bold text-amber-950">${escapeHtml(r.title)}</div>
              <div class="text-[10px] text-amber-800">${escapeHtml(r.category)} • ${r.judgeCount} judge(s) assigned • ${r.contenderCount} contenders</div>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-white border border-amber-300 text-amber-900 font-mono font-bold text-[11px] shrink-0">${r.pendingCount} pending</span>
          </div>
        `).join('');
  }
}

function exportScoresCSV(eventIdFilter = null) {
  const targetEventId = typeof eventIdFilter === 'string' && eventIdFilter ? eventIdFilter : null;
  const allScores = cachedScores || [];
  const scores = targetEventId ? allScores.filter((s) => s.event_id === targetEventId) : allScores;
  if (scores.length === 0) {
    showToast('No score records to export', 'warning');
    return;
  }

  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));
  const rubric = targetEventId ? getActiveRubricForEvent(targetEventId) : SCORING_RUBRIC_PRESETS.standard;
  const headers = [
    'Event Code',
    'Event Title',
    'Chest / Ticket',
    'Competitor',
    'Institution',
    'Judge',
    'Entry Mode',
    'Status',
    'Grade',
    `${rubric.criteria[0].label} (${rubric.criteria[0].max})`,
    `${rubric.criteria[1].label} (${rubric.criteria[1].max})`,
    `${rubric.criteria[2].label} (${rubric.criteria[2].max})`,
    `${rubric.criteria[3].label} (${rubric.criteria[3].max})`,
    'Penalty Pts',
    'Penalty Reason',
    'Net Score (100)',
    'Judge Remarks',
    'Updated At',
  ];

  const rows = scores.map((s) => {
    const evt = eventsById.get(s.event_id) || {};
    const parsed = parseScoreNotes(s.notes);
    const net = parsed.status === 'scored' ? (parsed.exact_total !== null ? parsed.exact_total : (s.total_score || 0)) : 0;
    const gradeInfo = evaluateScoreGrade(net, 100, parsed.status);
    const isRubric = parsed.mode === 'rubric' && parsed.status === 'scored';
    return [
      evt.code || s.event_id,
      evt.title || 'Competition',
      parsed.chest || '',
      s.team_name,
      s.college_name,
      s.judge_name,
      parsed.mode === 'direct' ? 'Direct Aggregate' : 'Structured Rubric',
      parsed.status.toUpperCase(),
      gradeInfo.grade,
      isRubric ? (parsed.c1 ?? s.criterion_technical ?? 0) : '',
      isRubric ? (parsed.c2 ?? s.criterion_andalusian ?? 0) : '',
      isRubric ? (parsed.c3 ?? s.criterion_creative ?? 0) : '',
      isRubric ? (parsed.c4 ?? s.criterion_decorum ?? 0) : '',
      s.penalty_points || 0,
      s.penalty_reason || '',
      parsed.status === 'scored' ? net : parsed.status.toUpperCase(),
      parsed.remark || '',
      s.updated_at || s.created_at || '',
    ];
  });

  const suffix = targetEventId ? `_${(eventsById.get(targetEventId)?.code || 'track').replace(/[^a-z0-9_-]/gi, '')}` : '';
  downloadCsvFile(`almurafaqa_jury_tabulation${suffix}_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  showToast('Jury tabulation exported to CSV successfully', 'success');
}

function exportWinnersCSV() {
  const winners = cachedWinners || [];
  if (winners.length === 0) {
    showToast('No podium winners to export', 'warning');
    return;
  }

  const headers = ['Event Title', 'Position', 'Winner / Team', 'Institution', 'Published At'];
  const rows = winners.map((w) => [
    w.events?.title || 'Competition',
    w.position,
    w.winner_name,
    w.college_name,
    w.created_at,
  ]);

  downloadCsvFile(`almurafaqa_official_podium_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  showToast('Official podium roster exported successfully', 'success');
}

async function downloadJsonBackup() {
  try {
    const backup = await db.getFullBackup();
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backup, null, 2));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute('href', dataStr);
    dlAnchorElem.setAttribute('download', `almurafaqa_cloud_snapshot_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(dlAnchorElem);
    dlAnchorElem.click();
    document.body.removeChild(dlAnchorElem);

    logAudit('DATABASE_BACKUP_DOWNLOAD', 'Exported full JSON cloud snapshot');
    showToast('Complete festival snapshot downloaded as JSON file!', 'success');
  } catch (err) {
    showToast('Failed to create backup: ' + err.message, 'error');
  }
}

async function handleJsonRestore() {
  const fileInput = document.getElementById('restore-backup-file');
  if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
    showToast('Please select a valid .json backup file first', 'warning');
    return;
  }

  const file = fileInput.files[0];
  if (!String(file.name || '').toLowerCase().endsWith('.json')) {
    showToast('Backup file must have a .json extension.', 'warning');
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    showToast('Backup file exceeds the 25 MB limit.', 'warning');
    return;
  }
  const reader = new FileReader();

  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid backup structure: expected a JSON object.');
      }
      // Strip dangerous prototype-pollution keys recursively
      const hasUnsafeKeys = (obj) => {
        if (!obj || typeof obj !== 'object') return false;
        if (Object.prototype.hasOwnProperty.call(obj, '__proto__') ||
            Object.prototype.hasOwnProperty.call(obj, 'constructor') ||
            Object.prototype.hasOwnProperty.call(obj, 'prototype')) return true;
        return Object.values(obj).some((v) => typeof v === 'object' && v !== null && hasUnsafeKeys(v));
      };
      if (hasUnsafeKeys(parsed)) {
        throw new Error('Backup JSON rejected: contains unsafe property names.');
      }
      if (!confirm('Are you sure you want to restore from this backup file? Existing data collections will be updated with the snapshot contents.')) {
        return;
      }

      await db.restoreBackup(parsed);
      await loadAllData();
      showToast('Database successfully restored from JSON backup archive!', 'success');
    } catch (err) {
      showToast('Restore failed: ' + err.message, 'error');
    }
  };

  reader.readAsText(file);
}

// ==============================================================================
// 16. INTERACTIVE HUD, COMMAND PALETTE (CTRL+K) & VISUAL MISSION CONTROL
// ==============================================================================

let globalAudioMuted = false;
let audioVisualizerInterval = null;

function setupCommandPalette() {
  const triggerBtn = document.getElementById('btn-trigger-cmd-palette');
  const modal = document.getElementById('modal-command-palette');
  const input = document.getElementById('cmd-palette-input');
  const resultsContainer = document.getElementById('cmd-palette-results');

  if (!modal || !input) return;

  // Open with Click
  if (triggerBtn) {
    triggerBtn.addEventListener('click', () => openCommandPalette());
  }

  // Global Keyboard Shortcut: Ctrl + K or Cmd + K
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (modal.classList.contains('show')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    } else if (e.key === 'Escape' && modal.classList.contains('show')) {
      closeCommandPalette();
    }
  });

  // Filter Input Listener
  input.addEventListener('input', () => {
    filterCommandPalette(input.value);
  });

  // Global Audio Toggle
  const btnAudio = document.getElementById('btn-global-audio-toggle');
  const iconAudio = document.getElementById('icon-global-audio');
  if (btnAudio) {
    btnAudio.addEventListener('click', () => {
      globalAudioMuted = !globalAudioMuted;
      if (iconAudio) {
        iconAudio.textContent = globalAudioMuted ? 'volume_off' : 'volume_up';
      }
      playTactileClick();
      showToast(globalAudioMuted ? 'Console audio muted' : 'Console audio active', 'info');
    });
  }

  // Lighting Presets in Stage Control Room
  document.querySelectorAll('.btn-lighting-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-lighting-preset').forEach((b) => {
        b.classList.remove('active', 'bg-amber-500/20', 'text-amber-300', 'border-amber-400/40');
        b.classList.add('bg-white/5', 'text-slate-300', 'border-white/10');
      });
      btn.classList.add('active', 'bg-amber-500/20', 'text-amber-300', 'border-amber-400/40');
      btn.classList.remove('bg-white/5', 'text-slate-300', 'border-white/10');
      
      const preset = btn.getAttribute('data-preset');
      playTactileClick();
      logAudit('LIGHTING_PRESET_CHANGED', `Auditorium lighting ambience set to ${preset.toUpperCase()}`);
      showToast(`Auditorium lighting preset set to ${btn.textContent.trim()}`, 'info');
    });
  });

  // Start continuous audio wave simulator
  startAudioWaveSimulator();
}

function openCommandPalette() {
  const modal = document.getElementById('modal-command-palette');
  const input = document.getElementById('cmd-palette-input');
  if (!modal || !input) return;

  modal.classList.add('show');
  input.value = '';
  filterCommandPalette('');
  setTimeout(() => input.focus(), 80);
  playTactileClick();
}

function closeCommandPalette() {
  const modal = document.getElementById('modal-command-palette');
  if (modal) modal.classList.remove('show');
}

function filterCommandPalette(query) {
  const container = document.getElementById('cmd-palette-results');
  if (!container) return;

  const q = (query || '').toLowerCase().trim();

  // Core System Actions List
  const actions = [
    { title: 'Register Team Delegation', desc: 'Add new team with multiple roster members', icon: 'group_add', action: () => { closeCommandPalette(); switchTab('registrations'); document.getElementById('btn-open-add-team-modal')?.click(); } },
    { title: 'Edit Operational Restrictions', desc: 'Manage gate halts, blacklists & zone curfews', icon: 'shield', action: () => { closeCommandPalette(); switchTab('restrictions'); } },
    { title: 'Impose / Edit Delegate Restriction', desc: 'Flag or update disciplinary restriction directive', icon: 'lock_person', action: () => { closeCommandPalette(); switchTab('restrictions'); document.getElementById('btn-open-direct-restrict-modal')?.click(); } },
    { title: 'Launch Live Camera Scanner', desc: 'Scan delegate QR pass with webcam', icon: 'photo_camera', action: () => { closeCommandPalette(); switchTab('checkin'); startLiveCameraScanner(); } },
    { title: 'Deploy Performer to Stage', desc: 'Open stage control room & call next team', icon: 'theater_comedy', action: () => { closeCommandPalette(); switchTab('stageops'); } },
    { title: 'Stage Schedule Delay +15 Mins', desc: 'Bump active stage schedule buffer by 15 mins', icon: 'fast_forward', action: () => { closeCommandPalette(); switchTab('stageops'); handleStageDelay(15); } },
    { title: 'Jury Adjudication & Evaluation', desc: 'Score active competitor with rubric', icon: 'gavel', action: () => { closeCommandPalette(); switchTab('scoring'); setScoringWorkspaceView('adjudication'); } },
    { title: 'Push Scored Laureates to Podium', desc: 'Auto-publish top 3 scored teams to frontpage', icon: 'publish', action: () => { closeCommandPalette(); switchTab('scoring'); pushLeaderboardToPodium(); } },
    { title: 'Competition Results & Podium Publisher', desc: 'Record & publish 1st, 2nd, and 3rd place winners', icon: 'military_tech', action: () => { closeCommandPalette(); switchTab('winners'); } },
    { title: 'Championship Trophy Standings', desc: 'View institutional points leaderboard', icon: 'military_tech', action: () => { closeCommandPalette(); switchTab('analytics'); } },
    { title: 'Download Full JSON Cloud Snapshot', desc: 'Export complete festival state archive', icon: 'cloud_download', action: () => { closeCommandPalette(); downloadJsonBackup(); } },
    { title: 'Broadcast Live Stage Alert', desc: 'Send urgent message to public ticker', icon: 'podium', action: () => { closeCommandPalette(); switchTab('announcements'); } },
    { title: 'Switch to Executive Admin', desc: 'Full console privileges view', icon: 'shield_person', action: () => { closeCommandPalette(); setActiveRole('superadmin'); } },
    { title: 'Switch to Jury Adjudicator View', desc: 'Filter console for evaluation desk', icon: 'gavel', action: () => { closeCommandPalette(); setActiveRole('jury'); } },
    { title: 'Switch to Accreditation Officer', desc: 'Filter console for gate check-in desk', icon: 'qr_code_scanner', action: () => { closeCommandPalette(); setActiveRole('marshal'); } },
  ];

  // Match Actions
  const matchedActions = actions.filter((a) => !q || a.title.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q));

  // Match Registered Attendees
  const regs = cachedRegistrations || [];
  const matchedRegs = q ? regs.filter((r) => 
    r.ticket_code?.toLowerCase().includes(q) || 
    r.leader_name?.toLowerCase().includes(q) || 
    r.college_name?.toLowerCase().includes(q) ||
    r.team_name?.toLowerCase().includes(q)
  ).slice(0, 5) : [];

  let html = '';

  if (matchedActions.length > 0) {
    html += '<div class="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Quick Operations</div>';
    html += matchedActions.map((item, idx) => `
      <div class="cmd-item p-2.5 rounded-xl hover:bg-red-50 hover:border-red-200 border border-transparent cursor-pointer flex items-center justify-between text-slate-800 transition-colors" data-idx="${idx}">
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 shrink-0">
            <span class="material-symbols-outlined text-[18px]">${item.icon}</span>
          </div>
          <div>
            <span class="font-bold block text-slate-900">${escapeHtml(item.title)}</span>
            <span class="text-[11px] text-slate-500">${escapeHtml(item.desc)}</span>
          </div>
        </div>
        <span class="text-[10px] font-mono font-semibold text-slate-400 uppercase">Action ↵</span>
      </div>
    `).join('');
  }

  if (matchedRegs.length > 0) {
    html += '<div class="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-slate-100 mt-2">Delegation Matches</div>';
    html += matchedRegs.map((reg) => `
      <div class="cmd-reg-item p-2.5 rounded-xl hover:bg-slate-100 cursor-pointer flex items-center justify-between transition-colors" data-code="${escapeHtml(reg.ticket_code)}">
        <div class="flex items-center gap-2.5">
          <span class="px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-slate-200 text-slate-800">${escapeHtml(reg.ticket_code)}</span>
          <div>
            <strong class="text-slate-900 block text-xs">${escapeHtml(reg.leader_name)}</strong>
            <span class="text-[10px] text-slate-500">${escapeHtml(reg.college_name)}</span>
          </div>
        </div>
        <span class="text-[10px] font-bold text-emerald-700">${reg.checked_in ? 'CHECKED IN' : 'PENDING'}</span>
      </div>
    `).join('');
  }

  if (matchedActions.length === 0 && matchedRegs.length === 0) {
    html = '<div class="text-center py-8 text-xs text-slate-400">No commands or attendees matching "' + escapeHtml(q) + '"</div>';
  }

  container.innerHTML = html;

  // Click listeners for actions
  container.querySelectorAll('.cmd-item').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = parseInt(el.getAttribute('data-idx') || '0', 10);
      playTactileClick();
      matchedActions[idx].action();
    });
  });

  // Click listeners for attendee matches
  container.querySelectorAll('.cmd-reg-item').forEach((el) => {
    el.addEventListener('click', () => {
      const code = el.getAttribute('data-code');
      closeCommandPalette();
      switchTab('checkin');
      const ticketInput = document.getElementById('checkin-ticket-input');
      if (ticketInput) {
        ticketInput.value = code;
        const searchForm = document.getElementById('checkin-search-form');
        if (searchForm) searchForm.dispatchEvent(new Event('submit'));
      }
    });
  });
}

function playTactileClick() {
  if (globalAudioMuted) return;
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(600, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(150, audioCtx.currentTime + 0.04);

    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.04);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + 0.05);
  } catch (e) {}
}

function startAudioWaveSimulator() {
  if (audioVisualizerInterval) clearInterval(audioVisualizerInterval);

  audioVisualizerInterval = setInterval(() => {
    // Only run if on stageops tab and element exists
    if (currentTab !== 'stageops') {
      clearInterval(audioVisualizerInterval);
      audioVisualizerInterval = null;
      return;
    }
    const barsContainer = document.getElementById('stage-audio-bars');
    const dbEl = document.getElementById('stage-audio-db');
    if (!barsContainer) return;

    const bars = barsContainer.querySelectorAll('.sound-bar');
    bars.forEach((bar) => {
      const scale = (0.2 + Math.random() * 0.8).toFixed(2);
      bar.style.transform = `scaleY(${scale})`;
    });

    if (dbEl) {
      const db = (-12.0 - Math.random() * 8.5).toFixed(1);
      dbEl.textContent = `${db} dB`;
    }
  }, 400); // throttled from 180ms to 400ms to eliminate CPU spikes
}

// Enhance Podium Rendering in renderAnalyticsTab
function updateVisualPodium(rankedColleges) {
  const p1Col = document.getElementById('podium-1-college');
  const p1Pts = document.getElementById('podium-1-pts');
  const p2Col = document.getElementById('podium-2-college');
  const p2Pts = document.getElementById('podium-2-pts');
  const p3Col = document.getElementById('podium-3-college');
  const p3Pts = document.getElementById('podium-3-pts');

  if (rankedColleges && rankedColleges.length > 0) {
    if (p1Col && rankedColleges[0]) {
      p1Col.textContent = rankedColleges[0].name;
      if (p1Pts) p1Pts.textContent = `${rankedColleges[0].points} Pts`;
    }
    if (p2Col && rankedColleges[1]) {
      p2Col.textContent = rankedColleges[1].name;
      if (p2Pts) p2Pts.textContent = `${rankedColleges[1].points} Pts`;
    } else if (p2Col) {
      p2Col.textContent = 'Awaiting 2nd Place';
      if (p2Pts) p2Pts.textContent = '0 Pts';
    }
    if (p3Col && rankedColleges[2]) {
      p3Col.textContent = rankedColleges[2].name;
      if (p3Pts) p3Pts.textContent = `${rankedColleges[2].points} Pts`;
    } else if (p3Col) {
      p3Col.textContent = 'Awaiting 3rd Place';
      if (p3Pts) p3Pts.textContent = '0 Pts';
    }
  } else {
    if (p1Col) p1Col.textContent = 'Awaiting Championship Results';
    if (p1Pts) p1Pts.textContent = '0 Pts';
    if (p2Col) p2Col.textContent = 'Awaiting Silver Contender';
    if (p2Pts) p2Pts.textContent = '0 Pts';
    if (p3Col) p3Col.textContent = 'Awaiting Bronze Contender';
    if (p3Pts) p3Pts.textContent = '0 Pts';
  }
}

// Enhance updateFinalScoreCalculation with Dynamic Radial SVG Ring & Tier
const originalUpdateFinalScoreCalculation = updateFinalScoreCalculation;
updateFinalScoreCalculation = function() {
  originalUpdateFinalScoreCalculation();

  const totalEl = document.getElementById('score-final-total');
  const ringCircle = document.getElementById('score-ring-circle');
  const tierEl = document.getElementById('score-honors-tier');

  const total = parseInt(totalEl?.textContent || '0', 10);

  // Total circumference for r=30 is ~188.5
  const circumference = 188.5;
  const offset = Math.max(0, circumference - (circumference * total) / 100);

  if (ringCircle) {
    ringCircle.style.strokeDashoffset = offset;
    if (total >= 90) {
      ringCircle.style.stroke = '#C88A3C'; // Gold
    } else if (total >= 80) {
      ringCircle.style.stroke = '#2563EB'; // Royal Blue
    } else if (total >= 70) {
      ringCircle.style.stroke = '#059669'; // Emerald
    } else {
      ringCircle.style.stroke = '#7F011F'; // Andalusian Maroon
    }
  }

  if (tierEl) {
    if (total >= 90) {
      tierEl.textContent = 'Grand Laureate of the Highest Academic Distinction';
      tierEl.className = 'px-3 py-1 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 font-headline font-bold text-xs tracking-tight shadow-sm';
    } else if (total >= 80) {
      tierEl.textContent = 'First Class Distinction & High Commendation';
      tierEl.className = 'px-3 py-1 rounded-xl bg-slate-100 text-slate-900 border border-slate-300 font-headline font-bold text-xs tracking-tight shadow-sm';
    } else if (total >= 70) {
      tierEl.textContent = 'Certificate of Merit & Academic Honor';
      tierEl.className = 'px-3 py-1 rounded-xl bg-emerald-50 text-emerald-900 border border-emerald-300 font-headline font-bold text-xs tracking-tight shadow-sm';
    } else {
      tierEl.textContent = 'Official Certificate of Participation';
      tierEl.className = 'px-3 py-1 rounded-xl bg-slate-50 text-slate-700 border border-slate-200 font-headline font-bold text-xs tracking-tight';
    }
  }
};

// Visual 3D podium is updated directly inside unified renderAnalyticsTab() above.

// Auto-initialize Command Palette on load
document.addEventListener('DOMContentLoaded', () => {
  setupCommandPalette();
});


// ==============================================================================
// 17. ACCESS & OPERATIONAL RESTRICTIONS ENGINE
// ==============================================================================

function setupRestrictionsControls() {
  // Master Switches
  const swGate = document.getElementById('switch-restrict-gate');
  const swRegs = document.getElementById('switch-restrict-regs');
  const swScores = document.getElementById('switch-restrict-scores');
  const swSite = document.getElementById('switch-restrict-site');

  if (swGate) {
    swGate.addEventListener('change', async () => {
      const active = swGate.checked;
      await db.updateRestrictions({ gate_ingress_restricted: active });
      cachedRestrictions = await db.getRestrictions();
      logAudit('RESTRICTION_SWITCH_TOGGLED', `Gate Ingress Curfew ${active ? 'ENFORCED (ALL GATES HALTED)' : 'LIFTED (NORMAL OPERATION)'}`);
      showToast(`Gate Ingress ${active ? 'HALTED: All check-ins blocked' : 'Normal: Check-in active'}`, active ? 'error' : 'info');
      updateRestrictionLabels();
    });
  }

  if (swRegs) {
    swRegs.addEventListener('change', async () => {
      const active = swRegs.checked;
      await db.updateRestrictions({ registration_freeze: active });
      cachedRestrictions = await db.getRestrictions();
      logAudit('RESTRICTION_SWITCH_TOGGLED', `Registration Intake ${active ? 'FROZEN' : 'ACTIVE'}`);
      showToast(`Registrations ${active ? 'FROZEN' : 'Reopened'}`, active ? 'warning' : 'info');
      updateRestrictionLabels();
    });
  }

  if (swScores) {
    swScores.addEventListener('change', async () => {
      const active = swScores.checked;
      await db.updateRestrictions({ score_embargo: active });
      cachedRestrictions = await db.getRestrictions();
      logAudit('RESTRICTION_SWITCH_TOGGLED', `Competition Score Embargo ${active ? 'ENFORCED' : 'LIFTED'}`);
      showToast(`Official Scores ${active ? 'EMBARGOED from public' : 'Published to public'}`, active ? 'warning' : 'info');
      updateRestrictionLabels();
    });
  }

  if (swSite) {
    swSite.addEventListener('change', async () => {
      const active = swSite.checked;
      await db.updateRestrictions({ site_lockdown: active });
      cachedRestrictions = await db.getRestrictions();
      logAudit('RESTRICTION_SWITCH_TOGGLED', `Public Portal Lockdown ${active ? 'ACTIVATED' : 'DEACTIVATED'}`);
      showToast(`Public Site ${active ? 'LOCKED DOWN' : 'Accessible normally'}`, active ? 'error' : 'info');
      updateRestrictionLabels();
    });
  }

  // Blacklist Search Input
  const bSearch = document.getElementById('blacklist-search-input');
  if (bSearch) {
    bSearch.addEventListener('input', () => renderBlacklistTable(bSearch.value));
  }

  // Open Direct Restrict Modal Button
  const btnDirectRestrict = document.getElementById('btn-open-direct-restrict-modal');
  if (btnDirectRestrict) {
    btnDirectRestrict.addEventListener('click', () => {
      // Pick first non-restricted attendee or prompt
      const regs = cachedRegistrations || [];
      const firstValid = regs.find((r) => !r.is_restricted);
      if (firstValid) {
        openRestrictModal(firstValid.id);
      } else {
        showToast('All registered attendees are already restricted or no attendees registered.', 'info');
      }
    });
  }

  // Restrict Form Submit
  const formRestrict = document.getElementById('form-restrict-delegate');
  if (formRestrict) {
    formRestrict.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetId = document.getElementById('restrict-target-id')?.value;
      const reasonCategory = document.getElementById('restrict-reason-select')?.value;
      const notes = (document.getElementById('restrict-notes-input')?.value || '').trim();
      const fullReason = notes ? `${reasonCategory} — ${notes}` : reasonCategory;

      if (!targetId) return;

      try {
        const severity = document.getElementById('restrict-severity-select')?.value || 'FULL_LOCKOUT';
        const isEditing = Boolean(cachedRegistrations.find((r) => r.id === targetId)?.is_restricted);

        await db.setRegistrationRestriction(targetId, true, fullReason, severity, reasonCategory);
        cachedRegistrations = await db.getRegistrations();

        const attendee = cachedRegistrations.find((r) => r.id === targetId);
        const name = attendee ? (attendee.team_name || attendee.leader_name) : 'Delegate';

        const actionTag = isEditing ? 'RESTRICTION_DIRECTIVE_UPDATED' : 'RESTRICTION_IMPOSED';
        logAudit(actionTag, `Admin updated restriction on ${name} (${attendee?.ticket_code}) [${severity}]: ${fullReason}`);
        showToast(`Operational restriction directive saved for ${name}.`, 'success');

        // Close modal
        document.getElementById('modal-restrict-delegate')?.classList.remove('show');

        // Re-render
        renderRestrictionsTab();
        renderRegistrationsTab();
      } catch (err) {
        showToast('Failed to save restriction directive: ' + err.message, 'error');
      }
    });
  }
}

async function renderRestrictionsTab() {
  if (!cachedRestrictions) cachedRestrictions = await db.getRestrictions();
  const res = cachedRestrictions;

  const swGate = document.getElementById('switch-restrict-gate');
  const swRegs = document.getElementById('switch-restrict-regs');
  const swScores = document.getElementById('switch-restrict-scores');
  const swSite = document.getElementById('switch-restrict-site');

  if (swGate) swGate.checked = Boolean(res.gate_ingress_restricted);
  if (swRegs) swRegs.checked = Boolean(res.registration_freeze);
  if (swScores) swScores.checked = Boolean(res.score_embargo);
  if (swSite) swSite.checked = Boolean(res.site_lockdown);

  updateRestrictionLabels();
  renderBlacklistTable();
}

function updateRestrictionLabels() {
  const res = cachedRestrictions || {};

  const lGate = document.getElementById('label-restrict-gate');
  const lRegs = document.getElementById('label-restrict-regs');
  const lScores = document.getElementById('label-restrict-scores');
  const lSite = document.getElementById('label-restrict-site');

  if (lGate) {
    lGate.textContent = res.gate_ingress_restricted ? 'INGRESS HALTED (LOCKED)' : 'Gates Operating Normally';
    lGate.className = `text-[10px] font-bold uppercase ${res.gate_ingress_restricted ? 'text-red-600' : 'text-emerald-700'}`;
  }
  if (lRegs) {
    lRegs.textContent = res.registration_freeze ? 'INTAKE FROZEN (BLOCKED)' : 'Intake Open';
    lRegs.className = `text-[10px] font-bold uppercase ${res.registration_freeze ? 'text-red-600' : 'text-emerald-700'}`;
  }
  if (lScores) {
    lScores.textContent = res.score_embargo ? 'SCORES EMBARGOED' : 'Public Leaderboard Active';
    lScores.className = `text-[10px] font-bold uppercase ${res.score_embargo ? 'text-amber-700' : 'text-emerald-700'}`;
  }
  if (lSite) {
    lSite.textContent = res.site_lockdown ? 'PORTAL IN LOCKDOWN' : 'Public Site Live';
    lSite.className = `text-[10px] font-bold uppercase ${res.site_lockdown ? 'text-red-600' : 'text-emerald-700'}`;
  }
}

function renderBlacklistTable(filterText = '') {
  const tbody = document.getElementById('blacklist-table-body');
  const badgeCount = document.getElementById('badge-restricted-count');
  if (!tbody) return;

  const regs = cachedRegistrations || [];
  const restrictedList = regs.filter((r) => r.is_restricted);

  if (badgeCount) {
    if (restrictedList.length > 0) {
      badgeCount.textContent = restrictedList.length;
      badgeCount.style.display = 'inline-block';
    } else {
      badgeCount.style.display = 'none';
    }
  }

  const query = (filterText || '').toLowerCase().trim();
  const filtered = restrictedList.filter((r) => {
    if (!query) return true;
    return (
      (r.ticket_code || '').toLowerCase().includes(query) ||
      (r.leader_name || '').toLowerCase().includes(query) ||
      (r.college_name || '').toLowerCase().includes(query) ||
      (r.restriction_reason || '').toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="py-8 text-center text-slate-400">
          <div class="whitespace-normal">No restricted delegates found. All attendees in good administrative standing.</div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((r) => {
    const timeStr = r.restricted_at ? new Date(r.restricted_at).toLocaleTimeString() : 'Active Flag';
    const dateStr = r.restricted_at ? new Date(r.restricted_at).toLocaleDateString() : 'Direct';

    return `
      <tr class="bg-red-50/40 hover:bg-red-50/70 transition-colors">
        <td class="py-3 px-4 font-mono font-bold text-red-700 whitespace-nowrap">
          ${escapeHtml(r.ticket_code)}
        </td>
        <td class="py-3 px-4">
          <strong class="text-slate-900 block font-bold">${escapeHtml(r.team_name || r.leader_name)}</strong>
          <span class="text-[10px] text-slate-500">${escapeHtml(r.leader_phone || '')}</span>
        </td>
        <td class="py-3 px-4 text-slate-700">
          ${escapeHtml(r.college_name)}
        </td>
        <td class="py-3 px-4 text-red-800 font-semibold max-w-xs">
          <span class="inline-flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px] text-red-600">block</span>
            <span>${escapeHtml(r.restriction_reason || 'Disciplinary Directive')}</span>
          </span>
        </td>
        <td class="py-3 px-4 text-slate-500 whitespace-nowrap text-[11px]">
          <span>${timeStr}</span>
          <span class="text-[10px] text-slate-400 block">${dateStr}</span>
        </td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button type="button" class="btn-lift-restriction px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-all" data-id="${r.id}" data-name="${escapeHtml(r.leader_name)}">
            Lift Restriction
          </button>
        </td>
      </tr>
    `;
  }).join('');

  // Attach Lift Restriction click handlers
  tbody.querySelectorAll('.btn-lift-restriction').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name');
      liftRestriction(id, name);
    });
  });
}

function openRestrictModal(registrationId) {
  const modal = document.getElementById('modal-restrict-delegate');
  if (!modal) return;

  const attendee = (cachedRegistrations || []).find((r) => r.id === registrationId);
  if (!attendee) {
    showToast('Delegate record not found', 'error');
    return;
  }

  const targetIdInput = document.getElementById('restrict-target-id');
  const codeEl = document.getElementById('restrict-target-code');
  const nameEl = document.getElementById('restrict-target-name');
  const colEl = document.getElementById('restrict-target-college');
  const titleText = document.getElementById('modal-restrict-title-text');
  const iconEl = document.getElementById('modal-restrict-icon');
  const badgeEl = document.getElementById('restrict-current-badge');
  const submitBtn = document.getElementById('btn-submit-restrict');
  const liftBtn = document.getElementById('btn-modal-lift-action');
  const reasonSelect = document.getElementById('restrict-reason-select');
  const severitySelect = document.getElementById('restrict-severity-select');
  const notesInput = document.getElementById('restrict-notes-input');

  if (targetIdInput) targetIdInput.value = attendee.id;
  if (codeEl) codeEl.textContent = attendee.ticket_code;
  if (nameEl) nameEl.textContent = (attendee.team_name ? `Team: ${attendee.team_name} (Lead: ${attendee.leader_name})` : attendee.leader_name);
  if (colEl) colEl.textContent = attendee.college_name || 'Individual Delegate';

  const isAlreadyRestricted = Boolean(attendee.is_restricted);

  if (isAlreadyRestricted) {
    if (titleText) titleText.textContent = 'Edit Operational Restriction Directive';
    if (iconEl) {
      iconEl.textContent = 'edit_note';
      iconEl.className = 'material-symbols-outlined text-amber-500';
    }
    if (badgeEl) {
      badgeEl.textContent = 'CURRENTLY RESTRICTED • EDITING';
      badgeEl.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white';
    }
    if (submitBtn) {
      submitBtn.textContent = 'Update Restriction Directive';
      submitBtn.className = 'px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-md transition-all';
    }
    if (liftBtn) {
      liftBtn.classList.remove('hidden');
      liftBtn.onclick = () => {
        liftRestriction(attendee.id, attendee.team_name || attendee.leader_name);
        modal.classList.remove('show');
      };
    }

    // Pre-populate category
    if (reasonSelect && attendee.restriction_category) {
      reasonSelect.value = attendee.restriction_category;
    } else if (reasonSelect && attendee.restriction_reason) {
      const cat = attendee.restriction_reason.split('—')[0]?.trim();
      if (cat) reasonSelect.value = cat;
    }

    // Pre-populate severity
    if (severitySelect) {
      severitySelect.value = attendee.restriction_severity || 'FULL_LOCKOUT';
    }

    // Pre-populate notes
    if (notesInput) {
      if (attendee.restriction_reason && attendee.restriction_reason.includes('—')) {
        notesInput.value = attendee.restriction_reason.split('—')[1]?.trim() || '';
      } else {
        notesInput.value = attendee.restriction_notes || '';
      }
    }
  } else {
    if (titleText) titleText.textContent = 'Impose Operational Restriction';
    if (iconEl) {
      iconEl.textContent = 'lock_person';
      iconEl.className = 'material-symbols-outlined text-red-500';
    }
    if (badgeEl) {
      badgeEl.textContent = 'SECURITY ACTION';
      badgeEl.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-red-200 text-red-900';
    }
    if (submitBtn) {
      submitBtn.textContent = 'Save Restriction Directive';
      submitBtn.className = 'px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-md transition-all';
    }
    if (liftBtn) {
      liftBtn.classList.add('hidden');
    }
    if (notesInput) notesInput.value = '';
    if (severitySelect) severitySelect.value = 'FULL_LOCKOUT';
  }

  modal.classList.add('show');
}
async function liftRestriction(registrationId, name = 'Delegate') {
  if (!confirm(`Are you sure you want to lift the operational restriction on ${name}? This will restore normal gate ingress and check-in privileges.`)) {
    return;
  }

  try {
    await db.setRegistrationRestriction(registrationId, false, '');
    cachedRegistrations = await db.getRegistrations();

    logAudit('RESTRICTION_LIFTED', `Executive lifted restriction on ${name} (${registrationId})`);
    showToast(`Operational restriction lifted for ${name}. Good standing restored.`, 'success');

    renderRestrictionsTab();
    renderRegistrationsTab();
  } catch (err) {
    showToast('Failed to lift restriction: ' + err.message, 'error');
  }
}

// Enhance onQrCodeScanned with Gate Ingress Restriction & Attendee Restriction Enforcement
const originalOnQrCodeScanned = onQrCodeScanned;
onQrCodeScanned = async function(decodedText) {
  if (!decodedText) return;
  const ticketCode = extractQrTicketCode(decodedText);

  // Check 1: Global Gate Ingress Restriction
  if (cachedRestrictions?.gate_ingress_restricted) {
    playWarningBuzzer();
    const resultBox = document.getElementById('qr-modal-result');
    if (resultBox) {
      resultBox.classList.remove('hidden');
      resultBox.className = 'p-4 bg-red-100 border-2 border-red-500 rounded-xl text-left space-y-1.5 animate-pulse';
      resultBox.innerHTML = `
        <div class="flex items-center gap-2 text-red-900 font-extrabold text-sm uppercase">
          <span class="material-symbols-outlined text-[20px] text-red-600">block</span>
          <span>GATE INGRESS HALTED</span>
        </div>
        <p class="text-xs text-red-800 font-semibold">Venue curfew or administrative lockdown is currently active. All admissions are halted.</p>
      `;
    }
    showToast('GATE HALTED: Ingress restrictions currently active.', 'error');
    logAudit('GATE_HALT_REJECTION', `Ingress rejected for ${ticketCode} due to active curfew lockdown`);
    return;
  }

  // Check 2: Attendee Blacklist / Restriction Check
  const regs = cachedRegistrations || [];
  const found = regs.find((r) => r.ticket_code?.toUpperCase() === ticketCode);

  if (found && found.is_restricted) {
    playWarningBuzzer();
    const resultBox = document.getElementById('qr-modal-result');
    if (resultBox) {
      resultBox.classList.remove('hidden');
      resultBox.className = 'p-4 bg-red-100 border-2 border-red-600 rounded-xl text-left space-y-1.5';
      resultBox.innerHTML = `
        <div class="flex items-center justify-between">
          <strong class="text-red-900 font-mono text-sm font-extrabold">${escapeHtml(ticketCode)}</strong>
          <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-700 text-white">ACCESS RESTRICTED</span>
        </div>
        <div class="text-xs font-bold text-red-950">${escapeHtml(found.leader_name)} (${escapeHtml(found.college_name)})</div>
        <div class="text-[11px] text-red-800 font-semibold bg-white/60 p-2 rounded-lg border border-red-300">
          Reason: ${escapeHtml(found.restriction_reason || 'Administrative Disciplinary Directive')}
        </div>
        <p class="text-[10px] text-red-700 font-bold uppercase mt-1">Check-in blocked. Direct attendee to Security / Executive Control.</p>
      `;
    }
    showToast(`ACCESS BLOCKED: ${ticketCode} is restricted by administration.`, 'error');
    logAudit('RESTRICTED_GATE_ATTEMPT', `Restricted delegate ${found.leader_name} (${ticketCode}) attempted gate ingress. Action denied.`);
    return;
  }

  // Normal scan flow
  await originalOnQrCodeScanned(decodedText);
};

function playWarningBuzzer() {
  if (globalAudioMuted) return;
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, audioCtx.currentTime);
    osc.frequency.setValueAtTime(120, audioCtx.currentTime + 0.15);

    gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + 0.4);
  } catch (e) {}
}

window.openRestrictModal = openRestrictModal;
window.liftRestriction = liftRestriction;



// ======================================================================
// MODULE: TEAM DELEGATION REGISTRATION & ROSTER ENGINE
// ======================================================================
function setupTeamRosterModalControls() {
  const btnSave = document.getElementById('btn-save-team-roster');
  if (btnSave) {
    btnSave.addEventListener('click', () => {
      document.getElementById('modal-team')?.classList.remove('show');
      showToast('Team roster confirmed.', 'info');
    });
  }

  const btnRestrict = document.getElementById('btn-modal-restrict-team');
  if (btnRestrict) {
    btnRestrict.addEventListener('click', () => {
      document.getElementById('modal-team')?.classList.remove('show');
      if (window.currentActiveTeamReg) {
        const reg = window.currentActiveTeamReg;
        window.openRestrictModal(reg.id, reg.team_name || reg.leader_name, reg.ticket_code, reg.college_name);
      }
    });
  }
}

function setupTeamControls() {
  const btnOpenAddTeam = document.getElementById('btn-open-add-team-modal');
  const formAddTeam = document.getElementById('form-add-team');
  const btnAddMemberRow = document.getElementById('btn-add-team-member-row');
  const container = document.getElementById('team-roster-rows-container');
  const toggleRestr = document.getElementById('team-impose-restriction');
  const restrFields = document.getElementById('team-restriction-fields');

  if (toggleRestr && restrFields) {
    toggleRestr.addEventListener('change', () => {
      if (toggleRestr.checked) {
        restrFields.classList.remove('hidden');
      } else {
        restrFields.classList.add('hidden');
      }
    });
  }

  function addTeamRosterRow(name = '', role = 'Team Member', phone = '') {
    if (!container) return;
    const row = document.createElement('div');
    row.className = 'team-roster-row flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-xl';
    row.innerHTML = `
      <input type="text" class="roster-name-input form-input text-xs flex-1" value="${escapeHtml(name)}" placeholder="Member Full Name" required>
      <input type="text" class="roster-role-input form-input text-xs w-32" value="${escapeHtml(role)}" placeholder="Role (e.g. Speaker)">
      <input type="text" class="roster-phone-input form-input text-xs w-28 hidden sm:block" value="${escapeHtml(phone)}" placeholder="Phone">
      <button type="button" class="p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors" title="Remove Member" onclick="this.closest('.team-roster-row').remove()">
        <span class="material-symbols-outlined text-[16px]">delete</span>
      </button>
    `;
    container.appendChild(row);
  }

  if (btnAddMemberRow) {
    btnAddMemberRow.addEventListener('click', () => {
      addTeamRosterRow();
    });
  }

  if (btnOpenAddTeam) {
    btnOpenAddTeam.addEventListener('click', () => {
      if (cachedEvents.length === 0) {
        showToast('Please create at least one event before registering a team delegation.', 'warning');
        switchTab('events');
        return;
      }

      // Populate events dropdown
      const select = document.getElementById('team-event-select');
      if (select) {
        select.innerHTML = '';
        cachedEvents.forEach((evt) => {
          const opt = document.createElement('option');
          opt.value = evt.id;
          opt.textContent = `${evt.title} • Day ${evt.day_number} (${evt.category} • Team: ${evt.team_size_min || 1}-${evt.team_size_max || 10})`;
          select.appendChild(opt);
        });
      }

      // Reset form and populate 2 starter rows
      if (formAddTeam) formAddTeam.reset();
      if (container) {
        container.innerHTML = '';
        addTeamRosterRow('', 'Second Speaker');
        addTeamRosterRow('', 'Research & Analysis Lead');
      }
      if (restrFields) restrFields.classList.add('hidden');

      document.getElementById('modal-add-team')?.classList.add('show');
    });
  }

  if (formAddTeam) {
    formAddTeam.addEventListener('submit', async (e) => {
      e.preventDefault();

      const teamName = document.getElementById('team-name-input').value.trim();
      const collegeName = document.getElementById('team-college-input').value.trim();
      const eventId = document.getElementById('team-event-select').value;
      const leaderName = document.getElementById('team-leader-name').value.trim();
      const leaderEmail = document.getElementById('team-leader-email').value.trim();
      const leaderPhone = document.getElementById('team-leader-phone').value.trim();

      const members = [{ name: leaderName, role: 'Lead Contestant', phone: leaderPhone }];
      const rows = document.querySelectorAll('#team-roster-rows-container .team-roster-row');
      rows.forEach((row) => {
        const name = row.querySelector('.roster-name-input')?.value.trim();
        const role = row.querySelector('.roster-role-input')?.value.trim() || 'Team Member';
        const phone = row.querySelector('.roster-phone-input')?.value.trim() || '';
        if (name) {
          members.push({ name, role, phone });
        }
      });

      const autoCheckIn = document.getElementById('team-auto-checkin')?.checked;
      const isRestricted = document.getElementById('team-impose-restriction')?.checked || false;
      const restCategory = document.getElementById('team-restriction-category')?.value;
      const restSeverity = document.getElementById('team-restriction-severity')?.value;
      const restNotes = (document.getElementById('team-restriction-notes')?.value || '').trim();
      const fullReason = restNotes ? `${restCategory} — ${restNotes}` : restCategory;

      const ticketCode = 'ALM-TEAM-' + Math.floor(1000 + Math.random() * 9000);

      const regData = {
        event_id: eventId,
        ticket_code: ticketCode,
        leader_name: leaderName,
        leader_email: leaderEmail,
        leader_phone: leaderPhone,
        college_name: collegeName,
        team_name: teamName,
        team_members: members,
        payment_status: 'paid',
        checked_in: Boolean(autoCheckIn),
        checked_in_at: autoCheckIn ? new Date().toISOString() : null,
        is_restricted: Boolean(isRestricted),
        restriction_reason: isRestricted ? fullReason : '',
        restriction_category: isRestricted ? restCategory : null,
        restriction_severity: isRestricted ? restSeverity : null,
        restricted_at: isRestricted ? new Date().toISOString() : null,
      };

      try {
        await db.addRegistration(regData);
        cachedRegistrations = await db.getRegistrations();

        logAudit('TEAM_DELEGATION_REGISTERED', `Admin registered delegation: "${teamName}" (${members.length} members) from ${collegeName}`);
        showToast(`Team "${teamName}" successfully registered with ${members.length} roster members!`, 'success');

        document.getElementById('modal-add-team')?.classList.remove('show');
        renderRegistrationsTab();
        renderOverview();
      } catch (err) {
        showToast('Failed to register team delegation: ' + err.message, 'error');
      }
    });
  }

  // Setup roster modal controls
  setupTeamRosterModalControls();
}

// ======================================================================
// MODULE: QUICK EVENT RESTRICTIONS & EMBARGO CONTROLS
// ======================================================================
window.openEventRestrictionsModal = function (eventId) {
  const evt = cachedEvents.find((e) => e.id === eventId);
  if (!evt) return;

  const modal = document.getElementById('modal-event-restrictions');
  if (!modal) return;

  document.getElementById('q-evt-id').value = evt.id;
  document.getElementById('q-evt-title').textContent = evt.title;
  document.getElementById('q-evt-meta').textContent = `Day ${evt.day_number} • ${evt.venue} (${evt.category})`;

  const statusBadge = document.getElementById('q-evt-status-badge');
  if (statusBadge) {
    if (evt.is_restricted) {
      statusBadge.textContent = 'RESTRICTED';
      statusBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white';
    } else {
      statusBadge.textContent = 'ACTIVE / UNRESTRICTED';
      statusBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800';
    }
  }

  document.getElementById('q-evt-is-restricted').checked = Boolean(evt.is_restricted);
  document.getElementById('q-evt-restriction-type').value = evt.restriction_type || 'REGISTRATION_FROZEN';
  document.getElementById('q-evt-restriction-reason').value = evt.restriction_reason || '';
  document.getElementById('q-evt-freeze-reg').checked = Boolean(evt.registration_frozen);
  document.getElementById('q-evt-lock-scoring').checked = Boolean(evt.scoring_locked);

  modal.classList.add('show');
};

function setupEventRestrictionsControls() {
  const form = document.getElementById('form-quick-event-restrictions');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('q-evt-id').value;
      const evt = cachedEvents.find((item) => item.id === id);
      if (!evt) return;

      evt.is_restricted = document.getElementById('q-evt-is-restricted').checked;
      evt.restriction_type = document.getElementById('q-evt-restriction-type').value;
      evt.restriction_reason = document.getElementById('q-evt-restriction-reason').value.trim();
      evt.registration_frozen = document.getElementById('q-evt-freeze-reg').checked;
      evt.scoring_locked = document.getElementById('q-evt-lock-scoring').checked;

      try {
        await db.saveEvent(evt);
        cachedEvents = await db.getEvents();

        logAudit('EVENT_RESTRICTION_UPDATED', `Admin updated restriction on competition "${evt.title}": is_restricted=${evt.is_restricted}, type=${evt.restriction_type}`);
        showToast(`Restrictions updated for "${evt.title}"!`, 'success');

        document.getElementById('modal-event-restrictions')?.classList.remove('show');
        renderEventsTab();
      } catch (err) {
        showToast('Failed to update event restrictions: ' + err.message, 'error');
      }
    });
  }
}

// ======================================================================
// MODULE: STAGE OPERATIONAL RESTRICTIONS CONSOLE
// ======================================================================
function setupStageRestrictionsControls() {
  const curfewToggle = document.getElementById('stage-curfew-toggle');
  const greenRoomToggle = document.getElementById('stage-greenroom-restrict');
  const avToggle = document.getElementById('stage-av-embargo');
  const btnSaveDirective = document.getElementById('btn-save-stage-directive');
  const statusEl = document.getElementById('stage-curfew-status');

  function updateStatusDisplay() {
    if (!statusEl) return;
    if (curfewToggle?.checked) {
      statusEl.textContent = 'STAGE HALTED • CURFEW ACTIVE';
      statusEl.className = 'px-2.5 py-0.5 rounded text-[11px] font-bold bg-red-100 text-red-800 border border-red-300';
    } else {
      statusEl.textContent = 'STAGE CLEAR • ADMITTING';
      statusEl.className = 'px-2.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
    }
  }

  async function persistStageControl(updates, auditAction, auditDetail, toastMsg, toastKind) {
    try {
      cachedStageOps = await db.updateStageOps(updates);
      logAudit(auditAction, auditDetail);
      showToast(toastMsg, toastKind);
    } catch (err) {
      showToast('Failed to update stage ops: ' + err.message, 'error');
    }
  }

  if (curfewToggle) {
    curfewToggle.addEventListener('change', () => {
      updateStatusDisplay();
      persistStageControl(
        { stage_curfew: curfewToggle.checked },
        'STAGE_CURFEW_TOGGLED',
        `Stage curfew toggled: ${curfewToggle.checked ? 'ACTIVE HALT' : 'CLEARED'}`,
        `Stage Curfew: ${curfewToggle.checked ? 'HALTED' : 'CLEARED'}`,
        curfewToggle.checked ? 'error' : 'success'
      );
    });
  }

  if (greenRoomToggle) {
    greenRoomToggle.addEventListener('change', () => {
      persistStageControl(
        { greenroom_restrict: greenRoomToggle.checked },
        'STAGE_GREENROOM_RESTRICTED',
        `Green room access restricted: ${greenRoomToggle.checked}`,
        `Green Room Access: ${greenRoomToggle.checked ? 'RESTRICTED' : 'OPEN'}`,
        'info'
      );
    });
  }

  if (avToggle) {
    avToggle.addEventListener('change', () => {
      persistStageControl(
        { av_embargo: avToggle.checked },
        'STAGE_AV_EMBARGO',
        `AV Stream Embargo: ${avToggle.checked}`,
        `AV Stream Transmission: ${avToggle.checked ? 'EMBARGOED' : 'LIVE'}`,
        avToggle.checked ? 'warning' : 'success'
      );
    });
  }

  if (btnSaveDirective) {
    btnSaveDirective.addEventListener('click', () => {
      const note = (document.getElementById('stage-directive-note')?.value || '').trim();
      persistStageControl(
        { directive_note: note },
        'STAGE_DIRECTIVE_NOTE',
        `Stage directive banner updated: ${note || 'Cleared'}`,
        'Stage protocol directive saved and published.',
        'success'
      );
    });
  }
}

// ======================================================================
// MODULE: DIRECT RESTRICTION SEARCH & QUICK EDIT
// ======================================================================
function setupDirectRestrictionSearch() {
  const searchInput = document.getElementById('restrictions-direct-search');
  const findBtn = document.getElementById('btn-quick-find-restrict');

  function executeFind() {
    const query = (searchInput?.value || '').trim().toLowerCase();
    if (!query) {
      showToast('Please enter a ticket code, delegate name, or team name to inspect.', 'info');
      return;
    }

    const found = (cachedRegistrations || []).find((r) =>
      r.ticket_code.toLowerCase().includes(query) ||
      r.leader_name.toLowerCase().includes(query) ||
      (r.team_name && r.team_name.toLowerCase().includes(query)) ||
      (r.college_name && r.college_name.toLowerCase().includes(query))
    );

    if (found) {
      openRestrictModal(found.id);
    } else {
      showToast(`No attendee or team matched query "${query}".`, 'error');
    }
  }

  if (findBtn) findBtn.addEventListener('click', executeFind);
  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        executeFind();
      }
    });
  }
}

window.openEventRestrictionsModal = window.openEventRestrictionsModal || function () {};
window.openRestrictModal = openRestrictModal;
window.liftRestriction = liftRestriction;



// ======================================================================
// MODULE: DEDICATED BROADCAST VIDEO MODAL CONTROLLER
// ======================================================================
window.openBroadcastVideoModal = function () {
  const modal = document.getElementById('modal-edit-video-broadcast');
  if (!modal) return;

  const s = cachedSettings || {};
  const urlInput = document.getElementById('modal-video-url');
  const headingInput = document.getElementById('modal-video-heading');
  const venueInput = document.getElementById('modal-video-venue');
  const titleInput = document.getElementById('modal-video-title');
  const descInput = document.getElementById('modal-video-desc');
  const liveCheck = document.getElementById('modal-video-live');
  const viewersInput = document.getElementById('modal-video-viewers');
  const durationInput = document.getElementById('modal-video-duration');

  if (urlInput) urlInput.value = s.video_url || '';
  if (headingInput) headingInput.value = s.video_heading || 'Main Stage Broadcast';
  if (venueInput) venueInput.value = s.video_venue || '';
  if (titleInput) titleInput.value = s.video_title || '';
  if (descInput) descInput.value = s.video_description || '';
  if (liveCheck) liveCheck.checked = s.video_is_live !== false;
  if (viewersInput) viewersInput.value = s.video_viewer_count || '';
  if (durationInput) durationInput.value = s.video_duration_note || '';

  updateModalVideoPreview();
  modal.classList.add('show');
};

function updateModalVideoPreview() {
  const urlVal = (document.getElementById('modal-video-url')?.value || '').trim();
  const titleVal = document.getElementById('modal-video-title')?.value || 'Main Stage Broadcast';
  const descVal = document.getElementById('modal-video-desc')?.value || '';
  const venueVal = document.getElementById('modal-video-venue')?.value || 'Main Stage';
  const isLive = document.getElementById('modal-video-live')?.checked ?? true;

  const box = document.getElementById('modal-preview-video-box');
  const statusEl = document.getElementById('modal-preview-video-status');
  const titleEl = document.getElementById('modal-preview-video-title');
  const descEl = document.getElementById('modal-preview-video-desc');
  const venueEl = document.getElementById('modal-preview-video-venue');

  if (titleEl) titleEl.textContent = titleVal;
  if (descEl) descEl.textContent = descVal;
  if (venueEl) venueEl.textContent = venueVal.toUpperCase();
  if (statusEl) {
    statusEl.textContent = isLive ? 'LIVE' : 'OFFLINE';
    statusEl.className = `px-2 py-0.5 rounded-full ${isLive ? 'bg-red-600' : 'bg-slate-600'} text-white font-bold text-[10px]`;
  }

  if (box) {
    renderClickToPreviewVideo(box, getEmbedUrl(urlVal), urlVal);
  }
}

function setupBroadcastVideoModalControls() {
  const btnOpenStage = document.getElementById('btn-open-stage-video-modal');
  if (btnOpenStage) {
    btnOpenStage.addEventListener('click', () => {
      window.openBroadcastVideoModal();
    });
  }

  // Live input change listeners for instant modal video preview
  ['modal-video-url', 'modal-video-title', 'modal-video-desc', 'modal-video-venue', 'modal-video-live'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', updateModalVideoPreview);
      el.addEventListener('change', updateModalVideoPreview);
    }
  });

  const formModal = document.getElementById('form-modal-video-stream');
  if (formModal) {
    formModal.addEventListener('submit', async (e) => {
      e.preventDefault();
      const video_url = (document.getElementById('modal-video-url')?.value || '').trim();
      const video_heading = document.getElementById('modal-video-heading')?.value.trim();
      const video_venue = document.getElementById('modal-video-venue')?.value.trim();
      const video_title = document.getElementById('modal-video-title')?.value.trim();
      const video_description = document.getElementById('modal-video-desc')?.value.trim();
      const video_is_live = document.getElementById('modal-video-live')?.checked ?? true;
      const video_viewer_count = document.getElementById('modal-video-viewers')?.value.trim();
      const video_duration_note = document.getElementById('modal-video-duration')?.value.trim();

      const btnSave = document.getElementById('btn-save-modal-video');
      if (btnSave) {
        btnSave.disabled = true;
        btnSave.innerHTML = '<span class="material-symbols-outlined animate-spin text-[16px]">sync</span><span>Publishing...</span>';
      }

      try {
        cachedSettings = await db.updateSettings({
          video_url,
          video_heading,
          video_venue,
          video_title,
          video_description,
          video_is_live,
          video_viewer_count,
          video_duration_note,
        });

        // Also sync setting inputs in tab-settings
        if (document.getElementById('setting-video-url')) document.getElementById('setting-video-url').value = video_url;
        if (document.getElementById('setting-video-heading')) document.getElementById('setting-video-heading').value = video_heading;
        if (document.getElementById('setting-video-venue')) document.getElementById('setting-video-venue').value = video_venue;
        if (document.getElementById('setting-video-title')) document.getElementById('setting-video-title').value = video_title;
        if (document.getElementById('setting-video-description')) document.getElementById('setting-video-description').value = video_description;
        if (document.getElementById('setting-video-live')) document.getElementById('setting-video-live').checked = video_is_live;
        if (document.getElementById('setting-video-viewers')) document.getElementById('setting-video-viewers').value = video_viewer_count;
        if (document.getElementById('setting-video-duration')) document.getElementById('setting-video-duration').value = video_duration_note;

        updateVideoPreview();
        logAudit('VIDEO_BROADCAST_UPDATED', `Admin updated main stage video broadcast: "${video_title}" [${video_url ? 'Active Stream' : 'Ambient'}]`);
        showToast('Main Stage video broadcast settings saved! Video is now live.', 'success');

        document.getElementById('modal-edit-video-broadcast')?.classList.remove('show');
      } catch (err) {
        showToast('Failed to save broadcast video: ' + err.message, 'error');
      } finally {
        if (btnSave) {
          btnSave.disabled = false;
          btnSave.innerHTML = '<span class="material-symbols-outlined text-[16px]">save</span><span>Save &amp; Publish Video Broadcast</span>';
        }
      }
    });
  }
}

// ==============================================================================
// MODULE 9: TEAM LEADERS & DELEGATION ROSTER CONTROLLER
// ==============================================================================

async function renderTeamLeadersTab() {
  const leaders = cachedTeamLeaders || [];
  const tbody = document.getElementById('team-leaders-table-body');
  const emptyState = document.getElementById('team-leaders-empty-state');
  const badgeCount = document.getElementById('badge-leaders-count');

  if (badgeCount) {
    if (leaders.length > 0) {
      badgeCount.textContent = leaders.length;
      badgeCount.style.display = 'inline-block';
    } else {
      badgeCount.style.display = 'none';
    }
  }

  // Calculate statistics across all leaders in a single fetch
  const activeCount = leaders.filter((l) => l.status === 'active').length;
  let totalLeaderStudents = 0;
  let totalLeaderAssignments = 0;
  const studentCountsByLeader = {};

  try {
    const [allStudents, allGroups, allAssignments] = await Promise.all([
      db.getTeamStudents ? db.getTeamStudents() : [],
      db.getTeamGroups ? db.getTeamGroups() : [],
      db.getTeamAssignments ? db.getTeamAssignments() : [],
    ]);
    cachedTeamStudents = allStudents || [];
    cachedTeamGroups = allGroups || [];
    cachedTeamAssignments = allAssignments || [];
    totalLeaderStudents = cachedTeamStudents.length;
    totalLeaderAssignments = cachedTeamAssignments.length;
    cachedTeamStudents.forEach((s) => {
      if (s && s.team_leader_id) {
        studentCountsByLeader[s.team_leader_id] = (studentCountsByLeader[s.team_leader_id] || 0) + 1;
      }
    });
  } catch (err) {
    console.warn('[Telemetry calculations for team leaders]', err);
  }

  const statLeaders = document.getElementById('stat-total-leaders');
  const statTokens = document.getElementById('stat-active-tokens');
  const statStudents = document.getElementById('stat-leader-students');
  const statAlloc = document.getElementById('stat-leader-allocations');

  if (statLeaders) statLeaders.textContent = leaders.length;
  if (statTokens) statTokens.textContent = activeCount;
  if (statStudents) statStudents.textContent = totalLeaderStudents;
  if (statAlloc) statAlloc.textContent = totalLeaderAssignments;

  if (tbody) {
    tbody.innerHTML = '';

    const searchVal = (document.getElementById('search-team-leaders')?.value || '').toLowerCase().trim();
    const statusVal = document.getElementById('filter-leader-status')?.value || '';

    const filtered = leaders.filter((l) => {
      const matchesSearch = !searchVal ||
        (l.leader_name && l.leader_name.toLowerCase().includes(searchVal)) ||
        (l.institution_name && l.institution_name.toLowerCase().includes(searchVal)) ||
        (l.token && l.token.toLowerCase().includes(searchVal));
      const matchesStatus = !statusVal || l.status === statusVal;
      return matchesSearch && matchesStatus;
    });

    if (filtered.length === 0) {
      emptyState?.classList.remove('hidden');
    } else {
      emptyState?.classList.add('hidden');

      filtered.forEach((leader) => {
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-slate-50 transition-colors';

        const portalUrl = getShareablePortalUrl(leader.token, 'leader.html');
        const leaderStuCount = studentCountsByLeader[leader.id] || 0;

        tr.innerHTML = `
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900">${escapeHtml(leader.institution_name)}</div>
            <div class="text-[11px] text-slate-500 font-medium">${escapeHtml(leader.team_name || 'General Delegation')}</div>
          </td>
          <td class="py-3 px-4">
            <div class="font-semibold text-slate-800">${escapeHtml(leader.leader_name)}</div>
            <div class="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
              <span class="whitespace-nowrap">${escapeHtml(leader.leader_phone || '')}</span>
              ${leader.leader_email ? `<span class="break-all">${leader.leader_phone ? '<span class="hidden sm:inline">• </span>' : ''}${escapeHtml(leader.leader_email)}</span>` : ''}
            </div>
          </td>
          <td class="py-3 px-4">
            <div class="flex items-center gap-2">
              <span 
                class="btn-copy-leader-token inline-block whitespace-nowrap px-2.5 py-1 rounded-md bg-purple-50 text-purple-900 border border-purple-200 font-mono font-bold text-xs cursor-pointer hover:bg-purple-100 transition-colors"
                title="Click to copy token"
                data-token="${escapeHtml(leader.token)}"
              >
                ${escapeHtml(leader.token)}
              </span>
              <button 
                type="button" 
                class="btn-copy-leader-link p-1 rounded-lg text-purple-700 hover:bg-purple-100 transition-colors"
                title="Copy portal direct invite link"
                data-url="${escapeHtml(portalUrl)}"
              >
                <span class="material-symbols-outlined text-[16px]">link</span>
              </button>
              <a
                href="${escapeHtml(buildWhatsAppShareUrl(`Assalamu Alaikum ${leader.leader_name}, here is your Team Leader Portal access for ${leader.institution_name}.\nToken: ${leader.token}\nDirect Link: ${portalUrl}`))}"
                target="_blank"
                rel="noopener"
                class="p-1 rounded-lg text-emerald-700 hover:bg-emerald-50 transition-colors"
                title="Share Token via WhatsApp"
              >
                <span class="material-symbols-outlined text-[16px]">share</span>
              </a>
            </div>
          </td>
          <td class="py-3 px-4">
            <div class="font-bold text-slate-800"><span id="leader-stu-count-${escapeHtml(leader.id)}">${leaderStuCount}</span> / ${leader.max_students || 50}</div>
            <div class="text-[10px] text-slate-400">Student Slots</div>
          </td>
          <td class="py-3 px-4">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${
              leader.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
            }">
              ${leader.status === 'active' ? 'ACTIVE' : 'SUSPENDED'}
            </span>
          </td>
          <td class="py-3 px-4 text-right">
            <div class="flex items-center justify-end gap-1.5">
              <button
                type="button"
                class="btn-assign-leader-programme px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                title="Assign Students/Teams to Programmes"
                data-id="${escapeHtml(leader.id)}"
              >
                <span class="material-symbols-outlined text-[14px]">assignment_ind</span>
                <span>Assign</span>
              </button>

              <a 
                href="${escapeHtml(portalUrl)}" 
                target="_blank" 
                rel="noopener noreferrer"
                class="p-1.5 rounded-lg text-purple-700 hover:bg-purple-50 transition-colors"
                title="Open Leader Portal in new tab"
              >
                <span class="material-symbols-outlined text-[18px]">open_in_new</span>
              </a>

              <button 
                type="button" 
                class="btn-view-leader-roster p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                title="View Enrolled Students & Stages"
                data-id="${escapeHtml(leader.id)}"
              >
                <span class="material-symbols-outlined text-[18px]">visibility</span>
              </button>

              <button 
                type="button" 
                class="btn-regen-leader-token p-1.5 rounded-lg text-slate-500 hover:text-purple-700 hover:bg-purple-50 transition-colors"
                title="Regenerate Access Token"
                data-id="${escapeHtml(leader.id)}"
                data-institution="${escapeHtml(leader.institution_name)}"
              >
                <span class="material-symbols-outlined text-[18px]">refresh</span>
              </button>

              <button 
                type="button" 
                class="btn-delete-leader p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors"
                title="Delete Team Leader"
                data-id="${escapeHtml(leader.id)}"
                data-institution="${escapeHtml(leader.institution_name)}"
              >
                <span class="material-symbols-outlined text-[18px]">delete</span>
              </button>
            </div>
          </td>
        `;
        tbody.appendChild(tr);
      });

      tbody.querySelectorAll('.btn-copy-leader-token').forEach((el) => {
        el.addEventListener('click', () => window.copyLeaderToken(el.getAttribute('data-token') || ''));
      });
      tbody.querySelectorAll('.btn-copy-leader-link').forEach((el) => {
        el.addEventListener('click', () => window.copyLeaderLink(el.getAttribute('data-url') || ''));
      });
      tbody.querySelectorAll('.btn-assign-leader-programme').forEach((el) => {
        el.addEventListener('click', () => window.openAdminAssignProgrammeModal(el.getAttribute('data-id') || ''));
      });
      tbody.querySelectorAll('.btn-view-leader-roster').forEach((el) => {
        el.addEventListener('click', () => window.viewLeaderRoster(el.getAttribute('data-id') || ''));
      });
      tbody.querySelectorAll('.btn-regen-leader-token').forEach((el) => {
        el.addEventListener('click', () => window.regenerateLeaderTokenPrompt(el.getAttribute('data-id') || '', el.getAttribute('data-institution') || 'Delegation'));
      });
      tbody.querySelectorAll('.btn-delete-leader').forEach((el) => {
        el.addEventListener('click', () => window.deleteLeaderPrompt(el.getAttribute('data-id') || '', el.getAttribute('data-institution') || 'Delegation'));
      });
    }
  }

  renderAdminTeamsAndAssignments();
}

function renderAdminTeamsAndAssignments() {
  const squadsContainer = document.getElementById('admin-teams-squads-list');
  const assignTbody = document.getElementById('admin-team-assignments-body');
  const leaderMap = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
  const eventMap = new Map((cachedEvents || []).map((e) => [e.id, e]));
  const studentMap = new Map((cachedTeamStudents || []).map((s) => [s.id, s]));

  if (squadsContainer) {
    const groups = cachedTeamGroups || [];
    if (groups.length === 0) {
      squadsContainer.innerHTML = `
        <div class="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl space-y-2">
          <div>No named team squads created yet.</div>
          <button type="button" onclick="window.openAdminCreateSquadModal()" class="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold text-xs hover:bg-indigo-100 cursor-pointer">+ Create First Squad</button>
        </div>
      `;
    } else {
      squadsContainer.innerHTML = groups.map((sq) => {
        const leader = leaderMap.get(sq.team_leader_id);
        const evt = sq.event_id ? eventMap.get(sq.event_id) : null;
        const memberCount = (sq.student_ids || []).length;
        return `
          <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-slate-900 text-xs">${escapeHtml(sq.team_name || 'Squad')}</span>
                <span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold text-[10px]">${escapeHtml(sq.category || 'General')}</span>
                <span class="text-[11px] font-semibold text-slate-500">${memberCount} member(s)</span>
              </div>
              <div class="text-[11px] text-slate-500 truncate mt-0.5">
                ${leader ? `${escapeHtml(leader.institution_name)} (${escapeHtml(leader.team_name || leader.leader_name)})` : 'Delegation'}
              </div>
              ${evt ? `<div class="text-[10px] text-emerald-700 font-semibold mt-1">Linked: ${escapeHtml(evt.title)}</div>` : ''}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" class="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer" onclick="window.openAdminAssignProgrammeModal('${escapeHtml(sq.team_leader_id || '')}', '${escapeHtml(sq.event_id || '')}', '${escapeHtml(sq.id)}')" title="Assign Squad to Programme">Assign</button>
              <button type="button" class="p-1 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-white cursor-pointer" onclick="window.openAdminCreateSquadModal('${escapeHtml(sq.team_leader_id || '')}', '${escapeHtml(sq.id)}')" title="Edit Squad"><span class="material-symbols-outlined text-[15px]">edit</span></button>
              <button type="button" class="p-1 rounded-lg text-slate-500 hover:text-red-700 hover:bg-white cursor-pointer" onclick="window.deleteAdminSquad('${escapeHtml(sq.id)}', '${escapeHtml(sq.team_name || 'Squad')}')" title="Delete Squad"><span class="material-symbols-outlined text-[15px]">delete</span></button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  if (assignTbody) {
    const assignments = cachedTeamAssignments || [];
    if (assignments.length === 0) {
      assignTbody.innerHTML = `
        <tr>
          <td colspan="4" class="py-8 text-center text-slate-400">
            No programme assignments recorded yet. Click <strong>Assign to Programme</strong> to allocate teams or students.
          </td>
        </tr>
      `;
    } else {
      assignTbody.innerHTML = assignments.map((a) => {
        const leader = leaderMap.get(a.team_leader_id);
        const evt = eventMap.get(a.event_id);
        const stuIds = Array.isArray(a.student_ids) ? a.student_ids : [];
        const stuPills = stuIds.map((id) => {
          const s = studentMap.get(id);
          return s
            ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-800">${escapeHtml(s.student_name)} <span class="text-purple-700 font-mono">${escapeHtml(s.student_code || '')}</span></span>`
            : `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-500">ID:${escapeHtml(String(id).slice(0, 6))}</span>`;
        }).join(' ');
        return `
          <tr class="hover:bg-slate-50 transition-colors">
            <td class="py-3 px-4 align-top">
              <div class="font-bold text-slate-900">${escapeHtml(leader?.institution_name || 'Unknown Delegation')}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(leader?.team_name || leader?.leader_name || '')}</div>
            </td>
            <td class="py-3 px-4 align-top">
              <div class="font-bold text-[#7F011F]">${escapeHtml(evt?.title || 'Programme')}</div>
              <div class="text-[10px] text-slate-500">${evt ? `Day ${evt.day_number || 1} • ${escapeHtml(evt.category || '')}` : ''}</div>
            </td>
            <td class="py-3 px-4 align-top">
              <div class="flex flex-wrap gap-1">${stuPills || '<span class="text-slate-400 italic">None</span>'}</div>
            </td>
            <td class="py-3 px-4 text-right align-top whitespace-nowrap">
              <button type="button" class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer mr-1" onclick="window.openAdminAssignProgrammeModal('${escapeHtml(a.team_leader_id || '')}', '${escapeHtml(a.event_id || '')}')">Edit</button>
              <button type="button" class="px-2.5 py-1 rounded-lg bg-white border border-red-200 hover:bg-red-50 text-red-700 text-[11px] font-bold cursor-pointer" onclick="window.removeAdminAssignment('${escapeHtml(a.team_leader_id || '')}', '${escapeHtml(a.event_id || '')}')">Remove</button>
            </td>
          </tr>
        `;
      }).join('');
    }
  }
}

function setupTeamLeaderControls() {
  const btnOpenModal = document.getElementById('btn-open-assign-leader-modal');
  const formAssign = document.getElementById('form-assign-team-leader');
  const btnGenToken = document.getElementById('btn-generate-random-token');
  const btnCopyToken = document.getElementById('btn-copy-form-token');
  const tokenInput = document.getElementById('leader-form-token');
  const linkPreview = document.getElementById('leader-form-link-preview');

  function updateLinkPreview(tok) {
    if (!linkPreview) return;
    const cleanTok = (tok || '').trim().toUpperCase();
    const portalUrl = getShareablePortalUrl(cleanTok, 'leader.html');
    linkPreview.textContent = portalUrl;
  }

  function setFreshToken() {
    const newToken = generateLeaderToken();
    if (tokenInput) {
      tokenInput.value = newToken;
      updateLinkPreview(newToken);
    }
  }

  if (btnOpenModal) {
    btnOpenModal.addEventListener('click', () => {
      window.openAssignLeaderModal();
    });
  }

  if (btnGenToken) {
    btnGenToken.addEventListener('click', setFreshToken);
  }

  if (tokenInput) {
    tokenInput.addEventListener('input', () => {
      tokenInput.value = tokenInput.value.toUpperCase();
      updateLinkPreview(tokenInput.value);
    });
  }

  if (btnCopyToken) {
    btnCopyToken.addEventListener('click', () => {
      if (!tokenInput || !tokenInput.value) return;
      navigator.clipboard.writeText(tokenInput.value).then(() => {
        showToast(`Token "${tokenInput.value}" copied!`, 'info');
      });
    });
  }

  if (formAssign) {
    formAssign.addEventListener('submit', async (e) => {
      e.preventDefault();
      const institution = document.getElementById('leader-form-institution').value.trim();
      const name = document.getElementById('leader-form-name').value.trim();
      const team = document.getElementById('leader-form-team')?.value?.trim() || institution;
      const email = document.getElementById('leader-form-email').value.trim();
      const phone = document.getElementById('leader-form-phone').value.trim();
      const quota = Number(document.getElementById('leader-form-quota').value) || 50;
      const status = document.getElementById('leader-form-status').value;
      const token = document.getElementById('leader-form-token').value.trim().toUpperCase();
      const notes = document.getElementById('leader-form-notes').value.trim();

      const btn = document.getElementById('btn-save-team-leader');
      btn.disabled = true;

      try {
        const created = await db.createTeamLeader({
          institution_name: institution,
          leader_name: name,
          team_name: team,
          leader_email: email,
          leader_phone: phone,
          max_students: quota,
          status,
          token,
          notes,
        });

        document.getElementById('modal-assign-team-leader')?.classList.remove('show');
        const shareUrl = getShareablePortalUrl(created.token, 'leader.html');

        // Copy link directly and notify admin
        navigator.clipboard.writeText(shareUrl);
        if (created._cloudSyncWarning) {
          showToast(`⚠️ Saved locally: ${created._cloudSyncWarning}`, 'warning');
        } else {
          showToast(`Team Leader assigned! Access link for "${institution}" copied to clipboard.`, 'success');
        }

        logAudit('TEAM_LEADER_PROVISIONED', `Assigned team leader "${name}" (${institution}) with token ${created.token}`);
        await loadAllData();
      } catch (err) {
        showToast('Failed to assign team leader: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Search & Filter listeners
  document.getElementById('search-team-leaders')?.addEventListener('input', renderTeamLeadersTab);
  document.getElementById('filter-leader-status')?.addEventListener('change', renderTeamLeadersTab);

  // Admin Direct Team Squad & Programme Assignment Modals
  setupAdminAssignmentControls();
}

function renderAdminAssignChecklist(preselectIds = null) {
  const leaderId = document.getElementById('admin-assign-leader-select')?.value || '';
  const eventId = document.getElementById('admin-assign-event-select')?.value || '';
  const squadSel = document.getElementById('admin-assign-squad-select');
  const box = document.getElementById('admin-assign-students-checklist');

  if (squadSel) {
    const leaderSquads = (cachedTeamGroups || []).filter((g) => g.team_leader_id === leaderId);
    squadSel.innerHTML = '<option value="">-- Optional Squad --</option>' +
      leaderSquads.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.team_name)} (${(g.student_ids || []).length})</option>`).join('');
  }

  if (!box) return;
  const evtObj = (cachedEvents || []).find((e) => String(e.id) === String(eventId));
  const eligTextEl = document.getElementById('admin-assign-eligibility-text');
  if (eligTextEl) {
    eligTextEl.textContent = evtObj
      ? `Eligibility (${evtObj.category || 'Programme'}): ${getProgrammeEligibilityBadgeText(evtObj.category)}`
      : 'Select a programme to view zone eligibility.';
  }

  // Sync quick-add zone selector default cleanly to the chosen programme's eligible zone
  const quickCatEl = document.getElementById('admin-quick-student-cat');
  if (quickCatEl && evtObj) {
    const divisions = getStudentDivisionCategories(cachedCategories);
    if (divisions.length > 0) {
      const progBucket = normalizeZoneBucket(evtObj.category);
      const preferred = progBucket === 'track:general_b'
        ? divisions.find((d) => ['zone:mid', 'zone:low'].includes(normalizeZoneBucket(d.name)))
        : divisions.find((d) => normalizeZoneBucket(d.name) === (progBucket === 'track:general_a' ? 'zone:high' : progBucket));
      if (preferred) quickCatEl.value = preferred.name;
    }
  }

  const students = (cachedTeamStudents || []).filter((s) => s.team_leader_id === leaderId);
  if (students.length === 0) {
    box.innerHTML = '<div class="sm:col-span-2 p-4 text-center text-xs text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl">No students enrolled in this delegation yet. Use <strong>Quick Enroll Student</strong> above to add members directly!</div>';
    return;
  }

  let selectedSet;
  if (Array.isArray(preselectIds)) {
    selectedSet = new Set(preselectIds);
  } else {
    const existing = (cachedTeamAssignments || []).find((a) => a.team_leader_id === leaderId && a.event_id === eventId);
    selectedSet = new Set(existing?.student_ids || []);
  }

  const evaluated = students.map((s) => {
    const elig = evtObj
      ? checkStudentProgrammeEligibility(s.category, evtObj.category, cachedCategories)
      : { eligible: true, reason: '' };
    const quota = evtObj
      ? checkStudentProgrammeQuota(s, evtObj, cachedEvents, cachedCategories, cachedSettings?.programme_limits)
      : { reached: false, allowed: null, used: 0, reason: '' };
    return { s, elig, quota };
  });
  evaluated.sort((a, b) => Number(b.elig.eligible && !b.quota.reached) - Number(a.elig.eligible && !a.quota.reached));

  box.innerHTML = evaluated.map(({ s, elig, quota }) => {
    const checked = selectedSet.has(s.id) ? 'checked' : '';
    const isBlocked = (!elig.eligible || quota.reached) && !checked;
    const disabled = isBlocked ? 'disabled' : '';
    const rowCls = (elig.eligible && !quota.reached)
      ? 'bg-white border-slate-200 hover:border-[#7F011F]/40 cursor-pointer'
      : 'bg-slate-50 border-slate-200/80 opacity-65 ' + (disabled ? 'cursor-not-allowed' : 'cursor-pointer');
    return `
      <label class="flex items-center gap-2.5 p-2.5 rounded-xl border text-xs ${rowCls}">
        <input type="checkbox" class="admin-assign-stu-cb w-4 h-4 rounded text-[#7F011F] border-slate-300" value="${escapeHtml(s.id)}" ${checked} ${disabled}>
        <div class="min-w-0 flex-1">
          <div class="font-bold text-slate-900 truncate">${escapeHtml(s.student_name)}</div>
          <div class="text-[10px] text-slate-500 font-mono flex items-center gap-1.5 flex-wrap">
            <span>${escapeHtml(s.student_code || 'STU')} • ${escapeHtml(s.category || 'Senior')}</span>
            ${elig.eligible
              ? '<span class="px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 font-sans font-bold text-[9px]">Eligible</span>'
              : `<span class="px-1 py-0.2 rounded bg-amber-100 text-amber-900 font-sans font-bold text-[9px]">${escapeHtml(elig.reason)}</span>`}
            ${quota.reached
              ? `<span class="px-1 py-0.2 rounded bg-rose-100 text-rose-800 font-sans font-bold text-[9px]">${escapeHtml(quota.reason)}</span>`
              : ''}
          </div>
        </div>
      </label>
    `;
  }).join('');
}

function renderAdminSquadChecklist(preselectIds = []) {
  const leaderId = document.getElementById('admin-squad-leader-select')?.value || '';
  const box = document.getElementById('admin-squad-students-checklist');
  if (!box) return;
  const students = (cachedTeamStudents || []).filter((s) => s.team_leader_id === leaderId);
  if (students.length === 0) {
    box.innerHTML = '<div class="sm:col-span-2 p-4 text-center text-xs text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl">No students in this delegation yet. Open "Assign to Programme" first to quick-enroll students, or ask the Team Leader to add them.</div>';
    return;
  }
  const selectedSet = new Set(preselectIds || []);
  box.innerHTML = students.map((s) => `
    <label class="flex items-center gap-2 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-400 cursor-pointer text-xs">
      <input type="checkbox" class="admin-squad-stu-cb w-4 h-4 rounded text-indigo-600 border-slate-300" value="${escapeHtml(s.id)}" ${selectedSet.has(s.id) ? 'checked' : ''}>
      <div class="min-w-0">
        <div class="font-bold text-slate-900 truncate">${escapeHtml(s.student_name)}</div>
        <div class="text-[10px] text-slate-500 font-mono">${escapeHtml(s.student_code || 'STU')} • ${escapeHtml(s.category || 'Senior')}</div>
      </div>
    </label>
  `).join('');
}

window.openAdminAssignProgrammeModal = function (leaderId = '', eventId = '', squadId = '') {
  const leaders = cachedTeamLeaders || [];
  const events = cachedEvents || [];
  if (leaders.length === 0) {
    showToast('Create a Team Leader / Delegation first to assign students to programmes.', 'warning');
    window.openAssignLeaderModal();
    return;
  }
  if (events.length === 0) {
    showToast('Create at least one Programme first before assigning teams.', 'warning');
    switchTab('events');
    return;
  }

  const leaderSel = document.getElementById('admin-assign-leader-select');
  const eventSel = document.getElementById('admin-assign-event-select');
  if (leaderSel) {
    leaderSel.innerHTML = leaders.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.institution_name)} (${escapeHtml(l.team_name || l.leader_name)})</option>`).join('');
    leaderSel.value = leaders.some((l) => l.id === leaderId) ? leaderId : leaders[0].id;
  }
  if (eventSel) {
    eventSel.innerHTML = events.map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} (${escapeHtml(e.category || '')} • Day ${e.day_number || 1})</option>`).join('');
    eventSel.value = events.some((e) => e.id === eventId) ? eventId : events[0].id;
  }

  let preselectIds = null;
  if (squadId) {
    const sq = (cachedTeamGroups || []).find((g) => g.id === squadId);
    if (sq?.student_ids) preselectIds = sq.student_ids;
  }
  renderAdminAssignChecklist(preselectIds);
  if (squadId) {
    const squadSel = document.getElementById('admin-assign-squad-select');
    if (squadSel) squadSel.value = squadId;
  }
  document.getElementById('modal-admin-assign-programme')?.classList.add('show');
};

window.openAdminCreateSquadModal = function (leaderId = '', squadId = '') {
  const leaders = cachedTeamLeaders || [];
  if (leaders.length === 0) {
    showToast('Create a Team Leader / Delegation first before creating a squad.', 'warning');
    window.openAssignLeaderModal();
    return;
  }

  const form = document.getElementById('admin-create-squad-form');
  form?.reset();
  const existing = squadId ? (cachedTeamGroups || []).find((g) => g.id === squadId) : null;
  const resolvedLeaderId = existing?.team_leader_id || (leaders.some((l) => l.id === leaderId) ? leaderId : leaders[0].id);

  const leaderSel = document.getElementById('admin-squad-leader-select');
  const eventSel = document.getElementById('admin-squad-event-select');
  if (leaderSel) {
    leaderSel.innerHTML = leaders.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.institution_name)} (${escapeHtml(l.team_name || l.leader_name)})</option>`).join('');
    leaderSel.value = resolvedLeaderId;
  }
  if (eventSel) {
    eventSel.innerHTML = '<option value="">-- Not Linked --</option>' +
      (cachedEvents || []).map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} (${escapeHtml(e.category || '')})</option>`).join('');
    eventSel.value = existing?.event_id || '';
  }

  document.getElementById('admin-squad-id').value = existing?.id || '';
  document.getElementById('admin-squad-name').value = existing?.team_name || '';
  document.getElementById('admin-squad-category').value = existing?.category || 'General';
  document.getElementById('admin-squad-notes').value = existing?.notes || '';

  renderAdminSquadChecklist(existing?.student_ids || []);
  document.getElementById('modal-admin-create-squad')?.classList.add('show');
};

window.deleteAdminSquad = async function (squadId, squadName) {
  if (!confirm(`Delete team squad "${squadName}"?`)) return;
  try {
    await db.deleteTeamGroup(squadId);
    showToast(`Deleted squad "${squadName}".`, 'info');
    logAudit('ADMIN_TEAM_SQUAD_DELETED', `Deleted team squad "${squadName}"`);
    await loadAllData();
    renderTeamLeadersTab();
  } catch (err) {
    showToast('Failed to delete squad: ' + err.message, 'error');
  }
};

window.removeAdminAssignment = async function (leaderId, eventId) {
  if (!confirm('Remove all assigned students for this delegation from the selected programme?')) return;
  try {
    await db.removeTeamAssignment(leaderId, eventId);
    showToast('Programme assignment removed.', 'info');
    logAudit('ADMIN_TEAM_ASSIGNMENT_REMOVED', `Removed assignment for leader ${leaderId} on event ${eventId}`);
    await loadAllData();
    renderTeamLeadersTab();
  } catch (err) {
    showToast('Failed to remove assignment: ' + err.message, 'error');
  }
};

let adminAssignmentControlsBound = false;
function setupAdminAssignmentControls() {
  if (adminAssignmentControlsBound) return;
  adminAssignmentControlsBound = true;

  document.getElementById('admin-assign-leader-select')?.addEventListener('change', () => renderAdminAssignChecklist());
  document.getElementById('admin-assign-event-select')?.addEventListener('change', () => renderAdminAssignChecklist());

  document.getElementById('admin-assign-squad-select')?.addEventListener('change', (e) => {
    const sqId = e.target.value;
    if (!sqId) return;
    const sq = (cachedTeamGroups || []).find((g) => g.id === sqId);
    if (sq?.student_ids) {
      const sqSet = new Set(sq.student_ids);
      let skipped = 0;
      document.querySelectorAll('.admin-assign-stu-cb').forEach((cb) => {
        if (!sqSet.has(cb.value)) {
          cb.checked = false;
          return;
        }
        if (cb.disabled) {
          cb.checked = false;
          skipped++;
          return;
        }
        cb.checked = true;
      });
      if (skipped > 0) {
        showToast(`Skipped ${skipped} squad member(s) ineligible for this programme's zone.`, 'warning');
      }
    }
  });

  document.getElementById('btn-admin-assign-select-all')?.addEventListener('click', () => {
    document.querySelectorAll('.admin-assign-stu-cb').forEach((cb) => {
      if (!cb.disabled) cb.checked = true;
    });
  });
  document.getElementById('btn-admin-assign-clear')?.addEventListener('click', () => {
    document.querySelectorAll('.admin-assign-stu-cb').forEach((cb) => { cb.checked = false; });
  });

  document.getElementById('btn-admin-quick-add-student')?.addEventListener('click', async () => {
    const leaderId = document.getElementById('admin-assign-leader-select')?.value;
    const nameEl = document.getElementById('admin-quick-student-name');
    const codeEl = document.getElementById('admin-quick-student-code');
    const catEl = document.getElementById('admin-quick-student-cat');
    const name = (nameEl?.value || '').trim();
    if (!leaderId || !name) {
      showToast('Select a delegation and enter Student Full Name.', 'warning');
      return;
    }
    try {
      const currentlyChecked = Array.from(document.querySelectorAll('.admin-assign-stu-cb:checked')).map((c) => c.value);
      const created = await db.addTeamStudent({
        team_leader_id: leaderId,
        student_name: name,
        student_code: (codeEl?.value || '').trim(),
        category: catEl?.value || 'Senior',
      });
      cachedTeamStudents = await db.getTeamStudents();
      currentlyChecked.push(created.id);
      renderAdminAssignChecklist(currentlyChecked);
      if (nameEl) nameEl.value = '';
      if (codeEl) codeEl.value = '';
      showToast(`Added "${name}" (${created.student_code}) to delegation.`, 'success');
      renderTeamLeadersTab();
    } catch (err) {
      showToast('Failed to add student: ' + err.message, 'error');
    }
  });

  document.getElementById('admin-assign-programme-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const leaderId = document.getElementById('admin-assign-leader-select')?.value;
    const eventId = document.getElementById('admin-assign-event-select')?.value;
    const studentIds = Array.from(document.querySelectorAll('.admin-assign-stu-cb:checked')).map((c) => c.value);
    const btn = document.getElementById('btn-save-admin-assignment');
    if (!leaderId || !eventId) return;
    if (studentIds.length === 0) {
      showToast('Select at least one student (or use Quick Enroll above).', 'warning');
      return;
    }
    const evtObj = (cachedEvents || []).find((ev) => String(ev.id) === String(eventId));
    if (evtObj) {
      for (const sid of studentIds) {
        const stu = (cachedTeamStudents || []).find((s) => s.id === sid);
        if (!stu) continue;
        const elig = checkStudentProgrammeEligibility(stu.category, evtObj.category, cachedCategories);
        if (!elig.eligible) {
          showToast(`${stu.student_name} (${stu.category}) is not eligible for "${evtObj.title}": ${elig.reason}.`, 'warning');
          return;
        }
        const quota = checkStudentProgrammeQuota(stu, evtObj, cachedEvents, cachedCategories, cachedSettings?.programme_limits);
        if (quota.reached) {
          showToast(`${stu.student_name}: ${quota.reason}.`, 'warning');
          return;
        }
      }
    }
    if (btn) btn.disabled = true;
    try {
      await db.saveTeamAssignment(leaderId, eventId, studentIds);
      document.getElementById('modal-admin-assign-programme')?.classList.remove('show');
      showToast(`Assigned ${studentIds.length} member(s) to programme!`, 'success');
      logAudit('ADMIN_TEAM_PROGRAMME_ASSIGNED', `Assigned ${studentIds.length} student(s) from leader ${leaderId} to event ${eventId}`);
      await loadAllData();
      renderTeamLeadersTab();
      if (currentTab === 'scoring') {
        populateScoringTeams(document.getElementById('scoring-event-select')?.value);
      }
    } catch (err) {
      showToast('Failed to save assignment: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('admin-squad-leader-select')?.addEventListener('change', () => renderAdminSquadChecklist([]));

  document.getElementById('admin-create-squad-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('admin-squad-id')?.value || '';
    const leaderId = document.getElementById('admin-squad-leader-select')?.value;
    const teamName = (document.getElementById('admin-squad-name')?.value || '').trim();
    const category = document.getElementById('admin-squad-category')?.value || 'General';
    const eventId = document.getElementById('admin-squad-event-select')?.value || null;
    const notes = (document.getElementById('admin-squad-notes')?.value || '').trim();
    const studentIds = Array.from(document.querySelectorAll('.admin-squad-stu-cb:checked')).map((c) => c.value);
    const btn = document.getElementById('btn-save-admin-squad');
    if (!leaderId || !teamName) return;
    if (btn) btn.disabled = true;
    try {
      await db.saveTeamGroup({
        ...(id ? { id } : {}),
        team_leader_id: leaderId,
        team_name: teamName,
        category,
        event_id: eventId || null,
        student_ids: studentIds,
        notes,
      });
      document.getElementById('modal-admin-create-squad')?.classList.remove('show');
      showToast(`Team squad "${teamName}" saved!`, 'success');
      logAudit('ADMIN_TEAM_SQUAD_SAVED', `Saved squad "${teamName}" for leader ${leaderId}`);
      await loadAllData();
      renderTeamLeadersTab();
    } catch (err) {
      showToast('Failed to save team squad: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-roster-assign-programme')?.addEventListener('click', () => {
    document.getElementById('modal-view-leader-roster')?.classList.remove('show');
    window.openAdminAssignProgrammeModal(window.currentRosterLeaderId || '');
  });
  document.getElementById('btn-roster-create-squad')?.addEventListener('click', () => {
    document.getElementById('modal-view-leader-roster')?.classList.remove('show');
    window.openAdminCreateSquadModal(window.currentRosterLeaderId || '');
  });
}

// Open Assign Team Leader Modal
window.openAssignLeaderModal = function () {
  const formAssign = document.getElementById('form-assign-team-leader');
  if (formAssign) formAssign.reset();
  const tokenInput = document.getElementById('leader-form-token');
  const linkPreview = document.getElementById('leader-form-link-preview');
  const newToken = generateLeaderToken();
  if (tokenInput) {
    tokenInput.value = newToken;
    if (linkPreview) {
      linkPreview.textContent = getShareablePortalUrl(newToken, 'leader.html');
    }
  }
  document.getElementById('modal-assign-team-leader')?.classList.add('show');
};

// Open Add Team Delegation Modal
window.openAddTeamModal = function () {
  const btn = document.getElementById('btn-open-add-team-modal');
  if (btn) {
    btn.click();
  } else {
    switchTab('registrations');
  }
};

// Window actions for Team Leaders Table
window.copyLeaderToken = (token) => {
  navigator.clipboard.writeText(token).then(() => {
    showToast(`Token "${token}" copied to clipboard!`, 'info');
  });
};

window.copyLeaderLink = (url) => {
  navigator.clipboard.writeText(url).then(() => {
    showToast('Direct portal link copied to clipboard!', 'success');
  }).catch(() => {
    prompt('Copy this portal invite link:', url);
  });
};

window.regenerateLeaderTokenPrompt = async (id, institution) => {
  if (!confirm(`Regenerate access token for "${institution}"? The previous token will be invalidated immediately.`)) {
    return;
  }
  try {
    const updated = await db.regenerateTeamLeaderToken(id);
    showToast(`New token generated: ${updated.token}`, 'success');
    logAudit('TEAM_LEADER_TOKEN_REGENERATED', `Regenerated token for "${institution}" to ${updated.token}`);
    await loadAllData();
  } catch (err) {
    showToast('Failed to regenerate token: ' + err.message, 'error');
  }
};

window.deleteLeaderPrompt = async (id, institution) => {
  if (!confirm(`Are you sure you want to delete the team leader for "${institution}"? All enrolled delegation students and stage allocations will be permanently removed.`)) {
    return;
  }
  try {
    await db.deleteTeamLeader(id);
    showToast(`Deleted team leader for "${institution}".`, 'info');
    logAudit('TEAM_LEADER_DELETED', `Deleted team leader for institution "${institution}"`);
    await loadAllData();
  } catch (err) {
    showToast('Failed to delete team leader: ' + err.message, 'error');
  }
};

window.viewLeaderRoster = async (leaderId) => {
  const leader = (cachedTeamLeaders || []).find((l) => l.id === leaderId);
  if (!leader) return;
  window.currentRosterLeaderId = leaderId;

  document.getElementById('roster-view-institution').textContent = leader.institution_name;
  document.getElementById('roster-view-leader').textContent = `Lead: ${leader.leader_name} • Token: ${leader.token} • ${leader.leader_phone || ''}`;

  const portalUrl = getShareablePortalUrl(leader.token, 'leader.html');
  const linkEl = document.getElementById('roster-view-portal-link');
  if (linkEl) linkEl.href = portalUrl;

  const container = document.getElementById('roster-view-students-container');
  container.innerHTML = '<div class="p-6 text-center text-xs text-slate-500 font-semibold">Loading delegation students & squads...</div>';

  document.getElementById('modal-view-leader-roster')?.classList.add('show');

  try {
    const [students, teams] = await Promise.all([
      db.getTeamStudents(leaderId),
      db.getTeamGroups(leaderId),
    ]);

    if (students.length === 0 && teams.length === 0) {
      container.innerHTML = `
        <div class="p-8 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-200">
          This team leader has not enrolled any students or teams yet. Provide them the invite link to begin.
        </div>
      `;
      return;
    }

    let html = '';

    // Render Teams if any
    if (teams.length > 0) {
      html += `
        <div class="mb-4">
          <div class="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px] text-purple-700">groups_3</span>
            <span>Delegation Teams & Squads (${teams.length})</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            ${teams.map((t) => {
              const count = (t.student_ids || []).length;
              return `
                <div class="p-3 bg-purple-50/60 rounded-xl border border-purple-200 text-xs">
                  <div class="font-bold text-purple-900">${escapeHtml(t.team_name)}</div>
                  <div class="text-[11px] text-purple-700 mt-0.5">${escapeHtml(t.category)} • ${count} members</div>
                  ${t.notes ? `<div class="text-[10px] text-slate-500 italic mt-1">${escapeHtml(t.notes)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    // Render Students
    html += `
      <div class="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
        <span class="material-symbols-outlined text-[16px] text-brand-700">group</span>
        <span>Enrolled Students (${students.length} / ${leader.max_students || 50})</span>
      </div>
      <div class="space-y-2">
        ${students.length > 0 ? students.map((s) => {
          const events = s.assigned_events || [];
          return `
            <div class="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-start justify-between gap-3 text-xs">
              <div>
                <div class="flex items-center gap-2">
                  <span class="font-bold text-slate-900">${escapeHtml(s.student_name)}</span>
                  <span class="px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-mono font-bold text-[10px]">${escapeHtml(s.student_code)}</span>
                  <span class="text-slate-500 text-[11px]">${escapeHtml(s.category)}</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  ${s.phone ? `Phone: ${escapeHtml(s.phone)}` : ''}
                </div>
                <!-- Assigned Events -->
                <div class="mt-2 flex flex-wrap gap-1">
                  ${events.length > 0
                    ? events.map((ev) => `
                        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                          <span class="material-symbols-outlined text-[12px]">theater_comedy</span>
                          <span>${escapeHtml(ev.event_title)}</span>
                          <span class="text-amber-700 font-mono">(${ev.ticket_code || ''})</span>
                        </span>
                      `).join('')
                    : '<span class="text-slate-400 text-[11px] italic">No stage assigned</span>'
                  }
                </div>
              </div>
            </div>
          `;
        }).join('') : '<div class="text-xs text-slate-400 italic">No individual students enrolled yet.</div>'}
      </div>
    `;

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="p-4 text-xs text-red-600 font-semibold">Error loading roster: ${err.message}</div>`;
  }
};


/* ================= FESTIVAL CATEGORIES & SECTIONS MANAGER ================= */
const CATEGORY_COLORS = {
  purple: { bg: 'bg-purple-100', text: 'text-purple-800', border: 'border-purple-200', dot: '#9333ea', label: 'Purple' },
  indigo: { bg: 'bg-indigo-100', text: 'text-indigo-800', border: 'border-indigo-200', dot: '#4f46e5', label: 'Indigo' },
  cyan: { bg: 'bg-cyan-100', text: 'text-cyan-800', border: 'border-cyan-200', dot: '#06b6d4', label: 'Cyan' },
  emerald: { bg: 'bg-emerald-100', text: 'text-emerald-800', border: 'border-emerald-200', dot: '#10b981', label: 'Emerald' },
  amber: { bg: 'bg-amber-100', text: 'text-amber-800', border: 'border-amber-200', dot: '#f59e0b', label: 'Amber' },
  rose: { bg: 'bg-rose-100', text: 'text-rose-800', border: 'border-rose-200', dot: '#f43f5e', label: 'Rose' },
  orange: { bg: 'bg-orange-100', text: 'text-orange-800', border: 'border-orange-200', dot: '#f97316', label: 'Orange' },
  blue: { bg: 'bg-blue-100', text: 'text-blue-800', border: 'border-blue-200', dot: '#3b82f6', label: 'Blue' },
  slate: { bg: 'bg-slate-100', text: 'text-slate-800', border: 'border-slate-200', dot: '#64748b', label: 'Slate' }
};

function renderColorPickers(selectedColor = 'purple') {
  const container = document.getElementById('cat-color-picker-container');
  if (!container) return;
  container.innerHTML = '';

  Object.entries(CATEGORY_COLORS).forEach(([key, conf]) => {
    const isSelected = key === selectedColor;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `w-6 h-6 rounded-full transition-transform cursor-pointer flex items-center justify-center ${isSelected ? 'ring-2 ring-offset-2 ring-slate-800 scale-110' : 'hover:scale-105'}`;
    btn.style.backgroundColor = conf.dot;
    btn.title = conf.label;
    btn.innerHTML = isSelected ? '<span class="material-symbols-outlined text-[13px] text-white">check</span>' : '';
    btn.addEventListener('click', () => {
      document.getElementById('cat-color-input').value = key;
      renderColorPickers(key);
    });
    container.appendChild(btn);
  });
}

function populateCategoryDropdowns(selectedCategory = null) {
  const selectEvt = document.getElementById('evt-category');
  const selectFilter = document.getElementById('events-category-filter');
  
  if (selectEvt) {
    const currentVal = selectedCategory || selectEvt.value;
    selectEvt.innerHTML = '';
    
    // Group by division vs genre
    const divisions = cachedCategories.filter(c => c.type === 'division');
    const genres = cachedCategories.filter(c => c.type !== 'division');

    if (divisions.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Student Divisions / Levels';
      divisions.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `${c.name} [${c.code || 'CAT'}]`;
        grp.appendChild(opt);
      });
      selectEvt.appendChild(grp);
    }

    if (genres.length > 0) {
      const grp = document.createElement('optgroup');
      grp.label = 'Competition Tracks / Genres';
      genres.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `${c.name} [${c.code || 'CAT'}]`;
        grp.appendChild(opt);
      });
      selectEvt.appendChild(grp);
    }

    if (divisions.length === 0 && genres.length === 0 && cachedCategories.length > 0) {
      cachedCategories.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `${c.name} [${c.code || 'CAT'}]`;
        selectEvt.appendChild(opt);
      });
    }

    if (currentVal) {
      const matched = cachedCategories.find(c => c.name.toLowerCase().trim() === currentVal.toLowerCase().trim());
      if (matched) {
        selectEvt.value = matched.name;
      } else {
        const extraOpt = document.createElement('option');
        extraOpt.value = currentVal;
        extraOpt.textContent = currentVal;
        selectEvt.appendChild(extraOpt);
        selectEvt.value = currentVal;
      }
    }
  }

  if (selectFilter) {
    const currentFilter = selectFilter.value;
    selectFilter.innerHTML = '<option value="all">All Categories</option>';
    const seenFilterCats = new Set();
    cachedCategories.forEach(c => {
      const norm = String(c.name || '').trim().toLowerCase();
      if (!norm || seenFilterCats.has(norm)) return;
      seenFilterCats.add(norm);
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = `${c.name} (${c.code || 'CAT'})`;
      selectFilter.appendChild(opt);
    });
    (cachedEvents || []).forEach(e => {
      const rawCat = String(e?.category || '').trim();
      const norm = rawCat.toLowerCase();
      if (!norm || seenFilterCats.has(norm)) return;
      seenFilterCats.add(norm);
      const opt = document.createElement('option');
      opt.value = rawCat;
      opt.textContent = rawCat;
      selectFilter.appendChild(opt);
    });
    if (currentFilter) {
      const matchOpt = Array.from(selectFilter.options).find(o => o.value.toLowerCase() === currentFilter.toLowerCase());
      if (matchOpt) selectFilter.value = matchOpt.value;
    }
  }

  // Keep Admin Quick-Enroll Student dropdown synced strictly to Student Divisions / Zones
  const quickStuCat = document.getElementById('admin-quick-student-cat');
  if (quickStuCat) {
    const prev = quickStuCat.value;
    const divs = getStudentDivisionCategories(cachedCategories);
    quickStuCat.innerHTML = divs.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
    if (prev && divs.some((c) => c.name.toLowerCase() === prev.toLowerCase())) {
      const m = divs.find((c) => c.name.toLowerCase() === prev.toLowerCase());
      if (m) quickStuCat.value = m.name;
    }
  }

  // Keep Admin Squad Category synced to configured categories & General tracks
  const adminSquadCat = document.getElementById('admin-squad-category');
  if (adminSquadCat) {
    const prev = adminSquadCat.value;
    const allCats = (cachedCategories && cachedCategories.length > 0) ? cachedCategories : [
      { name: 'General', code: 'GEN' },
      { name: 'Senior', code: 'SNR' },
      { name: 'Junior', code: 'JNR' },
      { name: 'Sub-Junior', code: 'SBJ' },
    ];
    adminSquadCat.innerHTML = allCats.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
    if (prev && allCats.some((c) => c.name.toLowerCase() === prev.toLowerCase())) {
      const m = allCats.find((c) => c.name.toLowerCase() === prev.toLowerCase());
      if (m) adminSquadCat.value = m.name;
    }
  }
}

function renderCategoriesManager(searchTerm = '') {
  const tbody = document.getElementById('categories-table-body');
  const countBadge = document.getElementById('categories-count-badge');
  if (!tbody) return;

  const term = (searchTerm || '').trim().toLowerCase();
  const list = cachedCategories.filter(c => 
    !term || 
    c.name.toLowerCase().includes(term) || 
    c.code.toLowerCase().includes(term) || 
    (c.description && c.description.toLowerCase().includes(term))
  );

  if (countBadge) {
    countBadge.textContent = `${cachedCategories.length} categories configured (${list.length} shown)`;
  }

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400">No categories match "${escapeHtml(term)}"</td></tr>`;
    return;
  }

  // Count programmes linked to each category
  const usageCountMap = {};
  (cachedEvents || []).forEach(e => {
    if (e.category) {
      const k = e.category.toLowerCase().trim();
      usageCountMap[k] = (usageCountMap[k] || 0) + 1;
    }
  });

  tbody.innerHTML = list.map(c => {
    const colorStyle = CATEGORY_COLORS[c.badge_color] || CATEGORY_COLORS.purple;
    const linkedCount = usageCountMap[c.name.toLowerCase().trim()] || usageCountMap[c.id.toLowerCase().trim()] || 0;
    const isDivision = c.type === 'division';

    return `
      <tr class="hover:bg-slate-50/80 transition-colors">
        <td class="py-3 px-3">
          <div class="flex items-center gap-2">
            <span class="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold border ${colorStyle.bg} ${colorStyle.text} ${colorStyle.border}">
              ${escapeHtml(c.name)}
            </span>
            ${c.description ? `<span class="text-[11px] text-slate-400 truncate max-w-[140px]" title="${escapeHtml(c.description)}">${escapeHtml(c.description)}</span>` : ''}
          </div>
        </td>
        <td class="py-3 px-2">
          <span class="font-mono text-xs font-bold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">${escapeHtml(c.code)}</span>
        </td>
        <td class="py-3 px-2">
          <span class="text-[11px] font-semibold text-slate-600 capitalize">
            ${isDivision && !isGeneralTrackCategory(c.name, list) ? 'Student Zone' : 'General Track'}
          </span>
        </td>
        <td class="py-3 px-2 text-center">
          <span class="inline-flex items-center gap-1 text-xs font-bold ${linkedCount > 0 ? 'text-red-700' : 'text-slate-400'}">
            <span class="material-symbols-outlined text-[14px]">event</span>
            <span>${linkedCount}</span>
          </span>
        </td>
        <td class="py-3 px-3 text-right">
          <div class="inline-flex items-center gap-1.5">
            <button type="button" class="btn-edit-category p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer" data-id="${escapeHtml(c.id)}" title="Edit Category">
              <span class="material-symbols-outlined text-[16px]">edit</span>
            </button>
            <button type="button" class="btn-delete-category p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg transition-colors cursor-pointer" data-id="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" data-count="${linkedCount}" title="Delete Category">
              <span class="material-symbols-outlined text-[16px]">delete</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Attach action listeners
  tbody.querySelectorAll('.btn-edit-category').forEach(btn => {
    btn.addEventListener('click', () => editCategory(btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-delete-category').forEach(btn => {
    btn.addEventListener('click', () => deleteCategoryAction(btn.dataset.id, btn.dataset.name, parseInt(btn.dataset.count, 10)));
  });
}

function renderCategoriesSettingsPreview() {
  const container = document.getElementById('settings-categories-preview');
  if (!container) return;

  if (cachedCategories.length === 0) {
    container.innerHTML = '<span class="text-xs text-slate-400">No custom categories configured yet.</span>';
    return;
  }

  container.innerHTML = cachedCategories.map(c => {
    const col = CATEGORY_COLORS[c.badge_color] || CATEGORY_COLORS.purple;
    return `
      <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${col.bg} ${col.text} ${col.border}">
        <span>${escapeHtml(c.name)}</span>
        <span class="text-[10px] font-mono px-1 py-0.2 bg-white/70 rounded">${escapeHtml(c.code)}</span>
      </div>
    `;
  }).join('');
}

function openCategoriesModal(quickAdd = false) {
  quickAddCategoryFromEventModal = quickAdd;
  resetCategoryForm();
  renderColorPickers('purple');
  renderCategoriesManager();
  const modal = document.getElementById('modal-categories-manager');
  if (modal) modal.classList.add('show');
}

function closeCategoriesModal() {
  const modal = document.getElementById('modal-categories-manager');
  if (modal) modal.classList.remove('show');
  quickAddCategoryFromEventModal = false;
}

function resetCategoryForm() {
  const form = document.getElementById('form-category-editor');
  if (form) form.reset();
  const editId = document.getElementById('category-edit-id');
  if (editId) editId.value = '';
  const title = document.getElementById('category-form-title');
  if (title) title.innerHTML = '<span class="material-symbols-outlined text-red-600 text-[18px]">add_circle</span><span>Add New Category</span>';
  const saveText = document.getElementById('btn-save-category-text');
  if (saveText) saveText.textContent = 'Save Category';
  const resetBtn = document.getElementById('btn-reset-category-form');
  if (resetBtn) resetBtn.classList.add('hidden');
  renderColorPickers('purple');
}

function editCategory(id) {
  const cat = cachedCategories.find(c => c.id === id);
  if (!cat) return;

  document.getElementById('category-edit-id').value = cat.id;
  document.getElementById('cat-name-input').value = cat.name;
  document.getElementById('cat-code-input').value = cat.code;
  document.getElementById('cat-type-select').value = cat.type || 'division';
  document.getElementById('cat-color-input').value = cat.badge_color || 'purple';
  document.getElementById('cat-desc-input').value = cat.description || '';
  document.getElementById('cat-max-events-input').value = cat.max_events || '';

  const title = document.getElementById('category-form-title');
  if (title) title.innerHTML = '<span class="material-symbols-outlined text-amber-600 text-[18px]">edit</span><span>Edit Category</span>';
  const saveText = document.getElementById('btn-save-category-text');
  if (saveText) saveText.textContent = 'Update Category';
  const resetBtn = document.getElementById('btn-reset-category-form');
  if (resetBtn) resetBtn.classList.remove('hidden');

  renderColorPickers(cat.badge_color || 'purple');
}

async function deleteCategoryAction(id, name, linkedCount) {
  if (linkedCount > 0) {
    alert(`Cannot delete category "${name}" because it is currently linked to ${linkedCount} programme(s).\n\nPlease edit or reassign those programmes first.`);
    return;
  }

  if (!confirm(`Are you sure you want to delete category "${name}"?`)) return;

  try {
    await db.deleteCategory(id);
    cachedCategories = await db.getCategories();
    window.festivalCategories = cachedCategories;
    populateCategoryDropdowns();
    populateEventDayDropdown();
    renderCategoriesManager();
    renderCategoriesSettingsPreview();
    renderFestDatesManager();
    renderRankPointsSettings();
    renderProgrammeLimitsSettings();
    updateAdminLiveDateBadges();
    showToast(`Category "${name}" deleted successfully`, 'success');
  } catch (err) {
    showToast(err.message || 'Failed to delete category', 'error');
  }
}

function setupCategoryControls() {
  // Modal openers and closers
  document.getElementById('btn-open-categories-modal')?.addEventListener('click', () => openCategoriesModal(false));
  document.getElementById('btn-open-categories-from-settings')?.addEventListener('click', () => openCategoriesModal(false));
  document.getElementById('btn-quick-add-category')?.addEventListener('click', () => openCategoriesModal(true));
  document.getElementById('btn-close-categories-modal')?.addEventListener('click', closeCategoriesModal);
  document.getElementById('btn-reset-category-form')?.addEventListener('click', resetCategoryForm);

  // Reset to 4 Clean Standard Categories button
  document.getElementById('btn-reset-categories-default')?.addEventListener('click', async () => {
    if (!confirm('Are you sure you want to reset categories to the standard 4 clean divisions (Senior, Junior, Sub-Junior, General)? Any extra demo categories will be removed.')) return;
    try {
      cachedCategories = await db.resetCategoriesToDefault();
      window.festivalCategories = cachedCategories;
      populateCategoryDropdowns();
      renderCategoriesManager();
      renderCategoriesSettingsPreview();
      showToast('Categories reset to standard 4 divisions (Senior, Junior, Sub-Junior, General)', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to reset categories', 'error');
    }
  });

  // Auto-generate 3-letter uppercase code while typing category name
  const nameInput = document.getElementById('cat-name-input');
  const codeInput = document.getElementById('cat-code-input');
  if (nameInput && codeInput) {
    nameInput.addEventListener('input', () => {
      const editId = document.getElementById('category-edit-id')?.value;
      if (!editId) {
        const raw = nameInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (raw.length >= 3) {
          codeInput.value = raw.slice(0, 3);
        } else if (raw.length > 0) {
          codeInput.value = raw;
        }
      }
    });
  }

  // Search filter inside categories manager
  document.getElementById('categories-search-input')?.addEventListener('input', (e) => {
    renderCategoriesManager(e.target.value);
  });

  // Category filter on programmes table
  document.getElementById('events-category-filter')?.addEventListener('change', () => {
    renderEventsTab();
  });

  // Category Form Submit
  const form = document.getElementById('form-category-editor');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('btn-save-category');
      if (saveBtn) saveBtn.disabled = true;

      try {
        const editId = document.getElementById('category-edit-id')?.value;
        const nameVal = document.getElementById('cat-name-input')?.value.trim();
        const codeVal = document.getElementById('cat-code-input')?.value.trim().toUpperCase();
        const typeVal = document.getElementById('cat-type-select')?.value || 'division';
        const colorVal = document.getElementById('cat-color-input')?.value || 'purple';
        const descVal = document.getElementById('cat-desc-input')?.value.trim();
        const maxEventsVal = document.getElementById('cat-max-events-input')?.value;

        const payload = {
          id: editId || undefined,
          name: nameVal,
          code: codeVal,
          type: typeVal,
          badge_color: colorVal,
          description: descVal,
          max_events: maxEventsVal ? parseInt(maxEventsVal, 10) : null
        };

        const saved = await db.saveCategory(payload);
        cachedCategories = await db.getCategories();
        window.festivalCategories = cachedCategories;

        populateCategoryDropdowns(saved.name);
        renderCategoriesManager();
        renderCategoriesSettingsPreview();
        showToast(`Category "${saved.name}" [${saved.code}] saved successfully!`, 'success');

        if (quickAddCategoryFromEventModal) {
          const catSelect = document.getElementById('evt-category');
          if (catSelect) catSelect.value = saved.name;
          const codeEl = document.getElementById('evt-code');
          if (codeEl) codeEl.value = generateProgrammeCode(saved.name);
          closeCategoriesModal();
        } else {
          resetCategoryForm();
        }
      } catch (err) {
        showToast(err.message || 'Failed to save category', 'error');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }
}

// ==============================================================================
// FESTIVAL DATES & LIVE WINDOW MANAGER (Settings Tab + Global Live Sync)
// ==============================================================================

function getConfiguredFestDates() {
  return normalizeFestDates(cachedSettings?.fest_dates || []);
}

function updateAdminLiveDateBadges() {
  const days = getConfiguredFestDates();
  const status = evaluateFestLiveStatus(days);

  // 1. Overview Live Status Badge (Clean White Header Compatible)
  const overviewBadge = document.getElementById('admin-overview-live-badge');
  const overviewDot = document.getElementById('admin-overview-live-dot');
  const overviewText = document.getElementById('admin-overview-live-text');
  if (overviewBadge && overviewDot && overviewText) {
    if (!status.configured) {
      overviewBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-xs font-medium';
      overviewDot.className = 'w-2 h-2 rounded-full bg-amber-500';
      overviewText.textContent = 'Schedule Dates Not Set';
    } else if (status.isLive) {
      overviewBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold';
      overviewDot.className = 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse';
      overviewText.textContent = `LIVE • Day ${status.activeDay.day_number} of ${status.totalDays} (${status.activeDay.shortDate})`;
    } else if (status.state === 'upcoming' || status.state === 'between') {
      overviewBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium';
      overviewDot.className = 'w-2 h-2 rounded-full bg-amber-500';
      overviewText.textContent = `${status.countdownText} (${status.nextDay.shortDate})`;
    } else {
      overviewBadge.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-xs font-medium';
      overviewDot.className = 'w-2 h-2 rounded-full bg-slate-400';
      overviewText.textContent = `Concluded (${status.dateRangeText})`;
    }
  }

  // 2. Overview Schedule Header Pill
  const schedPill = document.getElementById('overview-schedule-day-pill');
  if (schedPill) {
    if (!status.configured) {
      schedPill.textContent = 'All Scheduled Days';
    } else if (status.isLive) {
      schedPill.textContent = `LIVE • Day ${status.activeDay.day_number} (${status.activeDay.shortDate})`;
    } else if (status.nextDay) {
      schedPill.textContent = `Next: Day ${status.nextDay.day_number} • ${status.nextDay.shortDate}`;
    } else {
      schedPill.textContent = `${status.totalDays} Days Completed`;
    }
  }

  // 3. Overview Day Filter Buttons
  const filterWrap = document.getElementById('overview-day-filter-buttons');
  if (filterWrap) {
    const dayItems = status.configured
      ? status.days
      : [{ day_number: 1 }, { day_number: 2 }, { day_number: 3 }];
    const activeDayVal = currentOverviewDay;
    let html = dayItems.map((d) => {
      const isActive = String(activeDayVal) === String(d.day_number);
      const cls = isActive
        ? 'px-3 py-1.5 rounded-lg bg-[#7F011F] text-white font-label-sm text-xs font-bold shadow-xs transition-colors'
        : 'px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-label-sm text-xs transition-colors';
      const dateSuffix = d.shortDate ? ` • ${escapeHtml(d.shortDate)}` : '';
      return `<button type="button" class="${cls}" onclick="window.filterOverviewByDay(${d.day_number}, this)">Day ${d.day_number}${dateSuffix}</button>`;
    }).join('');
    const allActive = activeDayVal === 'all';
    const allCls = allActive
      ? 'px-3 py-1.5 rounded-lg bg-[#7F011F] text-white font-label-sm text-xs font-bold shadow-xs transition-colors'
      : 'px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-label-sm text-xs transition-colors';
    html += `<button type="button" class="${allCls}" onclick="window.filterOverviewByDay('all', this)">All Days</button>`;
    filterWrap.innerHTML = html;
  }

  // 4. Settings Card Live Preview Badge
  const settingsBadge = document.getElementById('settings-fest-live-badge');
  if (settingsBadge) {
    if (!status.configured) {
      settingsBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold shrink-0';
      settingsBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-400"></span><span>No Dates Configured</span>';
    } else if (status.isLive) {
      settingsBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-bold shrink-0';
      settingsBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-red-600 animate-pulse"></span><span>LIVE NOW • Day ${status.activeDay.day_number} (${escapeHtml(status.activeDay.shortDate)})</span>`;
    } else if (status.state === 'upcoming' || status.state === 'between') {
      settingsBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold shrink-0';
      settingsBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span><span>UPCOMING • ${escapeHtml(status.countdownText)} (${escapeHtml(status.nextDay.shortDate)})</span>`;
    } else {
      settingsBadge.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold shrink-0';
      settingsBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-slate-500"></span><span>CONCLUDED • ${escapeHtml(status.dateRangeText)}</span>`;
    }
  }
}

function populateEventDayDropdown(selectedDay = null) {
  const select = document.getElementById('evt-day');
  if (!select) return;
  const days = getConfiguredFestDates();
  const prevValue = selectedDay !== null ? String(selectedDay) : (select.value || '1');

  if (days.length > 0) {
    select.innerHTML = days.map((d) => {
      const labelPart = d.label ? ` — ${d.label}` : '';
      return `<option value="${d.day_number}">Day ${d.day_number} • ${escapeHtml(d.shortDate)}${escapeHtml(labelPart)}</option>`;
    }).join('');
    // Preserve legacy day numbers higher than configured count if editing an existing programme
    if (!days.some((d) => String(d.day_number) === prevValue)) {
      const extraOpt = document.createElement('option');
      extraOpt.value = prevValue;
      extraOpt.textContent = `Day ${prevValue}`;
      select.appendChild(extraOpt);
    }
  } else {
    select.innerHTML = `
      <option value="1">Day 1 • Ingress &amp; Inaugural</option>
      <option value="2">Day 2 • Preliminary Tracks</option>
      <option value="3">Day 3 • Championship Finals</option>
      <option value="4">Day 4 • Special Tracks</option>
      <option value="5">Day 5 • Grand Valedictory</option>
    `;
  }
  select.value = prevValue;
}

function renderFestDatesManager() {
  const listEl = document.getElementById('fest-dates-list');
  if (!listEl) return;

  const status = evaluateFestLiveStatus(cachedSettings?.fest_dates || []);
  updateAdminLiveDateBadges();

  if (!status.configured) {
    listEl.innerHTML = `
      <div class="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
        <span class="material-symbols-outlined text-[28px] text-slate-400">event_note</span>
        <p class="text-xs font-bold text-slate-700 mt-1">No festival dates added yet</p>
        <p class="text-[11px] text-slate-500 mt-0.5">Add your festival dates above so the portal automatically knows when it is LIVE, Upcoming, or Concluded.</p>
      </div>
    `;
    return;
  }

  const now = new Date();
  listEl.innerHTML = status.days.map((d) => {
    const isDayLive = status.activeDay && status.activeDay.id === d.id;
    const isPast = d.end && now > d.end;

    let badgeHtml = '';
    if (isDayLive) {
      badgeHtml = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold"><span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>LIVE NOW</span>';
    } else if (isPast) {
      badgeHtml = '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold">COMPLETED</span>';
    } else {
      badgeHtml = '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">UPCOMING</span>';
    }

    const timeRange = `${formatFestTime12h(d.start_time)} – ${formatFestTime12h(d.end_time)}`;

    return `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border ${isDayLive ? 'border-red-300 bg-red-50/40' : 'border-slate-200 bg-white'} hover:border-slate-300 transition-colors">
        <div class="flex items-start sm:items-center gap-3 min-w-0">
          <div class="px-2.5 py-1.5 rounded-lg ${isDayLive ? 'bg-red-600 text-white' : 'bg-slate-900 text-white'} text-xs font-extrabold shrink-0">
            Day ${d.day_number}
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-bold text-slate-900">${escapeHtml(d.readableDate)}</span>
              ${badgeHtml}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-0.5">
              <span class="font-medium text-slate-600">${escapeHtml(timeRange)}</span>
              ${d.label ? `<span>• ${escapeHtml(d.label)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
          <button type="button" class="btn-edit-fest-date px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer" data-id="${escapeHtml(d.id)}">
            <span class="material-symbols-outlined text-[15px]">edit</span>
            <span>Edit</span>
          </button>
          <button type="button" class="btn-delete-fest-date px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer" data-id="${escapeHtml(d.id)}">
            <span class="material-symbols-outlined text-[15px]">delete</span>
            <span>Remove</span>
          </button>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.btn-edit-fest-date').forEach((btn) => {
    btn.addEventListener('click', () => editFestDate(btn.getAttribute('data-id')));
  });
  listEl.querySelectorAll('.btn-delete-fest-date').forEach((btn) => {
    btn.addEventListener('click', () => deleteFestDateAction(btn.getAttribute('data-id')));
  });
}

function resetFestDateForm() {
  const form = document.getElementById('form-fest-date');
  if (form) form.reset();
  const editId = document.getElementById('fest-date-edit-id');
  if (editId) editId.value = '';
  const startEl = document.getElementById('fest-date-start');
  if (startEl) startEl.value = '08:00';
  const endEl = document.getElementById('fest-date-end');
  if (endEl) endEl.value = '22:00';
  const btnText = document.getElementById('btn-save-fest-date-text');
  if (btnText) btnText.textContent = 'Add Festival Date';
  const cancelBtn = document.getElementById('btn-cancel-fest-date');
  if (cancelBtn) cancelBtn.classList.add('hidden');
}

function editFestDate(id) {
  const days = getConfiguredFestDates();
  const item = days.find((d) => d.id === id);
  if (!item) return;

  document.getElementById('fest-date-edit-id').value = item.id;
  document.getElementById('fest-date-input').value = item.date;
  document.getElementById('fest-date-label').value = item.label || '';
  document.getElementById('fest-date-start').value = item.start_time || '08:00';
  document.getElementById('fest-date-end').value = item.end_time || '22:00';
  document.getElementById('btn-save-fest-date-text').textContent = 'Update Festival Date';
  document.getElementById('btn-cancel-fest-date')?.classList.remove('hidden');
  document.getElementById('fest-date-input')?.focus();
}

async function deleteFestDateAction(id) {
  const days = getConfiguredFestDates();
  const target = days.find((d) => d.id === id);
  if (!target) return;
  if (!confirm(`Remove Day ${target.day_number} (${formatFestDateReadable(target.date)}) from festival dates?`)) return;

  const updatedList = days.filter((d) => d.id !== id);
  try {
    const saved = await db.saveFestDates(updatedList);
    cachedSettings = { ...(cachedSettings || {}), fest_dates: saved };
    renderFestDatesManager();
    populateEventDayDropdown();
    updateAdminLiveDateBadges();
    logAudit('FEST_DATES_UPDATED', `Removed festival date ${target.date}`);
    showToast(`Removed ${formatFestDateShort(target.date)} from festival dates`, 'info');
  } catch (err) {
    showToast('Failed to remove date: ' + err.message, 'error');
  }
}

function setupFestDatesControls() {
  const form = document.getElementById('form-fest-date');
  const cancelBtn = document.getElementById('btn-cancel-fest-date');
  const quickNextBtn = document.getElementById('btn-quick-next-fest-date');

  if (cancelBtn) {
    cancelBtn.addEventListener('click', resetFestDateForm);
  }

  if (quickNextBtn) {
    quickNextBtn.addEventListener('click', async () => {
      const days = getConfiguredFestDates();
      let nextDateStr = '';
      if (days.length > 0) {
        const last = days[days.length - 1];
        const [y, m, d] = last.date.split('-').map(Number);
        const dt = new Date(y, m - 1, d + 1);
        nextDateStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      } else {
        const today = new Date();
        nextDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      }
      const nextList = [
        ...days,
        {
          id: `fd_${Date.now()}`,
          date: nextDateStr,
          label: `Day ${days.length + 1}`,
          start_time: '08:00',
          end_time: '22:00',
        },
      ];
      try {
        const saved = await db.saveFestDates(nextList);
        cachedSettings = { ...(cachedSettings || {}), fest_dates: saved };
        renderFestDatesManager();
        populateEventDayDropdown();
        updateAdminLiveDateBadges();
        logAudit('FEST_DATES_UPDATED', `Quick-added festival date ${nextDateStr}`);
        showToast(`Added Day ${saved.length} (${formatFestDateShort(nextDateStr)})`, 'success');
      } catch (err) {
        showToast('Failed to add next day: ' + err.message, 'error');
      }
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('fest-date-edit-id')?.value || '';
      const dateVal = document.getElementById('fest-date-input')?.value?.trim();
      const labelVal = (document.getElementById('fest-date-label')?.value || '').trim();
      const startVal = document.getElementById('fest-date-start')?.value || '08:00';
      const endVal = document.getElementById('fest-date-end')?.value || '22:00';

      if (!dateVal) {
        showToast('Please select a festival date', 'warning');
        return;
      }
      if (startVal && endVal && endVal < startVal) {
        showToast('"Live Until" time must be after "Live From" time', 'warning');
        return;
      }

      const days = getConfiguredFestDates();
      const duplicate = days.find((d) => d.date === dateVal && d.id !== editId);
      if (duplicate) {
        showToast(`${formatFestDateReadable(dateVal)} is already added as Day ${duplicate.day_number}. Edit that entry instead.`, 'warning');
        return;
      }

      let nextList;
      if (editId) {
        nextList = days.map((d) =>
          d.id === editId
            ? { ...d, date: dateVal, label: labelVal, start_time: startVal, end_time: endVal }
            : d
        );
      } else {
        nextList = [
          ...days,
          {
            id: `fd_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            date: dateVal,
            label: labelVal,
            start_time: startVal,
            end_time: endVal,
          },
        ];
      }

      const saveBtn = document.getElementById('btn-save-fest-date');
      if (saveBtn) saveBtn.disabled = true;

      try {
        const saved = await db.saveFestDates(nextList);
        cachedSettings = { ...(cachedSettings || {}), fest_dates: saved };
        resetFestDateForm();
        renderFestDatesManager();
        populateEventDayDropdown();
        updateAdminLiveDateBadges();
        logAudit('FEST_DATES_UPDATED', `${editId ? 'Updated' : 'Added'} festival date ${dateVal}${labelVal ? ` (${labelVal})` : ''}`);
        showToast(`Festival date ${formatFestDateShort(dateVal)} saved!`, 'success');
      } catch (err) {
        showToast('Failed to save festival date: ' + err.message, 'error');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }
}

// ==============================================================================
// RANK POINTS SETTINGS MANAGER
// ==============================================================================

function getConfiguredRankPoints() {
  const rp = cachedSettings?.rank_points || cachedSettings?.site_restrictions?._rank_points || {};
  const toPt = (v, fb) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fb;
  };
  return {
    first: toPt(rp.first ?? rp[1], 10),
    second: toPt(rp.second ?? rp[2], 5),
    third: toPt(rp.third ?? rp[3], 3),
  };
}

function renderRankPointsSettings() {
  const rp = getConfiguredRankPoints();
  const el1 = document.getElementById('setting-rank-pts-1');
  const el2 = document.getElementById('setting-rank-pts-2');
  const el3 = document.getElementById('setting-rank-pts-3');
  const badge = document.getElementById('rank-points-saved-badge');

  if (el1) el1.value = String(rp.first);
  if (el2) el2.value = String(rp.second);
  if (el3) el3.value = String(rp.third);
  if (badge) badge.textContent = `1st: ${rp.first} • 2nd: ${rp.second} • 3rd: ${rp.third}`;
}

function setupRankPointsSettings() {
  const form = document.getElementById('form-rank-points-settings');
  const btnReset = document.getElementById('btn-reset-rank-points');

  const persistRankPoints = async (pts, applyAll) => {
    const saveBtn = document.getElementById('btn-save-rank-points');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const saved = await db.saveRankPoints(pts, applyAll);
      cachedSettings = { ...(cachedSettings || {}), rank_points: saved };
      if (applyAll) {
        cachedEvents = await db.getEvents();
      }
      renderRankPointsSettings();
      renderWinnersTab();
      renderAnalyticsTab();
      renderEventsTab();
      logAudit('RANK_POINTS_UPDATED', `Updated rank points to 1st:${saved.first}, 2nd:${saved.second}, 3rd:${saved.third}${applyAll ? ' (applied to all programmes)' : ''}`);
      showToast(`Rank points saved (1st: ${saved.first}, 2nd: ${saved.second}, 3rd: ${saved.third})`, 'success');
    } catch (err) {
      showToast('Failed to save rank points: ' + err.message, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  };

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = Number(document.getElementById('setting-rank-pts-1')?.value);
      const p2 = Number(document.getElementById('setting-rank-pts-2')?.value);
      const p3 = Number(document.getElementById('setting-rank-pts-3')?.value);
      const applyAll = document.getElementById('setting-rank-pts-apply-all')?.checked ?? true;
      if (!Number.isFinite(p1) || p1 < 0 || !Number.isFinite(p2) || p2 < 0 || !Number.isFinite(p3) || p3 < 0) {
        showToast('Please enter valid non-negative points for each rank.', 'warning');
        return;
      }
      await persistRankPoints({ first: p1, second: p2, third: p3 }, applyAll);
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', async () => {
      const applyAll = document.getElementById('setting-rank-pts-apply-all')?.checked ?? true;
      await persistRankPoints({ first: 10, second: 5, third: 3 }, applyAll);
    });
  }
}

// ==============================================================================
// PROGRAMME PARTICIPATION LIMITS SETTINGS MANAGER
// ==============================================================================

function getConfiguredProgrammeLimits() {
  return normalizeProgrammeLimits(
    cachedSettings?.programme_limits || cachedSettings?.site_restrictions?._programme_limits || DEFAULT_PROGRAMME_LIMITS
  );
}

function toggleProgrammeLimitsInputsVisibility() {
  const catMode = document.getElementById('setting-limit-category-mode')?.value || 'per_category';
  const genMode = document.getElementById('setting-limit-general-mode')?.value || 'unlimited';
  const catWrap = document.getElementById('setting-limit-category-max-wrap');
  const genWrap = document.getElementById('setting-limit-general-max-wrap');
  if (catWrap) catWrap.classList.toggle('hidden', catMode !== 'custom');
  if (genWrap) genWrap.classList.toggle('hidden', genMode !== 'custom');
}

function renderProgrammeLimitsSettings() {
  const limits = getConfiguredProgrammeLimits();
  const catModeEl = document.getElementById('setting-limit-category-mode');
  const catMaxEl = document.getElementById('setting-limit-category-max');
  const genModeEl = document.getElementById('setting-limit-general-mode');
  const genMaxEl = document.getElementById('setting-limit-general-max');
  const badge = document.getElementById('programme-limits-saved-badge');

  if (catModeEl) catModeEl.value = limits.category_mode;
  if (catMaxEl) catMaxEl.value = String(limits.category_max);
  if (genModeEl) genModeEl.value = limits.general_mode;
  if (genMaxEl) genMaxEl.value = String(limits.general_max);
  toggleProgrammeLimitsInputsVisibility();

  if (badge) {
    const catTxt = limits.category_mode === 'unlimited'
      ? 'Unlimited'
      : (limits.category_mode === 'custom' ? `${limits.category_max} max` : 'Per-Category');
    const genTxt = limits.general_mode === 'custom' ? `${limits.general_max} max` : 'Unlimited';
    badge.textContent = `Category: ${catTxt} • General: ${genTxt}`;
  }
}

function setupProgrammeLimitsSettings() {
  const form = document.getElementById('form-programme-limits-settings');
  const btnReset = document.getElementById('btn-reset-programme-limits');
  const catModeEl = document.getElementById('setting-limit-category-mode');
  const genModeEl = document.getElementById('setting-limit-general-mode');

  if (catModeEl) catModeEl.addEventListener('change', toggleProgrammeLimitsInputsVisibility);
  if (genModeEl) genModeEl.addEventListener('change', toggleProgrammeLimitsInputsVisibility);

  const persistLimits = async (limits) => {
    const saveBtn = document.getElementById('btn-save-programme-limits');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const saved = await db.saveProgrammeLimits(limits);
      cachedSettings = {
        ...(cachedSettings || {}),
        programme_limits: saved,
        site_restrictions: { ...(cachedSettings?.site_restrictions || {}), _programme_limits: saved },
      };
      renderProgrammeLimitsSettings();
      logAudit('PROGRAMME_LIMITS_UPDATED', `Updated programme limits (category: ${saved.category_mode}${saved.category_mode === 'custom' ? ':' + saved.category_max : ''}, general: ${saved.general_mode}${saved.general_mode === 'custom' ? ':' + saved.general_max : ''})`);
      showToast('Programme participation limits saved!', 'success');
    } catch (err) {
      showToast('Failed to save programme limits: ' + err.message, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  };

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const category_mode = catModeEl?.value || 'per_category';
      const general_mode = genModeEl?.value || 'unlimited';
      const category_max = parseInt(document.getElementById('setting-limit-category-max')?.value || '5', 10);
      const general_max = parseInt(document.getElementById('setting-limit-general-max')?.value || '3', 10);

      if (category_mode === 'custom' && (!Number.isFinite(category_max) || category_max < 1)) {
        showToast('Please enter a valid positive number for Own-Category limit.', 'warning');
        return;
      }
      if (general_mode === 'custom' && (!Number.isFinite(general_max) || general_max < 1)) {
        showToast('Please enter a valid positive number for General category limit.', 'warning');
        return;
      }

      await persistLimits({ category_mode, category_max, general_mode, general_max });
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', async () => {
      await persistLimits({ ...DEFAULT_PROGRAMME_LIMITS });
    });
  }
}

// ==============================================================================
// 20. FEST JUDGMENT SYSTEM & TOKEN-BASED JUDGE REVIEW
// ==============================================================================
let activePreviewEntryId = null;
let judgmentsSyncInitialized = false;
let judgmentRefreshGeneration = 0;
let judgmentsRealtimeChannel = null;
let judgmentsPollInterval = null;
let judgmentsRefreshPromise = null;
let judgmentsRefreshQueued = false;
let judgmentsRealtimeDebounce = null;
let lastGeneratedJudgeToken = '';
let lastGeneratedJudgeLink = '';

function isJudgeTokenExpired(tok) {
  return Boolean(tok?.expires_at && Date.parse(tok.expires_at) <= Date.now());
}

function getEffectiveTokenState(tok) {
  if (!tok || tok.is_active !== true) return 'revoked';
  if (isJudgeTokenExpired(tok)) return 'expired';
  return 'active';
}

function getJudgmentReviewStatus(entry) {
  if (entry?.is_published === true) return 'PUBLISHED';
  const hasRules = Boolean(
    entry && (
      (Array.isArray(entry.rules) && entry.rules.length > 0) ||
      String(entry.rules_summary || '').trim().length > 0
    )
  );
  if (entry?.status === 'SUBMITTED' || hasRules) return 'SUBMITTED';
  return 'DRAFT';
}

function populateJudgmentFestDropdowns() {
  const assignZoneSel = document.getElementById('judge-form-zone-filter');
  const assignZone = assignZoneSel ? syncZoneFilterSelect(assignZoneSel) : '';
  const assignSelect = document.getElementById('judge-form-fest');
  const filterSelect = document.getElementById('filter-judgment-fest');
  const consensusSelect = document.getElementById('consensus-fest-select');
  const cfgEventSelect = document.getElementById('cfg-prog-event');
  const evalFilterEvent = document.getElementById('eval-filter-event');
  const evalFilterCat = document.getElementById('eval-filter-category');
  const evalFilterJudge = document.getElementById('eval-filter-judge');
  const evalFilterTeam = document.getElementById('eval-filter-team');

  const events = getZoneFilteredEvents('', false);
  const assignEvents = getZoneFilteredEvents(assignZone, false);

  if (assignSelect) {
    const prev = assignSelect.value;
    if (assignEvents.length === 0) {
      assignSelect.innerHTML = '<option value="">No Fests / Events Created Yet</option>';
    } else {
      assignSelect.innerHTML = '<option value="">Select Fest / Programme...</option>' + assignEvents.map((ev) => {
        const hasTok = (cachedJudgeTokens || []).some((t) => getJudgeAssignedEventIdsLocal(t).includes(String(ev.id)) && t.is_active !== false);
        const label = `${hasTok ? '✓ ' : ''}${ev.code ? `[${ev.code}] ` : ''}${ev.title || 'Untitled Fest'}${ev.category ? ` (${ev.category})` : ''}`;
        return `<option value="${escapeHtml(ev.id)}">${escapeHtml(label)}</option>`;
      }).join('');
      if (prev && assignEvents.some((e) => e.id === prev)) assignSelect.value = prev;
    }
  }

  if (filterSelect) {
    const prev = filterSelect.value;
    filterSelect.innerHTML = '<option value="">All Fests</option>' + events.map((ev) => {
      return `<option value="${escapeHtml(ev.id)}">${escapeHtml(ev.title || 'Untitled Fest')}</option>`;
    }).join('');
    if (prev && events.some((e) => e.id === prev)) filterSelect.value = prev;
  }

  if (consensusSelect) {
    const prev = consensusSelect.value;
    const festsWithScores = new Set(
      (cachedJudgmentEntries || [])
        .filter((e) => Array.isArray(e?.scores_or_remarks) && e.scores_or_remarks.some((m) => m?.score !== null && m?.score !== undefined && m?.score !== ''))
        .map((e) => e.fest_id)
    );
    const preferredFest = prev && events.some((e) => e.id === prev)
      ? prev
      : (events.find((e) => festsWithScores.has(e.id))?.id || '');
    consensusSelect.innerHTML = '<option value="">Select Fest to Aggregate...</option>' + events.map((ev) => {
      const hasMark = festsWithScores.has(ev.id) ? ' ★' : '';
      return `<option value="${escapeHtml(ev.id)}">${escapeHtml(ev.title || 'Untitled Fest')}${hasMark}</option>`;
    }).join('');
    if (preferredFest) consensusSelect.value = preferredFest;
  }

  if (cfgEventSelect) {
    const prev = cfgEventSelect.value;
    cfgEventSelect.innerHTML = '<option value="">Select Programme...</option>' + events.map((ev) => {
      return `<option value="${escapeHtml(ev.id)}">${escapeHtml(ev.title || 'Untitled')} (${escapeHtml(ev.category || 'General')})</option>`;
    }).join('');
    if (prev && events.some((e) => e.id === prev)) {
      cfgEventSelect.value = prev;
    } else if (events[0]) {
      cfgEventSelect.value = events[0].id;
    }
  }

  if (evalFilterCat) {
    const prev = evalFilterCat.value;
    const seenCat = new Map();
    [
      ...(cachedCategories || []).map((c) => c.name || c),
      ...events.map((e) => e.category || 'General'),
      'General',
    ].filter(Boolean).forEach((c) => {
      const k = String(c).trim().toLowerCase();
      if (k && !seenCat.has(k)) seenCat.set(k, String(c).trim());
    });
    const cats = Array.from(seenCat.values());
    evalFilterCat.innerHTML = '<option value="">All Categories</option>' + cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (prev) {
      const m = cats.find((c) => c.toLowerCase() === prev.toLowerCase());
      if (m) evalFilterCat.value = m;
    }
  }

  if (evalFilterEvent) {
    const prev = evalFilterEvent.value;
    const activeCat = (evalFilterCat?.value || '').trim().toLowerCase();
    const listEvts = activeCat ? events.filter((ev) => String(ev.category || 'General').trim().toLowerCase() === activeCat) : events;
    evalFilterEvent.innerHTML = '<option value="">All Programmes</option>' + listEvts.map((ev) => {
      return `<option value="${escapeHtml(ev.id)}">${ev.code ? `[${escapeHtml(ev.code)}] ` : ''}${escapeHtml(ev.title || 'Untitled')} (${escapeHtml(ev.category || 'General')})</option>`;
    }).join('');
    if (prev && listEvts.some((e) => e.id === prev)) evalFilterEvent.value = prev;
  }

  if (evalFilterJudge) {
    const prev = evalFilterJudge.value;
    const judgeNames = Array.from(new Set([
      ...(cachedJudgeTokens || []).map((t) => t.judge_name),
      ...(cachedNormalizedEvaluations || []).map((e) => e.judge_name),
    ].filter(Boolean))).sort();
    evalFilterJudge.innerHTML = '<option value="">All Judges</option>' + judgeNames.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join('');
    if (prev && judgeNames.includes(prev)) evalFilterJudge.value = prev;
  }

  if (evalFilterTeam) {
    const prev = evalFilterTeam.value;
    const insts = Array.from(new Set([
      ...(cachedRegistrations || []).map((r) => r.college_name || r.institution),
      ...(cachedNormalizedEvaluations || []).map((e) => e.team_or_institution),
    ].filter(Boolean))).sort();
    evalFilterTeam.innerHTML = '<option value="">All Teams / Colleges</option>' + insts.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join('');
    if (prev && insts.includes(prev)) evalFilterTeam.value = prev;
  }
}

function scheduleJudgmentsRealtimeRefresh(delayMs = 250) {
  if (judgmentsRealtimeDebounce) clearTimeout(judgmentsRealtimeDebounce);
  judgmentsRealtimeDebounce = setTimeout(() => {
    judgmentsRealtimeDebounce = null;
    refreshJudgmentsDataOnly();
  }, delayMs);
}

async function refreshJudgmentsDataOnly() {
  // Coalesce overlapping Realtime/interval refreshes onto a single active fetch
  if (judgmentsRefreshPromise) {
    judgmentsRefreshQueued = true;
    return judgmentsRefreshPromise;
  }

  judgmentsRefreshPromise = (async () => {
    do {
      judgmentsRefreshQueued = false;
      const refreshGeneration = ++judgmentRefreshGeneration;
      try {
        const [tokens, links, entries, progConfigs, criteria, evals, approvals, hasCloudSession] = await Promise.all([
          db.getJudgeTokens ? db.getJudgeTokens() : [],
          db.getJudgeProgrammeAssignments ? db.getJudgeProgrammeAssignments() : [],
          db.getJudgmentEntries ? db.getJudgmentEntries() : [],
          db.getProgrammeScoringConfig ? db.getProgrammeScoringConfig() : [],
          db.getScoringCriteria ? db.getScoringCriteria() : [],
          db.getAllEvaluations ? db.getAllEvaluations() : [],
          db.getResultApprovals ? db.getResultApprovals() : [],
          db.hasAuthenticatedCloudSession ? db.hasAuthenticatedCloudSession() : false,
        ]);
        // Keep an older read from replacing a newer authoritative mutation result.
        if (refreshGeneration !== judgmentRefreshGeneration) continue;

        cachedJudgeTokens = tokens || [];
        cachedJudgeProgrammeAssignments = links || [];
        cachedJudgmentEntries = entries || [];
        cachedProgrammeConfigs = (progConfigs && typeof progConfigs === 'object' && !Array.isArray(progConfigs)) ? progConfigs : {};
        cachedScoringCriteria = criteria || [];
        cachedNormalizedEvaluations = evals || [];
        cachedResultApprovals = approvals || [];
        cachedHasCloudAdminSession = Boolean(hasCloudSession);
        renderJudgmentsTab();
        if (currentTab === 'events') renderEventsTab();
        if (currentTab === 'analytics') renderAnalyticsTab();
        updateJudgePortalImportBanner(document.getElementById('scoring-event-select')?.value || '');
        if (activePreviewEntryId) {
          const updated = cachedJudgmentEntries.find((e) => e.id === activePreviewEntryId);
          if (updated) renderJudgmentPreviewContent(updated);
        }
      } catch (err) {
        console.warn('[Judgments Live Refresh]', err?.message || err);
      }
    } while (judgmentsRefreshQueued);
  })().finally(() => {
    judgmentsRefreshPromise = null;
  });

  return judgmentsRefreshPromise;
}

function initJudgmentsRealtimeSync() {
  if (judgmentsSyncInitialized) return;
  judgmentsSyncInitialized = true;

  // Cross-tab instant sync for localStorage mode / multi-window previews
  window.addEventListener('storage', (e) => {
    if ([
      'almurafaqa_judge_tokens',
      'almurafaqa_judge_assignments',
      'almurafaqa_judgment_entries',
      'almurafaqa_evaluations',
      'almurafaqa_scoring_criteria',
      'almurafaqa_programme_scoring_config',
      'almurafaqa_result_approvals',
    ].includes(e.key)) {
      scheduleJudgmentsRealtimeRefresh(150);
    }
  });

  // Supabase Realtime channel for instant judge -> admin updates
  getSupabaseClient().then((client) => {
    if (!client || judgmentsRealtimeChannel) return;
    let ch = client
      .channel('admin:judgment_system_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'judgment_entries' }, () => {
        scheduleJudgmentsRealtimeRefresh(250);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'judge_tokens' }, () => {
        scheduleJudgmentsRealtimeRefresh(250);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'judge_fest_assignments' }, () => {
        scheduleJudgmentsRealtimeRefresh(250);
      });
    if (db._normalizedSchemaReady === true) {
      ch = ch
        .on('postgres_changes', { event: '*', schema: 'public', table: 'evaluations' }, () => {
          scheduleJudgmentsRealtimeRefresh(250);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'result_approvals' }, () => {
          scheduleJudgmentsRealtimeRefresh(250);
        });
    }
    judgmentsRealtimeChannel = ch.subscribe();
  }).catch(() => {});

  // Lightweight polling fallback while tab-judgments is visible
  judgmentsPollInterval = setInterval(() => {
    if (currentTab === 'judgments' && !document.hidden && !judgmentsRefreshPromise) {
      refreshJudgmentsDataOnly();
    }
  }, 20000);
}

function renderJudgmentsTab() {
  populateJudgmentFestDropdowns();

  const authWarnBox = document.getElementById('admin-cloud-auth-warning');
  if (authWarnBox) {
    const showAuthWarn = db.isLive() && !db.isOfflineTestMode() && !cachedHasCloudAdminSession;
    authWarnBox.classList.toggle('hidden', !showAuthWarn);
  }

  const cloudState = db._judgeCloudSyncState || 'unknown';
  const alertBox = document.getElementById('judge-cloud-migration-alert');
  const syncPill = document.getElementById('judge-live-sync-pill');
  if (alertBox) {
    alertBox.classList.toggle('hidden', cloudState !== 'missing_tables');
  }
  if (syncPill) {
    if (cloudState === 'missing_tables') {
      syncPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold';
      syncPill.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span><span>Local Fallback (Run SQL Migration)</span>';
    } else if (db.isLive()) {
      syncPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold';
      syncPill.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span><span>Live Supabase Cloud Sync</span>';
    } else {
      syncPill.className = 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold';
      syncPill.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span><span>Offline Local Mode</span>';
    }
  }

  const tokens = cachedJudgeTokens || [];
  const entries = cachedJudgmentEntries || [];

  const activeTokensCount = tokens.filter((t) => getEffectiveTokenState(t) === 'active').length;
  const submittedEntries = entries.filter((e) => getJudgmentReviewStatus(e) === 'SUBMITTED');
  const publishedEntries = entries.filter((e) => getJudgmentReviewStatus(e) === 'PUBLISHED');

  const statTotal = document.getElementById('stat-judge-tokens-total');
  const statActive = document.getElementById('stat-judge-tokens-active');
  const statSub = document.getElementById('stat-judgments-submitted');
  const statPub = document.getElementById('stat-judgments-published');
  const badgeNav = document.getElementById('badge-judgments-review');

  if (statTotal) statTotal.textContent = tokens.length;
  if (statActive) statActive.textContent = activeTokensCount;
  if (statSub) statSub.textContent = submittedEntries.length;
  if (statPub) statPub.textContent = publishedEntries.length;

  const analytics = syncScoringPipelineStrip() || { summary: {} };
  const s = analytics.summary || {};

  if (badgeNav) {
    const attentionCount = submittedEntries.length + (s.submittedEvaluations || 0);
    if (attentionCount > 0) {
      badgeNav.textContent = attentionCount;
      badgeNav.style.display = 'inline-block';
    } else {
      badgeNav.style.display = 'none';
    }
  }

  const cfgSel = document.getElementById('cfg-prog-event');
  if (cfgSel && cfgSel.value && activeConfigCriteriaRows.length === 0) {
    loadConfigPanelForEvent(cfgSel.value);
  }

  renderJudgeTokensTable();
  renderNormalizedEvaluationsWorkflow();
  renderJudgmentsReviewPanel();
  renderJudgmentsConsensusPanel();
}

function renderJudgmentsConsensusPanel() {
  const select = document.getElementById('consensus-fest-select');
  const body = document.getElementById('consensus-standings-body');
  const btnPush = document.getElementById('btn-push-consensus-podium');
  if (!select || !body) return;

  const festId = select.value;
  if (!festId) {
    body.innerHTML = '<div class="py-4 text-center text-slate-400">Select a Fest above to view aggregated judge rankings.</div>';
    if (btnPush) btnPush.disabled = true;
    return;
  }

  const festEntries = (cachedJudgmentEntries || []).filter((e) => e.fest_id === festId);
  const ranked = aggregateFestJudgments(festEntries, cachedJudgeTokens);

  if (ranked.length === 0) {
    body.innerHTML = '<div class="py-4 text-center text-slate-400">No numeric competitor scores have been synced by judges for this Fest yet.</div>';
    if (btnPush) btnPush.disabled = true;
    return;
  }

  if (btnPush) btnPush.disabled = false;
  const hasTies = ranked.slice(0, 3).some((r) => r.isTied);
  const highVarRows = ranked.filter((r) => r.hasHighVariance);

  body.innerHTML = `
    ${hasTies ? `
      <div class="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-center gap-2 font-semibold">
        <span class="material-symbols-outlined text-[16px] text-amber-700">warning</span>
        <span>Tie detected in top positions — review judges' tie-breaker remarks before publishing podium.</span>
      </div>
    ` : ''}
    ${highVarRows.length > 0 ? `
      <div class="mb-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-center gap-2 font-semibold">
        <span class="material-symbols-outlined text-[16px] text-rose-700">analytics</span>
        <span>High inter-judge spread (&ge;15 pts) detected on ${escapeHtml(highVarRows.map((x) => `${x.name} (Δ${x.spread})`).join(', '))}.</span>
      </div>
    ` : ''}
    <div class="overflow-x-auto border border-slate-200 rounded-xl">
      <table class="w-full text-left text-xs">
        <thead class="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
          <tr>
            <th class="py-2.5 px-3 w-16">Rank</th>
            <th class="py-2.5 px-3">Competitor / Team</th>
            <th class="py-2.5 px-3">Judges Breakdown</th>
            <th class="py-2.5 px-2.5 text-center">Grade</th>
            <th class="py-2.5 px-3 text-right">Avg Score</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          ${ranked.map((r) => {
            const gInfo = r.gradeInfo || evaluateScoreGrade(r.avgScore, r.max_total || 100, 'scored');
            return `
            <tr class="${r.rank <= 3 ? 'bg-amber-50/30' : ''}">
              <td class="py-2.5 px-3 font-mono font-bold">
                <span class="px-2 py-0.5 rounded ${r.rank === 1 ? 'bg-amber-100 text-amber-900' : r.rank === 2 ? 'bg-slate-200 text-slate-800' : r.rank === 3 ? 'bg-orange-100 text-orange-900' : 'text-slate-500'}">
                  ${r.rank === 1 ? '1ST' : r.rank === 2 ? '2ND' : r.rank === 3 ? '3RD' : `#${r.rank}`}
                </span>
                ${r.isTied ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[9px] font-bold">TIE</span>' : ''}
              </td>
              <td class="py-2.5 px-3">
                <div class="font-bold text-slate-900">${escapeHtml(r.name)}</div>
                <div class="text-[10px] text-slate-500">${escapeHtml(r.institution || 'Participant')}</div>
              </td>
              <td class="py-2.5 px-3 text-[11px] text-slate-600">
                ${r.judges.map((j) => `<span class="inline-block mr-2 px-1.5 py-0.5 rounded bg-slate-100">${escapeHtml(j.judgeName)}: <strong>${escapeHtml(String(j.score))}</strong></span>`).join('')}
              </td>
              <td class="py-2.5 px-2.5 text-center">
                <span class="inline-flex px-1.5 py-0.5 rounded border font-mono font-bold text-[10px] ${gInfo.pillClass}">${escapeHtml(gInfo.grade)}</span>
              </td>
              <td class="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-800 whitespace-nowrap">
                ${escapeHtml(String(r.avgScore))}${r.max_total ? ` / ${escapeHtml(String(r.max_total))}` : ''}
              </td>
            </tr>
          `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderJudgeTokensTable() {
  const tbody = document.getElementById('judge-tokens-table-body');
  const emptyState = document.getElementById('judge-tokens-empty-state');
  if (!tbody) return;

  const searchVal = (document.getElementById('search-judge-tokens')?.value || '').toLowerCase().trim();
  const statusVal = document.getElementById('filter-judge-token-status')?.value || '';
  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));

  const filtered = (cachedJudgeTokens || []).filter((t) => {
    const assignedIds = getJudgeAssignedEventIdsLocal(t);
    const assignedEvents = assignedIds.map((id) => eventsById.get(id)).filter(Boolean);
    const state = getEffectiveTokenState(t);
    const matchesSearch = !searchVal ||
      (t.judge_name || '').toLowerCase().includes(searchVal) ||
      (t.judge_email || '').toLowerCase().includes(searchVal) ||
      (t.token || '').toLowerCase().includes(searchVal) ||
      assignedEvents.some((ev) => (ev.title || '').toLowerCase().includes(searchVal) || (ev.code || '').toLowerCase().includes(searchVal));
    const matchesStatus = !statusVal || state === statusVal;
    return matchesSearch && matchesStatus;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    emptyState?.classList.remove('hidden');
    return;
  }

  emptyState?.classList.add('hidden');
  tbody.innerHTML = filtered.map((tok) => {
    const assignedIds = getJudgeAssignedEventIdsLocal(tok);
    const assignedEvents = sortEventsList(
      assignedIds.map((id) => eventsById.get(id)).filter(Boolean),
      { byDayFirst: false }
    );
    const primaryFest = assignedEvents[0] || tok.events || eventsById.get(tok.fest_id) || null;
    const state = getEffectiveTokenState(tok);
    const shareUrl = getShareablePortalUrl(tok.token, 'judge.html');
    const localPortalHref = `judge.html?token=${encodeURIComponent(tok.token || '')}`;
    const lastSeen = tok.last_activity_at
      ? `Last sync: ${new Date(tok.last_activity_at).toLocaleString()}`
      : 'Never logged in';
    const expiryLabel = tok.expires_at
      ? `Expires: ${new Date(tok.expires_at).toLocaleString()}`
      : 'No expiration';

    const statusBadge = state === 'active'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">ACTIVE</span>'
      : state === 'expired'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">EXPIRED</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">REVOKED</span>';

    const toggleLabel = tok.is_active ? 'Revoke' : 'Reactivate';
    const toggleCls = tok.is_active
      ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200';

    const progChipsHtml = assignedEvents.length > 0
      ? `<div class="flex flex-wrap gap-1 mb-1.5">
          ${assignedEvents.slice(0, 3).map((ev) => `<span class="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200 text-[10px] font-semibold">${ev.code ? `${escapeHtml(ev.code)} • ` : ''}${escapeHtml(ev.title)}</span>`).join('')}
          ${assignedEvents.length > 3 ? `<span class="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">+${assignedEvents.length - 3} more</span>` : ''}
        </div>`
      : '<div class="text-[11px] text-amber-700 font-medium mb-1.5">No programmes assigned yet</div>';

    const waMessage = assignedEvents.length === 1
      ? `Assalamu Alaikum ${tok.judge_name}, you are assigned as Judge for "${primaryFest?.title || 'Fest Competition'}".\nToken: ${tok.token}\nDirect Judge Portal Link: ${shareUrl}`
      : assignedEvents.length > 1
      ? `Assalamu Alaikum ${tok.judge_name}, you have been assigned ${assignedEvents.length} programmes to judge.\nToken: ${tok.token}\nDirect Judge Portal Link: ${shareUrl}`
      : `Assalamu Alaikum ${tok.judge_name}, here is your Judge Portal login.\nToken: ${tok.token}\nDirect Judge Portal Link: ${shareUrl}`;

    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900">${escapeHtml(tok.judge_name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(tok.judge_email || 'No contact specified')}</div>
        </td>
        <td class="py-3 px-4">
          ${progChipsHtml}
          <button type="button" class="btn-assign-judge-programmes inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px] cursor-pointer" data-id="${escapeHtml(tok.id)}">
            <span class="material-symbols-outlined text-[13px]">event_note</span>
            <span>${assignedEvents.length > 0 ? `Edit Programmes (${assignedEvents.length})` : 'Assign Programmes'}</span>
          </button>
        </td>
        <td class="py-3 px-4">
          <button type="button" class="btn-edit-judge-weight inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-800 hover:text-indigo-800 border border-slate-200 font-mono font-bold text-xs cursor-pointer" data-id="${escapeHtml(tok.id)}" data-weight="${Number(tok.weight ?? 1)}" data-notes="${escapeHtml(tok.programme_instructions || '')}" title="Edit Judge Weightage &amp; Instructions">
            <span>${Number(tok.weight ?? 1).toFixed(1)}x</span>
            <span class="material-symbols-outlined text-[13px]">edit</span>
          </button>
        </td>
        <td class="py-3 px-4">
          <div class="flex items-center gap-1.5">
            <button type="button" class="btn-copy-judge-token px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 font-mono font-bold text-xs hover:bg-indigo-100 cursor-pointer" data-token="${escapeHtml(tok.token)}" title="Copy Token">
              ${escapeHtml(tok.token)}
            </button>
            <button type="button" class="btn-copy-judge-link p-1.5 rounded-lg text-indigo-700 hover:bg-indigo-100 cursor-pointer" data-url="${escapeHtml(shareUrl)}" title="Copy Direct Login Link">
              <span class="material-symbols-outlined text-[16px]">link</span>
            </button>
            <a href="${escapeHtml(buildWhatsAppShareUrl(waMessage))}" target="_blank" rel="noopener" class="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50" title="Share via WhatsApp">
              <span class="material-symbols-outlined text-[16px]">share</span>
            </a>
          </div>
        </td>
        <td class="py-3 px-4 text-[11px] text-slate-600">
          <div class="font-medium">${escapeHtml(lastSeen)}</div>
          <div class="text-[10px] text-slate-400">${escapeHtml(expiryLabel)}</div>
        </td>
        <td class="py-3 px-4">
          ${statusBadge}
        </td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            <a href="${escapeHtml(localPortalHref)}" target="_blank" rel="noopener noreferrer" class="p-1.5 rounded-lg text-indigo-700 hover:bg-indigo-50" title="Open Judge Portal as this Judge">
              <span class="material-symbols-outlined text-[18px]">open_in_new</span>
            </a>
            <button type="button" class="btn-toggle-judge-token px-2.5 py-1 rounded-lg border font-bold text-[11px] transition-colors cursor-pointer ${toggleCls}" data-id="${escapeHtml(tok.id)}" data-active="${tok.is_active ? 'true' : 'false'}" data-name="${escapeHtml(tok.judge_name)}">
              ${toggleLabel}
            </button>
            <button type="button" class="btn-regen-judge-token p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer" data-id="${escapeHtml(tok.id)}" data-name="${escapeHtml(tok.judge_name)}" title="Regenerate Token">
              <span class="material-symbols-outlined text-[17px]">refresh</span>
            </button>
            <button type="button" class="btn-delete-judge-token p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer" data-id="${escapeHtml(tok.id)}" data-name="${escapeHtml(tok.judge_name)}" title="Delete Judge Assignment">
              <span class="material-symbols-outlined text-[17px]">delete</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.btn-assign-judge-programmes').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      if (id) window.openAssignProgrammesToJudgeModal(id);
    });
  });

  tbody.querySelectorAll('.btn-edit-judge-weight').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const curW = btn.getAttribute('data-weight') || '1';
      const curNotes = btn.getAttribute('data-notes') || '';
      const rawW = prompt('Enter Judge Weightage (e.g. 1.0, 1.5, 2.0):', curW);
      if (rawW === null) return;
      const nextW = Number(rawW);
      if (!Number.isFinite(nextW) || nextW <= 0 || nextW > 10) {
        showToast('Weightage must be between 0.1 and 10.0.', 'warning');
        return;
      }
      const nextNotes = prompt('Optional Programme Instructions for this Judge:', curNotes);
      try {
        await db.updateJudgeAssignmentWeight(id, nextW, nextNotes === null ? curNotes : nextNotes);
        showToast(`Judge weightage updated to ${nextW.toFixed(1)}x.`, 'success');
        await refreshJudgmentsDataOnly();
      } catch (err) {
        showToast('Failed to update weightage: ' + err.message, 'error');
      }
    });
  });

  tbody.querySelectorAll('.btn-copy-judge-token').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tok = btn.getAttribute('data-token') || '';
      navigator.clipboard.writeText(tok).then(() => showToast(`Judge token "${tok}" copied!`, 'info'));
    });
  });

  tbody.querySelectorAll('.btn-copy-judge-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-url') || '';
      navigator.clipboard.writeText(url)
        .then(() => showToast('Direct Judge login link copied!', 'success'))
        .catch(() => prompt('Copy Judge Portal login link:', url));
    });
  });

  tbody.querySelectorAll('.btn-toggle-judge-token').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const currentlyActive = btn.getAttribute('data-active') === 'true';
      const name = btn.getAttribute('data-name') || 'Judge';
      const nextActive = !currentlyActive;
      if (!nextActive && !confirm(`Revoke access token for "${name}"? Active sessions will be blocked immediately.`)) return;
      try {
        const updated = await db.toggleJudgeTokenStatus(id, nextActive);
        logAudit(nextActive ? 'JUDGE_TOKEN_REACTIVATED' : 'JUDGE_TOKEN_REVOKED', `${nextActive ? 'Reactivated' : 'Revoked'} judge access for ${name}`);
        showToast(`Judge token ${nextActive ? 'reactivated' : 'revoked'} for ${name}.`, nextActive ? 'success' : 'warning');
        if (updated) {
          judgmentRefreshGeneration += 1;
          const idx = (cachedJudgeTokens || []).findIndex((t) => t.id === id);
          if (idx !== -1) cachedJudgeTokens[idx] = { ...cachedJudgeTokens[idx], ...updated };
          renderJudgmentsTab();
        } else {
          await refreshJudgmentsDataOnly();
        }
      } catch (err) {
        showToast('Failed to update token status: ' + err.message, 'error');
      }
    });
  });

  tbody.querySelectorAll('.btn-regen-judge-token').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name') || 'Judge';
      if (!confirm(`Regenerate access token for "${name}"? The previous token will stop working.`)) return;
      try {
        const updated = await db.regenerateJudgeToken(id);
        logAudit('JUDGE_TOKEN_REGENERATED', `Regenerated token for judge ${name} to ${updated.token}`);
        showToast(`New token issued: ${updated.token}`, 'success');
        await refreshJudgmentsDataOnly();
      } catch (err) {
        showToast('Failed to regenerate token: ' + err.message, 'error');
      }
    });
  });

  tbody.querySelectorAll('.btn-delete-judge-token').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name') || 'Judge';
      if (!confirm(`Delete judge assignment and submitted rules for "${name}"?`)) return;
      try {
        await db.deleteJudgeToken(id);
        logAudit('JUDGE_TOKEN_DELETED', `Deleted judge assignment for ${name}`);
        showToast(`Removed judge assignment for ${name}.`, 'info');
        await refreshJudgmentsDataOnly();
      } catch (err) {
        showToast('Failed to delete judge assignment: ' + err.message, 'error');
      }
    });
  });
}

function renderJudgmentsReviewPanel() {
  const container = document.getElementById('judgments-review-list');
  if (!container) return;

  const filterFest = document.getElementById('filter-judgment-fest')?.value || '';
  const filterStatus = document.getElementById('filter-judgment-status')?.value || '';
  const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));
  const tokensById = new Map((cachedJudgeTokens || []).map((t) => [t.id, t]));

  // Build combined review items: every saved judgment entry + pending tokens with no submission yet
  const items = [];
  const coveredPairs = new Set();

  (cachedJudgmentEntries || []).forEach((entry) => {
    const key = `${entry.fest_id}::${entry.judge_token_id}`;
    coveredPairs.add(key);
    items.push({
      entry,
      token: entry.judge_tokens || tokensById.get(entry.judge_token_id) || null,
      fest: entry.events || eventsById.get(entry.fest_id) || null,
      reviewState: getJudgmentReviewStatus(entry),
    });
  });

  (cachedJudgeTokens || []).forEach((tok) => {
    getJudgeAssignedEventIdsLocal(tok).forEach((fid) => {
      const key = `${fid}::${tok.id}`;
      if (!coveredPairs.has(key)) {
        coveredPairs.add(key);
        items.push({
          entry: null,
          token: tok,
          fest: eventsById.get(fid) || (tok.events?.id === fid ? tok.events : null),
          reviewState: 'DRAFT',
        });
      }
    });
  });

  const filtered = items.filter((it) => {
    const fid = it.entry?.fest_id || it.fest?.id || it.token?.fest_id || '';
    const matchFest = !filterFest || fid === filterFest;
    const matchStatus = !filterStatus || it.reviewState === filterStatus;
    return matchFest && matchStatus;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="col-span-full py-12 px-6 text-center text-xs text-slate-500 bg-white rounded-2xl border border-dashed border-slate-300">
        No judgment entries match the current filter. Assign a judge above or ask the judge to log in and sync rules.
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map((it) => {
    const fest = it.fest;
    const tok = it.token;
    const entry = it.entry;
    const rules = Array.isArray(entry?.rules) ? entry.rules : [];
    const remarks = Array.isArray(entry?.scores_or_remarks) ? entry.scores_or_remarks : [];
    const festId = entry?.fest_id || tok?.fest_id || '';
    const isPublished = entry?.is_published === true;

    const badge = it.reviewState === 'PUBLISHED'
      ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200"><span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>Published</span>'
      : it.reviewState === 'SUBMITTED'
      ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200"><span class="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse"></span>Updated by Judge</span>'
      : '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">Pending</span>';

    const updatedStr = entry?.updated_at
      ? `Synced ${new Date(entry.updated_at).toLocaleString()}`
      : 'Awaiting first judge submission';

    const summaryPreview = entry?.rules_summary
      ? escapeHtml(entry.rules_summary.slice(0, 140)) + (entry.rules_summary.length > 140 ? '…' : '')
      : (rules.length > 0 ? escapeHtml(rules.map((r) => r.title).slice(0, 3).join(' • ')) : 'No rules or criteria entered yet.');

    return `
      <div class="bg-white p-5 rounded-2xl border ${isPublished ? 'border-emerald-300 ring-1 ring-emerald-100' : 'border-slate-200'} shadow-sm flex flex-col justify-between gap-4">
        <div class="space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">${escapeHtml(fest?.category || 'Programme')}${fest?.code ? ` • ${escapeHtml(fest.code)}` : ''}</span>
              <h4 class="font-bold text-base text-slate-900 truncate">${escapeHtml(fest?.title || 'Fest Competition')}</h4>
            </div>
            ${badge}
          </div>

          <div class="flex items-center gap-2 text-xs text-slate-600 flex-wrap">
            <span class="material-symbols-outlined text-[15px] text-indigo-600">gavel</span>
            <span class="font-semibold">${escapeHtml(tok?.judge_name || 'Assigned Judge')}</span>
            ${tok && getEffectiveTokenState(tok) !== 'active' ? `
              <span class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${getEffectiveTokenState(tok) === 'expired' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}">
                ${getEffectiveTokenState(tok)}
              </span>
            ` : ''}
            <span class="text-slate-300">•</span>
            <span class="text-[11px] text-slate-500">${escapeHtml(updatedStr)}</span>
          </div>

          <div class="flex items-center gap-2 flex-wrap text-[11px]">
            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">${rules.length} Rule${rules.length === 1 ? '' : 's'} / Criteria</span>
            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">${remarks.length} Evaluation${remarks.length === 1 ? '' : 's'} / Notes</span>
          </div>

          <p class="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100 leading-relaxed">
            ${summaryPreview}
          </p>
        </div>

        <div class="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2">
            ${entry ? `
              <button type="button" class="btn-preview-judgment px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center gap-1 cursor-pointer" data-entry-id="${escapeHtml(entry.id)}">
                <span class="material-symbols-outlined text-[15px]">visibility</span>
                <span>Preview Content</span>
              </button>
            ` : ''}
            ${isPublished ? `
              <a href="judgment.html?festId=${encodeURIComponent(festId)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center gap-1">
                <span class="material-symbols-outlined text-[15px]">open_in_new</span>
                <span>Public View</span>
              </a>
            ` : ''}
          </div>

          ${entry ? `
            <button type="button" class="btn-toggle-publish-judgment px-4 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer ${
              isPublished
                ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }" data-entry-id="${escapeHtml(entry.id)}" data-publish="${isPublished ? 'false' : 'true'}">
              <span class="material-symbols-outlined text-[15px]">${isPublished ? 'unpublished' : 'publish'}</span>
              <span>${isPublished ? 'Unpublish' : 'Publish to Public'}</span>
            </button>
          ` : `
            <span class="text-[11px] text-slate-400 font-semibold italic">Waiting for judge sync</span>
          `}
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.btn-preview-judgment').forEach((btn) => {
    btn.addEventListener('click', () => openJudgmentPreviewModal(btn.getAttribute('data-entry-id')));
  });

  container.querySelectorAll('.btn-toggle-publish-judgment').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const entryId = btn.getAttribute('data-entry-id');
      const publishNext = btn.getAttribute('data-publish') === 'true';
      await handleToggleJudgmentPublish(entryId, publishNext);
    });
  });
}

function renderJudgmentPreviewContent(entry) {
  const modal = document.getElementById('modal-preview-judgment');
  const titleEl = document.getElementById('preview-judgment-fest');
  const judgeEl = document.getElementById('preview-judgment-judge');
  const badgeEl = document.getElementById('preview-judgment-status-badge');
  const bodyEl = document.getElementById('preview-judgment-body');
  const pubLinkEl = document.getElementById('preview-judgment-public-link');
  const toggleBtn = document.getElementById('btn-modal-toggle-publish-judgment');
  if (!modal || !entry) return;

  const fest = entry.events || (cachedEvents || []).find((e) => e.id === entry.fest_id);
  const tok = entry.judge_tokens || (cachedJudgeTokens || []).find((t) => t.id === entry.judge_token_id);
  const state = getJudgmentReviewStatus(entry);
  const isPublished = entry.is_published === true;

  if (titleEl) titleEl.textContent = fest?.title || 'Fest Judgment Entry';
  if (judgeEl) judgeEl.textContent = `Judge: ${tok?.judge_name || 'Assigned Judge'} • Updated: ${entry.updated_at ? new Date(entry.updated_at).toLocaleString() : '—'}`;
  if (badgeEl) {
    badgeEl.textContent = state === 'PUBLISHED' ? 'Published' : state === 'SUBMITTED' ? 'Updated by Judge' : 'Pending';
    badgeEl.className = state === 'PUBLISHED'
      ? 'px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-100 text-emerald-900'
      : state === 'SUBMITTED'
      ? 'px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-100 text-blue-900'
      : 'px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 text-amber-900';
  }
  if (pubLinkEl) pubLinkEl.href = `judgment.html?festId=${encodeURIComponent(entry.fest_id)}`;
  if (toggleBtn) {
    toggleBtn.setAttribute('data-entry-id', entry.id);
    toggleBtn.setAttribute('data-publish', isPublished ? 'false' : 'true');
    toggleBtn.className = isPublished
      ? 'px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer'
      : 'px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer';
    toggleBtn.innerHTML = `<span class="material-symbols-outlined text-[16px]">${isPublished ? 'unpublished' : 'publish'}</span><span>${isPublished ? 'Unpublish from Public' : 'Publish to Public'}</span>`;
  }

  const rules = Array.isArray(entry.rules) ? entry.rules : [];
  const remarks = Array.isArray(entry.scores_or_remarks) ? entry.scores_or_remarks : [];

  if (bodyEl) {
    bodyEl.innerHTML = `
      ${entry.rules_summary ? `
        <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
          <div class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Official Judging Overview / Notes</div>
          <p class="text-sm text-slate-800 whitespace-pre-line leading-relaxed">${escapeHtml(entry.rules_summary)}</p>
        </div>
      ` : ''}

      <div class="space-y-2.5">
        <div class="text-xs font-bold uppercase tracking-wider text-slate-600">Judgment Rules &amp; Criteria (${rules.length})</div>
        ${rules.length > 0 ? rules.map((r, idx) => `
          <div class="p-3.5 rounded-xl bg-white border border-slate-200 flex items-start justify-between gap-3">
            <div class="space-y-1 min-w-0">
              <div class="font-bold text-slate-900 text-sm">${idx + 1}. ${escapeHtml(r.title)}</div>
              ${r.description ? `<p class="text-xs text-slate-600 leading-relaxed whitespace-pre-line">${escapeHtml(r.description)}</p>` : ''}
            </div>
            ${r.max_points !== null && r.max_points !== undefined ? `
              <span class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 font-mono font-bold text-xs shrink-0">${escapeHtml(String(r.max_points))} pts</span>
            ` : ''}
          </div>
        `).join('') : '<div class="text-xs text-slate-400 italic">No structured rules added.</div>'}
      </div>

      <div class="space-y-2.5">
        <div class="text-xs font-bold uppercase tracking-wider text-slate-600">Scoring Grid, Results &amp; Jury Remarks (${remarks.length})</div>
        ${(() => {
          if (remarks.length === 0) return '<div class="text-xs text-slate-400 italic">No evaluation remarks recorded.</div>';
          const scoredCols = rules.filter((r) => Number(r.max_points) > 0 && remarks.some((m) => m.criteria_scores && r.id in m.criteria_scores));
          const sortedRemarks = [...remarks].sort((a, b) => (Number(b.score ?? -1)) - (Number(a.score ?? -1)));
          return `
            <div class="border border-slate-200 rounded-xl overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
                  <tr>
                    <th class="py-2.5 px-3">Competitor / Scope</th>
                    ${scoredCols.map((c) => `<th class="py-2.5 px-2.5 text-center border-l border-slate-200">${escapeHtml(c.title)}<span class="block text-[9px] text-slate-400">/${escapeHtml(String(c.max_points))}</span></th>`).join('')}
                    <th class="py-2.5 px-3 text-center border-l border-slate-200">Total</th>
                    <th class="py-2.5 px-3 border-l border-slate-200">Remarks</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  ${sortedRemarks.map((rm) => {
                    const totalDisp = rm.score !== null && rm.score !== undefined
                      ? `${escapeHtml(String(rm.score))}${rm.max_total ? ` / ${escapeHtml(String(rm.max_total))}` : ''}`
                      : '—';
                    return `
                      <tr>
                        <td class="py-2.5 px-3">
                          <div class="font-bold text-slate-900">${escapeHtml(rm.contestant_name)}</div>
                          ${rm.institution ? `<div class="text-[10px] text-slate-500">${escapeHtml(rm.institution)}</div>` : ''}
                        </td>
                        ${scoredCols.map((c) => {
                          const cv = rm.criteria_scores?.[c.id];
                          return `<td class="py-2.5 px-2.5 text-center border-l border-slate-100 font-mono text-slate-700">${cv !== undefined && cv !== null ? escapeHtml(String(cv)) : '—'}</td>`;
                        }).join('')}
                        <td class="py-2.5 px-3 text-center border-l border-slate-200 font-mono font-bold text-indigo-800 whitespace-nowrap">${totalDisp}</td>
                        <td class="py-2.5 px-3 border-l border-slate-200 text-slate-700">${escapeHtml(rm.remarks || '—')}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `;
        })()}
      </div>
    `;
  }
}

function openJudgmentPreviewModal(entryId) {
  const entry = (cachedJudgmentEntries || []).find((e) => e.id === entryId);
  if (!entry) return;
  activePreviewEntryId = entryId;
  renderJudgmentPreviewContent(entry);
  document.getElementById('modal-preview-judgment')?.classList.add('show');
}

async function handleToggleJudgmentPublish(entryId, publishNext) {
  try {
    const updated = await db.publishJudgmentEntry(entryId, publishNext);
    const existing = updated || (cachedJudgmentEntries || []).find((e) => e.id === entryId);
    const festTitle = existing?.events?.title || (cachedEvents || []).find((ev) => ev.id === existing?.fest_id)?.title || existing?.fest_id || 'Fest';
    const judgeName = existing?.judge_tokens?.judge_name || (cachedJudgeTokens || []).find((t) => t.id === existing?.judge_token_id)?.judge_name || 'Assigned Judge';
    logAudit(
      publishNext ? 'JUDGMENT_PUBLISHED_TO_PUBLIC' : 'JUDGMENT_UNPUBLISHED',
      `${publishNext ? 'Published' : 'Unpublished'} judgment for "${festTitle}" (${judgeName}, entry ${entryId})`
    );
    showToast(
      publishNext ? 'Judgment rules & remarks published to Public!' : 'Judgment entry unpublished from public view.',
      publishNext ? 'success' : 'info'
    );
    if (updated) {
      // The mutation response is authoritative. Apply it directly so an
      // overlapping poll/realtime read cannot leave the review card stale.
      judgmentRefreshGeneration += 1;
      cachedJudgmentEntries = [
        updated,
        ...(cachedJudgmentEntries || []).filter((entry) => entry.id !== entryId),
      ];
      renderJudgmentsTab();
      if (activePreviewEntryId === entryId) renderJudgmentPreviewContent(updated);
    } else {
      await refreshJudgmentsDataOnly();
    }
  } catch (err) {
    showToast('Failed to update publication state: ' + err.message, 'error');
  }
}

function getDefaultCriteriaRowsForEvent(event) {
  const presetKey = event ? inferRubricPresetForEvent(event) : 'standard';
  const preset = SCORING_RUBRIC_PRESETS[presetKey] || SCORING_RUBRIC_PRESETS.standard;
  return (preset.criteria || []).map((c, idx) => ({
    id: undefined,
    criterion_key: c.id || `crit_${idx + 1}`,
    title: c.label || `Criterion ${idx + 1}`,
    description: c.description || c.desc || '',
    max_marks: Number(c.max || 25),
    is_tie_breaker: idx < 2,
    tie_breaker_priority: idx + 1,
  }));
}

function loadConfigPanelForEvent(eventId) {
  if (!eventId) {
    activeConfigCriteriaRows = [];
    renderConfigCriteriaRows();
    return;
  }
  const event = (cachedEvents || []).find((e) => String(e.id) === String(eventId));
  const cfg = (cachedProgrammeConfigs && !Array.isArray(cachedProgrammeConfigs) ? cachedProgrammeConfigs[eventId] : null) || {};
  const existingCrit = (cachedScoringCriteria || [])
    .filter((c) => String(c.event_id) === String(eventId))
    .sort((a, b) => (a.display_order ?? a.sort_order ?? 0) - (b.display_order ?? b.sort_order ?? 0));

  const compSel = document.getElementById('cfg-prog-comp-type');
  const aggSel = document.getElementById('cfg-prog-aggregation');
  const tb1 = document.getElementById('cfg-tiebreak-1');
  const tb2 = document.getElementById('cfg-tiebreak-2');
  const tb3 = document.getElementById('cfg-tiebreak-3');
  const decChk = document.getElementById('cfg-prog-allow-decimals');
  const pubMarksChk = document.getElementById('cfg-show-marks-public');

  if (compSel) compSel.value = cfg.competition_mode || (event?.participation_type === 'team' ? 'team' : 'individual');
  if (aggSel) aggSel.value = cfg.aggregation_method || 'average';
  const rules = Array.isArray(cfg.tie_breaker_rules) && cfg.tie_breaker_rules.length > 0
    ? cfg.tie_breaker_rules
    : ['highest_total', 'primary_criterion', 'secondary_criterion', 'shared_rank'];
  if (tb1) tb1.value = rules[0] || 'highest_total';
  if (tb2) tb2.value = rules[1] || 'primary_criterion';
  if (tb3) tb3.value = rules[2] || 'secondary_criterion';
  if (decChk) decChk.checked = cfg.allow_decimals !== false;
  if (pubMarksChk) pubMarksChk.checked = cfg.show_marks_publicly !== false;

  activeConfigCriteriaRows = existingCrit.length > 0
    ? existingCrit.map((c) => ({ ...c }))
    : getDefaultCriteriaRowsForEvent(event);

  renderConfigCriteriaRows();
}

function renderConfigCriteriaRows() {
  const tbody = document.getElementById('cfg-criteria-list');
  const maxTotalEl = document.getElementById('cfg-prog-max-total');
  if (!tbody) return;

  const total = activeConfigCriteriaRows.reduce((s, r) => s + (Number(r.max_marks) || 0), 0);
  if (maxTotalEl) maxTotalEl.textContent = String(Math.round(total * 100) / 100);

  if (activeConfigCriteriaRows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-slate-400">No criteria defined. Click + Add Criterion or Load Preset above.</td></tr>';
    return;
  }

  tbody.innerHTML = activeConfigCriteriaRows.map((c, idx) => {
    const tieRole = (c.is_tie_breaker && Number(c.tie_breaker_priority) === 1)
      ? 'primary'
      : (c.is_tie_breaker && Number(c.tie_breaker_priority) === 2)
      ? 'secondary'
      : 'none';
    return `
      <tr>
        <td class="py-2 px-3 whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" class="btn-cfg-crit-up p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-30 cursor-pointer" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>&uarr;</button>
            <button type="button" class="btn-cfg-crit-down p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-30 cursor-pointer" data-idx="${idx}" ${idx === activeConfigCriteriaRows.length - 1 ? 'disabled' : ''}>&darr;</button>
          </div>
        </td>
        <td class="py-2 px-3">
          <input type="text" class="cfg-crit-title w-full h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900" data-idx="${idx}" value="${escapeHtml(c.title || '')}"/>
        </td>
        <td class="py-2 px-3">
          <input type="text" class="cfg-crit-desc w-full h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700" data-idx="${idx}" value="${escapeHtml(c.description || '')}" placeholder="Evaluation guidance..."/>
        </td>
        <td class="py-2 px-3">
          <input type="number" class="cfg-crit-max w-full h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono font-bold text-xs text-slate-900 text-right" data-idx="${idx}" min="1" max="1000" step="0.5" value="${Number(c.max_marks || 25)}"/>
        </td>
        <td class="py-2 px-3">
          <select class="cfg-crit-tie w-full h-8 px-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700" data-idx="${idx}">
            <option value="none" ${tieRole === 'none' ? 'selected' : ''}>Standard Criterion</option>
            <option value="primary" ${tieRole === 'primary' ? 'selected' : ''}>Primary Tie-Breaker</option>
            <option value="secondary" ${tieRole === 'secondary' ? 'selected' : ''}>Secondary Tie-Breaker</option>
          </select>
        </td>
        <td class="py-2 px-3 text-right">
          <button type="button" class="btn-cfg-crit-del p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer" data-idx="${idx}">
            <span class="material-symbols-outlined text-[16px]">delete</span>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.cfg-crit-title').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(e.target.getAttribute('data-idx'));
      activeConfigCriteriaRows[idx].title = e.target.value;
    });
  });
  tbody.querySelectorAll('.cfg-crit-desc').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(e.target.getAttribute('data-idx'));
      activeConfigCriteriaRows[idx].description = e.target.value;
    });
  });
  tbody.querySelectorAll('.cfg-crit-max').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(e.target.getAttribute('data-idx'));
      activeConfigCriteriaRows[idx].max_marks = Math.max(1, Number(e.target.value) || 0);
      const sum = activeConfigCriteriaRows.reduce((s, r) => s + (Number(r.max_marks) || 0), 0);
      if (maxTotalEl) maxTotalEl.textContent = String(Math.round(sum * 100) / 100);
    });
  });
  tbody.querySelectorAll('.cfg-crit-tie').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const idx = Number(e.target.getAttribute('data-idx'));
      const val = e.target.value;
      if (val === 'primary') {
        activeConfigCriteriaRows.forEach((r, i) => {
          if (i === idx) {
            r.is_tie_breaker = true;
            r.tie_breaker_priority = 1;
          } else if (r.is_tie_breaker && Number(r.tie_breaker_priority) === 1) {
            r.is_tie_breaker = false;
            r.tie_breaker_priority = i + 10;
          }
        });
      } else if (val === 'secondary') {
        activeConfigCriteriaRows.forEach((r, i) => {
          if (i === idx) {
            r.is_tie_breaker = true;
            r.tie_breaker_priority = 2;
          } else if (r.is_tie_breaker && Number(r.tie_breaker_priority) === 2) {
            r.is_tie_breaker = false;
            r.tie_breaker_priority = i + 10;
          }
        });
      } else {
        activeConfigCriteriaRows[idx].is_tie_breaker = false;
        activeConfigCriteriaRows[idx].tie_breaker_priority = idx + 10;
      }
      renderConfigCriteriaRows();
    });
  });
  tbody.querySelectorAll('.btn-cfg-crit-up').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      if (idx > 0) {
        const tmp = activeConfigCriteriaRows[idx - 1];
        activeConfigCriteriaRows[idx - 1] = activeConfigCriteriaRows[idx];
        activeConfigCriteriaRows[idx] = tmp;
        renderConfigCriteriaRows();
      }
    });
  });
  tbody.querySelectorAll('.btn-cfg-crit-down').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      if (idx < activeConfigCriteriaRows.length - 1) {
        const tmp = activeConfigCriteriaRows[idx + 1];
        activeConfigCriteriaRows[idx + 1] = activeConfigCriteriaRows[idx];
        activeConfigCriteriaRows[idx] = tmp;
        renderConfigCriteriaRows();
      }
    });
  });
  tbody.querySelectorAll('.btn-cfg-crit-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (activeConfigCriteriaRows.length <= 1) {
        showToast('At least one scoring criterion is required.', 'warning');
        return;
      }
      const idx = Number(btn.getAttribute('data-idx'));
      activeConfigCriteriaRows.splice(idx, 1);
      renderConfigCriteriaRows();
    });
  });
}

async function saveProgrammeScoringConfigFromUI() {
  const eventId = document.getElementById('cfg-prog-event')?.value;
  if (!eventId) {
    showToast('Select a Programme first.', 'warning');
    return;
  }
  if (activeConfigCriteriaRows.length === 0) {
    showToast('Add at least one scoring criterion.', 'warning');
    return;
  }
  const eventObj = (cachedEvents || []).find((e) => String(e.id) === String(eventId));
  const cleanCriteria = activeConfigCriteriaRows.map((c, idx) => ({
    ...c,
    criterion_key: (c.criterion_key || c.title || `crit_${idx + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `crit_${idx + 1}`,
    title: (c.title || `Criterion ${idx + 1}`).trim(),
    max_marks: Math.max(1, Number(c.max_marks) || 25),
    display_order: idx + 1,
    is_tie_breaker: Boolean(c.is_tie_breaker),
    tie_breaker_priority: c.is_tie_breaker ? Number(c.tie_breaker_priority || (idx + 1)) : idx + 10,
  }));
  const maxTotal = cleanCriteria.reduce((s, r) => s + r.max_marks, 0);
  const compMode = document.getElementById('cfg-prog-comp-type')?.value || 'individual';
  const aggregationMethod = document.getElementById('cfg-prog-aggregation')?.value || 'average';
  const allowDecimals = document.getElementById('cfg-prog-allow-decimals')?.checked !== false;
  const showMarksPublic = document.getElementById('cfg-show-marks-public')?.checked !== false;
  const tbRules = [
    document.getElementById('cfg-tiebreak-1')?.value || 'highest_total',
    document.getElementById('cfg-tiebreak-2')?.value || 'primary_criterion',
    document.getElementById('cfg-tiebreak-3')?.value || 'secondary_criterion',
    'shared_rank',
  ];

  const btnSave = document.getElementById('btn-cfg-save-config');
  if (btnSave) btnSave.disabled = true;
  try {
    await db.saveScoringCriteria(eventId, cleanCriteria);
    await db.saveProgrammeScoringConfig(eventId, {
      competition_mode: compMode,
      category_type: eventObj?.category || 'General',
      aggregation_method: aggregationMethod,
      allow_decimals: allowDecimals,
      max_total_marks: maxTotal,
      tie_breaker_rules: tbRules,
      show_marks_publicly: showMarksPublic,
    });
    logAudit('SCORING_CONFIG_UPDATED', `Updated scoring criteria & rules for programme ${eventId} (Max ${maxTotal}, ${aggregationMethod})`);
    showToast('Programme criteria, aggregation & tie-breakers saved!', 'success');
    await refreshJudgmentsDataOnly();
    loadConfigPanelForEvent(eventId);
  } catch (err) {
    showToast('Failed to save scoring rules: ' + err.message, 'error');
  } finally {
    if (btnSave) btnSave.disabled = false;
  }
}

function renderNormalizedEvaluationsWorkflow() {
  const tbody = document.getElementById('evaluations-workflow-table-body');
  const emptyEl = document.getElementById('evaluations-workflow-empty');
  const rankBox = document.getElementById('programme-deterministic-rankings-box');
  const statusPill = document.getElementById('workflow-prog-status-pill');
  const btnApprove = document.getElementById('btn-workflow-approve-prog');
  const btnPublish = document.getElementById('btn-workflow-publish-prog');
  const btnUnpublish = document.getElementById('btn-workflow-unpublish-prog');
  if (!tbody) return;

  const filterCat = document.getElementById('eval-filter-category')?.value || '';
  const filterEvt = document.getElementById('eval-filter-event')?.value || '';
  const filterJudge = document.getElementById('eval-filter-judge')?.value || '';
  const filterTeam = document.getElementById('eval-filter-team')?.value || '';
  const filterParticipant = (document.getElementById('eval-filter-participant')?.value || '').trim().toLowerCase();
  const filterStatus = document.getElementById('eval-filter-status')?.value || '';

  const eventsById = new Map((cachedEvents || []).map((e) => [String(e.id), e]));
  const evals = (cachedNormalizedEvaluations || []).filter((ev) => {
    const evt = eventsById.get(String(ev.event_id));
    const cat = evt?.category || 'General';
    const wfState = ev.workflow_status || 'DRAFT';
    if (filterCat && cat.toLowerCase().trim() !== filterCat.toLowerCase().trim()) return false;
    if (filterEvt && String(ev.event_id) !== String(filterEvt)) return false;
    if (filterJudge && (ev.judge_name || '') !== filterJudge) return false;
    if (filterTeam && (ev.team_or_institution || '') !== filterTeam) return false;
    if (filterParticipant) {
      const hay = `${ev.participant_name || ''} ${ev.chest_number || ''} ${ev.team_or_institution || ''}`.toLowerCase();
      if (!hay.includes(filterParticipant)) return false;
    }
    if (filterStatus && wfState !== filterStatus) return false;
    return true;
  });

  if (statusPill && btnApprove && btnPublish && btnUnpublish) {
    if (!filterEvt) {
      statusPill.textContent = 'Select a Programme to Approve / Publish';
      statusPill.className = 'px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-xs font-bold';
      btnApprove.disabled = true;
      btnPublish.disabled = true;
      btnUnpublish.disabled = true;
    } else {
      const approval = (cachedResultApprovals || []).find((a) => String(a.event_id) === String(filterEvt));
      const progEvals = (cachedNormalizedEvaluations || []).filter((e) => String(e.event_id) === String(filterEvt));
      const wfState = approval?.status
        || (progEvals.some((e) => e.workflow_status === 'PUBLISHED') ? 'PUBLISHED'
          : progEvals.some((e) => e.workflow_status === 'APPROVED') ? 'APPROVED'
          : progEvals.some((e) => e.workflow_status === 'SUBMITTED') ? 'SUBMITTED'
          : 'DRAFT');

      statusPill.textContent = `Workflow: ${wfState}${approval?.is_locked ? ' (LOCKED)' : ''}`;
      statusPill.className = wfState === 'PUBLISHED'
        ? 'px-3 py-1.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold'
        : wfState === 'APPROVED'
        ? 'px-3 py-1.5 rounded-full bg-purple-100 text-purple-900 border border-purple-300 text-xs font-bold'
        : wfState === 'SUBMITTED'
        ? 'px-3 py-1.5 rounded-full bg-blue-100 text-blue-900 border border-blue-300 text-xs font-bold'
        : 'px-3 py-1.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold';

      const hasSub = progEvals.some((e) => ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status));
      btnApprove.disabled = !hasSub || wfState === 'APPROVED' || wfState === 'PUBLISHED';
      btnPublish.disabled = wfState !== 'APPROVED';
      btnUnpublish.disabled = wfState !== 'PUBLISHED';
    }
  }

  if (rankBox) {
    if (!filterEvt) {
      rankBox.innerHTML = '<div class="text-xs text-slate-500">Filter by a specific <strong>Programme</strong> above to inspect multi-judge score aggregation, deterministic tie-breakers, winning margins, and unlock Approve / Publish actions.</div>';
    } else {
      const cfg = (cachedProgrammeConfigs && !Array.isArray(cachedProgrammeConfigs) ? cachedProgrammeConfigs[filterEvt] : null)
        || { aggregation_method: 'average', tie_breaker_rules: ['highest_total', 'primary_criterion', 'secondary_criterion', 'shared_rank'] };
      const critList = (cachedScoringCriteria || []).filter((c) => String(c.event_id) === String(filterEvt));
      const judgeWeightsMap = new Map((cachedJudgeTokens || []).filter((t) => getJudgeAssignedEventIdsLocal(t).includes(String(filterEvt))).map((t) => [t.id, Number(t.weight ?? 1)]));
      const progEvals = (cachedNormalizedEvaluations || []).filter((e) => String(e.event_id) === String(filterEvt) && ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(e.workflow_status));
      const grouped = new Map();
      progEvals.forEach((ev) => {
        const key = ev.subject_key || `${ev.subject_type}::${ev.participant_name}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            subject_key: key,
            participant_name: ev.participant_name,
            subject_type: ev.subject_type || cfg.competition_mode || 'individual',
            team_or_institution: ev.team_or_institution || '',
            chest_number: ev.chest_number || '',
            evaluations: [],
          });
        }
        grouped.get(key).evaluations.push(ev);
      });
      const aggregated = Array.from(grouped.values()).map((g) => {
        const agg = computeAggregatedMarks(
          g.evaluations,
          { ...cfg, max_total_marks: cfg.max_total_marks || critList.reduce((s, c) => s + Number(c.max_marks || 0), 0) || 100 },
          judgeWeightsMap,
          critList
        );
        return { ...g, ...agg };
      });
      const ranked = rankSubjectsDeterministically(aggregated, cfg);

      rankBox.innerHTML = ranked.length === 0
        ? '<div class="text-xs text-slate-400">No submitted evaluations for this programme yet.</div>'
        : `
          <div class="text-xs font-bold text-slate-800 mb-2 flex items-center justify-between flex-wrap gap-2">
            <span>Deterministic Leaderboard Preview (${escapeHtml(cfg.aggregation_method || 'average')})</span>
            <span class="text-[11px] font-normal text-slate-500">${ranked.length} evaluated contender(s)</span>
          </div>
          <div class="overflow-x-auto border border-slate-200 rounded-xl">
            <table class="w-full text-left text-xs">
              <thead class="bg-slate-50 text-slate-500 font-bold uppercase border-b border-slate-200">
                <tr>
                <tr>
                  <th class="py-2 px-3">Rank</th>
                  <th class="py-2 px-3">Contender / Team</th>
                  <th class="py-2 px-3">Judge Breakdown</th>
                  <th class="py-2 px-3 text-right">Final Marks</th>
                  <th class="py-2 px-3 text-right">Margin</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${ranked.map((r) => `
                  <tr class="${r.rank <= 3 ? 'bg-amber-50/30' : ''}">
                    <td class="py-2 px-3 font-mono font-bold">
                      <span class="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px]">#${escapeHtml(String(r.position ?? r.rank))}</span>
                      ${r.is_tied ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">TIED</span>' : ''}
                    </td>
                    <td class="py-2 px-3">
                      <div class="font-bold text-slate-900">${escapeHtml(r.participant_name)}</div>
                      <div class="text-[10px] text-slate-500">${escapeHtml(r.team_or_institution || 'Participant')} • P1:${r.avg_primary_criterion} P2:${r.avg_secondary_criterion}</div>
                    </td>
                    <td class="py-2 px-3 text-[11px] text-slate-600">
                      ${(r.judge_breakdown || []).map((j) => `<span class="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-slate-100">${escapeHtml(j.judge_name)} (${Number(j.weight || 1).toFixed(1)}x): <strong>${j.final_total_marks}</strong> <span class="text-[9px] uppercase text-slate-400">${escapeHtml(j.workflow_status)}</span></span>`).join('')}
                    </td>
                    <td class="py-2 px-3 text-right font-mono font-extrabold text-indigo-800">${r.average_marks} / ${r.max_possible_marks} (${r.percentage}%)</td>
                    <td class="py-2 px-3 text-right font-mono text-[11px] text-slate-500">${r.winning_margin > 0 ? `+${r.winning_margin}` : '—'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
    }
  }

  if (evals.length === 0) {
    tbody.innerHTML = '';
    emptyEl?.classList.remove('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  tbody.innerHTML = evals.map((ev) => {
    const evt = eventsById.get(String(ev.event_id));
    const st = ev.workflow_status || 'DRAFT';
    const badgeCls = st === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
      : st === 'APPROVED' ? 'bg-purple-100 text-purple-800'
      : st === 'SUBMITTED' ? 'bg-blue-100 text-blue-800'
      : st === 'REOPENED' ? 'bg-amber-100 text-amber-900'
      : 'bg-slate-100 text-slate-700';

    return `
      <tr class="hover:bg-slate-50">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900">${escapeHtml(evt?.title || ev.event_id)}</div>
          <div class="text-[10px] text-slate-500">${escapeHtml(evt?.category || 'General')}</div>
        </td>
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900">${escapeHtml(ev.participant_name)}</div>
          <div class="text-[10px] text-slate-500">${escapeHtml(ev.team_or_institution || ev.subject_type || 'Participant')}${ev.chest_number ? ` • ${escapeHtml(ev.chest_number)}` : ''}</div>
        </td>
        <td class="py-3 px-4 font-semibold text-slate-700">${escapeHtml(ev.judge_name || 'Assigned Judge')}</td>
        <td class="py-3 px-3 text-center font-mono font-bold text-slate-900">${ev.final_total_marks ?? 0} / ${ev.max_possible_marks ?? 100}</td>
        <td class="py-3 px-3 text-center">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeCls}">${escapeHtml(st)}</span>
        </td>
        <td class="py-3 px-4 text-[11px] text-slate-500">${ev.updated_at ? new Date(ev.updated_at).toLocaleString() : '—'}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            <button type="button" class="btn-inspect-norm-eval px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer" data-eval-id="${escapeHtml(ev.id)}">
              Inspect &amp; History
            </button>
            ${['SUBMITTED', 'APPROVED'].includes(st) ? `
              <button type="button" class="btn-reopen-norm-eval px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] cursor-pointer" data-eval-id="${escapeHtml(ev.id)}">
                Reopen
              </button>
            ` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.btn-inspect-norm-eval').forEach((btn) => {
    btn.addEventListener('click', () => openEvaluationInspectModal(btn.getAttribute('data-eval-id')));
  });
  tbody.querySelectorAll('.btn-reopen-norm-eval').forEach((btn) => {
    btn.addEventListener('click', () => openReopenEvaluationModal(btn.getAttribute('data-eval-id')));
  });
}

async function openEvaluationInspectModal(evalId) {
  const ev = (cachedNormalizedEvaluations || []).find((e) => String(e.id) === String(evalId));
  if (!ev) return;
  const evt = (cachedEvents || []).find((x) => String(x.id) === String(ev.event_id));
  const titleEl = document.getElementById('inspect-eval-title');
  const metaEl = document.getElementById('inspect-eval-meta');
  const bodyEl = document.getElementById('inspect-eval-body');
  const reopenBtn = document.getElementById('btn-inspect-reopen-eval');
  const wfSt = ev.workflow_status || 'DRAFT';

  if (titleEl) titleEl.textContent = `${ev.participant_name} — ${evt?.title || 'Programme'}`;
  if (metaEl) metaEl.textContent = `Judge: ${ev.judge_name || 'Assigned Judge'} • Status: ${wfSt} • Version #${ev.version || 1}`;
  if (reopenBtn) {
    reopenBtn.setAttribute('data-eval-id', ev.id);
    reopenBtn.classList.toggle('hidden', !['SUBMITTED', 'APPROVED'].includes(wfSt));
  }

  let history = [];
  try {
    history = await db.getEvaluationHistory(ev.id);
  } catch (_) {}

  const marks = Array.isArray(ev.marks) ? ev.marks : [];
  if (bodyEl) {
    bodyEl.innerHTML = `
      <div class="grid grid-cols-3 gap-3">
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-400">Raw Total</div>
          <div class="text-lg font-mono font-extrabold text-slate-900">${ev.raw_total_marks ?? 0}</div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-400">Penalty</div>
          <div class="text-lg font-mono font-extrabold text-rose-700">${ev.penalty_marks || 0}</div>
        </div>
        <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
          <div class="text-[10px] font-bold uppercase text-indigo-500">Final Total</div>
          <div class="text-lg font-mono font-extrabold text-indigo-900">${ev.final_total_marks ?? 0} / ${ev.max_possible_marks ?? 100}</div>
        </div>
      </div>

      <div class="border border-slate-200 rounded-xl overflow-hidden">
        <table class="w-full text-left text-xs">
          <thead class="bg-slate-50 text-slate-500 font-bold uppercase border-b border-slate-200">
            <tr>
              <th class="py-2 px-3">Criterion</th>
              <th class="py-2 px-3 text-right">Max Marks</th>
              <th class="py-2 px-3 text-right">Marks Given</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${marks.length > 0 ? marks.map((m) => `
              <tr>
                <td class="py-2 px-3 font-semibold text-slate-900">${escapeHtml(m.criterion_title || m.criterion_label || 'Criterion')}</td>
                <td class="py-2 px-3 text-right font-mono text-slate-500">${m.max_marks}</td>
                <td class="py-2 px-3 text-right font-mono font-bold text-indigo-800">${m.marks_awarded ?? m.marks_obtained ?? 0}</td>
              </tr>
            `).join('') : '<tr><td colspan="3" class="py-4 text-center text-slate-400">No individual criterion rows.</td></tr>'}
          </tbody>
        </table>
      </div>

      ${ev.remarks ? `<div class="p-3 rounded-xl bg-slate-50 border border-slate-200"><strong>Judge Remarks:</strong> ${escapeHtml(ev.remarks)}</div>` : ''}
      ${ev.reopen_reason ? `<div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950"><strong>Last Reopen Reason:</strong> ${escapeHtml(ev.reopen_reason)}</div>` : ''}

      <div class="space-y-2">
        <div class="font-bold uppercase tracking-wider text-slate-500 text-[11px]">Immutable Score Change History (${history.length})</div>
        ${history.length > 0 ? history.map((h) => `
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div>
              <span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono font-bold text-[10px]">${escapeHtml(h.new_status || h.action || 'EVENT')}</span>
              <span class="font-semibold text-slate-800 ml-1">${escapeHtml(h.actor_name || h.actor_role || 'Actor')}</span>
              ${h.reason ? `<div class="text-[11px] text-amber-800 mt-0.5">Reason: ${escapeHtml(h.reason)}</div>` : ''}
            </div>
            <div class="text-right font-mono text-[11px] text-slate-500">
              <div>${h.previous_status || 'NEW'} &rarr; <strong>${h.new_status}</strong> (${h.new_total ?? 0} pts)</div>
              <div class="text-[10px]">${h.created_at ? new Date(h.created_at).toLocaleString() : ''}</div>
            </div>
          </div>
        `).join('') : '<div class="text-slate-400 italic">No history events recorded.</div>'}
      </div>
    `;
  }

  document.getElementById('modal-inspect-evaluation')?.classList.add('show');
}

function openReopenEvaluationModal(evalId) {
  const ev = (cachedNormalizedEvaluations || []).find((e) => String(e.id) === String(evalId));
  if (!ev) return;
  const idInp = document.getElementById('reopen-eval-id');
  const sumEl = document.getElementById('reopen-eval-summary');
  const reasonEl = document.getElementById('reopen-eval-reason');
  if (idInp) idInp.value = ev.id;
  if (sumEl) sumEl.textContent = `${ev.participant_name} • Judge: ${ev.judge_name || 'Assigned Judge'} • Current Marks: ${ev.final_total_marks ?? 0}/${ev.max_possible_marks ?? 100} (${ev.workflow_status})`;
  if (reasonEl) reasonEl.value = '';
  document.getElementById('modal-reopen-evaluation')?.classList.add('show');
}

function setupJudgmentsControls() {
  const tokenInput = document.getElementById('judge-form-token');
  const btnRegen = document.getElementById('btn-judge-regen-preview-token');
  const form = document.getElementById('form-assign-judge');
  const btnRefresh = document.getElementById('btn-refresh-judgments');
  const btnCopyGenTok = document.getElementById('btn-copy-generated-judge-token');
  const btnCopyGenLink = document.getElementById('btn-copy-generated-judge-link');
  const btnModalToggle = document.getElementById('btn-modal-toggle-publish-judgment');

  const fillFreshJudgeToken = () => {
    if (tokenInput) tokenInput.value = generateJudgeToken();
  };
  fillFreshJudgeToken();

  if (btnRegen) btnRegen.addEventListener('click', fillFreshJudgeToken);
  function jumpToJudgmentSection(sectionId, eventId = '') {
    switchTab('judgments');
    if (eventId) {
      const cfgSel = document.getElementById('cfg-prog-event');
      if (cfgSel) {
        cfgSel.value = eventId;
        loadConfigPanelForEvent(eventId);
      }
      const evalEvtSel = document.getElementById('eval-filter-event');
      if (evalEvtSel) {
        evalEvtSel.value = eventId;
        renderNormalizedEvaluationsWorkflow();
      }
    }
    requestAnimationFrame(() => {
      const targetEl = document.getElementById(sectionId);
      if (targetEl && targetEl.tagName === 'DETAILS') targetEl.open = true;
      targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  document.getElementById('btn-open-criteria-config-from-scoring')?.addEventListener('click', () => {
    const activeEventId = document.getElementById('scoring-event-select')?.value || '';
    jumpToJudgmentSection('programme-scoring-config-card', activeEventId);
  });
  document.getElementById('btn-open-approvals-from-scoring')?.addEventListener('click', () => {
    const activeEventId = document.getElementById('scoring-event-select')?.value || '';
    jumpToJudgmentSection('evaluations-workflow-card', activeEventId);
  });
  document.getElementById('btn-ov-open-criteria')?.addEventListener('click', () => {
    const activeEventId = document.getElementById('cfg-prog-event')?.value || cachedEvents?.[0]?.id || '';
    jumpToJudgmentSection('programme-scoring-config-card', activeEventId);
  });
  document.getElementById('btn-ov-open-approvals')?.addEventListener('click', () => {
    jumpToJudgmentSection('evaluations-workflow-card');
  });

  document.getElementById('cfg-prog-event')?.addEventListener('change', (e) => {
    loadConfigPanelForEvent(e.target.value);
  });
  document.getElementById('btn-cfg-apply-preset')?.addEventListener('click', () => {
    const presetKey = document.getElementById('cfg-load-preset-select')?.value || 'standard';
    const presetMap = { elocution: 'oratory', qiraat: 'qiraath', nasheed: 'qiraath', calligraphy: 'arts' };
    const mappedKey = presetMap[presetKey] || presetKey;
    const preset = SCORING_RUBRIC_PRESETS[mappedKey] || SCORING_RUBRIC_PRESETS.standard;
    activeConfigCriteriaRows = (preset.criteria || []).map((c, idx) => ({
      criterion_key: c.id || `crit_${idx + 1}`,
      title: c.label,
      description: c.description || c.desc || '',
      max_marks: Number(c.max || 25),
      is_tie_breaker: idx < 2,
      tie_breaker_priority: idx + 1,
    }));
    renderConfigCriteriaRows();
    showToast(`Loaded "${preset.name}" criteria into builder.`, 'info');
  });
  document.getElementById('btn-cfg-add-criterion')?.addEventListener('click', () => {
    activeConfigCriteriaRows.push({
      criterion_key: `crit_${activeConfigCriteriaRows.length + 1}`,
      title: `Criterion ${activeConfigCriteriaRows.length + 1}`,
      description: '',
      max_marks: 10,
      is_primary_tie_breaker: activeConfigCriteriaRows.length === 0,
      is_secondary_tie_breaker: false,
    });
    renderConfigCriteriaRows();
  });
  document.getElementById('btn-cfg-save-config')?.addEventListener('click', saveProgrammeScoringConfigFromUI);

  document.getElementById('eval-filter-category')?.addEventListener('change', () => {
    populateJudgmentFestDropdowns();
    renderNormalizedEvaluationsWorkflow();
  });
  ['eval-filter-event', 'eval-filter-judge', 'eval-filter-team', 'eval-filter-status'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderNormalizedEvaluationsWorkflow);
  });
  document.getElementById('eval-filter-participant')?.addEventListener('input', renderNormalizedEvaluationsWorkflow);

  document.getElementById('btn-inspect-reopen-eval')?.addEventListener('click', (e) => {
    const evalId = e.currentTarget.getAttribute('data-eval-id');
    document.getElementById('modal-inspect-evaluation')?.classList.remove('show');
    if (evalId) openReopenEvaluationModal(evalId);
  });

  document.getElementById('form-reopen-evaluation')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const evalId = document.getElementById('reopen-eval-id')?.value;
    const reason = (document.getElementById('reopen-eval-reason')?.value || '').trim();
    if (!evalId || reason.length < 3) {
      showToast('Please provide an official audit reason (at least 3 characters).', 'warning');
      return;
    }
    const btn = document.getElementById('btn-confirm-reopen-eval');
    if (btn) btn.disabled = true;
    try {
      await db.adminReopenEvaluation(evalId, reason);
      document.getElementById('modal-reopen-evaluation')?.classList.remove('show');
      logAudit('EVALUATION_REOPENED', `Reopened evaluation ${evalId}: ${reason}`);
      showToast('Evaluation reopened for judge revision.', 'warning');
      await refreshJudgmentsDataOnly();
    } catch (err) {
      showToast('Failed to reopen evaluation: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  const runProgrammeTransition = async (action, label) => {
    const eventId = document.getElementById('eval-filter-event')?.value;
    if (!eventId) {
      showToast('Filter by a specific Programme first.', 'warning');
      return;
    }
    const showMarks = document.getElementById('cfg-show-marks-public')?.checked !== false;
    try {
      await db.adminTransitionProgrammeWorkflow(eventId, action, { showMarks });
      cachedWinners = await db.getWinners();
      renderWinnersTab();
      renderAnalyticsTab();
      logAudit(`PROGRAMME_${action.toUpperCase()}`, `${label} for programme ${eventId}`);
      showToast(`${label} completed!`, 'success');
      await refreshJudgmentsDataOnly();
    } catch (err) {
      showToast(`Failed to ${action}: ` + err.message, 'error');
    }
  };

  document.getElementById('btn-workflow-approve-prog')?.addEventListener('click', () => runProgrammeTransition('approve', 'Approved & locked programme results'));
  document.getElementById('btn-workflow-publish-prog')?.addEventListener('click', () => runProgrammeTransition('publish', 'Published verified results publicly'));
  document.getElementById('btn-workflow-unpublish-prog')?.addEventListener('click', () => runProgrammeTransition('unpublish', 'Unpublished results to Approved state'));

  document.getElementById('btn-print-blank-judge-grid')?.addEventListener('click', async () => {
    const eventId = document.getElementById('eval-filter-event')?.value;
    const printArea = document.getElementById('admin-blank-grid-print-area');
    if (!eventId || !printArea) {
      showToast('Select a specific Programme in the filter below first to print its Blank Judge Grid.', 'warning');
      return;
    }
    const evt = (cachedEvents || []).find((e) => e.id === eventId);
    if (!evt) return;

    let criteria = [];
    try {
      const cfg = db.getProgrammeScoringConfig ? await db.getProgrammeScoringConfig(eventId) : null;
      criteria = Array.isArray(cfg?.criteria) && cfg.criteria.length > 0 ? cfg.criteria : [];
    } catch (_) {}
    if (criteria.length === 0) {
      criteria = [
        { name: 'Content & Accuracy', max_marks: 40 },
        { name: 'Presentation & Delivery', max_marks: 35 },
        { name: 'Originality & Impact', max_marks: 25 },
      ];
    }

    const toNormalCase = (str) => String(str || '').trim().toLowerCase().replace(/\b([a-z])/g, (_, c) => c.toUpperCase());

    const leadersById = new Map((cachedTeamLeaders || []).map((l) => [l.id, l]));
    const contenders = [];
    const seenStuIds = new Set();
    const assignedStuIds = new Set();
    (cachedTeamAssignments || []).forEach((a) => {
      if (a && a.event_id === eventId) {
        (Array.isArray(a.student_ids) ? a.student_ids : []).forEach((sid) => assignedStuIds.add(sid));
      }
    });

    (cachedTeamStudents || []).forEach((s) => {
      const assigned = Array.isArray(s.assigned_events) ? s.assigned_events : [];
      if ((assignedStuIds.has(s.id) || assigned.some((ae) => ae?.event_id === eventId)) && !seenStuIds.has(s.id)) {
        seenStuIds.add(s.id);
        const ldr = leadersById.get(s.team_leader_id);
        contenders.push({
          code: s.chest_number || s.student_code || '—',
          name: toNormalCase(s.student_name || 'Student'),
          team: toNormalCase(ldr?.institution_name || ldr?.team_name || 'Team'),
        });
      }
    });
    (cachedRegistrations || []).forEach((r) => {
      if (r.event_id === eventId && !String(r.ticket_code || '').startsWith('ALM-TL-')) {
        contenders.push({
          code: r.ticket_code || '—',
          name: toNormalCase(r.leader_name || 'Delegate'),
          team: toNormalCase(r.college_name || r.team_name || '—'),
        });
      }
    });
    contenders.sort((a, b) => a.team.localeCompare(b.team) || a.code.localeCompare(b.code, undefined, { numeric: true }));

    const maxTotal = criteria.reduce((s, c) => s + Number(c.max_marks || 0), 0) || 100;
    const critHeaders = criteria.map((c) => `
      <th style="width: 96px; text-align: center; vertical-align: middle; line-height: 1.25; padding: 5px 4px; overflow-wrap: break-word;">
        <div style="font-weight: 700; font-size: 9.5px;">${escapeHtml(c.name || c.title || 'Criterion')}</div>
        <div style="font-weight: 500; font-size: 8.5px; color: #475569; margin-top: 2px;">(Max ${Number(c.max_marks || 0)})</div>
      </th>
    `).join('');

    const rowsHtml = contenders.length === 0
      ? `<tr><td colspan="${criteria.length + 7}" style="text-align: center; padding: 18px; color: #64748B;">No contenders assigned to this programme yet.</td></tr>`
      : contenders.map((c, idx) => `
          <tr style="height: 36px;">
            <td style="text-align: center; font-weight: 700; vertical-align: middle;">${idx + 1}</td>
            <td style="font-family: monospace; font-weight: 700; text-align: center; white-space: nowrap; vertical-align: middle;">${escapeHtml(c.code)}</td>
            <td style="font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle;">${escapeHtml(c.name)}</td>
            <td style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle;">${escapeHtml(c.team)}</td>
            ${criteria.map(() => '<td style="height: 36px; vertical-align: middle;"></td>').join('')}
            <td style="height: 36px; vertical-align: middle;"></td>
            <td style="height: 36px; vertical-align: middle;"></td>
            <td style="height: 36px; vertical-align: middle;"></td>
          </tr>
        `).join('');

    printArea.innerHTML = `
      <style>@page { size: A4 landscape; margin: 10mm; }</style>
      <div style="font-family: Inter, sans-serif; color: #0F172A;">
        <div style="display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0F172A; padding-bottom: 8px; margin-bottom: 10px;">
          <div>
            <div style="font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #7F011F;">
              Al Murafaqa • QUINTA EDICION • Blank Jury Adjudication Grid
            </div>
            <h1 style="font-size: 17px; font-weight: 800; margin: 2px 0 0;">${escapeHtml((evt.code ? `[${evt.code}] ` : '') + evt.title)}</h1>
            <div style="font-size: 11px; color: #475569; margin-top: 2px;">
              Category: <strong>${escapeHtml(toNormalCase(evt.category || 'General'))}</strong> • Venue: <strong>${escapeHtml(toNormalCase(evt.venue || 'Stage'))}</strong>
            </div>
          </div>
          <div style="text-align: right; font-size: 11px; color: #334155;">
            <div>Judge Name: _______________________</div>
            <div style="margin-top: 4px;">Printed: <strong>${escapeHtml(new Date().toLocaleDateString())}</strong></div>
          </div>
        </div>
        <table style="width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11px;">
          <thead>
            <tr style="height: 44px;">
              <th style="width: 30px; text-align: center; vertical-align: middle; font-size: 9.5px;">#</th>
              <th style="width: 58px; text-align: center; vertical-align: middle; font-size: 9.5px;">Code</th>
              <th style="width: 165px; vertical-align: middle; font-size: 9.5px;">Contender / Squad</th>
              <th style="width: 128px; vertical-align: middle; font-size: 9.5px;">Team / School</th>
              ${critHeaders}
              <th style="width: 64px; text-align: center; vertical-align: middle; font-size: 9.5px;">Penalty</th>
              <th style="width: 64px; text-align: center; vertical-align: middle; font-size: 9.5px;">Total<br/><span style="font-weight: 500; font-size: 8.5px;">(/${maxTotal})</span></th>
              <th style="vertical-align: middle; font-size: 9.5px;">Remarks</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-top: 28px; padding-top: 12px; border-top: 1px solid #CBD5E1; font-size: 11px;">
          <div><strong>Jury Certification:</strong> Marks recorded above reflect impartial evaluation per Al Murafaqa rules.</div>
          <div style="text-align: center; min-width: 180px;">
            <div style="height: 28px; border-bottom: 1px solid #475569; margin-bottom: 4px;"></div>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase;">Adjudicator Signature &amp; Date</span>
          </div>
        </div>
      </div>
    `;

    document.body.classList.add('printing-admin-blank-grid');
    const cleanup = () => document.body.classList.remove('printing-admin-blank-grid');
    window.addEventListener('afterprint', cleanup, { once: true });
    setTimeout(cleanup, 2500);
    window.print();
  });

  document.getElementById('btn-verify-judge-cloud')?.addEventListener('click', async () => {
    const syncBtn = document.getElementById('btn-verify-judge-cloud');
    if (syncBtn) syncBtn.disabled = true;
    try {
      const diag = await db.verifyCloudSync();
      const jtOk = diag?.tables?.judge_tokens?.ok;
      const jeOk = diag?.tables?.judgment_entries?.ok;
      if (jtOk && jeOk) {
        if (typeof db.syncLocalJudgeTokensToCloud === 'function') await db.syncLocalJudgeTokensToCloud();
        if (typeof db.syncLocalJudgmentEntriesToCloud === 'function') await db.syncLocalJudgmentEntriesToCloud();
        await refreshJudgmentsDataOnly();
        showToast('Supabase Judgment tables verified and local drafts synced to cloud!', 'success');
      } else {
        db._judgeCloudSyncState = 'missing_tables';
        renderJudgmentsTab();
        showToast('Cloud tables still missing (PGRST205). Run migrations/20261128_add_judge_judgment_system.sql and 20261202_premium_scoring_system.sql in Supabase SQL Editor.', 'warning');
      }
    } catch (err) {
      showToast('Cloud verification failed: ' + err.message, 'error');
    } finally {
      if (syncBtn) syncBtn.disabled = false;
    }
  });
  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      await refreshJudgmentsDataOnly();
      showToast('Live judge submissions refreshed.', 'info');
    });
  }

  if (btnCopyGenTok) {
    btnCopyGenTok.addEventListener('click', () => {
      if (!lastGeneratedJudgeToken) return;
      navigator.clipboard.writeText(lastGeneratedJudgeToken).then(() => showToast(`Copied token ${lastGeneratedJudgeToken}`, 'info'));
    });
  }

  if (btnCopyGenLink) {
    btnCopyGenLink.addEventListener('click', () => {
      if (!lastGeneratedJudgeLink) return;
      navigator.clipboard.writeText(lastGeneratedJudgeLink).then(() => showToast('Direct Judge Login Link copied!', 'success'));
    });
  }

  if (btnModalToggle) {
    btnModalToggle.addEventListener('click', async () => {
      const id = btnModalToggle.getAttribute('data-entry-id');
      const publishNext = btnModalToggle.getAttribute('data-publish') === 'true';
      if (id) await handleToggleJudgmentPublish(id, publishNext);
    });
  }

  let lastCreatedJudgeId = '';
  document.getElementById('btn-open-assign-programmes-from-judges')?.addEventListener('click', () => {
    window.openAssignJudgesToProgrammeModal('');
  });
  document.getElementById('btn-assign-programmes-new-judge')?.addEventListener('click', () => {
    if (lastCreatedJudgeId) window.openAssignProgrammesToJudgeModal(lastCreatedJudgeId);
  });

  document.getElementById('search-judge-tokens')?.addEventListener('input', renderJudgeTokensTable);
  document.getElementById('filter-judge-token-status')?.addEventListener('change', renderJudgeTokensTable);
  document.getElementById('filter-judgment-fest')?.addEventListener('change', renderJudgmentsReviewPanel);
  document.getElementById('filter-judgment-status')?.addEventListener('change', renderJudgmentsReviewPanel);
  document.getElementById('consensus-fest-select')?.addEventListener('change', renderJudgmentsConsensusPanel);
  document.getElementById('btn-push-consensus-podium')?.addEventListener('click', async () => {
    const festId = document.getElementById('consensus-fest-select')?.value;
    if (!festId) return;
    const festEntries = (cachedJudgmentEntries || []).filter((e) => e.fest_id === festId);
    const ranked = aggregateFestJudgments(festEntries, cachedJudgeTokens);
    if (ranked.length === 0) {
      showToast('No numeric scores to push for this Fest.', 'warning');
      return;
    }
    const winnersArray = ranked.slice(0, 3).map((r, idx) => ({
      position: idx + 1,
      winner_name: r.name,
      college_name: r.institution,
    }));
    const btnPush = document.getElementById('btn-push-consensus-podium');
    if (btnPush) btnPush.disabled = true;
    try {
      await db.saveWinners(festId, winnersArray, true);
      cachedWinners = await db.getWinners();
      renderWinnersTab();
      renderAnalyticsTab();
      const festTitle = (cachedEvents || []).find((e) => e.id === festId)?.title || festId;
      logAudit('PODIUM_PUSHED_FROM_JUDGE_PORTAL', `Published Top ${winnersArray.length} from Judge Portal consensus for ${festTitle}`);
      showToast(`Published Top ${winnersArray.length} to Official Results for "${festTitle}"!`, 'success');
    } catch (err) {
      showToast('Failed to publish consensus podium: ' + err.message, 'error');
    } finally {
      if (btnPush) btnPush.disabled = false;
    }
  });

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const judgeName = document.getElementById('judge-form-name')?.value?.trim() || '';
      const judgeEmail = document.getElementById('judge-form-email')?.value?.trim() || '';
      const expiresAt = document.getElementById('judge-form-expires')?.value || '';
      const weightVal = Math.max(0.1, Number(document.getElementById('judge-form-weight')?.value || 1) || 1);
      const instrVal = document.getElementById('judge-form-instructions')?.value?.trim() || '';
      const tokenVal = (document.getElementById('judge-form-token')?.value || '').trim().toUpperCase();
      const submitBtn = document.getElementById('btn-generate-judge-token');

      if (!judgeName) {
        showToast('Please enter the Judge full name.', 'warning');
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      try {
        const created = await db.createJudgeToken({
          fest_id: null,
          judge_name: judgeName,
          judge_email: judgeEmail,
          expires_at: expiresAt || null,
          weight: weightVal,
          programme_instructions: instrVal,
          token: tokenVal || generateJudgeToken(),
        });

        const shareUrl = getShareablePortalUrl(created.token, 'judge.html');
        lastGeneratedJudgeToken = created.token;
        lastGeneratedJudgeLink = shareUrl;
        lastCreatedJudgeId = created.id;

        const banner = document.getElementById('judge-generated-banner');
        const tokText = document.getElementById('judge-generated-token-text');
        const linkText = document.getElementById('judge-generated-link-text');
        const openLink = document.getElementById('judge-generated-open-link');
        const waLink = document.getElementById('btn-whatsapp-generated-judge');
        const assignNewBtn = document.getElementById('btn-assign-programmes-new-judge');
        if (tokText) tokText.textContent = created.token;
        if (linkText) linkText.textContent = shareUrl;
        if (openLink) openLink.href = `judge.html?token=${encodeURIComponent(created.token)}`;
        if (assignNewBtn) assignNewBtn.classList.remove('hidden');
        if (waLink) {
          waLink.href = buildWhatsAppShareUrl(
            `Assalamu Alaikum ${judgeName}, your Judge Portal login is ready.\nToken: ${created.token}\nDirect Judge Portal: ${shareUrl}`
          );
        }
        banner?.classList.remove('hidden');

        form.reset();
        fillFreshJudgeToken();

        if (created._cloudSyncWarning) {
          showToast(created._cloudSyncWarning, 'warning');
        } else {
          showToast(`Added Judge "${judgeName}" (Code: ${created.token}). Assign programmes anytime from Programmes or the table below!`, 'success');
        }
        logAudit('JUDGE_TOKEN_GENERATED', `Added standalone Judge ${judgeName} (Token: ${created.token})`);
        await refreshJudgmentsDataOnly();
      } catch (err) {
        showToast('Failed to add judge: ' + err.message, 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  initJudgeProgrammeAssignModal();
}

let assignModalState = {
  mode: 'by-programme', // 'by-programme' | 'by-judge'
  targetProgrammeId: '',
  targetJudgeId: '',
  draftSelectedIds: new Set(),
};

function updateAssignModalSelectedBadge() {
  const badge = document.getElementById('assign-selected-count');
  if (badge) badge.textContent = `${assignModalState.draftSelectedIds.size} selected`;
}

function renderAssignModalChecklist() {
  const container = document.getElementById('assign-modal-checklist');
  if (!container) return;
  const search = (document.getElementById('assign-checklist-search')?.value || '').trim().toLowerCase();

  if (assignModalState.mode === 'by-programme') {
    const judges = [...(cachedJudgeTokens || [])].sort((a, b) => (a.judge_name || '').localeCompare(b.judge_name || ''));
    const filtered = judges.filter((j) =>
      !search ||
      (j.judge_name || '').toLowerCase().includes(search) ||
      (j.judge_email || '').toLowerCase().includes(search) ||
      (j.token || '').toLowerCase().includes(search)
    );
    if (filtered.length === 0) {
      container.innerHTML = '<div class="py-8 px-4 text-center text-xs text-slate-400">No judges added yet. Add judges first in Judges &amp; Approvals &rarr; Add a Judge.</div>';
      updateAssignModalSelectedBadge();
      return;
    }
    container.innerHTML = filtered.map((j) => {
      const checked = assignModalState.draftSelectedIds.has(String(j.id));
      const count = getJudgeAssignedEventIdsLocal(j).length;
      const state = getEffectiveTokenState(j);
      return `
        <label class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer">
          <div class="flex items-center gap-3 min-w-0">
            <input type="checkbox" class="assign-modal-item-cb w-4 h-4 accent-[#7F011F] rounded cursor-pointer" data-item-id="${escapeHtml(j.id)}" ${checked ? 'checked' : ''}/>
            <div class="min-w-0">
              <div class="font-bold text-slate-900 truncate">${escapeHtml(j.judge_name)}</div>
              <div class="text-[11px] text-slate-500 font-mono">${escapeHtml(j.token)}${j.judge_email ? ` • ${escapeHtml(j.judge_email)}` : ''}</div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">${count} prog(s)</span>
            ${state !== 'active' ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">${escapeHtml(state)}</span>` : ''}
          </div>
        </label>
      `;
    }).join('');
  } else {
    const zoneFilter = document.getElementById('assign-judge-zone-filter')?.value || '';
    const events = getZoneFilteredEvents(zoneFilter, false);
    const filtered = events.filter((ev) =>
      !search ||
      (ev.title || '').toLowerCase().includes(search) ||
      (ev.code || '').toLowerCase().includes(search) ||
      (ev.category || '').toLowerCase().includes(search)
    );
    if (filtered.length === 0) {
      container.innerHTML = '<div class="py-8 px-4 text-center text-xs text-slate-400">No programmes match this Zone or search filter.</div>';
      updateAssignModalSelectedBadge();
      return;
    }
    container.innerHTML = filtered.map((ev) => {
      const checked = assignModalState.draftSelectedIds.has(String(ev.id));
      const jCount = getEventAssignedJudgeIdsLocal(ev.id).length;
      return `
        <label class="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer">
          <div class="flex items-center gap-3 min-w-0">
            <input type="checkbox" class="assign-modal-item-cb w-4 h-4 accent-[#7F011F] rounded cursor-pointer" data-item-id="${escapeHtml(ev.id)}" ${checked ? 'checked' : ''}/>
            <div class="min-w-0">
              <div class="font-bold text-slate-900 truncate">${ev.code ? `<span class="font-mono text-indigo-800 mr-1">[${escapeHtml(ev.code)}]</span>` : ''}${escapeHtml(ev.title || 'Untitled Programme')}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(ev.category || 'General')} • Day ${ev.day_number || 1}${ev.time_slot ? ` • ${escapeHtml(ev.time_slot)}` : ''}</div>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded ${jCount > 0 ? 'bg-indigo-50 text-indigo-800 border border-indigo-200' : 'bg-slate-100 text-slate-500'} text-[10px] font-bold shrink-0">${jCount} judge(s)</span>
        </label>
      `;
    }).join('');
  }

  container.querySelectorAll('.assign-modal-item-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-item-id');
      if (!id) return;
      if (cb.checked) assignModalState.draftSelectedIds.add(id);
      else assignModalState.draftSelectedIds.delete(id);
      updateAssignModalSelectedBadge();
    });
  });
  updateAssignModalSelectedBadge();
}

function loadAssignModalTargetSelection() {
  if (assignModalState.mode === 'by-programme') {
    const eid = assignModalState.targetProgrammeId;
    assignModalState.draftSelectedIds = new Set(eid ? getEventAssignedJudgeIdsLocal(eid) : []);
  } else {
    const jid = assignModalState.targetJudgeId;
    const tok = (cachedJudgeTokens || []).find((t) => String(t.id) === String(jid));
    assignModalState.draftSelectedIds = new Set(tok ? getJudgeAssignedEventIdsLocal(tok) : []);
  }
  renderAssignModalChecklist();
}

function syncAssignModalUi({ resetSelection = true } = {}) {
  const byProg = assignModalState.mode === 'by-programme';
  const btnModeProg = document.getElementById('btn-assign-mode-programme');
  const btnModeJudge = document.getElementById('btn-assign-mode-judge');
  const progRow = document.getElementById('assign-target-programme-row');
  const judgeRow = document.getElementById('assign-target-judge-row');
  const titleEl = document.getElementById('assign-modal-title');
  const subEl = document.getElementById('assign-modal-subtitle');
  const searchInput = document.getElementById('assign-checklist-search');

  if (btnModeProg) {
    btnModeProg.className = byProg
      ? 'flex-1 py-2 px-3 rounded-lg font-bold text-xs transition-all cursor-pointer bg-white text-slate-900 shadow-xs'
      : 'flex-1 py-2 px-3 rounded-lg font-bold text-xs transition-all cursor-pointer text-slate-600 hover:text-slate-900';
  }
  if (btnModeJudge) {
    btnModeJudge.className = !byProg
      ? 'flex-1 py-2 px-3 rounded-lg font-bold text-xs transition-all cursor-pointer bg-white text-slate-900 shadow-xs'
      : 'flex-1 py-2 px-3 rounded-lg font-bold text-xs transition-all cursor-pointer text-slate-600 hover:text-slate-900';
  }
  progRow?.classList.toggle('hidden', !byProg);
  judgeRow?.classList.toggle('hidden', byProg);

  if (titleEl) {
    titleEl.innerHTML = byProg
      ? '<span class="material-symbols-outlined text-[20px]">gavel</span><span>Assign Judges to Programme</span>'
      : '<span class="material-symbols-outlined text-[20px]">event_note</span><span>Assign Programmes to Judge</span>';
  }
  if (subEl) {
    subEl.textContent = byProg
      ? 'Tick one or more judges who will evaluate this programme.'
      : 'Filter by Zone and tick all programmes this judge should score using their single login code.';
  }
  if (searchInput) {
    searchInput.placeholder = byProg ? 'Search judge name or JDG code...' : 'Search programme code, title, or zone...';
  }

  const progZoneSel = document.getElementById('assign-prog-zone-filter');
  const progSel = document.getElementById('assign-target-programme-select');
  const judgeSel = document.getElementById('assign-target-judge-select');
  const judgeZoneSel = document.getElementById('assign-judge-zone-filter');

  const pZone = progZoneSel ? syncZoneFilterSelect(progZoneSel) : '';
  if (judgeZoneSel) syncZoneFilterSelect(judgeZoneSel);

  const pEvents = getZoneFilteredEvents(pZone, false);
  if (progSel) {
    progSel.innerHTML = pEvents.length === 0
      ? '<option value="">No programmes available</option>'
      : pEvents.map((ev) => {
          const jCount = getEventAssignedJudgeIdsLocal(ev.id).length;
          return `<option value="${escapeHtml(ev.id)}">${jCount > 0 ? `[${jCount}J] ` : ''}${ev.code ? `[${ev.code}] ` : ''}${escapeHtml(ev.title)} (${escapeHtml(ev.category || 'General')})</option>`;
        }).join('');
    if (assignModalState.targetProgrammeId && pEvents.some((e) => String(e.id) === String(assignModalState.targetProgrammeId))) {
      progSel.value = assignModalState.targetProgrammeId;
    } else if (pEvents[0]) {
      progSel.value = pEvents[0].id;
      assignModalState.targetProgrammeId = pEvents[0].id;
    } else {
      assignModalState.targetProgrammeId = '';
    }
  }

  const judges = [...(cachedJudgeTokens || [])].sort((a, b) => (a.judge_name || '').localeCompare(b.judge_name || ''));
  if (judgeSel) {
    judgeSel.innerHTML = judges.length === 0
      ? '<option value="">No judges added yet</option>'
      : judges.map((j) => {
          const c = getJudgeAssignedEventIdsLocal(j).length;
          return `<option value="${escapeHtml(j.id)}">${escapeHtml(j.judge_name)} (${escapeHtml(j.token)}) — ${c} prog(s)</option>`;
        }).join('');
    if (assignModalState.targetJudgeId && judges.some((j) => String(j.id) === String(assignModalState.targetJudgeId))) {
      judgeSel.value = assignModalState.targetJudgeId;
    } else if (judges[0]) {
      judgeSel.value = judges[0].id;
      assignModalState.targetJudgeId = judges[0].id;
    } else {
      assignModalState.targetJudgeId = '';
    }
  }

  if (resetSelection) {
    loadAssignModalTargetSelection();
  } else {
    renderAssignModalChecklist();
  }
}

window.openAssignJudgesToProgrammeModal = function openAssignJudgesToProgrammeModal(eventId = '') {
  assignModalState.mode = 'by-programme';
  assignModalState.targetProgrammeId = eventId || '';
  const searchEl = document.getElementById('assign-checklist-search');
  if (searchEl) searchEl.value = '';
  const progZoneSel = document.getElementById('assign-prog-zone-filter');
  if (progZoneSel && eventId) progZoneSel.value = '';
  syncAssignModalUi({ resetSelection: true });
  document.getElementById('modal-judge-programme-assign')?.classList.add('show');
};

window.openAssignProgrammesToJudgeModal = function openAssignProgrammesToJudgeModal(judgeTokenId = '') {
  assignModalState.mode = 'by-judge';
  assignModalState.targetJudgeId = judgeTokenId || '';
  const searchEl = document.getElementById('assign-checklist-search');
  if (searchEl) searchEl.value = '';
  const judgeZoneSel = document.getElementById('assign-judge-zone-filter');
  if (judgeZoneSel) judgeZoneSel.value = '';
  syncAssignModalUi({ resetSelection: true });
  document.getElementById('modal-judge-programme-assign')?.classList.add('show');
};

function initJudgeProgrammeAssignModal() {
  const modal = document.getElementById('modal-judge-programme-assign');
  if (!modal || modal.dataset.bound === 'true') return;
  modal.dataset.bound = 'true';

  document.getElementById('btn-assign-mode-programme')?.addEventListener('click', () => {
    assignModalState.mode = 'by-programme';
    syncAssignModalUi({ resetSelection: true });
  });
  document.getElementById('btn-assign-mode-judge')?.addEventListener('click', () => {
    assignModalState.mode = 'by-judge';
    syncAssignModalUi({ resetSelection: true });
  });
  document.getElementById('assign-prog-zone-filter')?.addEventListener('change', () => {
    syncAssignModalUi({ resetSelection: true });
  });
  document.getElementById('assign-target-programme-select')?.addEventListener('change', (e) => {
    assignModalState.targetProgrammeId = e.target.value;
    loadAssignModalTargetSelection();
  });
  document.getElementById('assign-target-judge-select')?.addEventListener('change', (e) => {
    assignModalState.targetJudgeId = e.target.value;
    loadAssignModalTargetSelection();
  });
  document.getElementById('assign-judge-zone-filter')?.addEventListener('change', () => {
    renderAssignModalChecklist();
  });
  document.getElementById('assign-checklist-search')?.addEventListener('input', () => {
    renderAssignModalChecklist();
  });

  document.getElementById('btn-assign-select-all')?.addEventListener('click', () => {
    modal.querySelectorAll('.assign-modal-item-cb').forEach((cb) => {
      cb.checked = true;
      const id = cb.getAttribute('data-item-id');
      if (id) assignModalState.draftSelectedIds.add(id);
    });
    updateAssignModalSelectedBadge();
  });
  document.getElementById('btn-assign-clear-all')?.addEventListener('click', () => {
    modal.querySelectorAll('.assign-modal-item-cb').forEach((cb) => {
      cb.checked = false;
      const id = cb.getAttribute('data-item-id');
      if (id) assignModalState.draftSelectedIds.delete(id);
    });
    updateAssignModalSelectedBadge();
  });

  document.getElementById('btn-save-judge-programme-assignments')?.addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-judge-programme-assignments');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const selected = Array.from(assignModalState.draftSelectedIds);
      if (assignModalState.mode === 'by-programme') {
        const eid = assignModalState.targetProgrammeId;
        if (!eid) throw new Error('Please choose a Programme first.');
        const res = await db.assignJudgesToProgramme(eid, selected);
        const evt = (cachedEvents || []).find((e) => String(e.id) === String(eid));
        logAudit('PROGRAMME_JUDGES_ASSIGNED', `Assigned ${selected.length} judge(s) to "${evt?.title || eid}"`);
        showToast(
          `Saved ${selected.length} judge(s) for "${evt?.title || 'Programme'}"${res?.usedFallbackCloud ? ' (using fallback sync until SQL 20261205 runs).' : '!'}`,
          res?.usedFallbackCloud ? 'warning' : 'success'
        );
      } else {
        const jid = assignModalState.targetJudgeId;
        if (!jid) throw new Error('Please choose a Judge first.');
        const res = await db.assignProgrammesToJudge(jid, selected);
        const tok = (cachedJudgeTokens || []).find((t) => String(t.id) === String(jid));
        logAudit('JUDGE_PROGRAMMES_ASSIGNED', `Assigned ${selected.length} programme(s) to Judge ${tok?.judge_name || jid}`);
        showToast(
          `Assigned ${selected.length} programme(s) to ${tok?.judge_name || 'Judge'}${res?.usedFallbackCloud ? ' (using fallback sync until SQL 20261205 runs).' : '!'}`,
          res?.usedFallbackCloud ? 'warning' : 'success'
        );
      }
      modal.classList.remove('show');
      await refreshJudgmentsDataOnly();
      renderEventsTab();
    } catch (err) {
      showToast('Failed to save assignments: ' + err.message, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });
}

// ==============================================================================
// 21. ENHANCED ADMIN UTILITIES (CSV IMPORT, CHEST NOS., BULK CERTIFICATES)
// ==============================================================================
function setupEnhancedAdminFeatures() {
  // 1. Bulk Events CSV Import
  const btnOpenBulk = document.getElementById('btn-open-bulk-events-modal');
  const modalBulk = document.getElementById('modal-bulk-import-events');
  const fileBulk = document.getElementById('bulk-events-csv-file');
  const textBulk = document.getElementById('bulk-events-csv-text');
  const statusBulk = document.getElementById('bulk-events-preview-status');
  const btnSample = document.getElementById('btn-fill-sample-events-csv');
  const btnImport = document.getElementById('btn-run-bulk-events-import');

  const updateBulkPreview = () => {
    if (!textBulk || !statusBulk) return;
    const rows = parseCsvRows(textBulk.value || '');
    const dataRows = rows.filter((r, i) => !(i === 0 && /title/i.test(r[1] || r[0] || '')));
    statusBulk.textContent = `${dataRows.length} programme row(s) detected and ready to import.`;
  };

  if (btnOpenBulk && modalBulk) {
    btnOpenBulk.addEventListener('click', () => {
      updateBulkPreview();
      modalBulk.classList.add('show');
    });
  }

  if (fileBulk && textBulk) {
    fileBulk.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      textBulk.value = await f.text();
      updateBulkPreview();
    });
  }

  if (textBulk) textBulk.addEventListener('input', updateBulkPreview);

  if (btnSample && textBulk) {
    btnSample.addEventListener('click', () => {
      textBulk.value = [
        'code,title,category,day_number,time_slot,venue,participation_type,team_size_min,team_size_max,max_capacity,points_first,points_second,points_third',
        'SNR-101,Classical Arabic Elocution,Senior,1,09:30 AM - 11:00 AM,Grand Andalusian Dome,individual,1,1,40,10,5,3',
        'JNR-201,Andalusian Calligraphy Workshop,Junior,1,11:30 AM - 01:00 PM,Qalam Hall,individual,1,1,35,10,5,3',
      ].join('\n');
      updateBulkPreview();
    });
  }

  if (btnImport && textBulk) {
    btnImport.addEventListener('click', async () => {
      const rawRows = parseCsvRows(textBulk.value || '');
      const dataRows = rawRows.filter((r, i) => !(i === 0 && /title/i.test(r[1] || r[0] || '')));
      if (dataRows.length === 0) {
        showToast('Please paste or upload at least one CSV programme row.', 'warning');
        return;
      }

      btnImport.disabled = true;
      let imported = 0;
      try {
        for (const cols of dataRows) {
          const code = (cols[0] || '').trim().toUpperCase() || generateProgrammeCode(cols[2] || 'Senior');
          const title = (cols[1] || '').trim();
          if (!title) continue;
          const cat = (cols[2] || 'Senior').trim();
          const dayNum = Math.max(1, Number(cols[3] || 1) || 1);
          const timeSlot = (cols[4] || '10:00 AM - 12:00 PM').trim();
          const venue = (cols[5] || 'Grand Andalusian Dome').trim();
          const pType = (cols[6] || 'individual').trim().toLowerCase() === 'team' ? 'team' : 'individual';
          const minSize = Math.max(1, Number(cols[7] || 1) || 1);
          const maxSize = Math.max(minSize, Number(cols[8] || minSize) || minSize);
          const cap = Math.max(1, Number(cols[9] || 40) || 40);
          const p1 = Number(cols[10] || 10) || 10;
          const p2 = Number(cols[11] || 5) || 5;
          const p3 = Number(cols[12] || 3) || 3;

          await db.saveEvent({
            code,
            title,
            category: cat,
            day_number: dayNum,
            time_slot: timeSlot,
            venue,
            participation_type: pType,
            team_size_min: minSize,
            team_size_max: maxSize,
            max_capacity: cap,
            points_first: p1,
            points_second: p2,
            points_third: p3,
            status: 'open',
            fee: 0,
            prize_pool: 0,
          });
          imported++;
        }
        modalBulk?.classList.remove('show');
        textBulk.value = '';
        cachedEvents = await db.getEvents();
        populateCategoryDropdowns();
        renderEventsTab();
        renderOverview();
        renderWinnersTab();
        populateJudgmentFestDropdowns();
        logAudit('BULK_EVENTS_IMPORTED', `Imported ${imported} competition programme(s) from CSV`);
        showToast(`Successfully imported ${imported} programme(s)!`, 'success');
      } catch (err) {
        showToast('Bulk import failed: ' + err.message, 'error');
      } finally {
        btnImport.disabled = false;
      }
    });
  }

  // 2. Auto Chest Numbers across Delegations
  const btnAutoChest = document.getElementById('btn-auto-chest-numbers');
  if (btnAutoChest) {
    btnAutoChest.addEventListener('click', async () => {
      const students = await (db.getTeamStudents ? db.getTeamStudents() : []);
      if (!students || students.length === 0) {
        showToast('No enrolled delegation students found yet.', 'info');
        return;
      }
      const needsCode = students.filter((s) => !s.student_code || /^STU-\d+$/i.test(s.student_code.trim()));
      if (needsCode.length === 0) {
        showToast('All enrolled students already have custom chest numbers!', 'info');
        return;
      }
      if (!confirm(`Assign standardized category chest numbers (e.g. SNR-101) to ${needsCode.length} student(s)?`)) return;

      btnAutoChest.disabled = true;
      try {
        const catBuckets = new Map();
        const usedCodes = new Set(students.map((s) => (s.student_code || '').toUpperCase()));
        let updated = 0;

        for (const stu of needsCode) {
          const catObj = (cachedCategories || []).find((c) => c.name?.toLowerCase() === (stu.category || '').toLowerCase());
          const prefix = (catObj?.code || String(stu.category || 'GEN').replace(/[^A-Za-z]/g, '').slice(0, 3) || 'GEN').toUpperCase();
          let seq = catBuckets.get(prefix) || 101;
          while (usedCodes.has(`${prefix}-${seq}`)) seq++;
          const newCode = `${prefix}-${seq}`;
          usedCodes.add(newCode);
          catBuckets.set(prefix, seq + 1);
          await db.updateTeamStudent(stu.id, { student_code: newCode });
          updated++;
        }

        cachedTeamStudents = await db.getTeamStudents();
        logAudit('AUTO_CHEST_NUMBERS', `Generated standardized chest numbers for ${updated} student(s)`);
        showToast(`Assigned standardized chest numbers to ${updated} student(s)!`, 'success');
        renderTeamLeadersTab();
      } catch (err) {
        showToast('Chest number generation failed: ' + err.message, 'error');
      } finally {
        btnAutoChest.disabled = false;
      }
    });
  }

  // 3. Bulk Print Winner Certificates
  const btnBulkCerts = document.getElementById('btn-bulk-print-certificates');
  const modalBulkCerts = document.getElementById('modal-bulk-certificates');
  const containerBulkCerts = document.getElementById('bulk-certificates-container');
  const countBulkCerts = document.getElementById('bulk-certificates-count');
  const btnTriggerBulkPrint = document.getElementById('btn-trigger-bulk-print-certs');

  if (btnBulkCerts && modalBulkCerts && containerBulkCerts) {
    btnBulkCerts.addEventListener('click', () => {
      const publishedWinners = (cachedWinners || []).filter((w) => w && w.published !== false && w.winner_name);
      if (countBulkCerts) {
        countBulkCerts.textContent = `${publishedWinners.length} certificate${publishedWinners.length === 1 ? '' : 's'} ready`;
      }
      if (publishedWinners.length === 0) {
        containerBulkCerts.innerHTML = '<div class="py-12 text-center text-sm text-slate-500">No published podium winners available yet. Publish winners first!</div>';
      } else {
        const eventsById = new Map((cachedEvents || []).map((e) => [e.id, e]));
        containerBulkCerts.innerHTML = publishedWinners.map((w, idx) => {
          const evt = eventsById.get(w.event_id) || w.events || {};
          const rankLabel = Number(w.position) === 1
            ? 'First Place Distinction (Gold Laureate)'
            : Number(w.position) === 2
            ? 'Second Place Distinction (Silver Laureate)'
            : 'Third Place Distinction (Bronze Laureate)';
          const code = `ALM-CERT-${String(w.id || idx + 1).slice(0, 6).toUpperCase()}`;
          return `
            <div class="w-full max-w-[740px] mx-auto bg-[#FAF6EE] text-[#2D101A] p-8 rounded-2xl border-4 border-[#C88A3C] shadow-lg relative overflow-hidden text-center space-y-3" style="break-inside: avoid; page-break-after: always;">
              <div class="flex flex-col items-center">
                <img src="logo-symbolism.png" alt="Emblem" class="w-12 h-12 object-contain mb-1"/>
                <span class="font-headline text-xs font-extrabold text-[#7F011F] tracking-[0.22em] uppercase">AL MURAFAQA • QUINTA EDICIÓN</span>
              </div>
              <h2 class="font-headline text-2xl font-extrabold text-[#7F011F]">CERTIFICATE OF MERIT</h2>
              <p class="text-xs text-slate-600 italic">This credential of high honor is formally conferred upon</p>
              <h3 class="font-headline text-2xl font-extrabold text-slate-900">${escapeHtml(w.winner_name)}</h3>
              <p class="text-xs text-slate-700">representing <strong>${escapeHtml(w.college_name || 'Festival Delegation')}</strong></p>
              <p class="text-xs text-slate-600 max-w-lg mx-auto">
                for securing <strong class="text-[#7F011F]">${escapeHtml(rankLabel)}</strong> in <strong>${escapeHtml(evt.title || 'Official Track')}</strong> (${escapeHtml(evt.category || 'Competition')}).
              </p>
              <div class="pt-3 border-t border-[#C88A3C]/30 flex items-center justify-between text-[10px] text-slate-500 font-mono">
                <span>Chief Festival Director</span>
                <span>VERIFIED • ${escapeHtml(code)}</span>
                <span>Grand Jury Panel</span>
              </div>
            </div>
          `;
        }).join('');
      }
      modalBulkCerts.classList.add('show');
    });
  }

  if (btnTriggerBulkPrint) {
    btnTriggerBulkPrint.addEventListener('click', () => window.print());
  }

  // 4. Unified Stage Roll-Call Sheet & Print Chest Cards Shortcuts
  const modalRollcall = document.getElementById('modal-stage-rollcall');
  const selRollcallEvent = document.getElementById('rollcall-event-select');
  const selRollcallGate = document.getElementById('rollcall-gate-filter');
  const rollcallBody = document.getElementById('stage-rollcall-table-container');
  const rollcallSummary = document.getElementById('rollcall-summary-pill');

  async function renderStageRollCallSheet() {
    if (!rollcallBody || !selRollcallEvent) return;
    const evtId = selRollcallEvent.value;
    if (!evtId) {
      rollcallBody.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Select a competition programme above to generate the backstage roll-call sheet.</div>';
      if (rollcallSummary) rollcallSummary.textContent = '0 Participants';
      return;
    }

    const { event, stageStatus, rows } = buildStageRollCallRows(evtId, {
      events: cachedEvents,
      registrations: cachedRegistrations,
      teamStudents: cachedTeamStudents,
      teamLeaders: cachedTeamLeaders,
      assignments: cachedTeamAssignments,
      stageOps: cachedStageOps,
    });

    const gateFilter = selRollcallGate?.value || 'all';
    const filteredRows = rows.filter((r) => {
      if (gateFilter === 'checked_in') return r.checkedIn;
      if (gateFilter === 'pending') return !r.checkedIn;
      return true;
    });
    const admittedCount = rows.filter((r) => r.checkedIn).length;
    if (rollcallSummary) {
      rollcallSummary.textContent = `${admittedCount} / ${rows.length} Gate Admitted`;
    }

    const headerBanner = event
      ? `
        <div class="mb-4 p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <span class="font-mono font-bold text-[#7F011F]">${escapeHtml(event.code || 'EVT')} • ${escapeHtml(event.category || 'General')}</span>
            <h4 class="font-headline text-lg font-extrabold text-slate-900 mt-0.5">${escapeHtml(event.title)}</h4>
            <p class="text-slate-600 mt-0.5">${escapeHtml(event.venue || 'Main Stage')} • Day ${event.day_number || 1} • ${escapeHtml(stageStatus?.shiftedTimeSlot || event.time_slot || 'TBA')}${stageStatus?.delayMinutes > 0 ? ` (+${stageStatus.delayMinutes}m delay)` : ''}</p>
          </div>
          <div class="text-right font-mono text-[11px] text-slate-500">
            <div>Generated: ${new Date().toLocaleString()}</div>
            <div class="font-bold text-slate-800">${filteredRows.length} Listed Participant(s)</div>
          </div>
        </div>
      `
      : '';

    if (filteredRows.length === 0) {
      rollcallBody.innerHTML = `${headerBanner}<div class="py-10 text-center text-xs text-slate-400">No contenders assigned or registered for this filter yet.</div>`;
      return;
    }

    rollcallBody.innerHTML = `
      ${headerBanner}
      <div class="overflow-x-auto border border-slate-200 rounded-xl">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="bg-slate-100 border-b border-slate-200 font-bold text-slate-700 uppercase text-[10px]">
              <th class="py-2.5 px-3 w-10 text-center">#</th>
              <th class="py-2.5 px-3">Chest / Ticket</th>
              <th class="py-2.5 px-3">Participant Name</th>
              <th class="py-2.5 px-3">Institution / Team</th>
              <th class="py-2.5 px-3">Gate Status</th>
              <th class="py-2.5 px-3 w-28 text-center">Stage Reported</th>
              <th class="py-2.5 px-3 w-32 text-center">Steward Sign</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200 text-slate-800">
            ${filteredRows.map((r, idx) => `
              <tr>
                <td class="py-2.5 px-3 text-center font-bold text-slate-500">${idx + 1}</td>
                <td class="py-2.5 px-3 font-mono font-bold text-[#7F011F]">${escapeHtml(r.chestNumber || r.code)}</td>
                <td class="py-2.5 px-3 font-bold text-slate-900">${escapeHtml(r.name)}</td>
                <td class="py-2.5 px-3 text-slate-600">${escapeHtml(r.institution)}</td>
                <td class="py-2.5 px-3">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${r.checkedIn ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-50 text-amber-800'}">
                    ${r.checkedIn ? 'Admitted' : 'Pending Gate'}
                  </span>
                </td>
                <td class="py-2.5 px-3 text-center"><span class="inline-block w-4 h-4 border-2 border-slate-400 rounded-sm"></span></td>
                <td class="py-2.5 px-3 border-l border-slate-200"></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function openStageRollCallModal(preselectEventId = '') {
    if (!modalRollcall || !selRollcallEvent) return;
    try {
      const [freshRegs, freshStudents, freshAssignments, freshLeaders] = await Promise.all([
        db.getRegistrations(),
        db.getTeamStudents ? db.getTeamStudents() : [],
        db.getTeamAssignments ? db.getTeamAssignments() : [],
        db.getTeamLeaders ? db.getTeamLeaders() : [],
      ]);
      cachedRegistrations = freshRegs || cachedRegistrations;
      cachedTeamStudents = freshStudents || cachedTeamStudents;
      cachedTeamAssignments = freshAssignments || cachedTeamAssignments;
      cachedTeamLeaders = freshLeaders || cachedTeamLeaders;
    } catch (_) {}

    const prevVal = preselectEventId || selRollcallEvent.value || (cachedEvents[0]?.id || '');
    selRollcallEvent.innerHTML = '<option value="">Select Competition Programme...</option>' +
      (cachedEvents || []).map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} (${escapeHtml(e.category || 'General')})</option>`).join('');
    if (prevVal && (cachedEvents || []).some((e) => String(e.id) === String(prevVal))) {
      selRollcallEvent.value = prevVal;
    }
    await renderStageRollCallSheet();
    modalRollcall.classList.add('show');
  }

  document.getElementById('btn-open-stage-rollcall')?.addEventListener('click', () => openStageRollCallModal());
  document.getElementById('btn-events-open-rollcall')?.addEventListener('click', () => openStageRollCallModal());
  document.getElementById('btn-leaders-print-chest-cards')?.addEventListener('click', async () => {
    try {
      cachedTeamStudents = await (db.getTeamStudents ? db.getTeamStudents() : []);
      cachedTeamLeaders = await (db.getTeamLeaders ? db.getTeamLeaders() : []);
    } catch (_) {}
    openBatchBadgesModal('students');
  });
  selRollcallEvent?.addEventListener('change', renderStageRollCallSheet);
  selRollcallGate?.addEventListener('change', renderStageRollCallSheet);
  document.getElementById('btn-print-stage-rollcall')?.addEventListener('click', () => window.print());
  document.getElementById('btn-download-rollcall-csv')?.addEventListener('click', () => {
    const evtId = selRollcallEvent?.value;
    if (!evtId) {
      showToast('Select a programme first.', 'warning');
      return;
    }
    const { event, rows } = buildStageRollCallRows(evtId, {
      events: cachedEvents,
      registrations: cachedRegistrations,
      teamStudents: cachedTeamStudents,
      teamLeaders: cachedTeamLeaders,
      assignments: cachedTeamAssignments,
      stageOps: cachedStageOps,
    });
    const headers = ['No', 'Chest_Code', 'Name', 'Institution', 'Category', 'Source', 'Gate_Status'];
    const csvRows = rows.map((r, i) => [
      i + 1,
      r.chestNumber || r.code,
      r.name,
      r.institution,
      r.category,
      r.sourceType,
      r.checkedIn ? 'Admitted' : 'Pending',
    ]);
    downloadCsvFile(`stage_rollcall_${(event?.code || 'event').replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`, headers, csvRows);
    showToast('Roll-call CSV downloaded!', 'success');
  });
}


// ==============================================================================
// MEDIA GALLERY MANAGER (Photos, Posters, Videos)
// ==============================================================================
let cachedMediaItems = [];

async function renderMediaTab() {
  const grid = document.getElementById('admin-media-grid');
  const countEl = document.getElementById('admin-media-count');
  const typeFilter = document.getElementById('admin-media-filter-type')?.value || 'all';
  if (!grid) return;

  try {
    cachedMediaItems = db.getMediaItems ? await db.getMediaItems() : [];
  } catch (err) {
    console.warn('[Admin Media]', err);
  }

  const filtered = (cachedMediaItems || []).filter(
    (m) => typeFilter === 'all' || m.media_type === typeFilter
  );
  if (countEl) countEl.textContent = String(filtered.length);

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-12 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-400">
        No media items yet. Upload a photo or paste a YouTube/video link on the left.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map((item) => {
    const resolved = resolveMediaEmbed(item.media_url, item.media_type);
    const thumb = item.thumbnail_url || resolved.thumbUrl;
    const isVideo = item.media_type === 'video' || resolved.kind === 'youtube' || resolved.kind === 'vimeo' || resolved.kind === 'video';
    const previewHtml = thumb
      ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(item.title)}" class="w-full h-36 object-cover bg-slate-100">`
      : `<div class="w-full h-36 bg-slate-900 text-white flex flex-col items-center justify-center gap-1"><span class="material-symbols-outlined text-[28px] text-amber-400">play_circle</span><span class="text-[10px] uppercase tracking-wider font-bold">Video Link</span></div>`;

    return `
      <div class="border border-slate-200 rounded-xl overflow-hidden bg-white flex flex-col justify-between">
        <div class="relative">
          ${previewHtml}
          <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${isVideo ? 'bg-red-600 text-white' : 'bg-slate-900/80 text-white'}">
            ${escapeHtml(item.media_type)}
          </span>
          <span class="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold ${item.published !== false ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'}">
            ${item.published !== false ? 'Published' : 'Hidden'}
          </span>
        </div>
        <div class="p-3 space-y-1.5 flex-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-bold uppercase tracking-wider text-[#7F011F]">${escapeHtml(item.category || 'Highlights')}</span>
            ${item.is_featured ? '<span class="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">Featured</span>' : ''}
          </div>
          <h4 class="font-bold text-xs text-slate-900 line-clamp-1">${escapeHtml(item.title)}</h4>
          ${item.caption ? `<p class="text-[11px] text-slate-500 line-clamp-2">${escapeHtml(item.caption)}</p>` : ''}
        </div>
        <div class="px-3 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-1.5 text-[11px]">
          <button type="button" onclick="window.toggleMediaPublish('${escapeHtml(item.id)}')" class="px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer">
            ${item.published !== false ? 'Hide' : 'Publish'}
          </button>
          <div class="flex items-center gap-1">
            <button type="button" onclick="window.editMediaItem('${escapeHtml(item.id)}')" class="px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer">Edit</button>
            <button type="button" onclick="window.deleteMediaItem('${escapeHtml(item.id)}')" class="px-2 py-1 rounded bg-white border border-red-200 hover:bg-red-50 font-semibold text-red-700 cursor-pointer">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function resetMediaForm() {
  document.getElementById('media-edit-id').value = '';
  document.getElementById('media-item-form')?.reset();
  const pub = document.getElementById('media-form-published');
  if (pub) pub.checked = true;
  document.getElementById('btn-media-reset-form')?.classList.add('hidden');
}

function setupMediaControls() {
  const form = document.getElementById('media-item-form');
  const filterSel = document.getElementById('admin-media-filter-type');
  const resetBtn = document.getElementById('btn-media-reset-form');

  if (filterSel) filterSel.addEventListener('change', renderMediaTab);
  if (resetBtn) resetBtn.addEventListener('click', resetMediaForm);

  if (form && !form.dataset.bound) {
    form.dataset.bound = 'true';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('btn-save-media-item');
      const fileInput = document.getElementById('media-form-file');
      const urlInput = document.getElementById('media-form-url');
      const editId = document.getElementById('media-edit-id')?.value || '';

      if (saveBtn) saveBtn.disabled = true;
      try {
        let finalUrl = (urlInput?.value || '').trim();
        const file = fileInput?.files?.[0];
        if (file) {
          finalUrl = await db.uploadMediaFile(file);
        }
        if (!finalUrl) {
          showToast('Please upload a file or enter an image/video URL.', 'warning');
          return;
        }

        const payload = {
          id: editId || undefined,
          title: document.getElementById('media-form-title')?.value.trim(),
          media_type: document.getElementById('media-form-type')?.value || 'photo',
          category: document.getElementById('media-form-category')?.value || 'Highlights',
          media_url: finalUrl,
          caption: document.getElementById('media-form-caption')?.value.trim() || '',
          published: Boolean(document.getElementById('media-form-published')?.checked),
          is_featured: Boolean(document.getElementById('media-form-featured')?.checked),
        };

        await db.saveMediaItem(payload);
        showToast(editId ? 'Media item updated!' : 'Media item added to gallery!', 'success');
        resetMediaForm();
        await renderMediaTab();
      } catch (err) {
        showToast('Failed to save media: ' + err.message, 'error');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }
}

window.editMediaItem = function (id) {
  const item = (cachedMediaItems || []).find((m) => m.id === id);
  if (!item) return;
  document.getElementById('media-edit-id').value = item.id;
  document.getElementById('media-form-title').value = item.title || '';
  document.getElementById('media-form-type').value = item.media_type || 'photo';
  document.getElementById('media-form-category').value = item.category || 'Highlights';
  document.getElementById('media-form-url').value = item.media_url || '';
  document.getElementById('media-form-caption').value = item.caption || '';
  document.getElementById('media-form-published').checked = item.published !== false;
  document.getElementById('media-form-featured').checked = Boolean(item.is_featured);
  document.getElementById('btn-media-reset-form')?.classList.remove('hidden');
};

window.toggleMediaPublish = async function (id) {
  const item = (cachedMediaItems || []).find((m) => m.id === id);
  if (!item) return;
  try {
    await db.saveMediaItem({ ...item, published: item.published === false });
    await renderMediaTab();
    showToast(item.published === false ? 'Media published publicly' : 'Media hidden from public', 'info');
  } catch (err) {
    showToast('Failed to update media: ' + err.message, 'error');
  }
};

window.deleteMediaItem = async function (id) {
  if (!confirm('Remove this media item from the gallery?')) return;
  try {
    await db.deleteMediaItem(id);
    await renderMediaTab();
    showToast('Media item removed', 'info');
  } catch (err) {
    showToast('Failed to delete media: ' + err.message, 'error');
  }
};

// ==============================================================================
// RANDOM CODE LETTER PROVIDER (Events & Programmes Tab)
// ==============================================================================
let codeLettersModalState = {
  eventId: '',
  competitors: [],
  assigned: [],
};

async function refreshCodeLettersModalData(eventId) {
  const tbody = document.getElementById('code-letters-table-body');
  const statsEl = document.getElementById('code-letters-stats');
  if (!eventId) {
    codeLettersModalState = { eventId: '', competitors: [], assigned: [] };
    if (statsEl) statsEl.textContent = 'Select a programme to view or generate code letters.';
    if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-slate-400">Select a programme above.</td></tr>';
    return;
  }

  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-slate-400">Loading participants &amp; code letters...</td></tr>';
  }

  try {
    const [competitors, assigned] = await Promise.all([
      db.getEventCompetitorsForCodeLetters(eventId),
      db.getEventCodeLetters(eventId),
    ]);
    codeLettersModalState = { eventId, competitors, assigned };
    renderCodeLettersModalTable();
  } catch (err) {
    showToast('Failed to load code letters: ' + err.message, 'error');
  }
}

function renderCodeLettersModalTable() {
  const tbody = document.getElementById('code-letters-table-body');
  const statsEl = document.getElementById('code-letters-stats');
  const searchVal = (document.getElementById('code-letters-search-input')?.value || '').trim().toLowerCase();
  if (!tbody) return;

  const { competitors, assigned } = codeLettersModalState;
  const letterBySubject = new Map((assigned || []).map((a) => [a.subject_key, a]));

  const rows = (competitors || []).map((c) => {
    const rec = letterBySubject.get(c.subject_key);
    return {
      ...c,
      code_letter: rec?.code_letter || '',
      assigned_at: rec?.assigned_at || null,
    };
  });

  // Sort assigned code letters first (natural A..Z, AA..), then unassigned alphabetically
  rows.sort((a, b) => {
    const cmp = compareCodeLetters(a.code_letter, b.code_letter);
    if (cmp !== 0) return cmp;
    return (a.participant_name || '').localeCompare(b.participant_name || '');
  });

  const assignedCount = rows.filter((r) => Boolean(r.code_letter)).length;
  if (statsEl) {
    statsEl.textContent = `${rows.length} Registered • ${assignedCount} Assigned • ${Math.max(0, rows.length - assignedCount)} Pending`;
  }

  const filtered = searchVal
    ? rows.filter((r) =>
        (r.code_letter || '').toLowerCase().includes(searchVal) ||
        (r.participant_name || '').toLowerCase().includes(searchVal) ||
        (r.chest_number || '').toLowerCase().includes(searchVal) ||
        (r.institution || '').toLowerCase().includes(searchVal)
      )
    : rows;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400">${rows.length === 0 ? 'No registered participants found for this programme.' : 'No matching participants.'}</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((r) => `
    <tr class="hover:bg-slate-50/70">
      <td class="py-2 px-3">
        ${r.code_letter
          ? `<input type="text" maxlength="12" value="${escapeHtml(r.code_letter)}" data-subject-key="${escapeHtml(r.subject_key)}" class="code-letter-inline-input w-20 h-8 px-2 text-center font-mono font-extrabold text-sm uppercase rounded-lg bg-amber-50 border border-amber-300 text-amber-950 focus:outline-none focus:border-[#7F011F]" title="Edit to swap or override code letter"/>`
          : `<span class="inline-flex items-center px-2 py-1 rounded-md bg-slate-100 text-slate-500 font-semibold text-[11px]">Unassigned</span>`}
      </td>
      <td class="py-2 px-3 font-mono font-bold text-slate-700">${escapeHtml(r.chest_number || '—')}</td>
      <td class="py-2 px-3 font-semibold text-slate-900">${escapeHtml(r.participant_name)}</td>
      <td class="py-2 px-3 text-slate-600">${escapeHtml(r.institution || '—')}</td>
      <td class="py-2 px-3 text-center">
        ${r.checked_in
          ? '<span class="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">Admitted</span>'
          : '<span class="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-semibold">Pending</span>'}
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.code-letter-inline-input').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const subjectKey = inp.getAttribute('data-subject-key');
      const val = inp.value.trim().toUpperCase();
      if (!val) {
        renderCodeLettersModalTable();
        return;
      }
      const prevConflict = (codeLettersModalState.assigned || []).find(
        (a) => a.code_letter === val && a.subject_key !== subjectKey
      );
      try {
        await db.updateCodeLetterEntry(codeLettersModalState.eventId, subjectKey, val);
        await refreshCodeLettersModalData(codeLettersModalState.eventId);
        showToast(
          prevConflict
            ? `Swapped code letter ${val} with ${prevConflict.participant_name || 'another participant'}.`
            : `Updated code letter to ${val}`,
          'success'
        );
      } catch (err) {
        showToast(err.message || 'Failed to update code letter', 'error');
        renderCodeLettersModalTable();
      }
    });
  });
}

window.openCodeLettersModal = async function (eventId = '') {
  const modal = document.getElementById('modal-code-letters');
  const sel = document.getElementById('code-letters-event-select');
  if (!modal || !sel) return;

  sel.innerHTML = '<option value="">Select a Programme...</option>' +
    (cachedEvents || []).map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} (${escapeHtml(e.category || 'General')})</option>`).join('');

  const targetId = eventId || sel.value || (cachedEvents?.[0]?.id || '');
  if (targetId) sel.value = targetId;

  modal.classList.add('show');
  await refreshCodeLettersModalData(sel.value);
};

function setupCodeLetterProviderControls() {
  document.getElementById('btn-open-code-letters-modal')?.addEventListener('click', () => {
    window.openCodeLettersModal();
  });

  document.getElementById('code-letters-event-select')?.addEventListener('change', (e) => {
    refreshCodeLettersModalData(e.target.value);
  });

  document.getElementById('code-letters-search-input')?.addEventListener('input', () => {
    renderCodeLettersModalTable();
  });

  document.getElementById('btn-code-letters-generate-missing')?.addEventListener('click', async () => {
    const evtId = codeLettersModalState.eventId;
    if (!evtId) return showToast('Select a programme first.', 'warning');
    try {
      await db.assignRandomCodeLetters(evtId, { onlyCheckedIn: false, overwriteExisting: false });
      await refreshCodeLettersModalData(evtId);
      showToast('Random code letters generated for unassigned participants.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to generate code letters', 'error');
    }
  });

  document.getElementById('btn-code-letters-reshuffle')?.addEventListener('click', async () => {
    const evtId = codeLettersModalState.eventId;
    if (!evtId) return showToast('Select a programme first.', 'warning');
    if (codeLettersModalState.assigned.length > 0) {
      if (!confirm('Re-shuffling will replace ALL existing code letters for this programme. Continue?')) return;
    }
    try {
      await db.assignRandomCodeLetters(evtId, { onlyCheckedIn: false, overwriteExisting: true });
      await refreshCodeLettersModalData(evtId);
      showToast('All code letters re-shuffled randomly.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to re-shuffle code letters', 'error');
    }
  });

  document.getElementById('btn-code-letters-clear')?.addEventListener('click', async () => {
    const evtId = codeLettersModalState.eventId;
    if (!evtId) return showToast('Select a programme first.', 'warning');
    if (!confirm('Clear all assigned code letters for this programme?')) return;
    try {
      await db.clearEventCodeLetters(evtId);
      await refreshCodeLettersModalData(evtId);
      showToast('Code letters cleared for programme.', 'info');
    } catch (err) {
      showToast(err.message || 'Failed to clear code letters', 'error');
    }
  });

  document.getElementById('btn-code-letters-csv')?.addEventListener('click', () => {
    const evtId = codeLettersModalState.eventId;
    if (!evtId) return showToast('Select a programme first.', 'warning');
    const evt = (cachedEvents || []).find((e) => e.id === evtId);
    const letterBySubject = new Map((codeLettersModalState.assigned || []).map((a) => [a.subject_key, a.code_letter]));
    const rows = (codeLettersModalState.competitors || []).map((c) => ({
      code_letter: letterBySubject.get(c.subject_key) || '',
      chest_number: c.chest_number || '',
      participant_name: c.participant_name || '',
      institution: c.institution || '',
      gate: c.checked_in ? 'Admitted' : 'Pending',
    }));
    rows.sort((a, b) => {
      const cmp = compareCodeLetters(a.code_letter, b.code_letter);
      if (cmp !== 0) return cmp;
      return (a.participant_name || '').localeCompare(b.participant_name || '');
    });
    const headers = ['Code_Letter', 'Chest_or_Ticket', 'Participant_or_Team', 'Institution', 'Gate_Status'];
    const csvLines = [
      headers.join(','),
      ...rows.map((r) => [r.code_letter, r.chest_number, r.participant_name, r.institution, r.gate].map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(',')),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code-letters-${(evt?.code || evt?.title || 'programme').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-code-letters-print')?.addEventListener('click', () => {
    const evtId = codeLettersModalState.eventId;
    if (!evtId) return showToast('Select a programme first.', 'warning');
    const evt = (cachedEvents || []).find((e) => e.id === evtId);
    const printArea = document.getElementById('admin-blank-grid-print-area');
    if (!printArea) return window.print();

    const letterBySubject = new Map((codeLettersModalState.assigned || []).map((a) => [a.subject_key, a.code_letter]));
    const rows = (codeLettersModalState.competitors || []).map((c) => ({
      ...c,
      code_letter: letterBySubject.get(c.subject_key) || '—',
    }));
    rows.sort((a, b) => {
      const cmp = compareCodeLetters(a.code_letter, b.code_letter);
      if (cmp !== 0) return cmp;
      return (a.participant_name || '').localeCompare(b.participant_name || '');
    });

    printArea.innerHTML = `
      <div style="font-family: Inter, sans-serif; padding: 16px; color: #0F172A;">
        <h2 style="margin: 0 0 4px 0; font-size: 18px;">Code Letter Master Sheet — ${escapeHtml(evt?.title || 'Programme')}</h2>
        <p style="margin: 0 0 12px 0; font-size: 12px; color: #475569;">${escapeHtml(evt?.code ? `[${evt.code}] ` : '')}${escapeHtml(evt?.category || 'General')} • Confidential Stage Control Copy</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <thead>
            <tr style="background: #F1F5F9; text-align: left;">
              <th style="border: 1px solid #CBD5E1; padding: 6px 8px; width: 90px;">Code Letter</th>
              <th style="border: 1px solid #CBD5E1; padding: 6px 8px; width: 110px;">Chest / Ticket</th>
              <th style="border: 1px solid #CBD5E1; padding: 6px 8px;">Participant / Team</th>
              <th style="border: 1px solid #CBD5E1; padding: 6px 8px;">Institution</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td style="border: 1px solid #CBD5E1; padding: 6px 8px; font-family: monospace; font-weight: 800; font-size: 14px; text-align: center;">${escapeHtml(r.code_letter)}</td>
                <td style="border: 1px solid #CBD5E1; padding: 6px 8px; font-family: monospace;">${escapeHtml(r.chest_number || '—')}</td>
                <td style="border: 1px solid #CBD5E1; padding: 6px 8px; font-weight: 600;">${escapeHtml(r.participant_name)}</td>
                <td style="border: 1px solid #CBD5E1; padding: 6px 8px;">${escapeHtml(r.institution || '—')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
    printArea.classList.remove('hidden');
    window.print();
    setTimeout(() => printArea.classList.add('hidden'), 300);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupCodeLetterProviderControls);
} else {
  setupCodeLetterProviderControls();
}
