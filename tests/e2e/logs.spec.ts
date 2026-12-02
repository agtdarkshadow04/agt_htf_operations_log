import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';
import { loadSeed } from './seed';

// The public feed and log pages (#7; FE-4, A11Y-3, SEC-13, SEC-14, UI-12).

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

test('the feed lists published logs newest first, a page at a time', async ({ page }) => {
  await page.goto('/');
  const cards = page.locator('.log-card');
  await expect(cards).toHaveCount(20);
  await expect(cards.first().getByRole('heading')).toHaveText('HTF/ITF Embassy Exchange');
  await expect(cards.first().locator('.significance-major')).toHaveText('Major');
  await expect(cards.first()).toContainText('Stardate 3742.13.06');
  await expect(cards.first()).toContainText('Isdoraijung › Umuiri Cloud › Isdoraijung Travellers Foundation Star › ITF Capital');
  await expect(page.getByText('Not Yet Reviewed Draft Log')).toHaveCount(0);
  await expectNoAxeViolations(page, 'the feed');

  await page.getByRole('button', { name: 'Show more logs' }).click();
  await expect(cards).toHaveCount(22);
  await expect(page.getByRole('button', { name: 'Show more logs' })).toHaveCount(0);
  await expect(cards.last().getByRole('heading')).toHaveText('Survey Log Number 1');
});

test('a log opens in place, has its own address, and the feed comes back', async ({ page }) => {
  const seed = loadSeed();
  await page.goto('/');
  await page.getByRole('link', { name: 'HTF/ITF Embassy Exchange' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?log=${seed.major}$`));
  const title = page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' });
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();

  await expect(page.locator('.log-body p')).toHaveCount(2);
  await expect(page.getByText('Stardate 3742.13.06 – 3742.14.06')).toBeVisible();
  await expect(page.locator('.log-details')).toContainText('043D:0072:0D44:00FB');
  await expect(page.locator('.log-details')).toContainText('AGTDarkShadow04, Fulgre');
  const link = page.getByRole('link', { name: 'https://nomanssky.fandom.com/wiki/HTF_Embassy_of_Isdoraijung_ITF' });
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('target', '_blank');

  // External images: lazy, no referrer, and a text placeholder when they fail (SEC-14).
  const image = page.getByRole('img', { name: 'HTF Embassy of Isdoraijung ITF' });
  await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(image).toHaveAttribute('loading', 'lazy');
  await expect(page.locator('.log-figure .image-fallback')).toContainText('The image could not be loaded.');
  await expect(page.getByText('Image: Fulgre')).toBeVisible();
  // #12: the log page offers the History App as the place to see the log in full.
  const openIn = page.getByRole('link', { name: 'Open in the AGT History App' });
  await expect(openIn).toHaveAttribute('href', 'https://history.nms-agt.com/');
  await expect(openIn).toHaveAttribute('rel', 'noopener noreferrer');
  await expectNoAxeViolations(page, 'a log page');

  await page.getByRole('link', { name: 'All logs' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'HTF Operations Log' })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' })).toBeVisible();
});

test('a deep link opens a log; unpublished and unknown logs are not found', async ({ page }) => {
  const seed = loadSeed();
  await page.goto(`/?log=${seed.major}`);
  await expect(page.getByRole('heading', { level: 1, name: 'HTF/ITF Embassy Exchange' })).toBeVisible();
  for (const id of [seed.hidden, '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c']) {
    await page.goto(`/?log=${id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log not found' })).toBeVisible();
    await expect(page.getByText('This log does not exist or is not published.')).toBeVisible();
  }
});

test('the log page is translated', async ({ page }) => {
  const seed = loadSeed();
  await page.addInitScript(() => {
    window.localStorage.setItem('agt_htf_operations_log_settings', JSON.stringify({ fontScale: '1x', locale: 'de', timeZone: 'Auto' }));
  });
  await page.goto(`/?log=${seed.major}`);
  await expect(page.getByText('Sternzeit 3742.13.06 – 3742.14.06')).toBeVisible();
  await expect(page.locator('.significance-major')).toHaveText('Bedeutend');
  await expect(page.getByRole('link', { name: 'Alle Berichte' })).toBeVisible();
});

for (const width of WIDTHS) {
  test(`no horizontal scroll on the feed and a log page at ${width} px`, async ({ page }) => {
    const seed = loadSeed();
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.log-card').first()).toBeVisible();
    expect(await hasHorizontalScroll(page), 'feed').toBe(false);
    await page.goto(`/?log=${seed.major}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await hasHorizontalScroll(page), 'log page').toBe(false);
  });
}

test('the footer links the published CSV, with every published log in the sheet\'s format (#8)', async ({ page }) => {
  const seed = loadSeed();
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Published logs (CSV)' });
  await expect(link).toHaveAttribute('href', '/api/published-logs.csv');
  const response = await page.request.get('/api/published-logs.csv');
  expect(response.headers()['content-type']).toBe('text/csv; charset=utf-8');
  const rows = (await response.text()).split('\r\n');
  expect(rows[0]).toBe(`Published reports are displayed here.${','.repeat(29)}`);
  expect(rows[1].startsWith(' Publish?, Admin Notes, Start Date, Significance , Region,')).toBe(true);
  expect(rows).toHaveLength(seed.published + 2);
  expect(rows.slice(2).every((row) => row.startsWith('Y,,'))).toBe(true);
});

test('a log page shows its portal address as glyphs and as hex text (#17, UI-14)', async ({ page }) => {
  const seed = loadSeed();
  await page.goto(`/?log=${seed.major}`);
  const details = page.locator('.log-details');
  // 043D:0072:0D44:00FB with no planet index.
  await expect(details.getByText('Portal address', { exact: true })).toBeVisible();
  const glyphs = details.locator('.portal-glyphs');
  await expect(glyphs).toHaveText('00FBF3545C3E');
  await expect(glyphs).toHaveAttribute('aria-hidden', 'true');
  await expect(glyphs).toHaveAttribute('translate', 'no');
  await expect(glyphs).toHaveCSS('font-family', '"NMS Glyphs Mono"');
  await expect(details.locator('.portal-code-value')).toHaveText('00FBF3545C3E');
  await expect(details.getByText('No planet was given, so the first glyph is 0.')).toBeVisible();
  // The glyph font is loaded, not a fallback.
  expect(await page.evaluate(() => document.fonts.check('1em "NMS Glyphs Mono"', '0'))).toBe(true);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await hasHorizontalScroll(page), `a log page with glyphs at ${width}px`).toBe(false);
  }
});

test('a log page without coordinates shows no portal address', async ({ page }) => {
  await page.goto('/?q=survey+log+number+1');
  await page.locator('.log-list > li').first().getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Survey Log Number');
  await expect(page.getByText('Portal address', { exact: true })).toHaveCount(0);
});
