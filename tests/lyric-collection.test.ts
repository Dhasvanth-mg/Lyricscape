import { afterEach, expect, it, vi } from 'vitest';
import { getSavedLines, saveLyricLine, searchLyricLines, trackForLyricLine } from '@/lib/lyrics/collection';
import type { Track } from '@/lib/types';
import { spFetch } from '@/lib/spotify/api';
import { loadDemoCatalog } from '@/lib/player/providers';
import { getLocalTrack } from '@/lib/library/db';
vi.mock('@/lib/spotify/api', async original => ({ ...await original<typeof import('@/lib/spotify/api')>(), spFetch: vi.fn() }));
vi.mock('@/lib/player/providers', () => ({ loadDemoCatalog: vi.fn() }));
vi.mock('@/lib/library/db', () => ({ getLocalTrack: vi.fn() }));
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });
const line = { key: 'demo:neon-static', title: 'Neon Static', artists: ['Demo'], idx: 1, ms: 12000, text: 'city lights' };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
it('encodes script text as query data and forwards cancellation', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ available: true, hits: [{ ...line, snippet: 'city lights' }] }));
  vi.stubGlobal('fetch', fetcher);
  const ctl = new AbortController();
  await searchLyricLines('கண்ணே & दिल', ctl.signal);
  const [url, options] = fetcher.mock.calls[0]!;
  expect(new URL(url, 'http://x').searchParams.get('q')).toBe('கண்ணே & दिल');
  expect(options.signal).toBe(ctl.signal);
});
it('rejects malformed saved data and reports unavailable storage distinctly', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ available: false, lines: [] })).mockResolvedValueOnce(response({ available: true, lines: [{ ...line, id: 'bad' }] })));
  expect(await getSavedLines()).toEqual({ available: false, lines: [] });
  await expect(getSavedLines()).rejects.toThrow();
});
it('sends only saved-line input fields and surfaces server errors', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ message: 'Index unavailable' }, 503));
  vi.stubGlobal('fetch', fetcher);
  await expect(saveLyricLine({ ...line, snippet: 'highlight' } as typeof line)).rejects.toThrow('Index unavailable');
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual(line);
});
it('resolves the precise Spotify recording and reuses the current relinked key', async () => {
  const current = { id: 'spotify:abc', provider: 'spotify', providerTrackId: 'abc' } as Track;
  expect(await trackForLyricLine({ key: 'spotify:track:abc' }, current)).toBe(current);
  expect(spFetch).not.toHaveBeenCalled();
  vi.mocked(spFetch).mockResolvedValue({ id: 'def', name: 'Exact recording', duration_ms: 200000, artists: [{ name: 'Artist' }] });
  expect((await trackForLyricLine({ key: 'spotify:def' }, null)).providerTrackId).toBe('def');
  expect(spFetch).toHaveBeenCalledWith('/tracks/def');
});
it('finds bundled audio and reports missing local files without guessing another song', async () => {
  const demo = { id: line.key, provider: 'demo' } as Track;
  vi.mocked(loadDemoCatalog).mockResolvedValue([demo]);
  expect(await trackForLyricLine(line, null)).toBe(demo);
  vi.mocked(getLocalTrack).mockResolvedValue(undefined);
  await expect(trackForLyricLine({ key: 'licensed:gone' }, null)).rejects.toThrow('Import the original');
});
