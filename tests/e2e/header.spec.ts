import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// The header's brand leads home (#43): from any view, it opens the unfiltered feed in place and focuses its heading.

const brand = (page: Page) => page.locator('.site-header').getByRole('link', { name: /^Hyades Travellers Foundation\s+Operations Log\s+home page$/ });
const feedHeading = (page: Page) => page.getByRole('heading', { level: 1, name: 'HTF Operations Log' });

async function expectHome(page: Page) {
  await expect(page).toHaveURL(/\/$/);
  await expect(feedHeading(page)).toBeFocused();
  await expect(page.locator('.log-list > li').first()).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search the logs' })).toHaveValue('');
}

test('the brand returns to the unfiltered feed from a log, a filtered feed and other pages', async ({ page }) => {
  await page.goto('/');
  await expect(brand(page)).toHaveAttribute('href', '/');

  // From a log page.
  await page.locator('.log-list > li').first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\?log=/);
  await brand(page).click();
  await expectHome(page);

  // From a filtered feed: the search and filters are cleared.
  await page.goto('/?q=embassy&galaxy=Euclid');
  await expect(page.getByRole('searchbox', { name: 'Search the logs' })).toHaveValue('embassy');
  await brand(page).click();
  await expectHome(page);

  // From the timeline, the statistics and the member sign-in page.
  for (const name of ['timeline', 'stats', 'login']) {
    await page.goto(`/?page=${name}`);
    await brand(page).click();
    await expectHome(page);
  }

  // Back returns to the page the reader left.
  await page.goBack();
  await expect(page).toHaveURL(/\?page=login$/);

  // On the feed already, the brand still moves the focus to its heading.
  await brand(page).click();
  await page.getByRole('button', { name: 'Open settings' }).focus();
  await brand(page).click();
  await expectHome(page);
});

test('the brand link keeps the header within every width and passes axe', async ({ page }) => {
  await page.goto('/?page=timeline');
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).include('.site-header')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
  // Keyboard: the brand is the header's first link, and Enter opens the feed.
  await brand(page).focus();
  await expect(brand(page)).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expectHome(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await expect(brand(page)).toBeVisible();
    expect(await hasHorizontalScroll(page), `horizontal scroll at ${width}px`).toBe(false);
  }
});
