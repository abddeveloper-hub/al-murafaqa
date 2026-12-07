import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import {
  createPretestSnapshot,
  deleteTrackedRecords,
  sweepTestTaggedRows,
  verifyPostCleanupCounts,
} from './supabase-snapshot.mjs';

const TEST_TAG = `[E2E_TEST_${Date.now()}]`;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };

let snapshotInfo = null;
const cleanupRegistry = []; // { table, id }
const runMetrics = {
  testTag: TEST_TAG,
  routesTested: [],
  flowsTested: [],
  pageErrors: [],
  consoleErrors: [],
  supabaseFailures: [],
  expectedRejectionsCount: 0,
  cleanupReport: null,
};

function registerCreatedRecord(table, id) {
  if (!table || !id) return;
  cleanupRegistry.push({ table, id: String(id) });
}

function attachPageGuards(page, control) {
  page.on('pageerror', (err) => {
    const msg = `[${page.url()}] PAGEERROR: ${err?.message || err}`;
    runMetrics.pageErrors.push(msg);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text() || '';
      if (control.allowExpectedRejection && /status of 40[0134]/i.test(text)) {
        return;
      }
      runMetrics.consoleErrors.push(`[${page.url()}] CONSOLE.ERROR: ${text}`);
    }
  });

  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('zyfzqkrkvxtjwhvslpgm.supabase.co')) return;

    const status = res.status();
    const method = res.request().method();

    if (status >= 400) {
      if (control.allowExpectedRejection && url.includes('verify_judge_token')) {
        runMetrics.expectedRejectionsCount++;
        return;
      }
      runMetrics.supabaseFailures.push(`[${method} ${status}] ${url}`);
      return;
    }

    if (method === 'POST' && status >= 200 && status < 300) {
      try {
        const parsedUrl = new URL(url);
        const match = parsedUrl.pathname.match(/\/rest\/v1\/(?:(rpc)\/)?([^/]+)/);
        if (!match) return;
        const isRpc = Boolean(match[1]);
        let table = match[2];
        if (isRpc) {
          if (table === 'upsert_judge_judgment') {
            table = 'judgment_entries';
          } else {
            return;
          }
        }
        const payload = await res.json().catch(() => null);
        if (!payload) return;
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          if (r && r.id) {
            registerCreatedRecord(table, r.id);
          }
        }
      } catch (_) {}
    }
  });
}

async function assertZeroBrokenImagesAndNoOverflow(page, routeLabel, isMobile) {
  const layoutCheck = await page.evaluate(async (checkMobile) => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const brokenImages = [];
    for (const img of imgs) {
      const src = (img.getAttribute('src') || '').trim();
      if (!src) continue;
      const style = window.getComputedStyle(img);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (!img.complete || img.naturalWidth === 0) {
        brokenImages.push(src);
      }
    }
    const overflowPx = document.documentElement.scrollWidth - window.innerWidth;
    return {
      brokenImages,
      overflowPx,
      checkMobile,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  }, isMobile);

  expect(layoutCheck.brokenImages, `Broken images on ${routeLabel}`).toEqual([]);
  if (isMobile) {
    expect(
      layoutCheck.overflowPx,
      `Horizontal overflow on mobile ${routeLabel}: scrollWidth=${layoutCheck.scrollWidth}, innerWidth=${layoutCheck.innerWidth}`
    ).toBeLessThanOrEqual(2);
  }
}

