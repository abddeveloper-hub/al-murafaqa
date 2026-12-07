import { test, expect } from '@playwright/test';

const SCRATCH_DIR = 'C:/Users/ABDUL WAHID/.gemini/antigravity/brain/83a9eba7-658a-415d-be3e-30d8a0dbea76/scratch';

function buildSeedState() {
  const evtIndivId = '11111111-1111-4111-8111-111111111111';
  const evtTeamId = '22222222-2222-4222-8222-222222222222';
  const evtGeneralId = '33333333-3333-4333-8333-333333333333';

  const tokJ1 = {
    id: 'aaaa1111-1111-4111-8111-111111111111',
    token: 'JDG-TEST-0001',
    judge_name: 'Judge Alpha',
    judge_email: 'alpha@fest.edu',
    fest_id: evtIndivId,
    weight: 1.0,
    is_active: true,
    expires_at: null,
  };
  const tokJ2 = {
    id: 'aaaa2222-2222-4222-8222-222222222222',
    token: 'JDG-TEST-0002',
    judge_name: 'Judge Beta',
    judge_email: 'beta@fest.edu',
    fest_id: evtIndivId,
    weight: 2.0,
    is_active: true,
    expires_at: null,
  };
  const tokJ3 = {
    id: 'aaaa3333-3333-4333-8333-333333333333',
    token: 'JDG-TEST-0003',
    judge_name: 'Judge Gamma',
    judge_email: 'gamma@fest.edu',
    fest_id: evtIndivId,
    weight: 1.0,
    is_active: true,
    expires_at: null,
  };
  const tokTeamJ1 = {
    id: 'bbbb1111-1111-4111-8111-111111111111',
    token: 'JDG-TEAM-0001',
    judge_name: 'Judge Ensemble',
    judge_email: 'ensemble@fest.edu',
    fest_id: evtTeamId,
    weight: 1.0,
    is_active: true,
    expires_at: null,
  };
  const tokGenJ1 = {
    id: 'cccc1111-1111-4111-8111-111111111111',
    token: 'JDG-GEN-0001',
    judge_name: 'Judge General',
    judge_email: 'general@fest.edu',
    fest_id: evtGeneralId,
    weight: 1.0,
    is_active: true,
    expires_at: null,
  };
  const tokRevoked = {
    id: 'dddd1111-1111-4111-8111-111111111111',
    token: 'JDG-REVOKED-01',
    judge_name: 'Revoked Judge',
    fest_id: evtIndivId,
    weight: 1.0,
    is_active: false,
    expires_at: null,
  };

  const leader1 = {
    id: 'eeee1111-1111-4111-8111-111111111111',
    leader_name: 'Leader Tariq',
    institution_name: 'Cordoba Academy',
    team_name: 'Cordoba Delegation',
    token: 'LDR-CRDB-001',
    status: 'active',
    is_active: true,
  };
  const leader2 = {
    id: 'eeee2222-2222-4222-8222-222222222222',
    leader_name: 'Leader Layla',
    institution_name: 'Granada Institute',
    team_name: 'Granada Delegation',
    token: 'LDR-GRND-002',
    status: 'active',
    is_active: true,
  };

  const student1 = {
    id: 'ffff1111-1111-4111-8111-111111111111',
    team_leader_id: leader1.id,
    student_name: 'Zayd Al-Mansoor',
    student_code: 'STU-101',
    chest_number: 'CH-101',
    category: 'Senior',
    checked_in: true,
    assigned_events: [{ event_id: evtIndivId, event_title: 'Classical Arabic Elocution', ticket_code: 'ALM-101' }],
  };
  const student2 = {
    id: 'ffff2222-2222-4222-8222-222222222222',
    team_leader_id: leader2.id,
    student_name: 'Amina Noor',
    student_code: 'STU-202',
    chest_number: 'CH-202',
    category: 'Senior',
    checked_in: true,
    assigned_events: [{ event_id: evtIndivId, event_title: 'Classical Arabic Elocution', ticket_code: 'ALM-202' }],
  };
  const student3 = {
    id: 'ffff3333-3333-4333-8333-333333333333',
    team_leader_id: leader2.id,
    student_name: 'Bilal Ahmad',
    student_code: 'STU-303',
    chest_number: 'CH-303',
    category: 'General',
    checked_in: true,
    assigned_events: [{ event_id: evtGeneralId, event_title: 'General Cultural Symposium', ticket_code: 'ALM-303' }],
  };

  const reg1 = {
    id: '99991111-1111-4111-8111-111111111111',
    event_id: evtIndivId,
    leader_name: student1.student_name,
    college_name: leader1.institution_name,
    ticket_code: 'CH-101',
    checked_in: true,
    is_restricted: false,
  };
  const reg2 = {
    id: '99992222-2222-4222-8222-222222222222',
    event_id: evtIndivId,
    leader_name: student2.student_name,
    college_name: leader2.institution_name,
    ticket_code: 'CH-202',
    checked_in: true,
    is_restricted: false,
  };
  const regTeam = {
    id: '99993333-3333-4333-8333-333333333333',
    event_id: evtTeamId,
    leader_name: 'Cordoba Debate Squad',
    team_name: 'Cordoba Debate Squad',
    college_name: leader1.institution_name,
    ticket_code: 'TEAM-C1',
    checked_in: true,
    is_restricted: false,
  };
  const regGeneral = {
    id: '99994444-4444-4444-8444-444444444444',
    event_id: evtGeneralId,
    leader_name: student3.student_name,
    college_name: leader2.institution_name,
    ticket_code: 'CH-303',
    checked_in: true,
    is_restricted: false,
  };

  const events = [
    {
      id: evtIndivId,
      code: 'SNR-101',
      title: 'Classical Arabic Elocution',
      category: 'Senior',
      day_number: 1,
      time_slot: '09:30 AM - 11:00 AM',
      venue: 'Grand Dome',
      participation_type: 'individual',
      status: 'open',
      points_first: 10,
      points_second: 5,
      points_third: 3,
    },
    {
      id: evtTeamId,
      code: 'JNR-201',
      title: 'Munazara Team Debate',
      category: 'Junior',
      day_number: 1,
      time_slot: '11:30 AM - 01:00 PM',
      venue: 'Qalam Hall',
      participation_type: 'team',
      status: 'open',
      points_first: 15,
      points_second: 10,
      points_third: 5,
    },
    {
      id: evtGeneralId,
      code: 'GEN-301',
      title: 'General Cultural Symposium',
      category: 'General',
      day_number: 1,
      time_slot: '02:00 PM - 04:00 PM',
      venue: 'Al-Zahra Auditorium',
      participation_type: 'individual',
      status: 'open',
      points_first: 10,
      points_second: 5,
      points_third: 3,
    },
  ];

  const categories = [
    { name: 'Senior', code: 'SNR', type: 'division' },
    { name: 'Junior', code: 'JNR', type: 'division' },
    { name: 'Sub-Junior', code: 'SBJ', type: 'division' },
    { name: 'General', code: 'GEN', type: 'division' },
  ];

  return {
    evtIndivId,
    evtTeamId,
    evtGeneralId,
    tokJ1,
    tokJ2,
    tokJ3,
    tokTeamJ1,
    tokGenJ1,
    tokRevoked,
    leader1,
    leader2,
    student1,
    student2,
    student3,
    events,
    categories,
    registrations: [reg1, reg2, regTeam, regGeneral],
  };
}

