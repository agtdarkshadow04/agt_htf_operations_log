import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, E2E_PORT, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Image uploads (#10): a Traveller uploads an image into a draft, which only they can see until an Archivist publishes
// the log; then the feed shows it to everyone and the published CSV links it absolutely. Everything is deleted again.

async function expectNoAxeViolations(page: Page, label: string) {
  // Measure the settled page: a dialog fading in is semi-transparent, which axe would report as low contrast.
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const PASSWORD = 'uploads e2e password 1';
const TITLE = 'Uploaded Image Test Log';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('a Traveller uploads an image that stays private until the log is published', async ({ browser }) => {
  test.setTimeout(90_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const headers = { 'x-agt-request': '1' };
  const created = await adminContext.request.post('/api/admin/members', {
    headers, data: { username: 'e2e.uploader', displayName: 'E2E Uploader', role: 'Traveller', password: PASSWORD },
  });
  expect(created.status()).toBe(201);
  const memberId = (await created.json()).member.id as string;
  const writerContext = await browser.newContext();
  const visitor = await browser.newContext();
  let logId = '';

  try {
    const page = await writerContext.newPage();
    await page.goto('/?page=login');
    await page.getByLabel('Username').fill('e2e.uploader');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: 'Write a log' }).click();
    await page.getByLabel('Title', { exact: true }).fill(TITLE);
    await page.getByLabel('Text', { exact: true }).fill('A log with an uploaded image.');
    await expect(page.getByText(/upload a PNG, JPEG, WebP or GIF of at most 10 MB/)).toBeVisible();

    // The browser checks the type first, with the server's rule.
    await page.getByLabel('Image 1 · Upload a file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByText('Upload a PNG, JPEG, WebP or GIF image.')).toBeVisible();

    await page.getByLabel('Image 1 · Upload a file').setInputFiles({ name: 'academy.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByRole('status').filter({ hasText: 'Image uploaded.' })).toBeVisible();
    const thumbnail = page.locator('.write-upload').getByRole('img', { name: 'Image 1 · Uploaded image' });
    await expect(thumbnail).toBeVisible();
    const src = await thumbnail.getAttribute('src');
    expect(src).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    await page.getByLabel('Image 1 · Caption').fill('The academy');
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
    logId = new URL(page.url()).searchParams.get('id') ?? '';
    expect(logId).not.toBe('');
    await expectNoAxeViolations(page, 'the write page with an upload');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await hasHorizontalScroll(page), `the write page at ${width}px`).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    // Private while the log is a draft.
    expect((await visitor.request.get(src!)).status()).toBe(404);
    expect((await page.request.get(src!)).status()).toBe(200);

    // Remove and upload again keeps the form usable.
    await page.getByRole('button', { name: 'Remove the image (Image 1)' }).click();
    await expect(page.getByLabel('Image 1 · URL')).toHaveValue('');
    await page.getByLabel('Image 1 · Upload a file').setInputFiles({ name: 'academy.png', mimeType: 'image/png', buffer: PNG });
    const uploadedAgain = page.locator('.write-upload').getByRole('img', { name: 'The academy' });
    await expect(uploadedAgain).toBeVisible();
    const finalSrc = await uploadedAgain.getAttribute('src');
    expect(finalSrc).not.toBe(src);

    // Submit and publish (as the Admin, through the API), then everyone sees it.
    await page.getByLabel('Significance').selectOption('Low');
    await page.getByLabel('Event type').selectOption('Lore');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'My logs' })).toBeVisible();
    const current = await (await adminContext.request.get(`/api/admin/operations-logs/${logId}`)).json();
    expect((await adminContext.request.post(`/api/admin/operations-logs/${logId}/publish`, { headers, data: { version: current.version } })).status()).toBe(200);

    const image = await visitor.request.get(finalSrc!);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toBe('image/png');
    expect(image.headers()['x-content-type-options']).toBe('nosniff');
    const reader = await visitor.newPage();
    await reader.goto(`/?log=${logId}`);
    // The image itself, loaded from the app, not the "image unavailable" placeholder (which is also role="img").
    const shown = reader.locator('img.log-image[alt="The academy"]');
    await expect(shown).toHaveAttribute('src', finalSrc!);
    await expect.poll(() => shown.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
    await expect(reader.locator('.image-fallback')).toHaveCount(0);
    const csv = await (await visitor.request.get('/api/published-logs.csv')).text();
    expect(csv).toContain(`http://127.0.0.1:${E2E_PORT}${finalSrc}`);
  } finally {
    if (logId) {
      const current = await adminContext.request.get(`/api/admin/operations-logs/${logId}`);
      if (current.ok()) await adminContext.request.delete(`/api/admin/operations-logs/${logId}?version=${(await current.json()).version}`, { headers });
    }
    await adminContext.request.delete(`/api/admin/members/${memberId}`, { headers });
    await visitor.close();
    await writerContext.close();
    await adminContext.close();
  }
});
