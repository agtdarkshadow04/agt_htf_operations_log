import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The Admin's Logs tab (#9): a member's submitted log is published, unpublished and deleted from the dashboard, and the
// published CSV preview follows. The member and the log are removed again, so the other tests' data is unchanged.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const PASSWORD = 'admin logs e2e password 1';
const TITLE = 'Admin Tab Test Log';

test('the Admin publishes, unpublishes and deletes a log from the Operations logs tab', async ({ browser }) => {
  test.setTimeout(90_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const headers = { 'x-agt-request': '1' };
  const created = await adminContext.request.post('/api/admin/members', {
    headers, data: { username: 'e2e.adminlogs', displayName: 'E2E Admin Logs', role: 'Traveller', password: PASSWORD },
  });
  expect(created.status()).toBe(201);
  const memberId = (await created.json()).member.id as string;
  const memberContext = await browser.newContext();
  let logId = '';

  try {
    // A member writes and submits a log through the API.
    expect((await memberContext.request.post('/api/member/login', { headers, data: { username: 'e2e.adminlogs', password: PASSWORD } })).status()).toBe(200);
    const draft = await memberContext.request.post('/api/member/logs', {
      headers, data: { title: TITLE, body: 'Written for the admin tab test.', startDate: '2026-06-20', significance: 'Low', eventType: 'Lore', galaxy: 'Hyades' },
    });
    expect(draft.status()).toBe(201);
    const log = (await draft.json()).log as { id: string; version: number };
    logId = log.id;
    expect((await memberContext.request.post(`/api/member/logs/${log.id}/submit`, { headers, data: { version: log.version } })).status()).toBe(200);

    // The tab opens first, lists it with its author, and shows the published CSV.
    const page = await adminContext.newPage();
    await page.goto('/admin');
    await expect(page.getByRole('tab', { name: 'Operations logs' })).toHaveAttribute('aria-selected', 'true');
    const csv = page.getByRole('region', { name: 'Published CSV' });
    await expect(csv.getByText(/^\d+ published logs in the CSV\.$/)).toBeVisible();
    const before = Number((await csv.getByText(/published logs in the CSV/).textContent())?.match(/\d+/)?.[0]);
    const row = page.getByRole('listitem').filter({ hasText: TITLE });
    await expect(row).toContainText('Waiting for review');
    await expect(row).toContainText('Written by E2E Admin Logs');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'the Operations logs tab');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await hasHorizontalScroll(page), `the Operations logs tab at ${width}px`).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    // Publish: the log moves to Published and into the CSV.
    await row.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Published.' })).toBeVisible();
    await expect(row.getByText('Published', { exact: true })).toBeVisible();
    await page.reload();
    await expect(csv.getByText(`${before + 1} published logs in the CSV.`)).toBeVisible();

    // Filtered to Published, unpublish with a note, through the confirmation dialog.
    await page.getByLabel('Status').selectOption('published');
    await expect(row).toBeVisible();
    await expect(row.getByRole('link', { name: 'View' })).toHaveAttribute('href', new RegExp(`\\?log=${logId}$`));
    await row.getByRole('button', { name: 'Unpublish' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(`Take “${TITLE}” off the feed`);
    await dialog.getByLabel('Note for the author (optional)').fill('Taken down by the Admin.');
    await expectNoAxeViolations(page, 'the unpublish dialog');
    await dialog.getByRole('button', { name: 'Unpublish' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Unpublished.' })).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.getByLabel('Status').selectOption('unpublished');
    await expect(row.getByText('Unpublished', { exact: true })).toBeVisible();

    // Delete it.
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Delete this log?');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Log deleted.' })).toBeVisible();
    await expect(row).toHaveCount(0);
    logId = '';
  } finally {
    if (logId) {
      const current = await adminContext.request.get(`/api/admin/operations-logs/${logId}`);
      if (current.ok()) await adminContext.request.delete(`/api/admin/operations-logs/${logId}?version=${(await current.json()).version}`, { headers });
    }
    await adminContext.request.delete(`/api/admin/members/${memberId}`, { headers });
    await memberContext.close();
    await adminContext.close();
  }
});