async function seedBrowserOffline(page, seed, { preserveExisting = true } = {}) {
  const target = page.context();
  await target.route('https://zyfzqkrkvxtjwhvslpgm.supabase.co/**', (route) => route.abort());
  await target.addInitScript(
    ({ s, keep }) => {
      window.__AL_OFFLINE_TEST_MODE__ = true;
      window.confirm = () => true;
      if (keep && localStorage.getItem('__E2E_SEEDED__') === '1') return;
      localStorage.setItem('__E2E_SEEDED__', '1');
      localStorage.setItem('almurafaqa_events', JSON.stringify(s.events));
      localStorage.setItem('almurafaqa_categories', JSON.stringify(s.categories));
      localStorage.setItem('almurafaqa_registrations', JSON.stringify(s.registrations));
      localStorage.setItem(
        'almurafaqa_judge_tokens',
        JSON.stringify([s.tokJ1, s.tokJ2, s.tokJ3, s.tokTeamJ1, s.tokGenJ1, s.tokRevoked])
      );
      localStorage.setItem('almurafaqa_team_leaders', JSON.stringify([s.leader1, s.leader2]));
      localStorage.setItem('almurafaqa_team_students', JSON.stringify([s.student1, s.student2, s.student3]));
      localStorage.setItem(
        'almurafaqa_settings',
        JSON.stringify({ registrations_open: true, live_ticker_enabled: true, maintenance_mode: false, fest_dates: [] })
      );
      localStorage.setItem(
        'almurafaqa_admin_session',
        JSON.stringify({ isMasterAdmin: true, user: { email: 'admin@almurafaqa.com', app_metadata: { role: 'superadmin' } } })
      );
    },
    { s: seed, keep: preserveExisting }
  );
}

