import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Search and filters of the feed (#13): words and filters, combined, kept in the address bar, Back, sharing, clearing.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const cards = (page: Page) => page.locator('.log-list > li');

test('searches and filters the feed, all in the address bar', async ({ page }) => {
  await page.goto('/');
  const search = page.getByRole('search', { name: 'Search the logs' });
  await expect(cards(page).first()).toBeVisible();

  // Words: the start of a word is enough.
  await search.getByRole('searchbox', { name: 'Search the logs' }).fill('embassy exch');
  await search.getByRole('button', { name: 'Search', exact: true }).first().click();
  await expect(page).toHaveURL(/\?q=embassy\+exch$/);
  await expect(page.getByRole('status').filter({ hasText: 'Logs found: 1' })).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('HTF/ITF Embassy Exchange');

  // Filters, combined with the address bar: three survey logs in January 2024.
  await search.getByText('Filters', { exact: true }).click();
  await search.getByRole('searchbox', { name: 'Search the logs' }).fill('');
  await search.getByLabel('Significance').selectOption('Low');
  await search.getByLabel('Galaxy').selectOption('Hyades');
  await search.getByLabel('Traveller', { exact: true }).fill('celabgalactic');
  await search.getByLabel('Starting from').fill('2024-01-05');
  await search.getByLabel('Starting until').fill('2024-01-07');
  await expectNoAxeViolations(page, 'the feed with its filters open');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `the search form at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await search.getByRole('button', { name: 'Search', exact: true }).last().click();
  await expect(page).toHaveURL(/\?significance=Low&galaxy=Hyades&traveller=celabgalactic&from=2024-01-05&to=2024-01-07$/);
  await expect(page.getByRole('status').filter({ hasText: 'Logs found: 3' })).toBeVisible();
  await expect(cards(page)).toHaveText([/Survey Log Number 7/, /Survey Log Number 6/, /Survey Log Number 5/]);

  // A shared link opens the same search, filters shown.
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByLabel('Traveller', { exact: true })).toHaveValue('celabgalactic');

  // Opening a log and going Back returns to the search; Back again to the previous one.
  await cards(page).first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\?log=/);
  await page.goBack();
  await expect(cards(page)).toHaveCount(3);
  await page.goBack();
  await expect(page).toHaveURL(/\?q=embassy\+exch$/);
  await expect(cards(page)).toHaveCount(1);

  // The browser checks the dates first, with the server's rules.
  await search.getByText('Filters', { exact: true }).click();
  await search.getByLabel('Starting from').fill('2024-03-01');
  await search.getByLabel('Starting until').fill('2024-02-01');
  await search.getByRole('button', { name: 'Search', exact: true }).last().click();
  await expect(search.getByText('Starting until cannot be before the start date.')).toBeVisible();
  await expect(page).toHaveURL(/\?q=embassy\+exch$/);

  // Nothing matches; then clear everything.
  await page.goto('/?q=zzzzqx');
  await expect(page.getByText('No published log matches this search.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(cards(page)).toHaveCount(20);
  await expect(page.getByRole('button', { name: 'Clear search and filters' })).toHaveCount(0);
});
