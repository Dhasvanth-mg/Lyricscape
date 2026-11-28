import { expect, test } from '@playwright/test';

test('search, save, reload, play at a line and remove on desktop and phone', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const line = { key: 'demo:neon-static', title: 'Neon Static', artists: ['Lyricscape Demo Lab'], idx: 1, ms: 12000, text: 'city lights are calling' };
  let saved: (typeof line & { id: string; savedAt: number })[] = [];
  let rejectSave = true;
  let rejectDelete = true;
  await page.route('**/api/saved-lines**', async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      expect(req.postDataJSON()).toEqual(line);
      if (rejectSave) { rejectSave = false; return route.fulfill({ status: 503, json: { message: 'Could not save this line.' } }); }
      const item = { ...line, id: '30e545b6-6ccb-4660-bb38-9140a1aa52b5', savedAt: 123 };
      saved = [item]; return route.fulfill({ json: { line: item } });
    }
    if (req.method() === 'DELETE') {
      if (rejectDelete) { rejectDelete = false; return route.fulfill({ status: 503, json: { message: 'Could not remove this line.' } }); }
      saved = []; return route.fulfill({ json: { removed: true } });
    }
    return route.fulfill({ json: { available: true, lines: saved } });
  });
  await page.route('**/api/lyrics/search?**', async route => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'city') await new Promise(resolve => setTimeout(resolve, 600));
    return route.fulfill({ json: { available: true, hits: q === 'missing' ? [] : [{ ...line, snippet: '\uE000city\uE001 lights are calling' }] } });
  });
  await page.goto('/library');
  const input = page.getByRole('searchbox', { name: 'Find a lyric' });
  await input.fill('city');
  await page.waitForRequest('**/api/lyrics/search?q=city&limit=60');
  await input.fill('missing');
  await expect(page.getByText('0 matching lines', { exact: true })).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page.getByRole('list', { name: 'Lyric search results' }).getByRole('listitem')).toHaveCount(0);
  await input.fill('lights');
  const results = page.getByRole('list', { name: 'Lyric search results' });
  await results.getByRole('button', { name: 'Save line: city lights are calling', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not save this line.' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Saved lyric lines' }).getByRole('listitem')).toHaveCount(0);
  await results.getByRole('button', { name: 'Save line: city lights are calling', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Saved lyric lines' }).getByRole('listitem')).toHaveCount(1);
  await page.reload();
  const stored = page.getByRole('list', { name: 'Saved lyric lines' });
  await stored.getByRole('button', { name: 'Play Neon Static at 0:12', exact: true }).click();
  const player = page.getByRole('region', { name: 'Player' });
  await expect(player.getByText('Neon Static', { exact: true })).toBeVisible();
  await expect.poll(async () => Number(await player.getByRole('slider', { name: 'Seek', exact: true }).inputValue())).toBeGreaterThanOrEqual(12000);
  await page.screenshot({ path: '.ref/lyric-collection-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(stored.getByRole('button', { name: 'Play Neon Static at 0:12', exact: true })).toBeVisible();
  await page.screenshot({ path: '.ref/lyric-collection-phone.png', fullPage: true });
  await stored.getByRole('button', { name: 'Remove saved line: city lights are calling', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not remove this line.' })).toBeVisible();
  await expect(stored.getByRole('listitem')).toHaveCount(1);
  await stored.getByRole('button', { name: 'Remove saved line: city lights are calling', exact: true }).click();
  await expect(stored.getByRole('listitem')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('explains an unavailable song index', async ({ page }) => {
  await page.route('**/api/saved-lines', route => route.fulfill({ json: { available: false, lines: [] } }));
  await page.goto('/library');
  await expect(page.getByRole('status').filter({ hasText: 'The song index is unavailable' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Find a lyric' })).toHaveCount(0);
});
