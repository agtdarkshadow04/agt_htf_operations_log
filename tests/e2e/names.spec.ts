import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Traveller and civilization pages (#14): names on cards and log pages link to their record and their logs.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const cards = (page: Page) => page.locator('.log-list > li');
const stat = (page: Page, label: string) => page.locator('.name-record-stats div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');

test('a reporter\'s name on a card opens their page, with their record and their logs', async ({ page }) => {
  await page.goto('/');
  const card = cards(page).filter({ hasText: 'HTF/ITF Embassy Exchange' });
  await card.getByRole('link', { name: 'AGTDarkShadow04' }).click();
  await expect(page).toHaveURL(/\?traveller=AGTDarkShadow04$/);
  const heading = page.getByRole('heading', { level: 1, name: 'AGTDarkShadow04' });
  await expect(heading).toBeFocused();
  await expect(page.locator('.name-record .eyebrow')).toHaveText('Traveller');
  // The seed: 22 published logs reported by them; the embassy exchange also mentions them.
  await expect(stat(page, 'Logs')).toHaveText('22');
  await expect(stat(page, 'Reported')).toHaveText('22');
  await expect(stat(page, 'Mentioned in')).toHaveText('1');
  await expect(stat(page, 'Period')).toContainText('2024');
  await expect(cards(page).first()).toContainText('HTF/ITF Embassy Exchange');
  await expect(page.getByLabel('Traveller', { exact: true })).toHaveValue('AGTDarkShadow04');
  await expectNoAxeViolations(page, 'a traveller page');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `a traveller page at ${width}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole('link', { name: 'All logs' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'HTF Operations Log' })).toBeVisible();
});

test('names on a log page open travellers\' and civilizations\' pages', async ({ page }) => {
  await page.goto('/?q=embassy+exchange');
  await cards(page).first().getByRole('link', { name: 'HTF/ITF Embassy Exchange' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' })).toBeVisible();
  await expect(page.locator('.log-details').getByRole('link', { name: 'Fulgre' })).toHaveAttribute('href', '?traveller=Fulgre');

  await page.locator('.log-details').getByRole('link', { name: 'Isdoraijung Travellers Foundation' }).click();
  await expect(page).toHaveURL(/\?civilization=Isdoraijung\+Travellers\+Foundation$/);
  await expect(page.locator('.name-record .eyebrow')).toHaveText('Civilization');
  await expect(page.getByRole('heading', { level: 1, name: 'Isdoraijung Travellers Foundation' })).toBeVisible();
  await expect(stat(page, 'Logs')).toHaveText('1');
  await expect(stat(page, 'Reported')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await expectNoAxeViolations(page, 'a civilization page');

  // Back returns to the log, then to the search.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\?q=embassy\+exchange$/);
});

test('a name no published log uses says so', async ({ page }) => {
  await page.goto('/?traveller=Nobody%20Here');
  await expect(page.getByRole('heading', { level: 1, name: 'Nobody Here' })).toBeVisible();
  await expect(page.getByText('No published log names Nobody Here.')).toBeVisible();
  await expect(page.getByText('No published log matches this search.')).toBeVisible();
});
