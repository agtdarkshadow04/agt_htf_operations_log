import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The Admin's sheet import (#11; SEC-9 deviation, UI-8, UI-12). The rows imported here are not published (an empty
// Publish? waits for review, N is rejected), so the public feed and CSV the other tests check stay as seeded.

test.use({ storageState: ADMIN_STATE });

const HEADER = 'Publish?,Admin Notes,Start Date,Significance ,Region,System,Planet,Body Text (1500 characters max.),Mentioned Traveller(s),End Date,Title (4-6 words),Galaxy,Event Type,Reporting Traveller,Galactic Coordinates,Image 1,Image 2,Link 1,Link 2,Link 3,Link 4,Link 5,Image 1 Caption,Image 2 Caption,Image 1 Credit,Image 2 Credit,Mentioned Civilization(s),Image 3,Image 3 Caption,Image 3 Credit';
const row = (publish: string, note: string, date: string, title: string) =>
  `${publish},${note},${date},Low,Zehkovs,,,"A test log, imported in the browser.",,,${title},Hyades,Lore,AGTDarkShadow04${',,'.repeat(8)}`;
const GOOD = [',,,,', HEADER, row('', '', '07/04/2026', 'Browser import waiting log'), row('N', 'Not for the archive', '07/05/2026', 'Browser import rejected log'), ''].join('\r\n');
const BROKEN = [HEADER, row('', '', '13/45/2026', 'Browser import broken log')].join('\r\n');

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((violation) => violation.id), `axe violations on ${label}`).toEqual([]);
}

async function choose(page: Page, name: string, text: string) {
  await page.getByLabel('Sheet CSV file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: 'Preview' }).click();
}

test('previews problems, imports new rows once, and keeps them out of the public CSV', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Import' }).click();
  await expect(page.getByRole('heading', { name: 'Import from the Google Sheet' })).toBeVisible();

  await choose(page, 'broken.csv', BROKEN);
  await expect(page.getByRole('heading', { name: 'Problems (1)' })).toBeVisible();
  const problem = page.getByRole('row').filter({ hasText: 'Not a date.' });
  await expect(problem).toContainText('2');
  await expect(problem).toContainText('Start Date');
  await expect(page.getByRole('button', { name: /^Import \d+ logs$/ })).toHaveCount(0);
  await expectNoAxeViolations(page, 'the import preview with problems');

  await choose(page, 'ProcessingLogs.csv', GOOD);
  await expect(page.getByText('New logs waiting for review')).toBeVisible();
  await page.getByText('Rows', { exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Browser import rejected log' })).toContainText('Rejected');
  await expectNoAxeViolations(page, 'the import preview');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `no horizontal scroll at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1180, height: 900 });

  await page.getByRole('button', { name: 'Import 2 logs' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 2 logs.' })).toBeVisible();
  await expect(page.getByText('Every row of this file is already imported.')).toBeVisible();

  await choose(page, 'ProcessingLogs.csv', GOOD);
  await expect(page.getByText('Every row of this file is already imported.')).toBeVisible();

  const csv = await (await page.request.get('/api/published-logs.csv')).text();
  expect(csv).not.toContain('Browser import');
});

test('a file that is not CSV text is refused with a translated error', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Import' }).click();
  await page.getByLabel('Sheet CSV file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('not a csv') });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('alert')).toContainText('This is not a CSV file the import can read.');
});
