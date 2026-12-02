import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Member accounts (#6): the Admin's Members tab (MEM-7), the sign-in page and the account menu (MEM-8).

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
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

const PASSWORD = 'member e2e password 1';
const NEW_PASSWORD = 'member e2e password 2';

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/?page=login');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeFocused();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('members', () => {
  test('the Admin creates a member, who signs in, changes their password and signs out; deactivating and deleting end it', async ({ browser }) => {
    const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
    const admin = await adminContext.newPage();
    await admin.goto('/admin');
    await expect(admin.getByRole('tab', { name: 'Operations logs' })).toHaveAttribute('aria-selected', 'true');
    await admin.getByRole('tab', { name: 'Members' }).click();

    // Create, with the shared rules checked first.
    const create = admin.getByRole('region', { name: 'Create a member' });
    await create.getByLabel('Username').fill('Bad Name');
    await create.getByLabel('Traveller name').fill('E2E Traveller');
    await create.getByLabel('Password').fill(PASSWORD);
    await create.getByRole('button', { name: 'Create a member' }).click();
    await expect(create.getByText('Username has an invalid format.')).toBeVisible();
    await create.getByLabel('Username').fill('e2e.traveller');
    await create.getByRole('button', { name: 'Create a member' }).click();
    await expect(admin.getByRole('status').filter({ hasText: 'Member e2e.traveller created.' })).toBeVisible();
    await expectNoAxeViolations(admin, 'the Members tab');
    await expectNoScroll(admin, 'the Members tab');

    // The member signs in and sees their name and role.
    const memberContext = await browser.newContext();
    const page = await memberContext.newPage();
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\?page=login$/);
    await expectNoAxeViolations(page, 'the sign-in page');
    await expectNoScroll(page, 'the sign-in page');
    await page.getByLabel('Username').fill('e2e.traveller');
    await page.getByLabel('Password', { exact: true }).fill('not the password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Signed in as E2E Traveller.' })).toBeVisible();
    const account = page.getByRole('button', { name: 'Your account: E2E Traveller Traveller' });
    await expect(account).toContainText('E2E Traveller');
    await expectNoScroll(page, 'the feed, signed in');

    // The account dialog: details, the password change, sign out.
    await account.click();
    const dialog = page.getByRole('dialog', { name: 'Your account' });
    await expect(dialog).toContainText('e2e.traveller');
    await expectNoAxeViolations(page, 'the account dialog');
    await dialog.getByLabel('Current password').fill(PASSWORD);
    await dialog.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await dialog.getByLabel('Confirm the new password').fill('something else entirely');
    await dialog.getByRole('button', { name: 'Change password' }).click();
    await expect(dialog.getByText('The passwords do not match.')).toBeVisible();
    await dialog.getByLabel('Confirm the new password').fill(NEW_PASSWORD);
    await dialog.getByRole('button', { name: 'Change password' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Password changed. Your other sessions were signed out.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(account).toBeFocused();
    await account.click();
    await page.getByRole('dialog', { name: 'Your account' }).getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'You are signed out.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

    // Deactivated: the session ends and sign-in is refused.
    await signIn(page, 'e2e.traveller', NEW_PASSWORD);
    await expect(account).toBeVisible();
    await admin.reload();
    await admin.getByRole('tab', { name: 'Members' }).click();
    const row = admin.getByRole('listitem').filter({ hasText: 'e2e.traveller' });
    await row.getByText('Edit E2E Traveller').click();
    await row.getByLabel('Role').selectOption('Archivist');
    await row.getByLabel('Active (can sign in)').uncheck();
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    await expect(row).toContainText('Deactivated');
    await page.reload();
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await signIn(page, 'e2e.traveller', NEW_PASSWORD);
    await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.');

    // Deleted, after a confirmation that starts on Cancel.
    await row.getByRole('button', { name: 'Delete' }).click();
    const confirm = admin.getByRole('alertdialog', { name: 'Delete this member?' });
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    // axe checks colours once the dialog has finished fading in.
    await confirm.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    await expectNoAxeViolations(admin, 'the delete confirmation');
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(admin.getByRole('status').filter({ hasText: 'Member deleted.' })).toBeVisible();
    await expect(admin.getByRole('listitem').filter({ hasText: 'e2e.traveller' })).toHaveCount(0);

    await memberContext.close();
    await adminContext.close();
  });

  test('without AGT sign-in the sign-in page has only the local form', async ({ page }) => {
    await page.goto('/?page=login');
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByText('Account type')).toHaveCount(0);
    await expect(page.getByLabel('Username')).toBeVisible();
  });
});
