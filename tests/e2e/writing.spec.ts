import AxeBuilder from '@axe-core/playwright';
import type { Browser, Page } from '@playwright/test';
import { ADMIN_STATE, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Writing and review (#9): a Traveller writes and submits a log, an Archivist asks for changes, the Traveller
// resubmits, and the Archivist publishes it; the log is deleted again at the end so the other tests' feed is unchanged.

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

const PASSWORD = 'writing e2e password 1';
const TITLE = 'Writing Test Log Entry';

async function memberPage(browser: Browser, username: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/?page=login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Member pages' })).toBeVisible();
  return { context, page };
}

test('a Traveller writes and submits a log; an Archivist requests changes, then publishes it', async ({ browser }) => {
  // One flow across two members, with axe and every width on four pages.
  test.setTimeout(120_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const headers = { 'x-agt-request': '1' };
  const created: string[] = [];
  for (const [username, displayName, role] of [['e2e.writer', 'E2E Writer', 'Traveller'], ['e2e.archivist', 'E2E Archivist', 'Archivist']]) {
    const response = await adminContext.request.post('/api/admin/members', { headers, data: { username, displayName, role, password: PASSWORD } });
    expect(response.status()).toBe(201);
    created.push((await response.json()).member.id);
  }

  try {
    // The Traveller writes: the preview follows the form, the draft is saved on the server.
    const writer = await memberPage(browser, 'e2e.writer');
    const page = writer.page;
    await page.getByRole('link', { name: 'Write a log' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Write a log' })).toBeFocused();
    await expect(page.getByLabel('Reporting traveller')).toHaveValue('E2E Writer');
    await expect(page.getByLabel('Reporting traveller')).toHaveAttribute('readonly', '');
    await page.getByLabel('Title', { exact: true }).fill(TITLE);
    await expect(page.getByRole('complementary', { name: 'Preview' }).getByRole('heading', { name: TITLE })).toBeVisible();
    await page.getByLabel('Text', { exact: true }).fill('A log written in the browser test.');
    await expect(page.getByText('34 of 1500 characters')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
    await expect(page).toHaveURL(/\?page=write&id=/);
    await expectNoAxeViolations(page, 'the write page');
    await expectNoScroll(page, 'the write page');

    // Submitting checks the form with the server's rules first.
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Significance is required.')).toBeVisible();
    await page.getByLabel('Significance').selectOption('Low');
    await page.getByLabel('Event type').selectOption('Lore');
    await page.getByLabel('Region', { exact: true }).fill('Zehkovs');
    // UI-14: the coordinates preview as a portal address (#17).
    await page.getByLabel('Galactic coordinates').fill('042F:0079:0D55:006D');
    await page.getByLabel('Planet index').fill('3');
    await expect(page.locator('.write-portal .portal-code-value')).toHaveText('306DFA556C30');
    await page.getByLabel('Galactic coordinates').fill('');
    await expect(page.locator('.write-portal')).toHaveCount(0);
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'My logs' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Submitted for review.' })).toBeVisible();
    const mine = page.getByRole('article').filter({ hasText: TITLE });
    await expect(mine).toContainText('Waiting for review');
    await expectNoAxeViolations(page, 'My logs');

    // The Archivist sees the queue's count and asks for changes, with a note.
    const archivist = await memberPage(browser, 'e2e.archivist');
    const review = archivist.page;
    // Other tests leave submitted logs of their own: the badge counts them all.
    await expect(review.getByRole('link', { name: /Review/ })).toHaveText(/^Review\s*\d+$/);
    await review.getByRole('link', { name: /Review/ }).click();
    await expect(review.getByRole('heading', { level: 1, name: 'Review queue' })).toBeVisible();
    const queued = review.getByRole('article').filter({ hasText: TITLE });
    await expect(queued).toContainText('Submitted by E2E Writer');
    await expectNoAxeViolations(review, 'the review queue');
    await expectNoScroll(review, 'the review queue');
    await queued.getByRole('button', { name: 'Request changes' }).click();
    const dialog = review.getByRole('alertdialog', { name: 'Request changes' });
    await dialog.getByRole('button', { name: 'Request changes' }).click();
    await expect(dialog.getByText('Note for the author is required.')).toBeVisible();
    await dialog.getByLabel('Note for the author').fill('Please add the system.');
    await dialog.getByRole('button', { name: 'Request changes' }).click();
    await expect(review.getByRole('status').filter({ hasText: 'Sent back to the author.' })).toBeVisible();
    await expect(review.getByRole('article').filter({ hasText: TITLE })).toHaveCount(0);

    // The Traveller sees the badge and the note, revises and resubmits.
    await page.reload();
    await expect(page.getByRole('link', { name: /My logs/ })).toContainText('1');
    await expect(mine).toContainText('Changes requested');
    await expect(mine).toContainText('Note from E2E Archivist: Please add the system.');
    await mine.getByRole('link', { name: 'Edit' }).click();
    await page.getByLabel('System', { exact: true }).fill('AGT Bebielde HTF');
    await page.getByRole('button', { name: 'Resubmit' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Submitted for review.' })).toBeVisible();

    // The Archivist publishes it: it is on the feed and its page shows its history to the Archivist.
    await review.reload();
    await review.getByRole('article').filter({ hasText: TITLE }).getByRole('button', { name: 'Publish' }).click();
    await expect(review.getByRole('status').filter({ hasText: 'Published.' })).toBeVisible();
    await review.goto('/');
    await review.getByRole('link', { name: TITLE }).click();
    const panel = review.getByRole('region', { name: 'Status' });
    await expect(panel).toContainText('Published');
    await panel.locator('summary', { hasText: 'History' }).click();
    await expect(panel).toContainText('Changes requested');
    await expectNoAxeViolations(review, 'a published log with its review panel');

    // A revision (#9): the writer proposes a change; the published text stays live until the Archivist accepts it.
    await page.getByRole('link', { name: /My logs/ }).click();
    await mine.getByRole('link', { name: 'Propose a change' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Propose a change' })).toBeFocused();
    await expect(page.getByText(/Your changes are a revision/)).toBeVisible();
    await page.getByRole('textbox', { name: 'Text', exact: true }).fill('A log written in the browser test, revised.');
    await page.getByRole('button', { name: 'Submit the revision' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Revision submitted for review.' })).toBeVisible();
    await expect(mine).toContainText('Revision waiting for review');
    const publicText = await (await page.request.get('/api/logs?limit=200')).json() as { items: { title: string; body: string }[] };
    expect(publicText.items.find((item) => item.title === TITLE)?.body).toBe('A log written in the browser test.');

    await review.getByRole('link', { name: /Review/ }).click();
    const revision = review.getByRole('article').filter({ hasText: TITLE });
    await expect(revision).toContainText('Revision by E2E Writer');
    await expect(revision.locator('del')).toHaveText('A log written in the browser test.');
    await expect(revision.locator('ins')).toHaveText('A log written in the browser test, revised.');
    await expectNoAxeViolations(review, 'the review queue with a revision');
    await expectNoScroll(review, 'the review queue with a revision');
    await revision.getByRole('button', { name: 'Accept the revision' }).click();
    await expect(review.getByRole('status').filter({ hasText: 'Revision accepted' })).toBeVisible();
    await review.goto('/');
    await review.getByRole('link', { name: TITLE }).click();
    await expect(review.getByText('A log written in the browser test, revised.')).toBeVisible();

    // Clean up: the Archivist deletes it from its page, with a confirmation.
    await panel.getByRole('button', { name: 'Delete' }).click();
    await review.getByRole('alertdialog', { name: 'Delete this log?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(review.getByRole('heading', { level: 1, name: 'HTF Operations Log' })).toBeVisible();
    await expect(review.getByRole('link', { name: TITLE })).toHaveCount(0);

    await writer.context.close();
    await archivist.context.close();
  } finally {
    for (const id of created) await adminContext.request.delete(`/api/admin/members/${id}`, { headers });
    await adminContext.close();
  }
});

test('the write form notes a log that looks like a duplicate of a published one (#19)', async ({ browser }) => {
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const headers = { 'x-agt-request': '1' };
  const created = await adminContext.request.post('/api/admin/members', {
    headers, data: { username: 'e2e.duplicate', displayName: 'E2E Duplicate', role: 'Traveller', password: PASSWORD },
  });
  expect(created.status()).toBe(201);
  const memberId = (await created.json()).member.id as string;
  try {
    const writer = await memberPage(browser, 'e2e.duplicate');
    const page = writer.page;
    await page.getByRole('link', { name: 'Write a log' }).click();
    // The seed's published "HTF/ITF Embassy Exchange", typed differently.
    await page.getByLabel('Title', { exact: true }).fill('htf/itf embassy exchange');
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
    await expect(page.locator('.write-notices')).toContainText('Title is the same as another log’s, “HTF/ITF Embassy Exchange”. Check it is not a duplicate.');
    const id = new URL(page.url()).searchParams.get('id');
    const draft = await writer.context.request.get(`/api/member/logs/${id}`);
    await writer.context.request.delete(`/api/member/logs/${id}?version=${(await draft.json()).version}`, { headers });
    await writer.context.close();
  } finally {
    await adminContext.request.delete(`/api/admin/members/${memberId}`, { headers });
    await adminContext.close();
  }
});
