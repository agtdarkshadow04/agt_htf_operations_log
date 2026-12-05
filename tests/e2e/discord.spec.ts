import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN_STATE, E2E_DISCORD_PORT, WIDTHS, expect, hasHorizontalScroll, test } from './fixtures';

// Discord announcements (#36) against the fake Discord webhook that playwright.config.ts starts. The Admin turns
// discord.enabled on for this test and off again at the end; the member and the logs are removed again.

async function expectNoAxeViolations(page: Page, label: string) {
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const FAKE = `http://127.0.0.1:${E2E_DISCORD_PORT}`;
const PASSWORD = 'discord e2e password 12';
const headers = { 'x-agt-request': '1' };

interface Message { allowed_mentions?: unknown; embeds?: { title: string; url?: string; description?: string }[] }

async function messages(request: APIRequestContext): Promise<Message[]> {
  return (await request.get(`${FAKE}/messages`)).json() as Promise<Message[]>;
}

async function submittedLog(member: APIRequestContext, title: string): Promise<string> {
  const draft = await member.post('/api/member/logs', {
    headers, data: { title, body: 'Written for the Discord test.', startDate: '2026-06-20', significance: 'Low', eventType: 'Lore', galaxy: 'Hyades', reportingTraveller: 'E2E Discord' },
  });
  expect(draft.status()).toBe(201);
  const log = (await draft.json()).log as { id: string; version: number };
  expect((await member.post(`/api/member/logs/${log.id}/submit`, { headers, data: { version: log.version } })).status()).toBe(200);
  return log.id;
}

test('Discord announcements: the status and test message, Notify Discord on publish, and the queued announcement', async ({ browser }) => {
  // The sender runs every 15 seconds.
  test.setTimeout(150_000);
  const adminContext = await browser.newContext({ storageState: ADMIN_STATE });
  const api = adminContext.request;
  const setDiscord = (value: boolean | null) => api.put('/api/admin/settings', { headers, data: { values: { 'discord.enabled': value } } });
  const created = await api.post('/api/admin/members', { headers, data: { username: 'e2e.discord', displayName: 'E2E Discord', role: 'Archivist', password: PASSWORD } });
  expect(created.status()).toBe(201);
  const memberId = (await created.json()).member.id as string;
  const memberContext = await browser.newContext();
  const logIds: string[] = [];
  await api.delete(`${FAKE}/messages`);

  try {
    // Off: the Settings tab says so, and Publish offers no Notify Discord.
    const page = await adminContext.newPage();
    await page.goto('/admin');
    await page.getByRole('tab', { name: 'Settings' }).click();
    await expect(page.getByText('Discord announcements are off.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send test message' })).toHaveCount(0);

    expect((await memberContext.request.post('/api/member/login', { headers, data: { username: 'e2e.discord', password: PASSWORD } })).status()).toBe(200);
    logIds.push(await submittedLog(memberContext.request, 'Discord Off Test Log'));
    await page.getByRole('tab', { name: 'Operations logs' }).click();
    const offRow = page.getByRole('listitem').filter({ hasText: 'Discord Off Test Log' });
    await expect(offRow.getByRole('button', { name: 'Publish' })).toBeVisible();
    await expect(offRow.getByLabel('Notify Discord')).toHaveCount(0);

    // On: available, with a test message the fake webhook receives.
    expect((await setDiscord(true)).status()).toBe(200);
    await page.reload();
    await page.getByRole('tab', { name: 'Settings' }).click();
    await expect(page.getByText('Discord announcements are on: a log\'s first publication can be announced.')).toBeVisible();
    await page.getByRole('button', { name: 'Send test message' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The test message was sent.' })).toBeVisible();
    await expectNoAxeViolations(page, 'the Settings tab with Discord on');
    expect(await messages(api)).toHaveLength(1);

    // The Admin's tab: Notify Discord, ticked, beside Publish; publishing queues the announcement.
    await page.getByRole('tab', { name: 'Operations logs' }).click();
    const notify = offRow.getByLabel('Notify Discord');
    await expect(notify).toBeChecked();
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'the Operations logs tab with Notify Discord');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await hasHorizontalScroll(page), `the Operations logs tab at ${width}px`).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await offRow.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Published. Its Discord announcement is queued.' })).toBeVisible();
    await expect.poll(async () => (await messages(api)).flatMap((message) => message.embeds ?? []).map((embed) => embed.title), { timeout: 40_000 })
      .toContain('Discord Off Test Log');
    const announcement = (await messages(api)).find((message) => message.embeds?.[0]?.title === 'Discord Off Test Log')!;
    expect(announcement.allowed_mentions).toEqual({ parse: [] });
    // The title is plain; the excerpt ends with the Read full log link to the log's page.
    expect(announcement.embeds![0].url).toBeUndefined();
    expect(announcement.embeds![0].description).toBe(`Written for the Discord test.\n\n[Read full log](http://127.0.0.1:18083/?log=${logIds[0]})`);

    // The review queue: an Archivist unticks it, and nothing is announced.
    logIds.push(await submittedLog(memberContext.request, 'Discord Quiet Test Log'));
    const member = await memberContext.newPage();
    await member.goto('/?page=review');
    const quietRow = member.getByRole('article', { name: 'Discord Quiet Test Log' });
    const box = quietRow.getByLabel('Notify Discord');
    await expect(box).toBeChecked();
    await expectNoAxeViolations(member, 'the review queue with Notify Discord');
    await box.uncheck();
    await quietRow.getByRole('button', { name: 'Publish' }).click();
    await expect(member.getByRole('status').filter({ hasText: /^Published\.$/ })).toBeVisible();
    const status = await (await api.get('/api/admin/discord')).json() as { announcements: { pending: number; sent: number } };
    expect(status.announcements).toMatchObject({ pending: 0, sent: 1 });
  } finally {
    await setDiscord(null);
    for (const id of logIds) {
      const current = await api.get(`/api/admin/operations-logs/${id}`);
      if (current.ok()) await api.delete(`/api/admin/operations-logs/${id}?version=${(await current.json()).version}`, { headers });
    }
    await api.delete(`/api/admin/members/${memberId}`, { headers });
    await memberContext.close();
    await adminContext.close();
  }
});