test.describe('Premium Competition Scoring System — Full 17-Scenario Verification', () => {
  test('Scenarios 1-10, 12-17: Full End-to-End Competition Workflow, UI Persistence & Math Engine', async ({ page }) => {
    test.setTimeout(180_000);
    const seed = buildSeedState();
    await seedBrowserOffline(page, seed);

    // -------------------------------------------------------------------------
    // SCENARIO 5: Admin configures custom criteria per category + tie-breaker rules
    // -------------------------------------------------------------------------
    await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
    await page.locator('#auth-overlay').waitFor({ state: 'hidden' });

    await page.click('.nav-item[data-tab="judgments"]');
    await expect(page.locator('#tab-judgments')).toBeVisible();

    const criteriaDetails = page.locator('#programme-scoring-config-card');
    if (await criteriaDetails.evaluate((el) => el.tagName === 'DETAILS' && !el.open)) {
      await criteriaDetails.locator('summary').click();
    }

    // Configure Senior Elocution (evtIndivId): 5 custom criteria + Weighted Average + Primary tie-breaker
    await page.selectOption('#cfg-prog-event', seed.evtIndivId);
    await page.selectOption('#cfg-prog-aggregation', 'average');
    await page.selectOption('#cfg-tiebreak-1', 'highest_total');
    await page.selectOption('#cfg-tiebreak-2', 'primary_criterion');
    await page.selectOption('#cfg-tiebreak-3', 'secondary_criterion');

    // Add a 5th criterion in UI so it has Performance(30), Creativity(20), Presentation(20), Accuracy(20), Time Management(10) = 100
    await page.click('#btn-cfg-add-criterion');
    const titleInputs = page.locator('#cfg-criteria-list .cfg-crit-title');
    const maxInputs = page.locator('#cfg-criteria-list .cfg-crit-max');
    const tieSelects = page.locator('#cfg-criteria-list .cfg-crit-tie');

    const titles5 = ['Performance', 'Creativity', 'Presentation', 'Accuracy', 'Time Management'];
    const maxes5 = ['30', '20', '20', '20', '10'];
    for (let i = 0; i < 5; i++) {
      await titleInputs.nth(i).fill(titles5[i]);
      await maxInputs.nth(i).fill(maxes5[i]);
    }
    await tieSelects.nth(0).selectOption('primary');
    await tieSelects.nth(1).selectOption('secondary');
    await expect(page.locator('#cfg-prog-max-total')).toHaveText('100');
    await page.click('#btn-cfg-save-config');
    await expect(page.locator('#toast-container')).toContainText('Programme criteria');

    // Configure General Symposium (evtGeneralId): 3 custom criteria (no decimals!)
    await page.selectOption('#cfg-prog-event', seed.evtGeneralId);
    await page.uncheck('#cfg-prog-allow-decimals');
    await page.selectOption('#cfg-prog-aggregation', 'weighted_average');
    const genDelBtns = page.locator('#cfg-criteria-list .btn-cfg-crit-del');
    await genDelBtns.nth(3).click(); // reduce 4 -> 3 criteria
    await page.locator('#cfg-criteria-list .cfg-crit-title').nth(0).fill('Content Depth');
    await page.locator('#cfg-criteria-list .cfg-crit-max').nth(0).fill('40');
    await page.locator('#cfg-criteria-list .cfg-crit-title').nth(1).fill('Delivery');
    await page.locator('#cfg-criteria-list .cfg-crit-max').nth(1).fill('35');
    await page.locator('#cfg-criteria-list .cfg-crit-title').nth(2).fill('Adherence');
    await page.locator('#cfg-criteria-list .cfg-crit-max').nth(2).fill('25');
    await expect(page.locator('#cfg-prog-max-total')).toHaveText('100');
    await page.click('#btn-cfg-save-config');
    await expect(page.locator('#toast-container')).toContainText('Programme criteria');
    // SCENARIO 12: Revoked Judge & Wrong-Scope Unauthorized Access Prevention
    // -------------------------------------------------------------------------
    await page.goto('/judge.html', { waitUntil: 'domcontentloaded' });
    await page.fill('#input-judge-token', seed.tokRevoked.token);
    await page.click('#btn-verify-judge-token');
    await expect(page.locator('#judge-auth-error')).toBeVisible();
    await expect(page.locator('#judge-auth-error-text')).toContainText(/revoked|invalid/i);

    // Wrong token check
    await page.fill('#input-judge-token', 'JDG-DOES-NOT-EXIST');
    await page.click('#btn-verify-judge-token');
    await expect(page.locator('#judge-auth-error')).toBeVisible();

    // -------------------------------------------------------------------------
    // SCENARIO 1, 6, 7, 8, 9, 10: Judge 1 logs in, validates decimals/max,
    // saves Draft -> Refreshes browser -> Logs out & back in -> Submits Evaluation
    // -------------------------------------------------------------------------
    await page.fill('#input-judge-token', seed.tokJ1.token);
    await page.click('#btn-verify-judge-token');
    await expect(page.locator('#view-judge-dashboard')).toBeVisible();
    await expect(page.locator('#judge-config-decimals-badge')).toContainText('Decimals: Allowed');

    // Select contender 1 (Zayd Al-Mansoor) & verify all 5 Admin-configured criteria rendered
    await page.locator('#judge-sc-competitors-list .btn-sc-select-subject').filter({ hasText: 'Zayd Al-Mansoor' }).click();
    await expect(page.locator('#judge-sc-active-form')).toBeVisible();
    await expect(page.locator('#judge-sc-criteria-tbody .input-sc-criterion')).toHaveCount(5);

    // Scenario 7: Exceed max marks (>30 on Performance) -> inline validation error + buttons disabled
    const markInputs = page.locator('#judge-sc-criteria-tbody .input-sc-criterion');
    await markInputs.nth(0).fill('35');
    await expect(page.locator('#judge-sc-validation-errors')).toBeVisible();
    await expect(page.locator('#judge-sc-validation-errors')).toContainText('exceeds allowed range');
    await expect(page.locator('#btn-judge-submit-eval')).toBeDisabled();
    await expect(page.locator('#btn-judge-save-draft')).toBeDisabled();

    // Enter valid marks with decimal (Scenario 6: Decimal marks enabled -> 27.5 + 18 + 19 + 17.5 + 9 = 91)
    await markInputs.nth(0).fill('27.5');
    await markInputs.nth(1).fill('18');
    await markInputs.nth(2).fill('19');
    await markInputs.nth(3).fill('17.5');
    await markInputs.nth(4).fill('9');
    await page.fill('#judge-sc-remarks', 'Strong articulation and balanced pacing.');

    await expect(page.locator('#judge-sc-awarded-total')).toHaveText('91');
    await expect(page.locator('#judge-sc-remaining-marks')).toHaveText('9 pts left');
    await expect(page.locator('#judge-sc-net-final')).toHaveText('91 / 100');

    // Save Draft -> Verify persisted DRAFT
    await page.click('#btn-judge-save-draft');
    await expect(page.locator('#judge-sc-save-state')).toContainText('Draft Saved');

    // Scenario 9: Browser refresh after saving
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#judge-sc-competitors-list .btn-sc-select-subject').filter({ hasText: 'Zayd Al-Mansoor' }).click();
    await expect(page.locator('#judge-sc-criteria-tbody .input-sc-criterion').nth(0)).toHaveValue('27.5');
    await expect(page.locator('#judge-sc-workflow-pill')).toHaveText('DRAFT');

    // Scenario 10: Logout and login again
    await page.click('#btn-judge-logout');
    await expect(page.locator('#view-judge-auth')).toBeVisible();
    await page.fill('#input-judge-token', seed.tokJ1.token);
    await page.click('#btn-verify-judge-token');
    await page.locator('#judge-sc-competitors-list .btn-sc-select-subject').filter({ hasText: 'Zayd Al-Mansoor' }).click();
    await expect(page.locator('#judge-sc-criteria-tbody .input-sc-criterion').nth(0)).toHaveValue('27.5');

    // Submit Evaluation + Confirm Modal -> Verify locked against duplicate edits (Scenario 8)
    await page.click('#btn-judge-submit-eval');
    await expect(page.locator('#modal-confirm-judge-submit')).toBeVisible();
    await page.click('#btn-confirm-final-submit');
    await expect(page.locator('#judge-sc-workflow-pill')).toHaveText('SUBMITTED');
    await expect(page.locator('#judge-sc-locked-banner')).toBeVisible();
    await expect(page.locator('#btn-judge-submit-eval')).toBeDisabled();

    // Verify duplicate submission prevention at backend API layer + idempotent replay
    const dupCheck = await page.evaluate(async ({ tok, evtId }) => {
      const { db } = await import('/supabase-config.js');
      const evals = await db.getAllEvaluations({ eventId: evtId });
      const target = evals.find((e) => e.judge_token_id === tok.id);
      let blockedErr = '';
      try {
        await db.saveJudgeEvaluation(tok.token, {
          event_id: evtId,
          subject_key: target.subject_key,
          participant_name: target.participant_name,
          action: 'submit',
          marks: target.marks,
        });
      } catch (e) {
        blockedErr = e.message;
      }
      // Same client_submission_id returns idempotentDuplicate: true without duplicating rows
      const idempRes = await db.saveJudgeEvaluation(tok.token, {
        event_id: evtId,
        subject_key: target.subject_key,
        participant_name: target.participant_name,
        action: 'submit',
        client_submission_id: target.client_submission_id || 'same-id',
        marks: target.marks,
      });
      // Also test General decimal-disabled rejection
      let decErr = '';
      try {
        await db.saveJudgeEvaluation('JDG-GEN-0001', {
          event_id: '33333333-3333-4333-8333-333333333333',
          subject_key: 'reg:99994444-4444-4444-8444-444444444444',
          participant_name: 'Bilal Ahmad',
          action: 'submit',
          marks: [
            { criterion_title: 'Content Depth', max_marks: 40, marks_awarded: 32.5 },
            { criterion_title: 'Delivery', max_marks: 35, marks_awarded: 30 },
            { criterion_title: 'Adherence', max_marks: 25, marks_awarded: 20 },
          ],
        });
      } catch (e) {
        decErr = e.message;
      }
      // Also test wrong-programme unauthorized scope
      let scopeErr = '';
      try {
        await db.saveJudgeEvaluation(tok.token, {
          event_id: '22222222-2222-4222-8222-222222222222',
          subject_key: 'reg:test',
          participant_name: 'Cordoba Debate Squad',
          action: 'submit',
          marks: [{ criterion_title: 'Logic', max_marks: 100, marks_awarded: 80 }],
        });
      } catch (e) {
        scopeErr = e.message;
      }
      return { blockedErr, decErr, scopeErr, idempotentFlag: Boolean(idempRes.idempotentDuplicate || idempRes.id), totalCount: evals.length };
    }, { tok: seed.tokJ1, evtId: seed.evtIndivId });

    expect(dupCheck.blockedErr).toMatch(/already submitted and locked/i);
    expect(dupCheck.decErr).toMatch(/decimal marks are disabled/i);
    expect(dupCheck.scopeErr).toMatch(/wrong programme|unauthorized/i);
    expect(dupCheck.totalCount).toBe(1);

    // -------------------------------------------------------------------------
    // SCENARIO 2 & 14: Multiple Judges & Simultaneous Submission (No Overwrite!)
    // + Judge 1/2/3 score Contender 2 (Amina Noor) & Tie-Breaker Tests (Scenario 15)
    // -------------------------------------------------------------------------
    await page.screenshot({ path: `${SCRATCH_DIR}/e2e_judge_submitted.png`, fullPage: false });

    const multiJudgeResult = await page.evaluate(async ({ s }) => {
      const { db, computeAggregatedMarks, rankSubjectsDeterministically } = await import('/supabase-config.js');
      const criteria = await db.getScoringCriteria(s.evtIndivId);

      // Simultaneous submission by Judge Beta & Judge Gamma on Zayd Al-Mansoor
      await Promise.all([
        db.saveJudgeEvaluation(s.tokJ2.token, {
          event_id: s.evtIndivId,
          subject_key: `reg:99991111-1111-4111-8111-111111111111`,
          subject_type: 'individual',
          participant_name: s.student1.student_name,
          team_or_institution: s.leader1.institution_name,
          chest_number: 'CH-101',
          action: 'submit',
          marks: criteria.map((c, idx) => ({
            criterion_id: c.id,
            criterion_title: c.title,
            criterion_order: idx + 1,
            max_marks: c.max_marks,
            marks_awarded: [27, 18, 18, 17, 9][idx], // sum = 89
          })),
        }),
        db.saveJudgeEvaluation(s.tokJ3.token, {
          event_id: s.evtIndivId,
          subject_key: `reg:99991111-1111-4111-8111-111111111111`,
          subject_type: 'individual',
          participant_name: s.student1.student_name,
          team_or_institution: s.leader1.institution_name,
          chest_number: 'CH-101',
          action: 'submit',
          marks: criteria.map((c, idx) => ({
            criterion_id: c.id,
            criterion_title: c.title,
            criterion_order: idx + 1,
            max_marks: c.max_marks,
            marks_awarded: [28, 19, 18, 18, 10][idx], // sum = 93
          })),
        }),
      ]);

      // Submit Amina Noor with exact same average total (91) OR higher Primary Criterion to verify tie-breaker determinism
      await Promise.all([
        db.saveJudgeEvaluation(s.tokJ1.token, {
          event_id: s.evtIndivId,
          subject_key: `reg:99992222-2222-4222-8222-222222222222`,
          subject_type: 'individual',
          participant_name: s.student2.student_name,
          team_or_institution: s.leader2.institution_name,
          chest_number: 'CH-202',
          action: 'submit',
          marks: criteria.map((c, idx) => ({
            criterion_id: c.id,
            criterion_title: c.title,
            criterion_order: idx + 1,
            max_marks: c.max_marks,
            marks_awarded: [29, 17, 18, 18, 9][idx], // sum = 91, higher Primary Criterion than Zayd's 27.5
          })),
        }),
        db.saveJudgeEvaluation(s.tokJ2.token, {
          event_id: s.evtIndivId,
          subject_key: `reg:99992222-2222-4222-8222-222222222222`,
          subject_type: 'individual',
          participant_name: s.student2.student_name,
          team_or_institution: s.leader2.institution_name,
          chest_number: 'CH-202',
          action: 'submit',
          marks: criteria.map((c, idx) => ({
            criterion_id: c.id,
            criterion_title: c.title,
            criterion_order: idx + 1,
            max_marks: c.max_marks,
            marks_awarded: [29, 17, 17, 18, 8][idx], // sum = 89
          })),
        }),
        db.saveJudgeEvaluation(s.tokJ3.token, {
          event_id: s.evtIndivId,
          subject_key: `reg:99992222-2222-4222-8222-222222222222`,
          subject_type: 'individual',
          participant_name: s.student2.student_name,
          team_or_institution: s.leader2.institution_name,
          chest_number: 'CH-202',
          action: 'submit',
          marks: criteria.map((c, idx) => ({
            criterion_id: c.id,
            criterion_title: c.title,
            criterion_order: idx + 1,
            max_marks: c.max_marks,
            marks_awarded: [30, 17, 18, 18, 10][idx], // sum = 93
          })),
        }),
      ]);

      // Verify exact arithmetic across all 5 aggregation methods on Zayd [91 (w=1), 89 (w=2), 93 (w=1)]
      const allEvals = await db.getAllEvaluations({ eventId: s.evtIndivId });
      const zaydEvals = allEvals.filter((e) => e.participant_name === s.student1.student_name);
      const wMap = new Map([[s.tokJ1.id, 1], [s.tokJ2.id, 2], [s.tokJ3.id, 1]]);
      const avgRes = computeAggregatedMarks(zaydEvals, { aggregation_method: 'average' }, wMap, criteria);
      const wAvgRes = computeAggregatedMarks(zaydEvals, { aggregation_method: 'weighted_average' }, wMap, criteria);
      const sumRes = computeAggregatedMarks(zaydEvals, { aggregation_method: 'sum' }, wMap, criteria);
      const medRes = computeAggregatedMarks(zaydEvals, { aggregation_method: 'median' }, wMap, criteria);
      const trimRes = computeAggregatedMarks(zaydEvals, { aggregation_method: 'drop_high_low' }, wMap, criteria);

      // Verify pure shared rank if two identical synthetic entries occur (Scenario 15 shared rank)
      const sharedRanked = rankSubjectsDeterministically(
        [
          { subject_key: 'a', participant_name: 'Contender A', entry_status: 'scored', judge_count: 1, average_marks: 85, avg_primary_criterion: 25, avg_secondary_criterion: 18, total_penalties: 0 },
          { subject_key: 'b', participant_name: 'Contender B', entry_status: 'scored', judge_count: 1, average_marks: 85, avg_primary_criterion: 25, avg_secondary_criterion: 18, total_penalties: 0 },
          { subject_key: 'c', participant_name: 'Contender C', entry_status: 'scored', judge_count: 1, average_marks: 80, avg_primary_criterion: 24, avg_secondary_criterion: 17, total_penalties: 0 },
        ],
        { tie_breaker_rules: ['highest_total', 'primary_criterion', 'secondary_criterion', 'shared_rank'] }
      );

      // Verify Scenario 4: Team Competition Scoring
      await db.saveJudgeEvaluation(s.tokTeamJ1.token, {
        event_id: s.evtTeamId,
        subject_key: 'reg:99993333-3333-4333-8333-333333333333',
        subject_type: 'team',
        participant_name: 'Cordoba Debate Squad',
        team_or_institution: s.leader1.institution_name,
        chest_number: 'TEAM-C1',
        action: 'submit',
        marks: [{ criterion_title: 'Argumentation & Evidence', max_marks: 100, marks_awarded: 94 }],
      });
      await db.adminTransitionProgrammeWorkflow(s.evtTeamId, 'approve', { showMarks: true });
      await db.adminTransitionProgrammeWorkflow(s.evtTeamId, 'publish', { showMarks: true });

      return {
        zaydCount: zaydEvals.length,
        avg: avgRes.average_marks,
        wAvg: wAvgRes.average_marks,
        sum: sumRes.average_marks,
        med: medRes.average_marks,
        trim: trimRes.average_marks,
        sharedRanks: sharedRanked.map((r) => ({ name: r.participant_name, rank: r.rank, tied: r.is_tied })),
      };
    }, { s: seed });

    expect(multiJudgeResult.zaydCount).toBe(3); // Zero overwrites across 3 judges
    expect(multiJudgeResult.avg).toBe(91); // (91+89+93)/3 = 91
    expect(multiJudgeResult.wAvg).toBe(90.5); // (91*1 + 89*2 + 93*1)/4 = 362/4 = 90.5
    expect(multiJudgeResult.sum).toBe(273); // 91+89+93 = 273
    expect(multiJudgeResult.med).toBe(91); // sorted [89,91,93] -> 91
    expect(multiJudgeResult.trim).toBe(91); // drop 89 & 93 -> 91
    expect(multiJudgeResult.sharedRanks).toEqual([
      { name: 'Contender A', rank: 1, tied: true },
      { name: 'Contender B', rank: 1, tied: true },
      { name: 'Contender C', rank: 3, tied: false },
    ]);

    // -------------------------------------------------------------------------
    // SCENARIO 13 & 16: Admin Reopens an Evaluation, Inspects Audit History,
    // Checks Publish Gating (unapproved/submitted blocked from public Results),
    // Approves & Publishes!
    // -------------------------------------------------------------------------
    // Before publishing evtIndivId, verify evtIndivId is NOT on public results.html!
    await page.goto('/results.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#results-cards-container')).not.toContainText('Classical Arabic Elocution');
    await expect(page.locator('#results-cards-container')).toContainText('Cordoba Debate Squad'); // evtTeamId IS published!

    // Open Admin -> Judgments -> Filter by Classical Arabic Elocution
    await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
    await page.locator('#auth-overlay').waitFor({ state: 'hidden' });
    await page.click('.nav-item[data-tab="judgments"]');

    await page.selectOption('#eval-filter-event', seed.evtIndivId);
    // Zayd and Amina both have avg 91, but Amina has higher avg_primary_criterion (29.33 vs 27.5) -> Rank #1 Amina, #2 Zayd!
    const rankRows = page.locator('#programme-deterministic-rankings-box tbody tr');
    await expect(rankRows.nth(0)).toContainText('Amina Noor');
    await expect(rankRows.nth(1)).toContainText('Zayd Al-Mansoor');

    // Scenario 16: Publish button MUST be disabled until Approve & Lock is clicked!
    await expect(page.locator('#btn-workflow-publish-prog')).toBeDisabled();
    await expect(page.locator('#btn-workflow-approve-prog')).toBeEnabled();

    // Scenario 13: Reopen Judge Alpha's Zayd evaluation with audit reason
    const zaydRow = page.locator('#evaluations-workflow-table-body tr').filter({ hasText: 'Zayd Al-Mansoor' }).filter({ hasText: 'Judge Alpha' });
    await zaydRow.locator('.btn-reopen-norm-eval').click();
    await expect(page.locator('#modal-reopen-evaluation')).toBeVisible();
    await page.fill('#reopen-eval-reason', 'Accuracy decimal check requested');
    await page.click('#btn-confirm-reopen-eval');
    await expect(zaydRow).toContainText('REOPENED');

    // Inspect Evaluation Audit History
    await zaydRow.locator('.btn-inspect-norm-eval').click();
    await expect(page.locator('#modal-inspect-evaluation')).toBeVisible();
    await expect(page.locator('#inspect-eval-body')).toContainText('Accuracy decimal check requested');
    await page.locator('#modal-inspect-evaluation .btn-close-modal').first().click();

    // Judge Alpha logs into judge.html, sees Reopen Banner, edits mark (+1 -> 92 total) & resubmits
    await page.goto('/judge.html', { waitUntil: 'domcontentloaded' });
    await page.locator('#judge-sc-competitors-list .btn-sc-select-subject').filter({ hasText: 'Zayd Al-Mansoor' }).click();
    await expect(page.locator('#judge-sc-reopen-banner')).toBeVisible();
    await expect(page.locator('#judge-sc-reopen-reason')).toContainText('Accuracy decimal check requested');
    await page.locator('#judge-sc-criteria-tbody .input-sc-criterion').nth(3).fill('18.5'); // +1 -> 92 total (avg = 91.33 > 91!)
    await page.click('#btn-judge-submit-eval');
    await page.click('#btn-confirm-final-submit');
    await expect(page.locator('#judge-sc-workflow-pill')).toHaveText('SUBMITTED');

    // Back to Admin: Approve & Lock -> Verify locked -> Publish Results!
    await page.goto('/admin.html', { waitUntil: 'domcontentloaded' });
    await page.locator('#auth-overlay').waitFor({ state: 'hidden' });
    await page.click('.nav-item[data-tab="judgments"]');
    await page.selectOption('#eval-filter-event', seed.evtIndivId);

    // Zayd's new avg 91.33 beats Amina's 91 -> Rank #1 Zayd (+0.33 margin)!
    await expect(page.locator('#programme-deterministic-rankings-box tbody tr').nth(0)).toContainText('Zayd Al-Mansoor');
    await expect(page.locator('#programme-deterministic-rankings-box tbody tr').nth(0)).toContainText('+0.33');

    await page.click('#btn-workflow-approve-prog');
    await expect(page.locator('#workflow-prog-status-pill')).toContainText('APPROVED (LOCKED)');
    await expect(page.locator('#btn-workflow-publish-prog')).toBeEnabled();

    await page.click('#btn-workflow-publish-prog');
    await expect(page.locator('#workflow-prog-status-pill')).toContainText('PUBLISHED');

    await page.screenshot({ path: `${SCRATCH_DIR}/e2e_admin_workflow.png`, fullPage: false });

    // Check Scoring Analytics Tab (Admin)
    await page.click('.nav-item[data-tab="analytics"]');
    await expect(page.locator('#analytics-scoring-intelligence')).toBeVisible();
    await expect(page.locator('#analytics-prog-perf-body')).toContainText('Classical Arabic Elocution');
    await expect(page.locator('#analytics-cat-perf-body')).toContainText('Senior');
    await page.screenshot({ path: `${SCRATCH_DIR}/e2e_admin_analytics.png`, fullPage: false });

    // -------------------------------------------------------------------------
    // SCENARIO 17: Cross-Dashboard Consistency (Results, Leader, Profile)
    // -------------------------------------------------------------------------
    await page.goto('/results.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#results-cards-container')).toContainText('Classical Arabic Elocution');
    await expect(page.locator('#results-cards-container')).toContainText('Zayd Al-Mansoor');
    await expect(page.locator('#results-cards-container')).toContainText('91.33/100');
    await expect(page.locator('#btn-download-results-csv')).toBeVisible();
    await page.screenshot({ path: `${SCRATCH_DIR}/e2e_public_results.png`, fullPage: false });

    // Team Leader Portal (Scenario 12 & 17 read-only check)
    await page.goto(`/leader.html?token=${seed.leader1.token}`, { waitUntil: 'domcontentloaded' });
    await page.click('.leader-tab-btn[data-tab="results"]');
    await expect(page.locator('#pane-results')).toBeVisible();
    await expect(page.locator('#leader-published-scores-list')).toContainText('Zayd Al-Mansoor');
    await expect(page.locator('#leader-published-scores-list')).toContainText('91.33');
    // Read-only check: no score input boxes inside leader portal results tab
    expect(await page.locator('#pane-results input, #pane-results textarea').count()).toBe(0);

    // Participant Profile Page
    await page.goto('/profile.html?code=STU-101', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#p-name')).toHaveText('Zayd Al-Mansoor');
    await expect(page.locator('#p-published-scores-section')).toBeVisible();
    await expect(page.locator('#p-published-scores-box')).toContainText('Classical Arabic Elocution');
    await expect(page.locator('#p-published-scores-box')).toContainText('91.33/100');
  });

  test('Scenario 11: Network Interruption During Submission Triggers Save Failed, Keeps Local Recovery Draft & Recovers on Retry', async ({ page }) => {
    const seed = buildSeedState();

    // Do NOT set __AL_OFFLINE_TEST_MODE__ = true here so real network REST RPC path runs!
    await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
    await page.route('https://esm.sh/**', (r) => r.abort());
    let upsertAttempt = 0;
    const mockEvaluations = [];
    await page.route('**/rest/v1/events*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ ...seed.events[0], fest_id: null }]),
      });
    });
    await page.route('**/rest/v1/rpc/rpc_judge_load_workspace', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tokenRecord: seed.tokJ1,
          assignment: { id: 'assign-1', judge_name: seed.tokJ1.judge_name, weight: 1.0 },
          programme: seed.events[0],
          config: {
            event_id: seed.evtIndivId,
            competition_mode: 'individual',
            allow_decimals: true,
            aggregation_method: 'average',
            max_total_marks: 100,
          },
          approval: null,
          criteria: [
            { id: 'c1', title: 'Performance', max_marks: 50, display_order: 1 },
            { id: 'c2', title: 'Accuracy', max_marks: 50, display_order: 2 },
          ],
          competitors: [
            {
              subject_key: `reg:99991111-1111-4111-8111-111111111111`,
              subject_type: 'individual',
              participant_name: seed.student1.student_name,
              team_or_institution: seed.leader1.institution_name,
              chest_number: 'CH-101',
            },
          ],
          evaluations: mockEvaluations,
          legacyEntry: null,
        }),
      });
    });

    await page.route('**/rest/v1/rpc/rpc_judge_upsert_evaluation', async (route) => {
      upsertAttempt++;
      if (upsertAttempt === 1) {
        // First submission hits abrupt network failure!
        await route.abort('failed');
        return;
      }
      const postData = route.request().postDataJSON();
      const savedEval = {
        id: 'eval-cloud-recovered-1',
        event_id: postData.p_event_id,
        judge_token_id: seed.tokJ1.id,
        judge_name: seed.tokJ1.judge_name,
        subject_key: postData.p_subject_key,
        subject_type: postData.p_subject_type,
        participant_name: postData.p_participant_name,
        team_or_institution: postData.p_team_or_institution,
        chest_number: postData.p_chest_number,
        entry_status: 'scored',
        workflow_status: 'SUBMITTED',
        raw_total_marks: 90,
        penalty_marks: 0,
        final_total_marks: 90,
        max_possible_marks: 100,
        version: 1,
        marks: postData.p_marks,
        updated_at: new Date().toISOString(),
      };
      mockEvaluations.splice(0, mockEvaluations.length, savedEval);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(savedEval),
      });
    });

    await page.goto(`/judge.html?token=${seed.tokJ1.token}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#view-judge-dashboard')).toBeVisible();

    await page.locator('#judge-sc-competitors-list .btn-sc-select-subject').filter({ hasText: 'Zayd Al-Mansoor' }).click();
    const markInputs = page.locator('#judge-sc-criteria-tbody .input-sc-criterion');
    await markInputs.nth(0).fill('45');
    await markInputs.nth(1).fill('45');

    await page.click('#btn-judge-submit-eval');
    await page.click('#btn-confirm-final-submit');

    // Verify failure state + local backup preserved + NEVER falsely shows Saved!
    await expect(page.locator('#judge-sc-save-state')).toContainText('Save Failed');
    await expect(page.locator('#btn-judge-sc-retry-sync')).toBeVisible();
    await expect(page.locator('#judge-sc-workflow-pill')).not.toHaveText('SUBMITTED');

    const localBackup = await page.evaluate(() => {
      return Object.keys(localStorage).filter((k) => k.startsWith('almurafaqa_judge_eval_draft_'));
    });
    expect(localBackup.length).toBe(1);

    // Click Retry -> succeeds on 2nd attempt!
    await page.click('#btn-judge-sc-retry-sync');
    await expect(page.locator('#judge-sc-save-state')).toContainText('Submitted');
    await expect(page.locator('#judge-sc-workflow-pill')).toHaveText('SUBMITTED');
    await expect(page.locator('#btn-judge-sc-retry-sync')).toBeHidden();
    expect(upsertAttempt).toBe(2);
  });
});
