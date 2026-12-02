import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The statistics page (#18): published logs counted in tables, each row linking to the logs it counts.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const count = (page: Page, table: string, row: string) =>
  page.getByRole('table', { name: table }).getByRole('row').filter({ has: page.getByRole('rowheader', { name: row, exact: true }) }).getByRole('cell');

test('the statistics count published logs in tables that link to their logs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(page).toHaveURL(/\?page=stats$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Statistics' })).toBeFocused();

  // The seed: 22 published logs (21 Low surveys in Zehkovs in 2024, one Major embassy exchange in 2026), all reported by
  // AGTDarkShadow04; the submitted log is not counted.
  await expect(page.getByText('Published logs: 22')).toBeVisible();
  await expect(count(page, 'Logs per year', '2024')).toHaveText('21');
  await expect(count(page, 'Logs per year', '2026')).toHaveText('1');
  await expect(count(page, 'Logs per significance', 'Major')).toHaveText('1');
  await expect(count(page, 'Logs per significance', 'Low')).toHaveText('21');
  await expect(count(page, 'Logs per significance', 'Insignificant')).toHaveText('0');
  await expect(count(page, 'Logs per event type', 'Embassy')).toHaveText('1');
  await expect(count(page, 'Logs per region', 'Zehkovs')).toHaveText('21');
  await expect(count(page, 'Logs per reporting traveller', 'AGTDarkShadow04')).toHaveText('22');
  // A row without logs is not a link.
  await expect(page.getByRole('table', { name: 'Logs per significance' }).getByRole('link', { name: 'Insignificant' })).toHaveCount(0);

  await expectNoAxeViolations(page, 'the statistics');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `the statistics at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: 'test-results/stats.png', fullPage: true });

  // A row opens the logs it counts; Back returns to the statistics.
  await page.getByRole('table', { name: 'Logs per region' }).getByRole('link', { name: 'Zehkovs' }).click();
  await expect(page).toHaveURL(/\?region=Zehkovs$/);
  await expect(page.getByRole('status').filter({ hasText: 'Logs found: 21' })).toBeVisible();
  await page.goBack();
  await page.getByRole('table', { name: 'Logs per year' }).getByRole('link', { name: '2026' }).click();
  await expect(page).toHaveURL(/\?from=2026-01-01&to=2026-12-31$/);
  await expect(page.locator('.log-list > li')).toHaveCount(1);
});