test.describe.serial('Al Murafaqa Full-Site E2E with Supabase Snapshot & Guaranteed Cleanup', () => {
  const sharedState = {
    festId: null,
    festTitle: `${TEST_TAG} Classical Arabic Rhetoric`,
    editedFestTitle: `${TEST_TAG} Classical Arabic Rhetoric v2`,
    judgeToken: null,
    leaderToken: null,
  };

  test.beforeAll(async () => {
    // PHASE 2: Mandatory Pre-Test Supabase Snapshot before ANY writes
    snapshotInfo = await createPretestSnapshot();
    expect(snapshotInfo?.manifest?.tables?.events?.status).toBe('VERIFIED');
    expect(snapshotInfo?.manifest?.tables?.judge_tokens?.status).toBe('VERIFIED');
    expect(snapshotInfo?.manifest?.tables?.judgment_entries?.status).toBe('VERIFIED');
  });

  test.afterAll(async () => {
    if (!snapshotInfo) return;
    let cleanupReport = null;
    try {
      try {
        const rawSettings = await fs.readFile(path.join(snapshotInfo.backupDir, 'fest_settings.json'), 'utf8');
        const origSettings = JSON.parse(rawSettings);
        if (Array.isArray(origSettings) && origSettings[0]?.id) {
          const row = origSettings[0];
          await fetch(`${snapshotInfo.cfg.url}/rest/v1/fest_settings?id=eq.${encodeURIComponent(row.id)}`, {
            method: 'PATCH',
            headers: {
              apikey: snapshotInfo.cfg.anonKey,
              Authorization: `Bearer ${snapshotInfo.cfg.anonKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal',
            },
            body: JSON.stringify({
              stage_ops: row.stage_ops ?? null,
              restrictions: row.restrictions ?? null,
            }),
          });
        }
      } catch (_) {}
      await deleteTrackedRecords(snapshotInfo.cfg, cleanupRegistry, snapshotInfo.preIdsByTable);
      await sweepTestTaggedRows(snapshotInfo.cfg, TEST_TAG, snapshotInfo.preIdsByTable);
      cleanupReport = await verifyPostCleanupCounts(snapshotInfo.cfg, snapshotInfo.manifest, TEST_TAG);
      runMetrics.cleanupReport = cleanupReport;

      await fs.writeFile(
        path.join(snapshotInfo.backupDir, 'e2e-run-report.json'),
        JSON.stringify(runMetrics, null, 2),
        'utf8'
      );
    } finally {
      if (cleanupReport) {
        expect(cleanupReport.totalMockRowsRemaining, 'Mock rows still in Supabase').toBe(0);
        expect(cleanupReport.allMatched, `Pre vs post row counts mismatch: ${JSON.stringify(cleanupReport.tables)}`).toBe(true);
      }
    }
  });

  const PUBLIC_ROUTES = [
    { path: '/welcome.html', name: 'Welcome Splash' },
    { path: '/home.html?entered=true', name: 'Home Portal' },
    { path: '/kiosk.html', name: 'Auditorium Live Kiosk' },
    { path: '/schedule.html', name: 'Programme Schedule' },
    { path: '/results.html', name: 'Official Results' },
    { path: '/participants.html', name: 'Participants Directory' },
    { path: '/profile.html', name: 'Participant Profile' },
    { path: '/judgment.html', name: 'Public Judgments' },
    { path: '/login.html', name: 'Student Login Gateway' },
  ];

  async function runPublicViewportSuite(browser, vp) {
    const context = await browser.newContext({ viewport: vp.size, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    const guardControl = { allowExpectedRejection: false };
    attachPageGuards(page, guardControl);

    for (const route of PUBLIC_ROUTES) {
      const res = await page.goto(route.path, { waitUntil: 'networkidle' });
      expect(res?.status(), `HTTP 200 for ${route.path}`).toBe(200);
      await page.waitForTimeout(250);
      await expect(page.locator('body')).toBeVisible();
      await assertZeroBrokenImagesAndNoOverflow(page, `${vp.label}:${route.path}`, vp.isMobile);

      const bodyText = await page.locator('body').innerText();
      expect(bodyText.trim().length, `Non-empty content on ${route.path}`).toBeGreaterThan(20);
      expect(bodyText).not.toContain(TEST_TAG);
      runMetrics.routesTested.push(`${vp.label}: ${route.path}`);
    }

    // Interactive checks on Welcome -> Home transition, Home drawer, Schedule filters, Results/Participants search & Login form validation
    await page.goto('/welcome.html', { waitUntil: 'networkidle' });
    await page.locator('button', { hasText: 'Explore Festival' }).click();
    await page.waitForURL(/home\.html/, { timeout: 10000 });

    await page.goto('/home.html?entered=true', { waitUntil: 'networkidle' });
    await page.locator('#mobile-menu-toggle').click();
    await expect(page.locator('#close-mobile-menu')).toBeVisible();
    await page.locator('#close-mobile-menu').click();

    // Home Quick Pass modal & Alerts modal & live metrics
    await expect(page.locator('#home-metric-teams')).toBeVisible();
    await expect(page.locator('#home-metric-events')).toBeVisible();
    await page.locator('#btn-home-pass-quick').click();
    await expect(page.locator('#home-pass-modal')).toBeVisible();
    await page.locator('#close-home-pass-modal').click();
    await page.locator('#btn-home-alerts-quick').click();
    await expect(page.locator('#home-alerts-modal')).toBeVisible();
    await page.locator('#close-home-alerts-modal').click();

    // Home #open-pass hash auto-open check
    await page.goto('/home.html?entered=true#open-pass', { waitUntil: 'networkidle' });
    await expect(page.locator('#home-pass-modal')).toBeVisible();
    await page.locator('#close-home-pass-modal').click();

    await page.goto('/schedule.html', { waitUntil: 'networkidle' });
    const firstFilterChip = page.locator('#schedule-category-chips .filter-chip').first();
    if (await firstFilterChip.count()) await firstFilterChip.click();
    await expect(page.locator('#schedule-venue-filter')).toBeVisible();
    await expect(page.locator('#schedule-mode-filter')).toBeVisible();
    await expect(page.locator('#btn-schedule-saved-only')).toBeVisible();
    await expect(page.locator('#btn-schedule-export-ics')).toBeVisible();
    const firstRemindBtn = page.locator('#schedule-cards-container .remind-btn').first();
    if (await firstRemindBtn.count()) {
      await firstRemindBtn.click();
      await expect(page.locator('#schedule-saved-count')).toHaveText('1');
      await firstRemindBtn.click();
      await expect(page.locator('#schedule-saved-count')).toHaveText('0');
    }
    await page.locator('#open-pass-btn-schedule').click();
    await expect(page.locator('#pass-modal')).toBeVisible();
    await page.locator('#close-pass-modal').click();
    await page.locator('#schedule-search').fill('nonexistent-xyz-query');
    await expect(page.locator('#schedule-cards-container')).toBeVisible();
    await page.locator('#schedule-search').fill('');

    await page.goto('/results.html', { waitUntil: 'networkidle' });
    await page.locator('[data-standings-view="divisions"]').click();
    await page.locator('[data-standings-view="individuals"]').click();
    await page.locator('[data-standings-view="overall"]').click();
    await page.locator('#results-search-input').fill('xyz-none');
    await page.locator('#results-search-input').fill('');

    await page.goto('/participants.html', { waitUntil: 'networkidle' });
    await expect(page.locator('#participants-inst-filter')).toBeVisible();
    await page.locator('#participants-search-input').fill('xyz-none');
    await page.locator('#participants-search-input').fill('');

    await page.goto('/login.html', { waitUntil: 'networkidle' });
    await page.locator('#tabDelegate').click();
    await expect(page.locator('#authIdentifier')).toHaveAttribute('placeholder', 'ALM-XXXX');
    const isEmptyValid = await page.locator('#portalLoginForm').evaluate((f) => f.checkValidity());
    expect(isEmptyValid).toBe(false);

    await page.locator('#authIdentifier').fill('ALM-ZZZZ-9999');
    await page.locator('#authPassword').fill('TestPass123');
    const [loginDialog] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 15000 }),
      page.locator('#btnSubmitLogin').click(),
    ]);
    expect(loginDialog.message()).toMatch(/not found/i);
    await loginDialog.accept();

    await context.close();
  }

  test('Phase 3A-Desktop: Public Pages, Navigation & Interactive Checks (1280x800)', async ({ browser }) => {
    test.setTimeout(150_000);
    await runPublicViewportSuite(browser, { label: 'Desktop', size: DESKTOP_VIEWPORT, isMobile: false });
    runMetrics.flowsTested.push('Public pages, drawers, filters, searches, login validation (Desktop)');
  });

  test('Phase 3A-Mobile: Public Pages, Navigation & Responsive Overflow Checks (390x844)', async ({ browser }) => {
    test.setTimeout(150_000);
    await runPublicViewportSuite(browser, { label: 'Mobile', size: MOBILE_VIEWPORT, isMobile: true });
    runMetrics.flowsTested.push('Public pages, drawers, filters, searches, login validation (Mobile)');
  });

  test('Phase 3B+C: Admin Auth Gate, All Tabs, Mobile Sidebar, Event/Registration/Announcement/Leader Persistence', async ({ browser }) => {
    test.setTimeout(180_000);
    // 1. Desktop Admin Flow
    const context = await browser.newContext({ viewport: DESKTOP_VIEWPORT, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    const guardControl = { allowExpectedRejection: false };
    attachPageGuards(page, guardControl);
    page.on('dialog', async (d) => { await d.accept(); });

    // Unauthenticated gate check (clear any prior localStorage first)
    await page.goto('/admin.html', { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.removeItem('almurafaqa_admin_session'));
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#auth-overlay')).toBeVisible();
    await expect(page.locator('#auth-overlay')).not.toHaveClass(/hidden/);

    // Log in with Master Admin access
    await page.locator('#btn-master-bypass').click();
    await expect(page.locator('#auth-overlay')).toHaveClass(/hidden/);
    await page.waitForSelector('#stat-total-programmes');

    // Iterate through every tab in Admin Dashboard
    const allTabs = [
      'overview', 'stageops', 'events', 'checkin', 'registrations',
      'teamleaders', 'scoring', 'judgments', 'analytics',
      'announcements', 'restrictions', 'settings',
    ];
    for (const tabId of allTabs) {
      await page.locator(`#sidebar button.nav-item[data-tab="${tabId}"]`).click();
      await expect(page.locator(`#tab-${tabId}`)).toHaveClass(/active/);
      await expect(page.locator(`#tab-${tabId}`)).toBeVisible();
    }

    // Create + Edit Event & verify Supabase persistence across reload
    await page.locator('#sidebar button.nav-item[data-tab="events"]').click();
    await page.locator('#btn-open-add-event').click();
    await expect(page.locator('#modal-event')).toHaveClass(/show/);

    // Invalid empty submit check
    const evtEmptyValid = await page.locator('#form-event-editor').evaluate((f) => f.checkValidity());
    expect(evtEmptyValid).toBe(false);

    await page.locator('#evt-code').fill('TST-E2E-1');
    await page.locator('#evt-title').fill(sharedState.festTitle);
    await page.locator('#evt-venue').fill(`${TEST_TAG} Auditorium`);
    await page.locator('#evt-time').fill('10:00 AM - 11:00 AM');
    await page.locator('#evt-rules').fill(`${TEST_TAG} Competition rules baseline`);

    const eventCreateResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/events') && r.request().method() === 'POST'
    );
    await page.locator('#btn-save-event').click();
    const eventCreateRes = await eventCreateResPromise;
    expect(eventCreateRes.status()).toBeLessThan(300);
    const createdEventJson = await eventCreateRes.json();
    const createdEvent = Array.isArray(createdEventJson) ? createdEventJson[0] : createdEventJson;
    sharedState.festId = createdEvent?.id;
    expect(sharedState.festId).toBeTruthy();

    // Edit created event
    const eventRow = page.locator('#events-table-body tr', { hasText: sharedState.festTitle }).first();
    await expect(eventRow).toBeVisible();
    await eventRow.locator('button[title="Edit Programme"]').click();
    await expect(page.locator('#modal-event')).toHaveClass(/show/);
    await page.locator('#evt-title').fill(sharedState.editedFestTitle);
    const eventEditResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/events') && r.request().method() === 'PATCH'
    );
    await page.locator('#btn-save-event').click();
    expect((await eventEditResPromise).status()).toBeLessThan(300);

    // Reload and confirm edited event persisted in Supabase
    await page.goto('/admin.html?bypass', { waitUntil: 'networkidle' });
    await page.locator('#sidebar button.nav-item[data-tab="events"]').click();
    await expect(page.locator('#events-table-body', { hasText: sharedState.editedFestTitle })).toBeVisible();

    // Test Bulk CSV Import modal + schedule overlap collision detector on tab-events
    await page.locator('#btn-open-bulk-events-modal').click();
    await expect(page.locator('#modal-bulk-import-events')).toHaveClass(/show/);
    await page.locator('#bulk-events-csv-text').fill(
      `TST-CSV-1,${TEST_TAG} CSV Overlap Event,Senior,1,10:00 AM - 11:00 AM,${TEST_TAG} Auditorium,individual,1,1,40,10,5,3`
    );
    const bulkEvtPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/events') && r.request().method() === 'POST'
    );
    await page.locator('#btn-run-bulk-events-import').click();
    expect((await bulkEvtPromise).status()).toBeLessThan(300);
    await expect(page.locator('#events-collision-alert')).toBeVisible();
    await expect(page.locator('#events-collision-list')).toContainText(TEST_TAG);

    // Test persistent Stage Curfew toggle on tab-stageops & restore
    await page.locator('#sidebar button.nav-item[data-tab="stageops"]').click();
    const curfewPatch1 = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/fest_settings') && r.request().method() === 'PATCH'
    );
    await page.locator('#stage-curfew-toggle').click();
    expect((await curfewPatch1).status()).toBeLessThan(300);
    await expect(page.locator('#stage-curfew-status')).toContainText(/curfew/i);
    const curfewPatch2 = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/fest_settings') && r.request().method() === 'PATCH'
    );
    await page.locator('#stage-curfew-toggle').click();
    expect((await curfewPatch2).status()).toBeLessThan(300);

    // Test Batch Badges modal with QR fallback
    await page.locator('#sidebar button.nav-item[data-tab="checkin"]').click();
    await page.locator('#btn-open-batch-badges').click();
    await expect(page.locator('#modal-batch-badges')).toHaveClass(/show/);
    await page.locator('#modal-batch-badges .btn-close-modal').first().click();

    // Registration Form validation + submit + Ticket Check-In Desk + reload persistence
    await page.locator('#sidebar button.nav-item[data-tab="registrations"]').click();
    await page.locator('#btn-open-onspot-modal').click();
    await expect(page.locator('#modal-onspot')).toHaveClass(/show/);
    const regEmptyValid = await page.locator('#form-onspot').evaluate((f) => f.checkValidity());
    expect(regEmptyValid).toBe(false);

    await page.locator('#onspot-event').selectOption(sharedState.festId);
    await page.locator('#onspot-name').fill(`${TEST_TAG} Contender Alpha`);
    await page.locator('#onspot-email').fill('e2e-alpha@example.com');
    await page.locator('#onspot-phone').fill('+91 9000011111');
    await page.locator('#onspot-college').fill(`${TEST_TAG} Alpha Squad`);
    await page.locator('#onspot-checkin').uncheck();

    const regCreateResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/registrations') && r.request().method() === 'POST'
    );
    await page.locator('#form-onspot button[type="submit"]').click();
    const regRes = await regCreateResPromise;
    expect(regRes.status()).toBeLessThan(300);
    const createdRegJson = await regRes.json();
    const createdReg = Array.isArray(createdRegJson) ? createdRegJson[0] : createdRegJson;
    expect(createdReg?.ticket_code).toBeTruthy();
    await expect(page.locator('#modal-onspot')).not.toHaveClass(/show/);

    // Verify Venue Check-In lookup & admission with the full generated ticket code (including ALM-TEAM-XXXX)
    await page.locator('#sidebar button.nav-item[data-tab="checkin"]').click();
    await page.locator('#checkin-ticket-input').fill(createdReg.ticket_code);
    await page.locator('#checkin-search-form button[type="submit"]').click();
    await expect(page.locator('#attendee-result-card')).toBeVisible();
    await expect(page.locator('#res-ticket-code')).toHaveText(createdReg.ticket_code);
    await expect(page.locator('#res-status-badge-container')).toContainText('READY FOR CHECK-IN');

    const checkInPatchPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/registrations') && r.request().method() === 'PATCH'
    );
    await page.locator('#btn-confirm-checkin').click();
    expect((await checkInPatchPromise).status()).toBeLessThan(300);
    await expect(page.locator('#res-status-badge-container')).toContainText('ADMITTED');
    await expect(page.locator('#checkin-stream-body')).toContainText(createdReg.ticket_code);

    await page.goto('/admin.html?bypass=1', { waitUntil: 'networkidle' });
    await page.locator('#sidebar button.nav-item[data-tab="registrations"]').click();
    await expect(page.locator('#registrations-table-body')).toContainText(`${TEST_TAG} Contender Alpha`);

    // Announcement Form validation + submit + reload persistence
    await page.locator('#sidebar button.nav-item[data-tab="announcements"]').click();
    const ancEmptyValid = await page.locator('#announcement-form').evaluate((f) => f.checkValidity());
    expect(ancEmptyValid).toBe(false);

    await page.locator('#anc-title').fill(`${TEST_TAG} Broadcast`);
    await page.locator('#anc-message').fill(`${TEST_TAG} Live notice verification message.`);
    const ancResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/announcements') && r.request().method() === 'POST'
    );
    await page.locator('#announcement-form button[type="submit"]').click();
    expect((await ancResPromise).status()).toBeLessThan(300);
    await expect(page.locator('#announcements-table-body', { hasText: `${TEST_TAG} Broadcast` })).toBeVisible();

    // Assign Team Leader -> test Leader Portal invalid rejection & valid submission persistence
    await page.locator('#sidebar button.nav-item[data-tab="teamleaders"]').click();
    await page.locator('#btn-open-assign-leader-modal').click();
    await expect(page.locator('#modal-assign-team-leader')).toHaveClass(/show/);
    await page.locator('#leader-form-institution').fill(`${TEST_TAG} Delegation Academy`);
    await page.locator('#leader-form-name').fill(`${TEST_TAG} Prof Leader`);
    await page.locator('#leader-form-email').fill('e2e-leader@example.com');
    await page.locator('#leader-form-phone').fill('+91 9000022222');
    sharedState.leaderToken = (await page.locator('#leader-form-token').inputValue()).trim();

    const tlResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_leaders') && r.request().method() === 'POST'
    );
    await page.locator('#btn-save-team-leader').click();
    expect((await tlResPromise).status()).toBeLessThan(300);
    await expect(page.locator('#modal-assign-team-leader')).not.toHaveClass(/show/);

    // Negative security check on Team Leader Portal (/leader.html) with invalid token
    await page.goto('/leader.html', { waitUntil: 'networkidle' });
    await page.locator('#input-leader-token').fill('TL-FAKE-0000');
    await page.locator('#btn-verify-token').click();
    await expect(page.locator('#toast-container')).toContainText(/not recognized|suspended/i);
    await expect(page.locator('#view-token-auth')).toBeVisible();
    await expect(page.locator('#view-dashboard')).toHaveClass(/hidden/);

    // Navigate to Team Leader Portal & test student + team squad form validation + Supabase persistence
    await page.goto(`/leader.html?token=${encodeURIComponent(sharedState.leaderToken)}`, { waitUntil: 'networkidle' });
    await expect(page.locator('#view-dashboard')).toBeVisible();
    await expect(page.locator('#header-institution-name')).toContainText(TEST_TAG);

    await page.locator('#btn-open-add-student-modal').click();
    const stuEmptyValid = await page.locator('#form-student').evaluate((f) => f.checkValidity());
    expect(stuEmptyValid).toBe(false);

    await page.locator('#student-name').fill(`${TEST_TAG} Zaid Student`);
    await page.locator('#student-code').fill('E2E-101');
    const stuResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_students') && r.request().method() === 'POST'
    );
    await page.locator('#btn-save-student').click();
    expect((await stuResPromise).status()).toBeLessThan(300);
    await expect(page.locator('#modal-student')).toHaveClass(/hidden/);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('#table-students-body')).toContainText(`${TEST_TAG} Zaid Student`);

    // Create Delegation Team Squad & verify persistence
    await page.locator('button.leader-tab-btn[data-tab="teams"]').click();
    await page.locator('#btn-open-add-team-modal').click();
    await expect(page.locator('#modal-team-group')).not.toHaveClass(/hidden/);
    await page.locator('#team-group-name').fill(`${TEST_TAG} Debate Ensemble`);
    await page.locator('#team-students-checklist input[type="checkbox"]').first().check();
    const teamGroupResPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_groups') && r.request().method() === 'POST'
    );
    await page.locator('#btn-save-team-group').click();
    expect((await teamGroupResPromise).status()).toBeLessThan(300);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('button.leader-tab-btn[data-tab="teams"]').click();
    await expect(page.locator('#teams-grid-container')).toContainText(`${TEST_TAG} Debate Ensemble`);

    // Bulk CSV Student Import + Results & Check-In tab check
    await page.locator('button.leader-tab-btn[data-tab="students"]').click();
    await page.locator('#btn-open-bulk-csv-students').click();
    await expect(page.locator('#modal-bulk-students-csv')).toBeVisible();
    await page.locator('#bulk-students-csv-text').fill(`${TEST_TAG} CSV Contender, Junior, Female`);
    const csvStuPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_students') && r.request().method() === 'POST'
    );
    await page.locator('#btn-run-bulk-csv-students').click();
    expect((await csvStuPromise).status()).toBeLessThan(300);
    await expect(page.locator('#table-students-body')).toContainText(`${TEST_TAG} CSV Contender`);

    // Assign Delegation Student (E2E-101) to Mock Fest Programme in Leader Portal
    await page.locator('button.leader-tab-btn[data-tab="programmes"]').click();
    const progCard = page.locator('#grid-programmes-container > div', { hasText: sharedState.editedFestTitle }).first();
    await expect(progCard).toBeVisible();
    await progCard.locator('button').click();
    await expect(page.locator('#modal-allocation')).toBeVisible();
    const allocStuCheckbox = page.locator('#alloc-students-list label', { hasText: 'E2E-101' }).locator('input[type="checkbox"]');
    await allocStuCheckbox.check();
    const assignPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_assignments') && r.request().method() === 'POST'
    );
    await page.locator('#btn-confirm-allocation').click();
    expect((await assignPromise).status()).toBeLessThan(300);
    await expect(page.locator('#modal-allocation')).toHaveClass(/hidden/);

    // Unified Admin Gate Check-In for Delegation Student Chest Code (E2E-101), Stage Roll-Call & Chest Cards
    await page.goto('/admin.html?bypass', { waitUntil: 'networkidle' });
    await page.locator('#sidebar button.nav-item[data-tab="checkin"]').click();
    await page.locator('#checkin-ticket-input').fill('E2E-101');
    await page.locator('#checkin-search-form button[type="submit"]').click();
    await expect(page.locator('#attendee-result-card')).toBeVisible();
    await expect(page.locator('#res-leader-name')).toContainText(`${TEST_TAG} Zaid Student`);
    await expect(page.locator('#res-event-title')).toContainText(sharedState.editedFestTitle);

    const stuCheckinPromise = page.waitForResponse(
      (r) => r.url().includes('/rest/v1/team_students') && r.request().method() === 'PATCH'
    );
    await page.locator('#btn-confirm-checkin').click();
    expect((await stuCheckinPromise).status()).toBeLessThan(300);
    await expect(page.locator('#res-status-badge-container')).toContainText('ADMITTED');
    await expect(page.locator('#checkin-stream-body')).toContainText('E2E-101');

    // Open Programme Stage Roll-Call Sheet and verify both Delegation Student & Registration appear
    await page.locator('#btn-open-stage-rollcall').click();
    await expect(page.locator('#modal-stage-rollcall')).toHaveClass(/show/);
    await page.locator('#rollcall-event-select').selectOption(sharedState.festId);
    await expect(page.locator('#stage-rollcall-table-container')).toContainText(`${TEST_TAG} Zaid Student`);
    await expect(page.locator('#stage-rollcall-table-container')).toContainText(`${TEST_TAG} Contender Alpha`);
    await page.locator('#modal-stage-rollcall .btn-close-modal').first().click();

    // Verify Delegation Chest Cards inside Batch Badges Modal
    await page.locator('#btn-open-batch-badges').click();
    await expect(page.locator('#modal-batch-badges')).toHaveClass(/show/);
    await page.locator('#batch-badges-source').selectOption('students');
    await expect(page.locator('#batch-badges-container')).toContainText(`${TEST_TAG} Zaid Student`);
    await expect(page.locator('#batch-badges-container')).toContainText('CHEST CARD');
    await page.locator('#modal-batch-badges .btn-close-modal').first().click();

    // Verify Gate Check-In synced to Leader Portal Results & Check-In Tab + Public Profile Page
    await page.goto(`/leader.html?token=${encodeURIComponent(sharedState.leaderToken)}`, { waitUntil: 'networkidle' });
    await expect(page.locator('#table-students-body')).toContainText('Gate Admitted');
    await page.locator('button.leader-tab-btn[data-tab="results"]').click();
    await expect(page.locator('#pane-results')).toBeVisible();
    await expect(page.locator('#leader-checkin-status-list')).toContainText(`${TEST_TAG} Zaid Student`);
    await expect(page.locator('#leader-checkin-status-list')).toContainText('Gate Checked In');

    await page.goto('/profile.html?id=E2E-101', { waitUntil: 'networkidle' });
    await expect(page.locator('#p-name')).toContainText(`${TEST_TAG} Zaid Student`);
    await expect(page.locator('#p-checkin-status-text')).toContainText('Gate Checked In & Admitted');

    // Verify Admin Mobile Layout (390x844) & Sidebar Toggle
    const mobCtx = await browser.newContext({ viewport: MOBILE_VIEWPORT, permissions: ['clipboard-read', 'clipboard-write'] });
    const mobPage = await mobCtx.newPage();
    attachPageGuards(mobPage, { allowExpectedRejection: false });
    await mobPage.goto('/admin.html?bypass', { waitUntil: 'networkidle' });
    await mobPage.waitForSelector('#mobile-menu-toggle');
    await mobPage.locator('#mobile-menu-toggle').click();
    await mobPage.locator('#sidebar button.nav-item[data-tab="judgments"]').click();
    await expect(mobPage.locator('#tab-judgments')).toBeVisible();
    await assertZeroBrokenImagesAndNoOverflow(mobPage, 'Mobile:/admin.html#judgments', true);
    await mobCtx.close();

    await context.close();
    runMetrics.flowsTested.push('Admin auth gate, 13 tabs, mobile drawer, Event/Registration/Announcement/Leader forms + Supabase reload persistence');
  });

  test('Phase 3D: Judgment System Token Lifecycle, Security Gate, Scoring Grid, Publish Sync, Unpublish & Revoke', async ({ browser }) => {
    test.setTimeout(240_000);
    expect(sharedState.festId, 'Mock fest must exist from previous step').toBeTruthy();

    const adminCtx = await browser.newContext({ viewport: DESKTOP_VIEWPORT, permissions: ['clipboard-read', 'clipboard-write'] });
    const adminPage = await adminCtx.newPage();
    const adminGuard = { allowExpectedRejection: false };
    attachPageGuards(adminPage, adminGuard);
    adminPage.on('dialog', async (d) => { await d.accept(); });

    await adminPage.goto('/admin.html?bypass', { waitUntil: 'networkidle' });
    await adminPage.locator('#sidebar button.nav-item[data-tab="judgments"]').click();
    await expect(adminPage.locator('#tab-judgments')).toBeVisible();

    // Confirm SQL migration banner is hidden and Cloud Sync pill is active
    await expect(adminPage.locator('#judge-cloud-migration-alert')).toHaveClass(/hidden/);
    await expect(adminPage.locator('#judge-live-sync-pill')).toContainText('Live Supabase Cloud Sync');

    // Generate Judge Token & Assign to our TEST_TAG Fest
    await adminPage.locator('#judge-form-name').fill(`${TEST_TAG} Usthad Tariq`);
    await adminPage.locator('#judge-form-email').fill('e2e-judge@example.com');
    sharedState.judgeToken = (await adminPage.locator('#judge-form-token').inputValue()).trim();

    const jtCreatePromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judge_tokens') && r.request().method() === 'POST'
    );
    await adminPage.locator('#btn-generate-judge-token').click();
    expect((await jtCreatePromise).status()).toBeLessThan(300);

    await expect(adminPage.locator('#judge-generated-banner')).toBeVisible();
    await expect(adminPage.locator('#judge-generated-token-text')).toHaveText(sharedState.judgeToken);
    await adminPage.locator('#btn-assign-programmes-new-judge').click();
    await expect(adminPage.locator('#modal-judge-programme-assign')).toHaveClass(/show/);
    await adminPage.locator(`#assign-modal-checklist input[data-item-id="${sharedState.festId}"]`).check();
    await adminPage.locator('#btn-save-judge-programme-assignments').click();
    await expect(adminPage.locator('#modal-judge-programme-assign')).not.toHaveClass(/show/);
    await adminPage.locator('#btn-copy-generated-judge-token').click();
    await adminPage.locator('#btn-copy-generated-judge-link').click();

    // Hard reload & verify persistence in Manage Assigned Judges table
    await adminPage.reload({ waitUntil: 'networkidle' });
    await adminPage.locator('#sidebar button.nav-item[data-tab="judgments"]').click();
    const tokenRow = adminPage.locator('#judge-tokens-table-body tr', { hasText: sharedState.judgeToken });
    await expect(tokenRow).toBeVisible();
    await expect(tokenRow).toContainText('ACTIVE');

    const trackFailedRequests = (page) => {
      const counts = new Map();
      page.on('requestfailed', (req) => {
        const k = `${req.url().split('?')[0]} :: ${req.failure()?.errorText || 'failed'}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      });
      return counts;
    };
    const adminFailedCounts = trackFailedRequests(adminPage);

    // Verify public page shows clean empty state BEFORE publication (no leaks)
    const pubCtx = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const pubPage = await pubCtx.newPage();
    attachPageGuards(pubPage, { allowExpectedRejection: false });
    const pubFailedCounts = trackFailedRequests(pubPage);
    await pubPage.goto(`/judgment.html?festId=${encodeURIComponent(sharedState.festId)}`, { waitUntil: 'networkidle' });
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Judgment rules have not been published yet.');
    expect(await pubPage.locator('body').innerText()).not.toContain('e2e-judge@example.com');

    // Judge Portal Context: Negative Security Test first
    const judgeCtx = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const judgePage = await judgeCtx.newPage();
    const judgeGuard = { allowExpectedRejection: false };
    attachPageGuards(judgePage, judgeGuard);
    let judge2Ctx = null;
    try {
    judgePage.on('dialog', async (d) => { await d.accept(); });

    await judgePage.goto('/judge.html', { waitUntil: 'networkidle' });
    await expect(judgePage.locator('#view-judge-auth')).toBeVisible();

    judgeGuard.allowExpectedRejection = true;
    await judgePage.locator('#input-judge-token').fill('JDG-FAKE-0000');
    await judgePage.locator('#btn-verify-judge-token').click();
    await expect(judgePage.locator('#judge-auth-error')).toBeVisible();
    await expect(judgePage.locator('#judge-auth-error-text')).toContainText(/invalid|revoked/i);
    judgeGuard.allowExpectedRejection = false;

    // Authenticate with valid direct token URL & verify Fest Scope lock
    await judgePage.goto(`/judge.html?token=${encodeURIComponent(sharedState.judgeToken)}`, { waitUntil: 'networkidle' });
    await expect(judgePage.locator('#view-judge-dashboard')).toBeVisible();
    await expect(judgePage.locator('#fest-banner-title')).toHaveText(sharedState.editedFestTitle);

    // Fill Guidelines, 2 Scoring Criteria (40 + 60 = 100), and Competitor Row in Grid
    await judgePage.locator('#judge-rules-summary').fill(`${TEST_TAG} Official classical rubric guidelines`);
    await judgePage.locator('#judge-rules-list .input-rule-title').nth(0).fill(`${TEST_TAG} Pronunciation & Mastery`);
    await judgePage.locator('#judge-rules-list .input-rule-points').nth(0).fill('40');
    await judgePage.locator('#judge-rules-list .input-rule-desc').nth(0).fill(`${TEST_TAG} Strict classical articulation`);

    await judgePage.locator('#btn-add-judge-rule').click();
    await judgePage.locator('#judge-rules-list .input-rule-title').nth(1).fill(`${TEST_TAG} Stage Presentation`);
    await judgePage.locator('#judge-rules-list .input-rule-points').nth(1).fill('60');
    await judgePage.locator('#judge-rules-list .input-rule-desc').nth(1).fill(`${TEST_TAG} Clarity and poise`);

    await judgePage.locator('#btn-add-judge-remark').click();
    await judgePage.locator('#judge-remarks-list .input-rem-name').nth(0).fill(`${TEST_TAG} Contender Alpha`);
    await judgePage.locator('#judge-remarks-list .input-rem-inst').nth(0).fill(`${TEST_TAG} Academy`);
    await judgePage.locator('#judge-remarks-list .input-grid-crit').nth(0).fill('36');
    await judgePage.locator('#judge-remarks-list .input-grid-crit').nth(1).fill('54');
    await judgePage.locator('#judge-remarks-list .input-rem-notes').nth(0).fill(`${TEST_TAG} Clean diction`);

    // Assert spreadsheet auto-total and rank
    await expect(judgePage.locator('#judge-remarks-list .judge-row-total').nth(0)).toHaveText('90 / 100');
    await expect(judgePage.locator('#judge-remarks-list .judge-row-rank').nth(0)).toHaveText('1ST');

    const saveSyncPromise = judgePage.waitForResponse(
      (r) => r.url().includes('/rest/v1/rpc/upsert_judge_judgment') && r.request().method() === 'POST'
    );
    await judgePage.locator('#btn-save-sync-judgment').click();
    expect((await saveSyncPromise).status()).toBeLessThan(300);
    await expect(judgePage.locator('#judge-pub-status-badge')).toContainText('Synced with Admin');

    // Reload Judge page and confirm saved criteria + grid scores persisted from Supabase
    await judgePage.reload({ waitUntil: 'networkidle' });
    await expect(judgePage.locator('#judge-rules-summary')).toHaveValue(`${TEST_TAG} Official classical rubric guidelines`);
    await expect(judgePage.locator('#judge-remarks-list .judge-row-total').nth(0)).toHaveText('90 / 100');

    // Still hidden from public BEFORE Admin clicks Publish
    await pubPage.reload({ waitUntil: 'networkidle' });
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Judgment rules have not been published yet.');

    // Admin Dashboard reflects update automatically & publishes to Public
    await adminPage.locator('#btn-refresh-judgments').click();
    const scoreSheetsDetails = adminPage.locator('#tab-judgments details').filter({ has: adminPage.locator('#judgments-review-list') });
    if (await scoreSheetsDetails.evaluate((el) => !el.open)) {
      await scoreSheetsDetails.locator('summary').click();
    }
    const reviewCard = adminPage.locator('#judgments-review-list > div', { hasText: `${TEST_TAG} Usthad Tariq` }).first();
    await expect(reviewCard).toContainText('Updated by Judge');
    await reviewCard.locator('.btn-preview-judgment').click();
    await expect(adminPage.locator('#modal-preview-judgment')).toHaveClass(/show/);
    await expect(adminPage.locator('#preview-judgment-body')).toContainText('90 / 100');
    await adminPage.locator('#modal-preview-judgment .btn-close-modal').first().click();

    const publishPromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judgment_entries') && r.request().method() === 'PATCH'
    );
    await reviewCard.locator('.btn-toggle-publish-judgment').click();
    expect((await publishPromise).status()).toBeLessThan(300);
    await expect(reviewCard).toContainText('Published');

    // Public view NOW displays published rules, rubric points & scored evaluation cleanly (Desktop & Mobile)
    await pubPage.reload({ waitUntil: 'networkidle' });
    await expect(pubPage.locator('#public-judgments-container')).toContainText(sharedState.editedFestTitle);
    await expect(pubPage.locator('#public-judgments-container')).toContainText(`${TEST_TAG} Pronunciation & Mastery`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText('90 / 100');
    await expect(pubPage.locator('#public-judgments-container')).toContainText('A+');
    await assertZeroBrokenImagesAndNoOverflow(pubPage, 'Desktop:/judgment.html?festId=...', false);

    await pubPage.setViewportSize(MOBILE_VIEWPORT);
    await assertZeroBrokenImagesAndNoOverflow(pubPage, 'Mobile:/judgment.html?festId=...', true);
    await pubPage.setViewportSize(DESKTOP_VIEWPORT);

    // Assign a 2nd Judge to verify Multi-Judge Consensus, Directory View & Filters on judgment.html
    await adminPage.locator('#judge-form-name').fill(`${TEST_TAG} Usthad Kareem`);
    await adminPage.locator('#judge-form-email').fill('e2e-judge2@example.com');
    const secondJudgeToken = (await adminPage.locator('#judge-form-token').inputValue()).trim();

    const jt2CreatePromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judge_tokens') && r.request().method() === 'POST'
    );
    await adminPage.locator('#btn-generate-judge-token').click();
    expect((await jt2CreatePromise).status()).toBeLessThan(300);
    await adminPage.locator('#btn-assign-programmes-new-judge').click();
    await expect(adminPage.locator('#modal-judge-programme-assign')).toHaveClass(/show/);
    await adminPage.locator(`#assign-modal-checklist input[data-item-id="${sharedState.festId}"]`).check();
    await adminPage.locator('#btn-save-judge-programme-assignments').click();
    await expect(adminPage.locator('#modal-judge-programme-assign')).not.toHaveClass(/show/);

    judge2Ctx = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    try {
      const judge2Page = await judge2Ctx.newPage();
      attachPageGuards(judge2Page, { allowExpectedRejection: false });
      judge2Page.on('dialog', async (d) => { await d.accept(); });

      await judge2Page.goto(`/judge.html?token=${encodeURIComponent(secondJudgeToken)}`, { waitUntil: 'networkidle' });
      await judge2Page.locator('#select-judge-rubric-preset').selectOption('oratory');
      await judge2Page.locator('#btn-load-rubric-preset').click();
      await judge2Page.locator('#btn-load-fest-competitors').click();
      await expect(judge2Page.locator('#judge-remarks-list .input-rem-name').first()).toBeVisible();
      // Verify registered competitor import succeeded before adding Contender Alpha for multi-judge consensus
      const hasImportedAlphaSquad = await judge2Page.locator('#judge-remarks-list .input-rem-name').evaluateAll(
        (els, tag) => els.some((el) => el.value.includes('Contender Alpha') && el.value.includes(tag)),
        TEST_TAG
      );
      expect(hasImportedAlphaSquad).toBe(true);

      // Add & score Contender Alpha at 80 total (24 + 20 + 24 + 12 = 80) to match Judge 1's contender key
      await judge2Page.locator('#btn-add-judge-remark').click();
      const alphaRow = judge2Page.locator('#judge-remarks-list tbody tr').last();
      await alphaRow.locator('.input-rem-name').fill(`${TEST_TAG} Contender Alpha`);
      await alphaRow.locator('.input-rem-inst').fill(`${TEST_TAG} Academy`);
      await alphaRow.locator('.input-grid-crit').nth(0).fill('24');
      await alphaRow.locator('.input-grid-crit').nth(1).fill('20');
      await alphaRow.locator('.input-grid-crit').nth(2).fill('24');
      await alphaRow.locator('.input-grid-crit').nth(3).fill('12');
      await expect(alphaRow.locator('.judge-row-total')).toHaveText('80 / 100');
      await expect(alphaRow.locator('.judge-row-grade')).toHaveText('A');
      await alphaRow.locator('.input-rem-notes').fill(`${TEST_TAG} Strong rhetorical poise`);

      const saveSync2Promise = judge2Page.waitForResponse(
        (r) => r.url().includes('/rest/v1/rpc/upsert_judge_judgment') && r.request().method() === 'POST'
      );
      await judge2Page.locator('#btn-save-sync-judgment').click();
      expect((await saveSync2Promise).status()).toBeLessThan(300);
    } finally {
      if (judge2Ctx) {
        await judge2Ctx.close().catch(() => {});
        judge2Ctx = null;
      }
    }

    // Admin refreshes & publishes 2nd Judge's entry
    await adminPage.locator('#btn-refresh-judgments').click();
    const reviewCard2 = adminPage.locator('#judgments-review-list > div', { hasText: `${TEST_TAG} Usthad Kareem` }).first();
    await expect(reviewCard2).toContainText('Updated by Judge');
    const publish2Promise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judgment_entries') && r.request().method() === 'PATCH'
    );
    await reviewCard2.locator('.btn-toggle-publish-judgment').click();
    expect((await publish2Promise).status()).toBeLessThan(300);
    await expect(reviewCard2).toContainText('Published');

    // Public Directory View (/judgment.html without ?festId=): check Consensus, Dropdown Filter, Search & Mobile
    await pubPage.goto('/judgment.html', { waitUntil: 'networkidle' });
    await expect(pubPage.locator('#public-judgment-toolbar')).toBeVisible();
    await pubPage.locator('#public-judgment-fest-filter').selectOption(sharedState.festId);
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Multi-Judge Consensus (2 Judges)');
    await expect(pubPage.locator('#public-judgments-container')).toContainText(`${TEST_TAG} Contender Alpha`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText('80–90');
    await expect(pubPage.locator('#public-judgments-container')).toContainText(`${TEST_TAG} Usthad Tariq: 90`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText(`${TEST_TAG} Usthad Kareem: 80`);
    expect(await pubPage.locator('body').innerText()).not.toMatch(/\bundefined\b/i);

    // Search filter on judgment.html (by institution, contender, rule & no-match)
    await pubPage.locator('#public-judgment-search').fill(`${TEST_TAG} Academy`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText(sharedState.editedFestTitle);
    await pubPage.locator('#public-judgment-search').fill(`${TEST_TAG} Contender Alpha`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText(sharedState.editedFestTitle);
    await pubPage.locator('#public-judgment-search').fill(`${TEST_TAG} Pronunciation`);
    await expect(pubPage.locator('#public-judgments-container')).toContainText(sharedState.editedFestTitle);
    await pubPage.locator('#public-judgment-search').fill('nonexistent-judgment-xyz');
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Judgment rules have not been published yet.');
    await pubPage.locator('#public-judgment-search').fill('');
    await assertZeroBrokenImagesAndNoOverflow(pubPage, 'Desktop:/judgment.html (directory)', false);

    await pubPage.setViewportSize(MOBILE_VIEWPORT);
    await assertZeroBrokenImagesAndNoOverflow(pubPage, 'Mobile:/judgment.html (directory)', true);
    await pubPage.setViewportSize(DESKTOP_VIEWPORT);

    // Admin Multi-Judge Consensus & Push Top 3 to Official Podium + Bulk Certificates Modal check
    const consensusDetails = adminPage.locator('#judgments-consensus-card');
    if (await consensusDetails.evaluate((el) => el.tagName === 'DETAILS' && !el.open)) {
      await consensusDetails.locator('summary').click();
    }
    await adminPage.locator('#consensus-fest-select').selectOption(sharedState.festId);
    await expect(adminPage.locator('#consensus-standings-body')).toContainText(`${TEST_TAG} Contender Alpha`);
    await expect(adminPage.locator('#consensus-standings-body')).toContainText('85');
    const pushWinnerPromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/winners') && r.request().method() === 'POST'
    );
    await adminPage.locator('#btn-push-consensus-podium').click();
    expect((await pushWinnerPromise).status()).toBeLessThan(300);

    // Verify Results page shows published podium, zero 'undefined', and working 'View Score Sheet' link to judgment.html
    await pubPage.goto('/results.html', { waitUntil: 'networkidle' });
    await expect(pubPage.locator('#results-cards-container')).toContainText(`${TEST_TAG} Contender Alpha`);
    const resultsBodyText = await pubPage.locator('body').innerText();
    expect(resultsBodyText).not.toMatch(/\bundefined\b/i);
    const scoreSheetLink = pubPage.locator(`#results-cards-container a[href*="judgment.html?festId=${sharedState.festId}"]`).first();
    await expect(scoreSheetLink).toBeVisible();
    await scoreSheetLink.click();
    await pubPage.waitForURL(/judgment\.html\?festId=/, { timeout: 10000 });
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Multi-Judge Consensus (2 Judges)');

    // Admin Adjudication & Tabulation Desk (#tab-scoring) E2E check
    await adminPage.locator('#sidebar button.nav-item[data-tab="scoring"]').click();
    await expect(adminPage.locator('#tab-scoring')).toBeVisible();
    await adminPage.locator('#btn-scoring-view-adjudication').click();
    await adminPage.locator('#scoring-event-select').selectOption(sharedState.festId);
    const alphaSquadVal = await adminPage.locator('#scoring-team-select option').evaluateAll((opts, tag) => {
      const match = opts.find((o) => o.value && o.value !== '__manual__' && (o.textContent.includes('Alpha Squad') || o.textContent.includes('Contender Alpha')) && o.textContent.includes(tag));
      return match ? match.value : '';
    }, TEST_TAG);
    expect(alphaSquadVal).not.toBe('');
    await adminPage.locator('#scoring-team-select').selectOption(alphaSquadVal);
    await adminPage.locator('#scoring-judge-name').fill(`${TEST_TAG} Desk Judge`);
    await adminPage.locator('#btn-score-mode-rubric').click();
    await adminPage.locator('#rubric-num-1').fill('28');
    await adminPage.locator('#rubric-num-2').fill('27');
    await adminPage.locator('#rubric-num-3').fill('18.5');
    await adminPage.locator('#rubric-num-4').fill('17'); // total 90.5 -> A+
    await expect(adminPage.locator('#score-final-total')).toHaveText('90.5');
    await expect(adminPage.locator('#score-grade-badge')).toHaveText('A+');
    const scoreSavePromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/scores') && r.request().method() === 'POST'
    );
    await adminPage.locator('#btn-submit-score').click();
    expect((await scoreSavePromise).status()).toBeLessThan(300);
    await expect(adminPage.locator('#scoring-leaderboard-body')).toContainText(`${TEST_TAG} Contender Alpha`);
    await expect(adminPage.locator('#scoring-leaderboard-body')).toContainText('90.5');

    // Blind Mode + Printable Tabulation Sheet check
    await adminPage.locator('#toggle-blind-judging').click();
    await expect(adminPage.locator('#scoring-leaderboard-body')).toContainText('Masked');
    await adminPage.locator('#toggle-blind-judging').click();
    await adminPage.locator('#btn-print-tabulation').click();
    await expect(adminPage.locator('#modal-tabulation-sheet')).toHaveClass(/show/);
    await expect(adminPage.locator('#tabulation-sheet-body')).toContainText('90.5');
    await adminPage.locator('#modal-tabulation-sheet .btn-close-modal').first().click();

    await adminPage.locator('#sidebar button.nav-item[data-tab="scoring"]').click();
    await adminPage.locator('#btn-scoring-view-results').click();
    await expect(adminPage.locator('#scoring-view-results')).toContainText(`${TEST_TAG} Contender Alpha`);
    await adminPage.locator('#btn-bulk-print-certificates').click();
    await expect(adminPage.locator('#modal-bulk-certificates')).toHaveClass(/show/);
    await expect(adminPage.locator('#bulk-certificates-container')).toContainText(`${TEST_TAG} Contender Alpha`);
    await adminPage.locator('#modal-bulk-certificates .btn-close-modal').first().click();

    // Verify Admin Analytics uses unified standings cleanly
    await adminPage.locator('#sidebar button.nav-item[data-tab="analytics"]').click();
    await expect(adminPage.locator('#analytics-division-champions')).toBeVisible();
    await expect(adminPage.locator('#analytics-top-individuals')).toBeVisible();
    await adminPage.locator('#sidebar button.nav-item[data-tab="judgments"]').click();
    await expect(adminPage.locator('#tab-judgments')).toBeVisible();

    // Unpublish both judgment entries -> hidden immediately on public page
    const unpubPromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judgment_entries') && r.request().method() === 'PATCH'
    );
    await reviewCard.locator('.btn-toggle-publish-judgment').click();
    expect((await unpubPromise).status()).toBeLessThan(300);
    await expect(reviewCard).toContainText('Updated by Judge');

    const unpub2Promise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judgment_entries') && r.request().method() === 'PATCH'
    );
    await reviewCard2.locator('.btn-toggle-publish-judgment').click();
    expect((await unpub2Promise).status()).toBeLessThan(300);
    await expect(reviewCard2).toContainText('Updated by Judge');

    await pubPage.goto(`/judgment.html?festId=${encodeURIComponent(sharedState.festId)}`, { waitUntil: 'networkidle' });
    await expect(pubPage.locator('#public-judgments-container')).toContainText('Judgment rules have not been published yet.');

    // Revoke Judge Token -> Judge immediately blocked
    judgeGuard.allowExpectedRejection = true;
    const revokePromise = adminPage.waitForResponse(
      (r) => r.url().includes('/rest/v1/judge_tokens') && r.request().method() === 'PATCH',
      { timeout: 25000 }
    );
    await tokenRow.locator('.btn-toggle-judge-token').click();
    expect((await revokePromise).status()).toBeLessThan(300);
    await expect(tokenRow).toContainText('REVOKED');

    await judgePage.goto(`/judge.html?token=${encodeURIComponent(sharedState.judgeToken)}`, { waitUntil: 'networkidle' });
    await expect(judgePage.locator('#view-judge-auth')).toBeVisible();
    await expect(judgePage.locator('#judge-auth-error')).toBeVisible();
    judgeGuard.allowExpectedRejection = false;
    } finally {
      if (adminFailedCounts.size > 0) {
        console.log('[Phase 3D adminPage requestfailed summary]', [...adminFailedCounts.entries()].slice(0, 20));
      }
      if (pubFailedCounts.size > 0) {
        console.log('[Phase 3D pubPage requestfailed summary]', [...pubFailedCounts.entries()].slice(0, 20));
      }
      await Promise.allSettled([
        judge2Ctx ? judge2Ctx.close() : Promise.resolve(),
        judgeCtx.close(),
        pubCtx.close(),
        adminCtx.close(),
      ]);
    }

    runMetrics.flowsTested.push('Judge token lifecycle, negative security gate, rubric grid save & sync, Admin preview/publish/unpublish/revoke, public isolation');
  });

  test('Phase 4 Gate: Zero Uncaught JS, Console, or Unexpected Supabase Errors', async () => {
    expect(runMetrics.pageErrors, `Uncaught pageerrors: ${runMetrics.pageErrors.join(' | ')}`).toEqual([]);
    expect(runMetrics.consoleErrors, `Console errors: ${runMetrics.consoleErrors.join(' | ')}`).toEqual([]);
    expect(runMetrics.supabaseFailures, `Unexpected Supabase API failures: ${runMetrics.supabaseFailures.join(' | ')}`).toEqual([]);
  });
});
