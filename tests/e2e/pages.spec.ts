import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, E2E_ADMIN, E2E_PORT, expect, test } from './fixtures';

// Both entries load cleanly, sign-in works through the UI, controls have accessible names, and axe finds no
// WCAG 2.2 AA violations (TEST-6, A11Y-1, A11Y-3, A11Y-5). Console errors and CSP violations fail every test.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

test.describe('public page', () => {
  test('loads, links the History App and the maintainer, and passes axe', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'HTF Operations Log' })).toBeVisible();
    await expect(page).toHaveTitle('HTF Operations Log');
    await expect(page.getByRole('button', { name: 'Open settings' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the AGT History App' }).first()).toHaveAttribute('href', 'https://history.nms-agt.com/');
    await expect(page.getByRole('link', { name: 'Contact AGT Support' })).toHaveAttribute('href', 'https://www.nms-agt.com/support');
    await expect(page.getByRole('link', { name: 'HTF website' })).toHaveAttribute('href', 'https://www.nms-htf.com/');
    const maintainer = page.getByRole('link', { name: 'Maintained by HTF Internal Records Division' });
    await expect(maintainer).toHaveAttribute('href', 'https://www.nms-htf.com/about/divisions/internal-records');
    await expect(maintainer).toHaveAttribute('rel', 'noopener noreferrer');
    await expectNoAxeViolations(page, '/');
  });

  test('promotes the AGT History App in the header, on the feed and in the footer (#12)', async ({ page }) => {
    await page.goto('/');
    const header = page.locator('.site-header').getByRole('link', { name: 'Open the AGT History App' });
    await expect(header).toHaveAttribute('href', 'https://history.nms-agt.com/');
    const banner = page.getByRole('region', { name: 'The complete HTF history' });
    await expect(banner).toContainText('interactive timeline');
    await expect(banner).toHaveCSS('border-top-color', 'rgb(224, 90, 168)');
    await expect(banner.getByRole('link', { name: 'Open the AGT History App' })).toHaveAttribute('href', 'https://history.nms-agt.com/');
    const footer = page.getByRole('navigation', { name: 'Footer links' }).getByRole('link', { name: 'AGT History App' });
    await expect(footer).toHaveAttribute('href', 'https://history.nms-agt.com/');
    for (const link of [header, banner.getByRole('link'), footer]) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  test('links the Atom feed from the footer and the page head, for feed readers (#15)', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('navigation', { name: 'Footer links' }).getByRole('link', { name: 'Atom feed' });
    await expect(footer).toHaveAttribute('href', '/api/published-logs.atom');
    const alternate = page.locator('head link[rel="alternate"][type="application/atom+xml"]');
    await expect(alternate).toHaveAttribute('href', '/api/published-logs.atom');
    await expect(alternate).toHaveAttribute('title', 'HTF Operations Log');
    const response = await page.request.get('/api/published-logs.atom');
    expect(response.headers()['content-type']).toBe('application/atom+xml; charset=utf-8');
    const xml = await response.text();
    expect(xml).toContain('<title type="text">HTF/ITF Embassy Exchange</title>');
    expect(xml).toMatch(new RegExp(`href="http://127\\.0\\.0\\.1:${E2E_PORT}/\\?log=[0-9a-f-]{36}"`));
    expect(xml).not.toContain('Not Yet Reviewed Draft Log');
  });

  test('wears the HTF theme: logo, brand, teal accents and the AGT subgroup line', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.brand-lockup img')).toHaveAttribute('src', '/HtfLogo-256.webp');
    await expect(page.locator('.brand-name')).toHaveText('Hyades Travellers Foundation');
    await expect(page.locator('.product-name')).toHaveText('Operations Log');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon-64.webp');
    await expect(page.getByText('A subgroup of the Alliance of Galactic Travellers')).toBeVisible();
    const button = page.locator('.history-app-panel .button-primary');
    await expect(button).toHaveCSS('background-color', 'rgb(15, 118, 110)');
    await expect(page.locator('.history-app-panel')).toHaveCSS('border-top-color', 'rgb(224, 90, 168)');
    const logo = await page.request.get('/HtfLogo-256.webp');
    expect(logo.headers()['content-type']).toBe('image/webp');
  });

  test('passes axe with the settings dialog open, and changes the language', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Open settings' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoAxeViolations(page, 'the settings dialog');
    await page.getByLabel('Locale').selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.keyboard.press('Escape');
    await expect(page.getByText('Gepflegt von HTF Internal Records Division')).toBeVisible();
  });
});

test.describe('admin dashboard', () => {
  test('signs in and out through the UI', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expectNoAxeViolations(page, 'the sign-in screen');
    await page.getByLabel('Username').fill(E2E_ADMIN.username);
    await page.getByLabel('Password').fill('not the password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('The username or password is incorrect.');
    await expect(page.getByRole('alert'), 'errors stay red in the HTF theme').toHaveCSS('color', 'rgb(255, 139, 134)');
    await page.getByLabel('Password').fill(E2E_ADMIN.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test.describe('signed in', () => {
    test.use({ storageState: ADMIN_STATE });

    test('every tab loads, names its controls and passes axe', async ({ page }) => {
      await page.goto('/admin');
      const tabs = page.getByRole('tab');
      await expect(tabs.first()).toBeVisible();
      await expect(tabs).toHaveText(['Operations logs', 'Members', 'Settings', /Server log/, 'Audit log', 'Import', 'Backup & restore', 'Account']);
      const count = await tabs.count();
      for (let index = 0; index < count; index += 1) {
        const tab = tabs.nth(index);
        const name = (await tab.textContent())?.trim() ?? '';
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('tabpanel')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expectNoAxeViolations(page, `the ${name} tab`);
      }
    });

    test('the History App link, the HTF website link and the maintainer credit follow the dashboard settings', async ({ page }) => {
      const headers = { 'x-agt-request': '1' };
      const set = (values: Record<string, unknown>) => page.request.put('/api/admin/settings', { headers, data: { values } });
      expect((await set({ 'site.historyAppUrl': 'https://history.example.org/', 'site.maintainerName': '', 'site.htfUrl': 'https://htf.example.org/' })).status()).toBe(200);
      try {
        await page.goto('/');
        await expect(page.getByRole('link', { name: 'Open the AGT History App' }).first()).toHaveAttribute('href', 'https://history.example.org/');
        await expect(page.getByText(/Maintained by/)).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'HTF website' })).toHaveAttribute('href', 'https://htf.example.org/');
      } finally {
        expect((await set({ 'site.historyAppUrl': null, 'site.maintainerName': null, 'site.htfUrl': null })).status()).toBe(200);
      }
    });
  });
});
