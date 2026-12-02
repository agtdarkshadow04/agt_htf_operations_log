import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The timeline (#16): every published log by year with its AGT stardate, linking to log pages and to the History App.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

test('the timeline lists published logs by year and opens them', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Timeline view' }).click();
  await expect(page).toHaveURL(/\?page=timeline$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Timeline' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Open the AGT History App' }).last()).toHaveAttribute('href', 'https://history.nms-agt.com/');

  // The seed: the embassy exchange in 2026, the survey logs in 2024; the submitted 2030 log never shows.
  const years = page.getByRole('navigation', { name: 'Years' });
  await expect(years.getByRole('link')).toHaveText(['2026', '2024']);
  const year2026 = page.getByRole('region', { name: /^2026 · Stardate 3742/ });
  await expect(year2026.getByRole('listitem').first()).toContainText('Stardate 3742.13.06');
  await expect(page.getByText('Not Yet Reviewed Draft Log')).toHaveCount(0);
  const year2024 = page.getByRole('region', { name: /^2024 · Stardate 3740/ });
  await expect(year2024.getByRole('heading', { level: 2 })).toContainText('Logs: 21');
  await expect(year2024.getByRole('listitem').first()).toContainText('Survey Log Number 21');
  await expectNoAxeViolations(page, 'the timeline');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `the timeline at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // A year link jumps within the page; a title opens the log; Back returns to the timeline.
  await years.getByRole('link', { name: '2024' }).click();
  await expect(page).toHaveURL(/\?page=timeline#year-2024$/);
  await expect(year2024.getByRole('heading', { level: 2 })).toBeInViewport();
  await year2026.getByRole('link', { name: 'HTF/ITF Embassy Exchange' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Timeline' })).toBeVisible();
});
