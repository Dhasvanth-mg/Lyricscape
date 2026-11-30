import { expect, test } from '@playwright/test';

test('rapid A B C skips cannot send B after C, and a phone transfer supersedes stale browser state', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('lyricscape.spotify.tokens', JSON.stringify({ accessToken: 'skip-test', expiresAt: Date.now() + 3600000, scope: 'playlist-read-private user-library-read' }));
    localStorage.setItem('lyricscape.spotify.clientId', 'skip-test');
  });
  await page.route('https://sdk.scdn.co/**', route => route.fulfill({ contentType: 'application/javascript', body: `
    window.__skip = { id: 'a', local: false, playing: false, device: 'browser', remoteId: 'a', remotePlaying: false };
    window.Spotify = { Player: class {
      constructor() { this.events = {}; }
      addListener(name, cb) { this.events[name] = cb; }
      async connect() { setTimeout(() => this.events.ready({ device_id: 'browser' }), 0); return true; }
      disconnect() {} async activateElement() {} async setVolume() {}
      async getCurrentState() {
        const s = window.__skip;
        if (!s.local) return null;
        return { paused: !s.playing, position: 1000, duration: 180000, loading: false,
          track_window: { current_track: { id: s.id, uri: 'spotify:track:' + s.id, name: 'Song ' + s.id.toUpperCase(), duration_ms: 180000, artists: [{ name: 'Artist' }], album: { name: 'Album', images: [] } }, previous_tracks: [], next_tracks: [] } };
      }
    }}; window.onSpotifyWebPlaybackSDKReady();
  ` }));
  const item = (id: string) => ({ id, name: `Song ${id.toUpperCase()}`, type: 'track', duration_ms: 180000, artists: [{ name: 'Artist' }], album: { name: 'Album', images: [] } });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const plays: string[] = [];
  await page.route('https://api.spotify.com/**', async route => {
    const req = route.request(); const path = new URL(req.url()).pathname.replace('/v1', '');
    if (req.method() !== 'GET') {
      if (path === '/me/player/play') {
        const body = req.postDataJSON() as { uris?: string[]; offset?: { position: number } };
        const id = body?.uris?.[body.offset?.position ?? 0]?.split(':').at(-1);
        if (id) {
          plays.push(id);
          if (id === 'a') await hold;
          await page.evaluate(id => { const s = (window as unknown as { __skip: { id: string; remoteId: string; local: boolean; playing: boolean; remotePlaying: boolean } }).__skip; s.id = id; s.remoteId = id; s.local = true; s.playing = true; s.remotePlaying = true; }, id);
        }
      }
      return route.fulfill({ status: 204 });
    }
    const s = await page.evaluate(() => (window as unknown as { __skip: { device: string; remoteId: string; remotePlaying: boolean } }).__skip);
    if (path === '/me/player') return route.fulfill({ json: { device: { id: s.device }, item: s.remotePlaying || s.remoteId === 'd' ? item(s.remoteId) : null, is_playing: s.remotePlaying, progress_ms: 1000, timestamp: Date.now() } });
    if (path === '/me/tracks') return route.fulfill({ json: { items: ['a', 'b', 'c'].map(id => ({ track: item(id) })), next: null, offset: 0, limit: 50, total: 3 } });
    if (path === '/me/playlists') return route.fulfill({ json: { items: [], next: null, offset: 0, limit: 50, total: 0 } });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/lyrics/lookup?**', route => route.fulfill({ json: { found: false } }));
  await page.goto('/listen');
  await page.getByRole('tab', { name: 'Spotify', exact: true }).click();
  await page.getByRole('button', { name: 'Play on this browser', exact: true }).click();
  await page.getByRole('button', { name: 'Liked songs', exact: true }).click();
  await page.getByRole('button', { name: 'Play collection', exact: true }).click();
  await expect.poll(() => plays).toEqual(['a']);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Player' }).getByText('Song C', { exact: true })).toBeVisible();
  release();
  await expect.poll(() => plays).toEqual(['a', 'c']);
  await page.evaluate(() => { const s = (window as unknown as { __skip: { device: string; remoteId: string; remotePlaying: boolean } }).__skip; s.device = 'phone'; s.remoteId = 'd'; s.remotePlaying = false; });
  const player = page.getByRole('region', { name: 'Player' });
  await expect(player.getByText('Song D', { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.getByText('Output: active Spotify device', { exact: true })).toBeVisible();
  await page.screenshot({ path: '.ref/spotify-phone-transfer.png' });
  await page.waitForTimeout(1200);
  await expect(player.getByText('Song D', { exact: true })).toBeVisible();
  expect(plays).toEqual(['a', 'c']);
  expect(errors).toEqual([]);
});
