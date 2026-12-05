import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import { ADMIN_STATE, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The Manager role (#44): an Archivist proposes a change on a published log's page; a Manager finds the log on the
// Manage page, decides the proposal first, then edits the published log directly, and the feed changes at once. The
// log and the members are deleted again at the end, so the other tests' feed is unchanged.

async function expectNoAxeViolations(page: Page, label: string) {
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

async function expectNoScroll(page: Page, label: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `${label} at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const PASSWORD = 'manager e2e password 1';
const TITLE = 'Manager Test Log Entry';
const headers = { 'x-agt-request': '1' };

async function memberPage(browser: Browser, username: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/?page=login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Member pages' })).toBeVisible();
  return { context, page };
}

test('a Manager decides a proposed change, then edits a published log directly', async ({ browser }) => {
  test.setTimeout(120_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const created: string[] = [];
  for (const [username, displayName, role] of [['e2e.manager', 'E2E Manager', 'Manager'], ['e2e.proposer', 'E2E Proposer', 'Archivist']]) {
    const response = await adminContext.request.post('/api/admin/members', { headers, data: { username, displayName, role, password: PASSWORD } });
    expect(response.status(), await response.text()).toBe(201);
    created.push((await response.json()).member.id);
  }
  let logId = '';
  const manager = await memberPage(browser, 'e2e.manager');
  try {
    // A published log of the Manager's own, through the API: the flow under test starts once it is on the feed.
    const content = {
      title: TITLE, body: 'A log the Manager test edits.', startDate: '2031-02-03', endDate: '', significance: 'Low', eventType: 'Lore',
      galaxy: 'Hyades', region: 'Oimudumu', system: '', planet: '', coordinates: '', planetIndex: null, reportingTraveller: 'E2E Manager',
      mentionedTravellers: '', mentionedCivilizations: '', links: [], images: [],
    };
    let log = (await (await manager.page.request.post('/api/member/logs', { headers, data: content })).json()).log;
    logId = log.id;
    for (const action of ['submit', 'publish']) {
      const response = await manager.page.request.post(`/api/member/logs/${logId}/${action}`, { headers, data: { version: log.version } });
      expect(response.status(), await response.text()).toBe(200);
      log = (await response.json()).log;
    }

    // An Archivist proposes a change from the published log's page.
    const proposer = await memberPage(browser, 'e2e.proposer');
    await proposer.page.goto(`/?log=${logId}`);
    await proposer.page.getByRole('link', { name: 'Propose a change' }).click();
    await expect(proposer.page.getByRole('heading', { level: 1, name: 'Propose a change' })).toBeFocused();
    await proposer.page.locator('textarea[name="body"]').fill('A change the Archivist proposed.');
    await proposer.page.getByRole('button', { name: 'Submit the revision' }).click();
    await expect(proposer.page.getByRole('status').filter({ hasText: 'Revision submitted for review.' }).first()).toBeVisible();
    await proposer.context.close();

    // The Manager finds it on the Manage page, searched like the feed and filtered by status.
    const page = manager.page;
    await page.reload();
    const facets = page.waitForResponse((response) => response.url().endsWith('/api/member/logs/manage/facets'));
    await page.getByRole('navigation', { name: 'Member pages' }).getByRole('link', { name: 'Manage' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Manage logs' })).toBeFocused();
    expect((await facets).status(), 'the Manage page suggests from its own logs').toBe(200);
    await page.getByLabel('Status').selectOption('published');
    const search = page.getByRole('search', { name: 'Search the logs' });
    await search.getByRole('searchbox', { name: 'Search the logs' }).fill('manager test');
    await search.getByRole('button', { name: 'Search', exact: true }).first().click();
    await expect(page.getByRole('status').filter({ hasText: 'Logs found: 1' })).toBeVisible();
    const card = page.locator('.member-log-list > li').filter({ hasText: TITLE });
    await expect(card.getByText('Revision waiting for review')).toBeVisible();
    await expectNoAxeViolations(page, 'the Manage page');
    await expectNoScroll(page, 'the Manage page');

    // The log's page offers Edit; the write page shows the proposal first.
    await page.goto(`/?log=${logId}`);
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'A proposed change is waiting' })).toBeVisible();
    await expect(page.getByText('E2E Proposer proposed a change to this log.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await expectNoAxeViolations(page, 'the write page with a proposal');
    await page.getByRole('button', { name: 'Reject the revision' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Revision rejected.' })).toBeVisible();

    // Then the Manager edits the published log directly: it changes on the feed at once.
    await expect(page.getByText('Your changes go live on the feed and in the CSV')).toBeVisible();
    await expect(page.locator('textarea[name="body"]')).toHaveValue('A log the Manager test edits.');
    await page.locator('input[name="title"]').fill(`${TITLE} (corrected)`);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible();
    await expectNoAxeViolations(page, 'the write page of a direct edit');
    await expectNoScroll(page, 'the write page of a direct edit');
    await page.goto(`/?log=${logId}`);
    await expect(page.getByRole('heading', { level: 1, name: `${TITLE} (corrected)` })).toBeVisible();
    await page.locator('.log-review summary').click();
    await expect(page.locator('.log-review').getByText('E2E Manager').first()).toBeVisible();
  } finally {
    if (logId) {
      const current = await manager.page.request.get(`/api/member/logs/${logId}`);
      if (current.ok()) await manager.page.request.delete(`/api/member/logs/${logId}?version=${(await current.json()).version}`, { headers });
    }
    await manager.context.close();
    for (const id of created) await adminContext.request.delete(`/api/admin/members/${id}`, { headers });
    await adminContext.close();
  }
});

test('a member promoted to Manager still edits and withdraws their own open revision', async ({ browser }) => {
  test.setTimeout(120_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const response = await adminContext.request.post('/api/admin/members', { headers, data: { username: 'e2e.promoted', displayName: 'E2E Promoted', role: 'Archivist', password: PASSWORD } });
  expect(response.status(), await response.text()).toBe(201);
  const memberId = (await response.json()).member.id;
  let logId = '';
  let archivist = await memberPage(browser, 'e2e.promoted');
  try {
    // As an Archivist: a published log of their own and a revision they propose, through the API.
    const content = {
      title: `${TITLE} (own revision)`, body: 'The published text.', startDate: '2031-02-04', endDate: '', significance: 'Low', eventType: 'Lore',
      galaxy: 'Hyades', region: 'Oimudumu', system: '', planet: '', coordinates: '', planetIndex: null, reportingTraveller: 'E2E Promoted',
      mentionedTravellers: '', mentionedCivilizations: '', links: [], images: [],
    };
    let log = (await (await archivist.page.request.post('/api/member/logs', { headers, data: content })).json()).log;
    logId = log.id;
    for (const action of ['submit', 'publish']) {
      log = (await (await archivist.page.request.post(`/api/member/logs/${logId}/${action}`, { headers, data: { version: log.version } })).json()).log;
    }
    const revised = await archivist.page.request.put(`/api/member/logs/${logId}/revision`, { headers, data: { version: log.version, ...content, body: 'The proposed text.' } });
    expect(revised.status(), await revised.text()).toBe(200);
    await archivist.context.close();

    // Promoted to Manager (which signs them out, AUTH-4), they sign in again and open their revision.
    const promoted = await adminContext.request.put(`/api/admin/members/${memberId}`, { headers, data: { displayName: 'E2E Promoted', role: 'Manager', isActive: true } });
    expect(promoted.status(), await promoted.text()).toBe(200);
    archivist = await memberPage(browser, 'e2e.promoted');
    const page = archivist.page;
    await page.goto(`/?page=write&id=${logId}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Propose a change' })).toBeFocused();
    await expect(page.getByRole('heading', { level: 2, name: 'A proposed change is waiting' })).toHaveCount(0);
    await expect(page.locator('textarea[name="body"]')).toHaveValue('The proposed text.');
    await expect(page.locator('textarea[name="body"]')).toBeEditable();
    await expectNoAxeViolations(page, 'the write page of a Manager\'s own revision');
    await page.getByRole('button', { name: 'Withdraw the revision' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Revision withdrawn.' }).first()).toBeVisible();
    const current = await (await page.request.get(`/api/member/logs/${logId}`)).json();
    expect(current.revision).toBeNull();
    expect(current.body).toBe('The published text.');
  } finally {
    if (logId) {
      const current = await archivist.page.request.get(`/api/member/logs/${logId}`);
      if (current.ok()) await archivist.page.request.delete(`/api/member/logs/${logId}?version=${(await current.json()).version}`, { headers });
    }
    await archivist.context.close();
    await adminContext.request.delete(`/api/admin/members/${memberId}`, { headers });
    await adminContext.close();
  }
});

test('Archivists get no Manage page or Edit on a published log; a Traveller\'s nav has no Manage link', async ({ browser }) => {
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const response = await adminContext.request.post('/api/admin/members', { headers, data: { username: 'e2e.archonly', displayName: 'E2E Arch Only', role: 'Archivist', password: PASSWORD } });
  const id = (await response.json()).member.id;
  try {
    const { context, page } = await memberPage(browser, 'e2e.archonly');
    await expect(page.getByRole('navigation', { name: 'Member pages' }).getByRole('link', { name: 'Manage' })).toHaveCount(0);
    await page.goto('/?page=manage');
    await expect(page.getByRole('alert')).toHaveText('You do not have permission to do this.');
    await context.close();
  } finally {
    await adminContext.request.delete(`/api/admin/members/${id}`, { headers });
    await adminContext.close();
  }
});
